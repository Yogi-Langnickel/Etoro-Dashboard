/* Browser-only analysis of the validated snapshot. No provider or storage access. */
(() => {
  "use strict";
  const number = Number.isFinite;
  const sum = (list) => list.length && list.every(number) ? list.reduce((a, b) => a + b, 0) : null;
  const percent = (value) => number(value) ? `${value.toLocaleString("en-AU", { maximumFractionDigits: 2 })}%` : "—";
  function share(value, equity) {
    if (!number(value) || !number(equity) || equity <= 0) return null;
    const result = 100 * value / equity;
    return number(result) ? result : null;
  }
  const counted = (n, label, suffix = "s") => n + " " + label + (n === 1 ? "" : suffix);
  const scope = (row) => row.scope ?? "direct";
  const title = (row) => `${row.fieldReasons?.symbol ? "Unresolved" : row.symbol} · ${scope(row)}`;
  const unknown = "Unclassified";

  function display(view, preferred, fx) {
    const account = view.accountCurrency ?? view.currency;
    const requested = preferred ?? "AUD";
    const source = fx?.freshness === "current" ? fx.rates : null;
    const cross = source?.[requested] / source?.[account];
    const convertible = number(cross) && cross > 0 && requested !== "GBX";
    const currency = convertible || preferred ? requested : account;
    const rate = currency === account ? 1 : convertible ? cross : null;

    // GBX is a native pence quote, never an ECB or selectable display currency.
    // Derive only from validated current GBP and reject a conflicting feed.
    const rates = source && { ...source };
    if (rates) {
      delete rates.GBX;
      const pence = rates.GBP * 100;
      if (view.instruments?.some(row => row.assetCurrency === "GBX") &&
          fx.source === "ECB" && fx.basis === "units-per-EUR" && number(rates.GBP) &&
          number(pence) && pence > 0 && (!Object.hasOwn(source, "GBX") || source.GBX === pence)) {
        rates.GBX = pence;
      }
    }
    const formatter = new Intl.NumberFormat("en-AU", { style: "currency", currency, currencyDisplay: "code" });
    return {
      currency, rate, rates,
      basis: rate === null ? `${requested} FX unavailable · select ${account} for account amounts`
        : currency !== account ? `${currency} from ${account} · ECB ${fx.rateDate} × ${rate.toPrecision(8)} indicative`
        : currency === requested ? `${account} account currency` : `${requested} FX unavailable · using account ${account}`,
      money: (amount) => number(rate) && number(amount) && Math.abs(amount * rate) <= 1e15 ? formatter.format(amount * rate).replace("\u00a0", " ") : "—",
    };
  }

  function archiveLabel(item) {
    return "Archive tags · " + item.period + (item.issuerOnly ? " · issuer only" : "") + (item.retained ? " · retained" : "");
  }
  function records(ctx, { includeStocks = true } = {}) {
    return ctx.view.instruments.map((row) => {
      const evidence = ctx.describe(row);
      const archive = globalThis.PortfolioResearch?.archive?.(row);
      const history = (includeStocks && globalThis.PortfolioMarket?.describe(row)) || globalThis.PortfolioHistory?.describe(row) || {};
      const value = globalThis.PortfolioSimulator?.marketValue(ctx.view, row) ?? null;
      return {
        row, evidence, archive, date: evidence.asOf ?? archive?.period ?? null, history, value, allocation: share(value, ctx.equity),
        name: title(row), group: evidence.assetClass || unknown,
        symbol: row.fieldReasons?.symbol ? null : row.symbol,
        sector: evidence.sector || unknown, geography: evidence.geography || unknown,
        industry: row.industryName || unknown, denomination: row.assetCurrency || unknown,
      };
    });
  }

  // A symbol alone cannot identify a listing. Incomplete or conflicting
  // metadata leaves the position separate even when its value is usable.
  function listingKey(item) {
    const row = item.row ?? item;
    const fields = [item.symbol, row.displayName, row.assetClass, row.exchangeName, row.assetCurrency];
    if (row.fieldReasons?.symbol || item.evidence?.summary === "Listing conflict" ||
        row.displayName === item.symbol || !fields.every(value => typeof value === "string" && value.trim())) return null;
    return JSON.stringify(fields);
  }

  // Preserve missing rows per group. A sum of no known amounts is unavailable.
  function breakdown(rows, key) {
    const groups = new Map(), labels = new Set(), repeated = new Set();
    for (const [index, item] of rows.entries()) {
      const name = item[key] ?? item.name;
      const id = key === "symbol" ? listingKey(item) ?? index : name;
      if (!groups.has(id)) {
        if (labels.has(name)) repeated.add(name);
        labels.add(name);
        groups.set(id, { name, members: [], index });
      }
      groups.get(id).members.push(item);
    }
    return [...groups.values()].map(({name, members, index}) => {
      const values = members.map((item) => item.value).filter(number);
      if (repeated.has(name)) {
        const row = members[0].row ?? members[0];
        name = [name, row.exchangeName, row.assetCurrency, "row " + (index + 1)].filter(Boolean).join(" · ");
      }
      return { name, value: sum(values), known: values.length, count: members.length };
    }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  }

  function stress(groups, shocks) {
    const effects = groups.map(({ name, value }) => {
      const decline = shocks.get(name);
      if (!number(decline) || decline < 0 || decline > 100) return { name, invalid: true };
      return { name, loss: number(value) ? value * (decline / 100) : null };
    });
    if (effects.some((item) => item.invalid)) return null;
    return { effects, loss: sum(effects.map((item) => item.loss).filter(number)) };
  }

  // Only join confirmed companies. Never apportion a fund's unreported weight.
  function lookThrough(rows) {
    const direct = new Map(), funds = new Map(), dates = new Map();
    for (const item of rows) {
      if (!item.evidence.confirmed) continue;
      const { companyKey, constituents, constituentsDate } = item.evidence;
      if (companyKey && item.group === "Equity" && item.symbol && number(item.value)) {
        direct.set(companyKey, (direct.get(companyKey) ?? 0) + item.value);
      }
      if (!item.symbol || item.group !== "ETF" || !constituents?.length ||
          !/^\d{4}-\d{2}-\d{2}$/.test(constituentsDate) || !Number.isFinite(Date.parse(constituentsDate)) ||
          new Date(constituentsDate).toISOString().slice(0, 10) !== constituentsDate) continue;
      const weights = new Map();
      for (const { companyKey: issuer, weight } of constituents) {
        if (!issuer || weights.has(issuer) || !number(weight) || weight < 0 || weight > 1) break;
        weights.set(issuer, weight);
      }
      const coverage = sum([...weights.values()]);
      if (weights.size !== constituents.length || coverage > 1 || !coverage) continue;
      const key = item.symbol;
      if (!funds.has(key)) funds.set(key, { name: key, date: constituentsDate, weights, coverage, values: [] });
      const fund = funds.get(key);
      if (fund.date !== constituentsDate || fund.weights.size !== weights.size ||
          [...weights].some(([name, weight]) => fund.weights.get(name) !== weight)) fund.conflict = true;
      fund.values.push(item.value);
    }
    const overlaps = [];
    for (const fund of funds.values()) {
      if (fund.conflict) continue;
      const value = sum(fund.values.filter(number));
      if (!dates.has(fund.date)) dates.set(fund.date, { funds: [], indirect: new Map() });
      const group = dates.get(fund.date);
      for (const other of group.funds) {
        let shared = 0;
        for (const [name, weight] of fund.weights) shared += Math.min(weight, other.weights.get(name) ?? 0);
        overlaps.push({ date: fund.date, pair: `${other.name} + ${fund.name}`, shared });
      }
      group.funds.push(fund);
      if (number(value)) for (const [issuer, weight] of fund.weights) {
        group.indirect.set(issuer, (group.indirect.get(issuer) ?? 0) + weight * value);
      }
    }
    return { dates, direct, overlaps };
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  const note = (text) => element("p", text, "pi-note");
  function button(text, action, accessibleName) {
    const node = element("button", text, "pi-button");
    node.type = "button";
    if (accessibleName) node.setAttribute("aria-label", accessibleName);
    node.addEventListener("click", action);
    return node;
  }
  function label(text, field) {
    const node = element("label", text);
    node.append(field);
    return node;
  }
  function dropdown(labels) {
    const field = element("select");
    for (const name of labels) field.append(element("option", name));
    return field;
  }
  function table(parent, title, labels) {
    const wrap = element("div", undefined, "pi-scroll");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", title);
    const node = element("table"), head = element("thead"), row = element("tr"), body = element("tbody");
    body.headingLabels = labels;
    for (const name of labels) {
      const cell = element("th", name);
      cell.scope = "col";
      row.append(cell);
    }
    head.append(row);
    node.append(head, body);
    node.setAttribute("aria-label", title);
    wrap.append(node);
    parent.append(wrap);
    return body;
  }
  function addRow(body, values) {
    const row = element("tr");
    for (const [index, value] of values.entries()) {
      const cell = element("td");
      cell.dataset.label = body.headingLabels[index];
      cell.append(value ?? "—");
      row.append(cell);
    }
    body.append(row);
    return row;
  }
  function bar(amount) {
    const cell = element("div", percent(amount), "pi-bar");
    if (number(amount)) {
      const graph = element("progress");
      graph.max = 100;
      graph.value = Math.min(amount, 100);
      graph.setAttribute("aria-hidden", "true");
      cell.prepend(graph);
    }
    return cell;
  }
  function compare(a, b, descending) {
    if (a == null || b == null) return Number(a == null) - Number(b == null);
    const order = number(a) && number(b) ? a - b : String(a).localeCompare(String(b), "en-AU");
    return descending ? -order : order;
  }
  const amount = (price, unit) => number(price)
    ? `${unit ?? "Unit unknown"} ${typeof globalThis.formatExactDecimal === "function" ? globalThis.formatExactDecimal(price) : String(price)}` : "—";

  function observedPrice(ctx, row) {
    const observed = globalThis.PortfolioSimulator?.quote?.(ctx.view, row);
    const quote = element("div", amount(observed?.price, row.assetCurrency));
    if (number(observed?.price) && row.assetCurrency !== ctx.currency) {
      const cross = ctx.rates?.[ctx.currency] / ctx.rates?.[row.assetCurrency];
      const converted = observed.price * cross;
      quote.append(element("span", converted > 0 && converted <= 1e15 && number(cross)
        ? "≈ " + amount(Number(converted.toPrecision(6)), ctx.currency) : "FX unavailable"));
    }
    if (row.assetCurrency === "GBX") quote.append(element("span", "GBX = pence · 100 per GBP"));
    const timing = element("span", observed?.label === "Quote time unknown or partial" || observed?.label?.startsWith("Quote time unknown or partial · ")
      ? "Time unverified" : observed?.label?.split(" · ")[0] ?? "Quote unavailable");
    if (!observed?.mark) timing.className = "pi-caution";
    if (observed?.label) { timing.title = observed.label; timing.setAttribute("aria-label", observed.label); }
    quote.append(timing);
    return quote;
  }

  function holdingMetrics(ctx, row, history, evidence) {
    const detail = element("details", undefined, "pi-context");
    const list = element("dl");
    for (const [label, value] of [
      ["Opening rate", amount(row.averageOpenPrice, row.assetCurrency)],
      ["Margin", ctx.money(row.investedValue)],
      ["Liquidation", ctx.money(row.netValue)],
      ["Net exposure", ctx.money(row.currentExposure)],
      ["History to", history.asOf ?? "—"],
      ["Momentum", percent(history.momentum)],
      ["Volatility", percent(history.volatility)],
      ["Drawdown", percent(history.drawdown)],
    ]) {
      const pair = element("div");
      pair.append(element("dt", label), element("dd", value));
      list.append(pair);
    }
    detail.append(element("summary", "Metrics"), list);
    if (history.provider === "EODHD") detail.append(note("EODHD historical USD sample · gross ex-date reinvestment. Momentum spans 20 sessions. Daily log volatility and current drawdown use the full sample."));
    if (evidence.metric && evidence.summary) detail.append(note(evidence.summary));
    if (evidence.event) detail.append(note(evidence.event));
    return detail;
  }

  function overview(root, ctx, rows, filters) {
    const controls = element("div", undefined, "pi-controls");
    const find = element("input");
    find.type = "search";
    find.autocomplete = "off";
    find.maxLength = 120;
    find.placeholder = "Symbol or name";
    find.value = filters.query ?? "";
    const classes = dropdown(["All classes", ...new Set(rows.map((item) => item.group))]);
    const coverage = dropdown(["All coverage", "Dated research", "Research gaps", "No market value", "Partial holdings", "Price history", "Archive only"]);
    const sorts = {
      "Market value": (item) => item.value, "Symbol": (item) => item.name, "Class": (item) => item.group,
      "P/L": (item) => item.row.unrealizedPnl, "Equity share": (item) => item.allocation,
      "Margin": (item) => item.row.investedValue, "Momentum": (item) => item.history.momentum,
      "Volatility": (item) => item.history.volatility, "Drawdown": (item) => item.history.drawdown,
      "Research date": (item) => item.date,
    };
    const sort = dropdown(Object.keys(sorts)), order = dropdown(["Descending", "Ascending"]);
    for (const [name, control] of Object.entries({ classes, coverage, sort, order })) {
      if ([...control.options].some((option) => option.value === filters[name])) control.value = filters[name];
    }
    const toggle = button("Filters", () => {
      filters.expanded = !filters.expanded;
      updateToggle();
    });
    toggle.className += " pi-filter-toggle";
    const updateToggle = () => {
      toggle.setAttribute("aria-expanded", String(!!filters.expanded));
      toggle.textContent = filters.expanded ? "Hide filters" : classes.selectedIndex || coverage.selectedIndex || sort.selectedIndex || order.selectedIndex ? "Filters •" : "Filters";
    };
    controls.append(label("Search", find), toggle, label("Asset class", classes), label("Coverage", coverage), label("Sort by", sort), label("Order", order));
    const summary = element("div", undefined, "pi-strip");
    const count = note("");
    count.setAttribute("role", "status");
    summary.append(count);
    globalThis.PortfolioResearch?.refreshControl?.(summary, ctx.refresh);
    root.append(controls, summary);
    const body = table(root, "Holdings", [
      "Holding", "Value / equity", "Observed price", "Unrealised P/L", "Research", "Actions",
    ]);
    body.className = "pi-holdings";
    const pages = element("nav", undefined, "pi-pages");
    pages.setAttribute("aria-label", "Portfolio Intelligence pages");
    const move = delta => {
      filters.page += delta;
      render();
      find.focus();
      controls.scrollIntoView({ block: "start" });
    };
    const previous = button("Previous", () => move(-1)), next = button("Next", () => move(1));
    const range = element("span");
    pages.append(previous, range, next);
    root.append(pages);
    const render = () => {
      updateToggle();
      Object.assign(filters, { query: find.value, classes: classes.value, coverage: coverage.value, sort: sort.value, order: order.value });
      const query = find.value.trim().toLowerCase();
      const sortBy = sorts[sort.value] ?? sorts["Market value"];
      const matched = rows.filter((item) =>
        `${item.name} ${item.row.displayName}`.toLowerCase().includes(query) &&
        (!classes.selectedIndex || classes.value === item.group) &&
        [true, !!item.date, !item.date, !number(item.value), item.row.completeness !== "complete", !!item.history.asOf, !!item.archive && !item.evidence.asOf][coverage.selectedIndex]
      ).sort((a, b) => compare(sortBy(a), sortBy(b), order.selectedIndex === 0));
      const linked = matched.filter(item => item.date);
      const fraction = share(sum(linked.map(item => item.value).filter(number)) ?? 0, sum(matched.map(item => item.value).filter(number)));
      count.textContent = matched.length
        ? `${matched.length} of ${counted(rows.length, "holding")} · ${linked.length} with dated research incl. partial tags (${percent(fraction)} of ${matched.length === rows.length ? "" : "filtered "}covered value)`
        : "No holdings match. Clear the search or change filters.";
      const pageSize = 25;
      const last = Math.max(0, Math.ceil(matched.length / pageSize) - 1);
      filters.page = Math.max(0, Math.min(last, filters.page ?? 0));
      previous.disabled = !filters.page;
      next.disabled = filters.page === last;
      range.textContent = `Page ${filters.page + 1} of ${last + 1}`;
      pages.hidden = !last;
      body.replaceChildren();
      for (const { row, name, group, value, allocation, history, evidence, archive } of matched.slice(filters.page * pageSize, (filters.page + 1) * pageSize)) {
        const identity = element("div", undefined, "pi-holding");
        const inspect = button(row.fieldReasons?.symbol ? "Unresolved" : row.symbol, () => {
          selected = row;
          body.querySelector?.(".pi-selected")?.classList.remove("pi-selected");
          tr.classList.add("pi-selected");
          current.inspect?.(row, inspect);
        }, `Inspect ${name}`);
        inspect.setAttribute("aria-haspopup", "dialog");
        const scopeLabel = element("span", `${group} · ${scope(row)}${row.completeness === "partial" ? " · Partial" : ""}`);
        if (row.completeness === "partial") scopeLabel.className = "pi-caution";
        identity.append(inspect, element("span", row.displayName), scopeLabel);
        const weighted = element("div", ctx.money(value));
        weighted.append(bar(allocation));
        const pl = row.unrealizedPnl;
        const change = element("div", ctx.money(pl), number(pl) ? pl < 0 ? "bad-text" : pl > 0 ? "good-text" : "" : "");
        change.append(element("span", percent(row.unrealizedPnlPercent)));
        const status = !evidence.asOf && evidence.summary !== "No matched publication" && evidence.summary;
        const research = element("div", evidence.asOf || (archive && archiveLabel(archive)) || status || "No dated report", "pi-coverage");
        if (status === "Listing conflict" || status === "Confirm identity in Research") research.className += " pi-caution";
        if (evidence.metric) research.append(element("span", evidence.metric));
        else if (evidence.asOf && evidence.summary) research.append(element("span", evidence.summary));
        if (archive && evidence.asOf) research.append(element("span", archiveLabel(archive)));
        if (history.asOf) research.append(element("span", (history.provider === "EODHD" ? "EODHD sample to " : "History to ") + history.asOf));
        const actions = element("div", undefined, "pi-links");
        actions.append(button("Research", () => open("research", row), `Research ${name}`),
          button("Simulate", () => open("simulator", row), `Simulate ${name}`),
          button("History", () => open("history", row), `History ${name}`));
        research.append(holdingMetrics(ctx, row, history, evidence));
        const tr = addRow(body, [identity, weighted, observedPrice(ctx, row), change, research, actions]);
        if (row === selected) tr.className = "pi-selected";
      }
    };
    const filter = () => { filters.page = 0; render(); };
    find.addEventListener("input", filter);
    for (const control of [classes, coverage, sort, order]) control.addEventListener("change", filter);
    render();
    return () => {
      // Preserve search focus and filters when a public read completes.
      rows = records(ctx);
      const previous = classes.value;
      const groups = ["All classes", ...new Set(rows.map(item => item.group))];
      classes.replaceChildren(...groups.map(name => element("option", name)));
      classes.value = groups.includes(previous) ? previous : groups[0];
      render();
    };
  }

  function coverageStats(rows, predicate) {
    // Missing valuations never become zero-valued holdings. Only an empty
    // contribution to a known, positive denominator has a zero share.
    const included = rows.filter(predicate);
    const values = included.map(item => item.value).filter(number);
    const total = sum(rows.map(item => item.value).filter(number));
    return { count: included.length, valued: values.length, share: share(sum(values) ?? 0, total) };
  }

  // Each accepted history has already passed source-specific checks. Do not
  // join across vintages, substitute user assertions, or skip a missing year.
  function annualDepth({ rec, info, archive }, years) {
    return [rec?.local ? null : rec?.history, info?.history, archive?.history].some(history =>
      history?.length >= years && history.slice(-years).every(({ start, end, amounts }, i, periods) => {
        const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
        return days >= 361 && days <= 372 && (!i || Date.parse(start) - Date.parse(periods[i - 1].end) === 86400000) &&
          number(amounts?.revenue) && number(amounts?.net);
      }));
  }

  function priorityCoverage(items) {
    const rows = items.filter(item => number(item.value)).sort((a, b) => b.value - a.value).slice(0, 20);
    const qualifying = rows.filter(item => annualDepth(item, 5) ||
      (item.rec?.asOf && item.rec.thesis && item.rec.risk && item.rec.test && !item.rec.local && !item.rec.secondary));
    const total = sum(rows.map(item => item.value)), covered = sum(qualifying.map(item => item.value)) ?? 0;
    return { rows, qualifying, total, covered, share: share(covered, total) };
  }

  const metricNames = {
    revenue: "Revenue", gross: "Gross profit", operating: "Operating income", net: "Net income", eps: "Diluted EPS",
    cashFlow: "Operating cash flow", capex: "Capital expenditure", free: "Free cash flow", assets: "Assets",
    liabilities: "Liabilities", currentAssets: "Current assets", currentLiabilities: "Current liabilities",
    cash: "Cash", debt: "Debt", equity: "Shareholders’ equity", shares: "Shares", dividends: "Dividends", buybacks: "Buybacks"
  };
  function coveragePanel(root, ctx, state) {
    const heading = element("div", undefined, "pi-strip");
    const providers = element("div", undefined, "pi-providers");
    const filings = globalThis.PortfolioResearch.refreshControl(providers, ctx.refresh);
    const crypto = globalThis.PortfolioHistory.refreshControl(providers, ctx);
    const fx = globalThis.PortfolioHistory.fxControl(providers, ctx);
    const archive = globalThis.PortfolioResearch.archiveControl(providers, ctx.refresh);
    const readers = [filings, crypto.run, fx.run, archive];
    const pending = () => readers.some(control => control.getAttribute("aria-disabled") === "true");
    const refreshAll = button("Refresh public research", () => {
      if (!pending()) for (const control of readers) control.click();
    });
    refreshAll.className += " pi-run";
    heading.append(element("h3", "Research coverage"), refreshAll);
    const summary = note(""), cards = element("div", undefined, "pi-caps"), detail = element("details");
    const groups = element("div", undefined, "pi-grid");
    detail.append(element("summary", "Coverage by market, source, reporting depth and metric"),
      note("Table shares use all covered market value. Categories overlap. Dated research includes issuer-only associations, which cannot establish a security match. Age uses the primary evidence date where available, otherwise the archive fiscal end. Dates use UTC. A retained source may be stale even with a recent evidence date."),
      note("Combined depth requires revenue and net profit observations for each of the latest consecutive fiscal years in one public source. Raw tags can be partial. Scope and revisions can differ. These counts do not establish comparability. The separate annual card also includes local files and excludes the archive. Metrics include secondary facts at the anchor date."),
      note("The largest 20 are valued rows in descending order, with snapshot order breaking ties. Research qualifies with five years of paired observations or a dated primary thesis with a risk and a test. Coin Metrics risk history requires at least 20 linked daily returns. Historical stock samples are counted separately."),
      groups);
    const tokens = button("", () => {
      find.value = "";
      status.value = "Confirm token";
      asset.selectedIndex = 0;
      renderList();
      status.focus();
      controls.scrollIntoView({ block: "start" });
    });
    tokens.className += " pi-token-filter";
    const gaps = button("", () => {
      find.value = "";
      status.value = "Priority gaps";
      asset.selectedIndex = 0;
      renderList();
      status.focus();
      controls.scrollIntoView({ block: "start" });
    });
    gaps.className += " pi-token-filter";
    const priorities = element("div", undefined, "pi-presets");
    priorities.append(gaps, tokens);
    root.append(heading, cards, providers);
    let rows, total;
    globalThis.PortfolioMarket?.mount(root, "coverage", ctx.view, null, {
      update: () => { if (rows) renderList(); },
      filter: value => {
        find.value = "";
        status.value = value;
        asset.selectedIndex = 0;
        renderList();
        status.focus();
        controls.scrollIntoView({ block: "start" });
      }
    });
    root.append(priorities, summary, detail);

    const controls = element("div", undefined, "pi-controls pi-audit-controls");
    const find = element("input");
    Object.assign(find, { type: "search", autocomplete: "off", maxLength: 120, placeholder: "Symbol or name", value: state.query ?? "" });
    const filters = {
      "All holdings": () => true, "Dated research": item => !!item.date, "Missing research": item => !item.date,
      "Needs review": item => item.review || item.archiveReview, "Within one year": item => item.date && !item.review,
      "Identity issue": item => item.issue, "Manual links": item => item.info.manual,
      "Priority gaps": i => i.issue || !i.info.date || i.review || i.info.secondary || i.info.rawTags || i.info.issuerOnly || i.archiveReview,
      "Archive only": i => !!i.archive && !i.info.date,
      "Archive tags": i => !!i.archive, "10+ FY tags": i => i.archive?.history.length >= 10,
      "Issuer financials": i => i.info.provider === "Issuer" || i.info.issuerOnly,
      "Issuer overview": i => i.info.issuerOnly,
      "5+ FY revenue and net": i => annualDepth(i, 5),
      "Archive differences": i => globalThis.PortfolioResearch.archiveDifferences(i.archive, i.rec).length > 0,
      "Largest 20 gaps": i => i.topGap,
      "No risk history": item => !number(item.history.volatility) && !globalThis.PortfolioMarket?.linked(item.row),
      "Historical stock matches": item => Boolean(globalThis.PortfolioMarket?.linked(item.row)),
      "Confirm token": item => item.history.confirmable, "Secondary facts": item => item.info.secondary
    };
    const status = dropdown(Object.keys(filters)), asset = dropdown([]);
    status.value = state.status ?? "All holdings";
    controls.append(label("Search", find), label("Evidence", status), label("Asset class", asset));
    const count = note("");
    count.setAttribute("role", "status");
    const list = element("div", undefined, "pi-audit");
    const body = table(list, "Research by holding", ["Holding", "Covered share", "Evidence", "Annual data", "Risk history", "Explore"]);
    root.append(controls, count, list);
    function renderList() {
      const query = find.value.trim().toLowerCase();
      Object.assign(state, { query: find.value, status: status.value, asset: asset.value });
      const matches = rows.filter(item => filters[status.value](item) && (!asset.selectedIndex || item.group === asset.value) &&
        (item.name + " " + item.row.displayName).toLowerCase().includes(query));
      count.textContent = matches.length + " of " + counted(rows.length, "holding") + " · largest covered values first. Filters affect this list only.";
      const active = body.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
      body.replaceChildren();
      for (const { row, evidence, name, info, review, history, value, group, archive, archiveReview } of matches) {
        const identity = element("div", name);
        identity.append(element("span", group + " · " + (row.exchangeName ?? "Venue unknown")));
        const source = element("div", info.date ? info.provider + " · " + info.date :
          archive ? archiveLabel(archive) : evidence.summary || "No dated report");
        const reason = globalThis.PortfolioResearch.conflictReason(row);
        if (reason) source.append(element("span", reason, "pi-caution"));
        if (info.date) source.append(element("span", (info.manual ? "Confirmed manually" : "Automatic") +
          (info.issuerOnly ? " · issuer only" : "") +
          (info.retained ? " · Retained" : "") + (review ? " · Needs review" : "")));
        if (review) source.className = "pi-caution";
        const years = element("div", info.secondary ? "Partial" : info.years ? info.years + " FY" : "—");
        if (info.metrics.length) years.append(element("span", counted(info.metrics.length, info.rawTags ? "raw tag" : "metric")));
        if (archive) years.append(element("span", archive.history.length + " FY · archive tags" +
          (archive.issuerOnly ? " · issuer only" : "") + (archive.retained ? " · retained" : "") +
          (info.date ? " · " + archive.period : "") + (archiveReview ? " · needs review" : ""), archiveReview ? "pi-caution" : ""));
        if (info.performanceYears) years.append(element("span", info.performanceYears + "y issuer return"));
        const stock = globalThis.PortfolioMarket?.linked(row);
        const prices = element("div", stock ? "EODHD · " + stock.rows.at(-1).date : history.asOf ? history.provider + " · " + history.asOf : history.confirmable ? "Confirm token in History" : "No linked series");
        if (stock) prices.append(element("span", "Historical sample · " + counted(stock.rows.length, "session")));
        else if (history.asOf) prices.append(element("span", counted(history.count, "return") + " · " + counted(history.gaps, "gap")));
        const actions = element("div", undefined, "pi-links");
        actions.append(button("Research", () => open("research", row), "Research " + name),
          button("History", () => open("history", row), "History " + name));
        addRow(body, [identity, percent(share(value, total)), source, years, prices, actions]);
      }
      if (active) ([...body.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === active) ?? find).focus({ preventScroll: true });
    }
    const dated = item => !!item.date;
    const financials = item => item.group === "Equity" && item.info.years > 0 && item.info.metrics.includes("revenue") && item.info.metrics.includes("net");
    const prices = item => item.history.provider === "Coin Metrics" && number(item.history.volatility);
    const funds = item => !!item.evidence.constituents?.length;
    const updateButtons = () => {
      crypto.update();
      fx.update();
      const busy = pending();
      refreshAll.setAttribute("aria-disabled", String(busy));
      refreshAll.textContent = busy ? "Refreshing…" : "Refresh public research";
    };
    for (const control of readers) control.addEventListener("click", updateButtons);
    const refresh = () => {
      updateButtons();
      const cutoff = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
      // Market reads and clears refresh only the list. Resolve stock links there
      // so the cached fallback never retains a withdrawn edition.
      rows = records(ctx, { includeStocks: false }).map(item => {
        const info = globalThis.PortfolioResearch.coverage(item.row);
        const archiveReview = !!item.archive && (item.archive.retained || item.archive.period < cutoff);
        const rec = globalThis.PortfolioResearch.resolve(item.row);
        const aud = rec?.performance && globalThis.PortfolioHistory.audPerformance(rec.performance);
        return { ...item, info, aud, rec, archiveReview, review: info.date ? info.retained || info.date < cutoff : archiveReview,
          issue: ["Listing conflict", "Identity unavailable", "Confirm identity in Research"].includes(item.evidence.summary) };
      }).sort((a, b) => compare(a.value, b.value, true));
      const values = rows.map(item => item.value).filter(number);
      total = sum(values);
      const top = priorityCoverage(rows);
      for (const item of top.rows) item.topGap = !top.qualifying.includes(item);
      const etfs = rows.filter(item => item.group === "ETF");
      const fundCoverage = coverageStats(etfs, funds);
      const eligible = rows.filter(i => i.history.confirmable).length;
      const priority = coverageStats(rows, filters["Priority gaps"]);
      gaps.textContent = counted(priority.count, "priority gap") + " · " + percent(priority.share) + " of covered value";
      gaps.title = "Missing, partial, conflicting, older or retained reports. Largest covered value first.";
      tokens.hidden = !eligible;
      tokens.textContent = "Review " + counted(eligible, "token match", "es") + " · " + rows.filter(prices).length + " linked for risk";
      summary.textContent = ctx.money(total) + " covered long value · " + values.length + "/" + counted(rows.length, "valued row") +
        " · " + (ctx.view.omittedRowCount ?? "unknown number") + " omitted from snapshot" +
        ". Missing values count as rows only. Public refresh sends no holdings. A cold annual archive download is about 59 MB.";
      cards.replaceChildren();
      for (const [name, predicate] of [["Dated incl. partial tags", dated], ["Annual revenue + net · excl. archive", financials],
        ["Coin Metrics · risk history", prices], ["ETF constituents · partial", funds]]) {
        const result = coverageStats(rows, predicate);
        const card = element("div");
        card.append(element("span", name), element("strong", percent(result.share)));
        if (predicate === funds) card.append(element("span", "of covered value · " + percent(fundCoverage.share) + " of ETF value"));
        card.append(element("span", counted(result.count, "row") + " · " + result.valued + " valued"));
        cards.append(card);
      }
      groups.replaceChildren();
      if (top.rows.length) groups.append(note("Largest " + top.rows.length + " · " + top.qualifying.length +
        " qualify · " + ctx.money(top.covered) + " of " + ctx.money(top.total) + " · " + percent(top.share) + " of this group."));
      if (etfs.length) groups.append(note("Partial constituents · " + fundCoverage.count + "/" + etfs.length +
        " ETFs · " + percent(fundCoverage.share) + " of covered ETF value. Unknown weights remain undisclosed."));
      const group = (title, entries) => {
        const card = element("section", undefined, "pi-card");
        card.append(element("h4", title));
        const grid = table(card, title, ["Group", "Rows", "Valued", "Share"]);
        for (const [key, predicate] of entries) {
          const stats = coverageStats(rows, predicate);
          addRow(grid, [key, String(stats.count), String(stats.valued), percent(stats.share)]);
        }
        groups.append(card);
      };
      for (const [title, key] of [["Dated by class", item => item.group], ["Dated by exchange", item => item.row.exchangeName || unknown],
        ["Dated by domicile / target", item => item.geography], ["Research source", item => item.info.provider || (item.archive ? "Archive only" : "No dated research")]]) {
        group(title, [...new Set(rows.map(key))].map(name => [name, item => key(item) === name && (title === "Research source" || dated(item))]));
      }
      group("Evidence age and identity", [["Automatic report match", i => i.info.date && !i.info.manual], ["Confirmed manually", i => dated(i) && i.info.manual],
        ["Within 365 days, no retention", i => dated(i) && !i.review], ["Older or retained", i => i.review], ["Identity issue", i => i.issue], ["Missing report", i => !dated(i)]]);
      group("Annual periods and history", [["One or more FY", i => i.info.years >= 1], ["At least five FY", i => i.info.years >= 5],
        ["At least ten FY", i => i.info.years >= 10], ["Issuer total return · ≥5 years", i => i.info.performanceYears >= 5],
        ["ETF NAV · 5y AUD", i => i.rec?.assetClass === "ETF" && number(globalThis.PortfolioHistory.fundPerformance?.(i.rec, 5)?.change?.aud)],
        ["Coin Metrics · ≥20 returns", prices], ["Awaiting native token check", i => i.history.confirmable],
        ["Local assertion · ≥20 returns", i => i.history.provider === "Local assertion" && number(i.history.volatility)]]);
      group("Combined public evidence", [
        ...[5, 10, 20].map(years => [years + " FY revenue + net", i => annualDepth(i, years)]),
        ["Issuer overviews", filters["Issuer overview"]],
        ["Archive issuer only", i => i.archive?.issuerOnly],
        ["Resolved listing report", i => i.rec?.exchange && !i.rec.local && ["Equity", "ETF"].includes(i.rec.assetClass)],
        ["5 FY exact pair checks", i => globalThis.PortfolioResearch.exactAnnualPairs(i.archive, i.rec)],
        ["Archive differences", filters["Archive differences"]],
        ["Largest 20 · qualify", i => top.qualifying.includes(i)], ["Largest 20 · gaps", filters["Largest 20 gaps"]]
      ]);
      group("Annual archive · separate raw tags", [
        ["Annual tags · all", i => !!i.archive],
        ["Foreign forms · 20-F / 40-F", i => ["20-F", "40-F"].includes(i.archive?.form)],
        ["IFRS", i => i.archive?.taxonomy === "ifrs-full"],
        ["Older or retained archive", i => i.archiveReview],
        ["Issuer only · no listing match", i => i.archive?.issuerOnly],
        ["Matched listing", i => i.archive && !i.archive.issuerOnly],
        ["Archive only", filters["Archive only"]],
        ["At least five FY", i => i.archive?.history.length >= 5],
        ["Five FY revenue + net tags", i => i.archive?.history.length >= 5 &&
          i.archive.history.slice(-5).every(r => number(r.amounts.revenue) && number(r.amounts.net))],
        ["At least ten FY", filters["10+ FY tags"]], ["Retained tags", i => i.archive?.retained],
        ["Overlaps issuer report", i => i.archive && i.info.provider === "Issuer"],
        ["Overlaps overview", i => i.archive && i.info.issuerOnly],
        ["Overlaps secondary", i => i.archive && i.info.secondary]
      ]);
      group("Issuer evidence · historical", [
        ["Business and thesis", i => i.rec?.assetClass === "Equity" && !!i.rec?.thesis],
        ["Five FY revenue + net", i => i.info.provider === "Issuer" && i.rec.history?.length >= 5 &&
          i.rec.history.slice(-5).every(r => number(r.amounts.revenue) && number(r.amounts.net))],
        ["Fiscal closes and P/E", i => !!i.rec?.valuation],
        ["AUD issuer return", i => !!i.aud]
      ]);
      group("Annual revenue + net · excl. archive", [["Issuer totals", i => financials(i) && i.info.provider === "Issuer"],
        ["Issuer overviews", i => financials(i) && i.info.issuerOnly],
        ["Raw tags · may be partial", i => financials(i) && i.info.rawTags]]);
      group("Secondary source", [["Secondary facts", i => i.info.secondary],
        ["Secondary revenue + net", i => i.info.secondary && i.info.metrics.includes("revenue") && i.info.metrics.includes("net")]]);
      group("Latest metrics including secondary", Object.entries(metricNames).map(([key, name]) => [name, i => i.info.metrics.includes(key)]));
      const classes = ["All classes", ...new Set(rows.map(item => item.group))];
      asset.replaceChildren(...classes.map(name => element("option", name)));
      asset.value = classes.includes(state.asset) ? state.asset : classes[0];
      renderList();
    };
    find.addEventListener("input", renderList);
    status.addEventListener("change", renderList);
    asset.addEventListener("change", renderList);
    refresh();
    return refresh;
  }

  function concentration(rows) {
    const groups = breakdown(rows, "symbol").filter(item => number(item.value));
    const total = sum(groups.map(item => item.value));
    if (!number(total) || total <= 0) return null;
    const index = sum(groups.map(item => (item.value / total) ** 2));
    const top = n => share(sum(groups.slice(0, n).map(item => item.value)), total);
    return { top5: top(5), top10: top(10), index, count: groups.length };
  }

  function stressPanel(root, ctx, groups, prior) {
    const card = element("section", undefined, "pi-card");
    card.append(element("h3", "Combined decline by asset class"), note("Set a price decline for each group. Presets change all groups. FX and cash stay fixed. Only covered market values are shocked."));
    const presets = element("div", undefined, "pi-presets");
    card.append(presets);
    const body = table(card, "Illustrative class declines", ["Class", "Covered value", "Decline %", "Loss"]);
    const fields = new Map(), results = new Map();
    const total = note("");
    total.setAttribute("role", "status");
    card.append(total);
    const update = () => {
      const shocks = new Map([...fields].map(([name, field]) => [name, field.valueAsNumber]));
      const result = stress(groups, shocks);
      for (const cell of results.values()) cell.textContent = "—";
      if (!result) {
        total.textContent = "Enter a decline from 0 to 100 for every group.";
        return;
      }
      for (const { name, loss } of result.effects) results.get(name).textContent = ctx.money(loss);
      total.textContent = number(result.loss) ?
        `Illustrative loss ${ctx.money(result.loss)} · ${percent(share(result.loss, ctx.equity))} of equity · equity after covered shock ${ctx.money(ctx.equity === null ? null : ctx.equity - result.loss)}`
        : "No compatible market values for this illustration.";
    };
    for (const { name, value } of groups) {
      const field = element("input"), result = element("output");
      Object.assign(field, { type: "number", min: "0", max: "100", step: "any", value: prior?.get(name)?.value ?? "20", autocomplete: "off" });
      field.setAttribute("aria-label", `${name} decline %`);
      fields.set(name, field);
      results.set(name, result);
      field.addEventListener("input", update);
      addRow(body, [name, ctx.money(value), field, result]);
    }
    for (const amount of [0, 10, 20, 30, 50, 75, 80, 100]) {
      presets.append(button(`${amount}%`, () => {
        for (const field of fields.values()) field.value = String(amount);
        update();
      }, `Set all declines to ${amount}%`));
    }
    update();
    root.append(card);
    return fields;
  }

  function holdingsPanel(root, ctx, rows) {
    const { direct, dates, overlaps } = lookThrough(rows);
    const section = element("section", undefined, "pi-card");
    section.append(element("h3", "Company exposure through funds"),
      note("Estimates use confirmed research matches and reported weights × covered fund value. Disclosures can be partial. Different dates stay separate. Missing direct or indirect values remain unknown."));
    if (!dates.size) section.append(note("No confirmed, dated ETF constituents. Open Research to check listing identity and source coverage."));
    for (const [date, { funds, indirect }] of dates) {
      section.append(element("h4", `Reported holdings · ${date}`));
      for (const fund of funds) {
        section.append(note(`${fund.name} · ${percent(100 * fund.coverage)} of fund disclosed here · ${fund.values.filter(number).length}/${counted(fund.values.length, "valued row")}`));
      }
      if (!indirect.size) {
        section.append(note("Market value unavailable for these funds."));
        continue;
      }
      const body = table(section, `Estimated exposure from ${date} holdings`, ["Company", "Equities held", "Via funds", "Known sum", "Equity share"]);
      for (const [issuer, amount] of indirect) {
        const held = direct.get(issuer);
        const combined = number(held) ? amount + held : amount;
        addRow(body, [issuer, ctx.money(held), ctx.money(amount), ctx.money(combined), bar(share(combined, ctx.equity))]);
      }
    }
    section.append(element("h4", "Reported fund overlap"));
    if (overlaps.length) {
      section.append(note("Sum of the smaller weight for each shared company. This lower bound ignores missing constituents."));
      const body = table(section, "Fund overlap", ["Funds", "Disclosure date", "Shared weight"]);
      for (const { pair, date, shared } of overlaps) addRow(body, [pair, date, bar(shared * 100)]);
    } else {
      section.append(note("Two confirmed funds with disclosures on the same date are required."));
    }
    root.append(section);
  }

  // Daily simple returns are additive across fixed weights. Keep the rest
  // of covered long value in the denominator, without modelling its returns.
  const utcDay = 86400000;
  function tokenRisk(rows, now = Date.now()) {
    const count = 90, today = Math.floor(now / utcDay) * utcDay;
    const dates = Array.from({ length: count + 1 }, (_, i) =>
      new Date(today - (count + 1 - i) * utcDay).toISOString().slice(0, 10));
    const values = rows.map(row => row.value).filter(value => value !== null);
    const total = sum(values);
    if (!number(total) || total <= 0 || !values.every(v => v > 0)) return null;
    const inputs = new Map();
    let included = 0, receivedAt;
    for (const { symbol, value, series } of rows) {
      if (!series || value === null) continue;
      if (!symbol || symbol !== series.symbol || series.source || series.exchange !== "Coin Metrics" ||
          series.basis !== "PriceUSD" || series.calendar !== "Every UTC day" || series.currency !== "USD" ||
          series.asOf !== dates.at(-1) || !(Date.parse(series.receivedAt) >= today && Date.parse(series.receivedAt) <= now) ||
          (receivedAt && series.receivedAt !== receivedAt) || !Array.isArray(series.dates) ||
          !Array.isArray(series.prices) || series.dates.length !== series.prices.length ||
          !dates.every((date, i) => series.dates.at(i - count - 1) === date)) return null;
      receivedAt = series.receivedAt;
      included++;
      const position = inputs.get(symbol);
      if (position) {
        if (series !== position.series) return null;
        position.value += value;
      } else inputs.set(symbol, { symbol, value, series });
    }
    return componentRisk(inputs, total, dates, included, receivedAt);
  }

  // Callers independently validate a complete shared session vector, same
  // currency, compatible return convention and one common denominator.
  function componentRisk(inputs, total, dates, included, receivedAt) {
    const count = dates.length - 1;
    if (inputs.size < 2 || count < 90 || !number(total) || total <= 0) return null;
    const assets = [];
    for (const { symbol, value, series } of inputs.values()) {
      if (!number(value) || value <= 0 || value > total) return null;
      const prices = series.prices.slice(-count - 1);
      if (prices.length !== count + 1 || !prices.every(v => number(v) && v > 0)) return null;
      const returns = prices.slice(1).map((v, i) => 10000 * (v / prices[i] - 1));
      if (!number(sum(returns))) return null;
      const mean = sum(returns) / count;
      const centred = returns.map(n => n - mean);
      const deviation = Math.sqrt(centred.reduce((s, n) => s + n * n, 0) / (count - 1));
      if (!(deviation > 1e-9) || !number(deviation)) return null;
      assets.push({ symbol, value, weight: value / total, centred, deviation });
    }
    const changes = dates.slice(1).map((_, i) => sum(assets.map(asset => asset.centred[i] * asset.weight)));
    if (!changes.every(number)) return null;
    const sigma = Math.sqrt(changes.reduce((s, n) => s + n * n, 0) / (count - 1));
    if (!(sigma > 1e-9) || !number(sigma)) return null;
    const components = assets.map(({ centred, ...asset }) => {
      const covariance = changes.reduce((s, n, i) => s + n * centred[i], 0) / (count - 1);
      const marginal = covariance / sigma;
      return { ...asset, covariance, marginal, contribution: asset.weight * marginal };
    });
    const standalone = sum(assets.map(asset => asset.weight * asset.deviation));
    const combined = sum(components.map(asset => asset.contribution));
    if (!number(combined) || !number(standalone) || Math.abs(combined - sigma) > 1e-9 * sigma) return null;
    return { components, sigma, standalone, benefit: Math.max(0, standalone - sigma),
      covered: sum(assets.map(asset => asset.value)), total, included, count, from: dates[0], to: dates.at(-1), receivedAt };
  }

  function tokenDisclosure(root, ctx) {
    const box = element("details", undefined, "pi-card"), panel = element("div");
    const summary = element("summary");
    box.append(summary, panel);
    box.hidden = true;
    root.append(box);
    return rows => {
      const { view, money } = ctx;
      const status = current.state;
      const inputs = rows.map(item => ({ symbol: item.symbol, value: item.value,
        series: item.history.provider === "Coin Metrics" && globalThis.PortfolioHistory.nativeToken(item.row)
          ? globalThis.PortfolioHistory.comparison(item.row) : null }));
      const result = ["current", "partial", "expired"].includes(status) && view.accountCurrency === "USD" &&
        view.currency === "USD" && tokenRisk(inputs);
      const focused = panel.contains(document.activeElement);
      const wasOpen = panel.querySelector(".token-exclusions")?.open;
      const eventOpen = panel.querySelector(".token-events")?.open;
      const onDetails = focused && document.activeElement.tagName === "SUMMARY";
      const onEvent = focused && document.activeElement.closest(".token-events");
      box.hidden = !result;
      panel.replaceChildren();
      if (!result) {
        summary.textContent = "";
        box.open = false;
        return;
      }
      const { components, covered, included, total, from, to, count, receivedAt, sigma, standalone, benefit } = result;
      const bp = value => value.toLocaleString("en-AU", { maximumFractionDigits: 4 });
      summary.textContent = "Hypothetical daily risk · linked crypto only · " + percent(share(covered, total)) + " of covered value";
      panel.append(note("Snapshot weights · " + status + " · fetched " + view.cache.cachedAt +
        ". Fixed for each historical day. Excluded assets and their correlations are unknown. This cannot measure whole-portfolio risk or realised returns."),
        note(included + "/" + counted(rows.length, "row") + " linked · " + money(covered) + " of " + money(total) +
          " covered long value. Excluded " + counted(rows.length - included, "row") + " · " + money(total - covered) +
          " known value. Unvalued and omitted holdings are outside this denominator."),
        note("Coin Metrics PriceUSD · " + from + " to " + to + " · " + count + " consecutive UTC daily returns · retrieved " +
          receivedAt.slice(0, 10) + ". USD risk only. Display currency affects amounts only."),
        element("strong", "Linked component · " + bp(sigma) + " bp daily volatility"),
        note("Weighted standalone sum " + bp(standalone) + " bp · diversification reduction " + bp(benefit) + " bp."));
      const body = table(panel, "Linked crypto risk contributions", ["Token", "Covered weight", "Daily vol · bp", "Covariance · bp²", "Marginal · bp", "Contribution · bp", "Share of linked risk"]);
      for (const asset of components) addRow(body, [asset.symbol, bp(asset.weight * 100) + "%", bp(asset.deviation),
        bp(asset.covariance), bp(asset.marginal), bp(asset.contribution), percent(100 * asset.contribution / sigma)]);
      if (globalThis.PortfolioQuant) {
        panel.append(note("Annualised linked component " + bp(sigma * Math.sqrt(365)) + " bp · √365 scaling. Contribution shares use linked volatility only."));
        const events = element("details", undefined, "token-events");
        events.open = Boolean(eventOpen);
        events.append(element("summary", "Historical stress · confirmed crypto only"),
          note("Hypothetical buy and hold from the start of each event. Weights use today’s snapshot and the same covered long denominator. Figures are percentage points of that original value, not portfolio losses. No rebalancing, fees, tax or FX. Current survivors only. No 2008 history."));
        for (const [name, start, end] of globalThis.PortfolioQuant.events) {
          const event = globalThis.PortfolioQuant.eventImpact(inputs, total, start, end);
          events.append(element("h4", name + " · " + start + " to " + end));
          if (!event) {
            events.append(note("Requires uninterrupted Coin Metrics PriceUSD for every linked asset."));
            continue;
          }
          events.append(note(event.days + " daily USD returns · " + included + " linked, " + (rows.length - included) +
            " excluded · " + money(covered) + " of " + money(total) + " (" + percent(share(covered, total)) + ")."),
            note("Lowest change from start " + bp(event.trough * 100) + " pp on " + event.date + " · ending change " +
              bp(event.endImpact * 100) + " pp. Contributions at low · " + event.contributions.map(([symbol, value]) =>
                symbol + " " + bp(value * 100) + " pp").join(" · ")));
        }
        panel.append(events);
      }
      if (rows.length > included) {
        const excluded = element("details", undefined, "token-exclusions");
        excluded.open = Boolean(wasOpen);
        excluded.append(element("summary", "Excluded holdings"));
        for (const [reason, select] of [
          ["No covered value", item => item.value === null],
          ["No confirmed Coin Metrics series", item => item.value !== null && !item.series]
        ]) {
          const names = rows.filter((_, i) => select(inputs[i])).map(item => item.name);
          if (names.length) excluded.append(note(reason + " · " + names.join(", ")));
        }
        panel.append(excluded);
      }
      if (focused) panel.querySelector(onEvent ? ".token-events summary" : onDetails ? ".token-exclusions summary" : ".pi-scroll")?.focus({ preventScroll: true });
      panel.append(note("1 bp = 0.01%. Weights divide by all covered long value, with no rescaling. Simple daily price returns use a common sample (n − 1). Covariance is with the weighted linked change. Divide by its volatility for the marginal effect per unit weight. Multiplying by weight gives the signed contribution. Contributions sum to the linked volatility before rounding. History uses log returns separately."));
    };
  }

  function risk(root, ctx, rows, prior) {
    const grid = element("div", undefined, "pi-grid");
    root.append(element("h3", "Whole portfolio · concentration and exposure"));
    const classes = breakdown(rows, "group");
    const scopeTotals = breakdown(rows, "symbol");
    const valued = rows.filter(item => number(item.value));
    const unresolved = valued.filter(item => !listingKey(item));
    const exposures = rows.map(({ row }) => row.currentExposure).filter(number);
    const { view, money } = ctx;
    root.append(note(`Available cash ${money(view.availableCash)} · used margin ${money(view.usedMargin)} · signed net exposure ${money(sum(exposures))} across ${exposures.length}/${counted(rows.length, "row")}. Offsetting positions can hide gross exposure.`));
    root.append(note(`Rankings use ${money(sum(valued.map(item => item.value)))} of covered long value. ${counted(rows.length - valued.length, "unvalued row")} and ${counted(view.omittedRowCount ?? "an unknown number of", "omitted snapshot row")} are excluded. Their value is unknown.`));
    root.append(note(`Direct and copy rows combine only for matching symbol, name, class, venue and currency. ${counted(unresolved.length, "valued row")} with unresolved or conflicting identity (${money(sum(unresolved.map(item => item.value)) ?? 0)}) ${unresolved.length === 1 ? "stays" : "stay"} separate. Concentration may be understated.`));
    const metrics = concentration(rows);
    if (metrics) {
      const cards = element("div", undefined, "pi-caps");
      for (const [name, value] of [["Top 5 · covered value", percent(metrics.top5)], ["Top 10 · covered value", percent(metrics.top10)],
        ["Concentration (HHI)", metrics.index.toFixed(4)], ["Effective positions", (1 / metrics.index).toFixed(1)]]) {
        const item = element("div");
        item.append(element("span", name), element("strong", value));
        cards.append(item);
      }
      root.append(cards, note("Based on " + counted(metrics.count, "covered group") + " only. HHI sums squared shares of covered long value. Its reciprocal is the equivalent number of equally weighted positions. No look-through or correlation adjustment."));
    }
    const refreshMarkets = globalThis.PortfolioMarket?.risk(root, ctx, componentRisk);
    refreshMarkets?.(current.state);
    const refreshTokens = tokenDisclosure(root, ctx);
    refreshTokens(rows);
    root.append(grid);
    const dimensions = [
      ["Instruments", scopeTotals],
      ["Asset class", classes],
      ["Asset denomination", breakdown(rows, "denomination")],
      ["Issuer sector", breakdown(rows, "sector")],
      ["Issuer domicile / target market", breakdown(rows, "geography")],
      ["eToro industry", breakdown(rows, "industry")],
    ];
    for (const [dimension, groups] of dimensions) {
      const card = element("section", undefined, "pi-card");
      card.append(element("h3", dimension));
      const append = (parent, subset) => {
        const body = table(parent, `Allocation by ${dimension}`, ["Group", "Value", "Equity share"]);
        for (const { name, known, count, value } of subset) {
          const identity = element("div", name);
          identity.append(element("span", `${known}/${count} valued`));
          addRow(body, [identity, money(value), bar(share(value, ctx.equity))]);
        }
      };
      append(card, groups.slice(0, 5));
      if (groups.length > 5) {
        const more = element("details");
        more.append(element("summary", `Show remaining ${counted(groups.length - 5, "group")}`));
        append(more, groups.slice(5));
        card.append(more);
      }
      grid.append(card);
    }
    root.append(note("Each table groups the same holdings. Denomination is the provider asset currency. It does not measure revenue or hedged FX exposure. Issuer and fund classifications come from Research. Sector and geography exclude undisclosed look-through."));
    const fields = stressPanel(root, ctx, classes, prior);
    holdingsPanel(root, ctx, rows);
    let day = Math.floor(Date.now() / utcDay);
    return reason => {
      const next = Math.floor(Date.now() / utcDay);
      if (reason === "clock" && day === next) return;
      day = next;
      const latest = records(ctx);
      refreshMarkets?.(current.state);
      refreshTokens(latest);
      // An annual release can revoke a previously confirmed issuer or venue.
      // Keep stress assumptions and focus by class, even when the groups change.
      if (latest.every((item, i) => JSON.stringify(item.evidence) === JSON.stringify(rows[i].evidence))) return;
      const active = [...fields].find(([, input]) => input === document.activeElement)?.[0];
      root.replaceChildren(root.children[0]);
      refreshEvidence = risk(root, ctx, latest, fields);
      if (active) [...root.querySelectorAll("input")].find(input => input.getAttribute("aria-label") === active + " decline %")?.focus({ preventScroll: true });
    };
  }

  function refreshResearch() {
    const root = content();
    const attachment = root.querySelector?.('input[type="file"]')?.closest("details");
    const focused = document.activeElement;
    // Rebuild against current evidence, including FX. Keep only UI choices
    // from each section. The same issuer can be open in both public and held views.
    const scopes = [":scope > article", ".research-library", ".research-library-archive"];
    const summaryKey = el => el.textContent.includes("Issuer return in AUD") ? "Issuer return in AUD" : el.textContent;
    const sections = scopes.map(selector => {
      const old = root.querySelector(selector);
      if (!old) return null;
      const expanded = new Set([...old.querySelectorAll("details[open] > summary")].map(summaryKey));
      const search = old.querySelector('input[type="search"]');
      const selection = old.querySelector("select:not(.pi-fund-period)");
      const fund = old.querySelector(".pi-fund-period");
      const caret = search && [search.selectionStart, search.selectionEnd, search.selectionDirection];
      return { old, selector, expanded, search, selection, fund, caret };
    });
    render();
    let restore;
    for (const state of sections) {
      if (!state) continue;
      const { old, selector, expanded, search, selection } = state;
      const section = root.querySelector(selector);
      if (!section) continue;
      if (old.tagName === "DETAILS") section.open = old.open;
      const input = section.querySelector('input[type="search"]');
      if (search && input) {
        input.value = search.value;
        input.dispatchEvent(new Event("input"));
        input.setSelectionRange(...state.caret);
      }
      const select = section.querySelector("select:not(.pi-fund-period)");
      if (selection?.selectedIndex > 0 && select && [...select.options].some(o => o.value === selection.value)) {
        select.value = selection.value;
        select.dispatchEvent(new Event("change"));
      }
      const fund = section.querySelector(".pi-fund-period");
      if (state.fund && fund && [...fund.options].some(o => o.value === state.fund.value)) {
        fund.value = state.fund.value;
        fund.dispatchEvent(new Event("change"));
      }
      for (const summary of section.querySelectorAll("details > summary")) {
        if (expanded.has(summaryKey(summary))) summary.parentElement.open = true;
      }
      if (!old.contains(focused)) continue;
      if (focused === search) restore = input;
      else if (focused === selection) restore = select;
      else if (focused === state.fund) restore = fund;
      else if (focused.matches("button, summary, a, [role=region]")) {
        const key = el => el.getAttribute("aria-label") || el.getAttribute("href") || summaryKey(el);
        restore = [...section.querySelectorAll(focused.tagName)].find(el => key(el) === key(focused));
        if (restore) restore.scrollLeft = focused.scrollLeft;
      }
    }
    // Keep in-progress user-selected files only if the current listing is still eligible.
    if (attachment?.open) {
      const replacement = root.querySelector('input[type="file"]')?.closest("details");
      if (replacement) replacement.replaceWith(attachment);
      else root.prepend(note("US filings updated. Review the listing before attaching local facts."));
    }
    if (focused?.isConnected && root.contains(focused)) restore = focused;
    restore?.focus({ preventScroll: true });
  }

  let refreshEvidence = null;
  let current = null, selected = null, page = "overview", filters = {}, ready = false;
  const get = (id) => document.getElementById(id);
  const buttons = () => document.querySelectorAll("[data-pi-page]");
  const holding = () => get("intelligence-holding");
  const content = () => get("intelligence-content");
  function reset() {
    globalThis.PortfolioMarket?.detach();
    globalThis.PortfolioResearch?.reset();
    globalThis.PortfolioHistory?.reset();
    current = null;
    refreshEvidence = null;
    selected = null;
    page = "overview";
    filters = {};
    ready = false;
    content().replaceChildren();
    holding().replaceChildren();
    holding().disabled = true;
    get("intelligence-source").textContent = "Waiting for the selected profile.";
    for (const control of buttons()) control.setAttribute("aria-pressed", String(control.dataset.piPage === page));
  }

  function availableWithoutHolding(target) {
    return ["history", "research", "compare"].includes(target) || (target === "simulator" && Boolean(globalThis.PortfolioSimulator));
  }

  function open(target, row = selected) {
    if (!current) return;
    const publicPage = availableWithoutHolding(target) && !current.view?.instruments.length && !row;
    if (!publicPage && !current.view?.instruments.includes(row)) return;
    selected = row;
    page = target;
    render();
    const active = [...buttons()].find((button) => button.dataset.piPage === page);
    active?.focus();
    get("portfolio-intelligence")?.scrollIntoView?.({ block: "start" });
    if (page === "overview") {
      const target = content().querySelector?.(".pi-selected button");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    }
  }

  function context() {
    const { view, preferred, fx } = current;
    const origin = page, selection = selected;
    const isStale = () => current?.view !== view || current.fx !== fx || current.preferred !== preferred ||
      !["current", "partial"].includes(current.state) || Date.now() >= Date.parse(view.cache.expiresAt);
    return {
      view, row: selected, stale: isStale(), isStale,
      ...display(view, preferred, fx),
      equity: globalThis.PortfolioSimulator?.equity(view) ?? null,
      describe: (row) => globalThis.PortfolioResearch?.describe(row) ?? { assetClass: row.assetClass },
      refresh: (reason) => {
        if (current?.view !== view) return;
        if (reason === "fx" || reason === "filings") globalThis.PortfolioMarket?.refresh();
        // Filings may change matches on any visible page. Never reset scenario inputs.
        if (page === "compare" || (page === "risk" && reason === "history") || reason === "filings" || page === "overview" || page === "coverage") refreshEvidence?.();
        else if (reason === "fx") {
          if (page === "history") refreshEvidence?.("history");
          else if (page === "research") refreshEvidence?.();
        }
        else if (reason === "history" && page === "history") refreshEvidence?.("history");
        else if (page === origin && (origin === "history" || selected === selection)) render();
      },
    };
  }

  function render() {
    // A failed optional analysis must never turn a successful portfolio read into a failed refresh.
    try { renderPage(); }
    catch {
      content().replaceChildren(note("This view could not be displayed. Select a view to retry."));
    }
  }

  function renderPage() {
    const root = content();
    const { view } = current;
    globalThis.PortfolioMarket?.detach(() => {
      if (["history", "compare", "overview"].includes(page)) refreshEvidence?.("market");
    });
    ready = true;
    refreshEvidence = null;
    root.replaceChildren();
    for (const control of buttons()) {
      control.disabled = !view?.instruments.length && !availableWithoutHolding(control.dataset.piPage);
      control.setAttribute("aria-pressed", String(control.dataset.piPage === page));
    }
    get("intelligence-picker").hidden = !selected || ["overview", "coverage", "risk", "compare"].includes(page);
    if (page === "compare") {
      globalThis.PortfolioMarket?.mount(root, "compare", view);
      refreshEvidence = globalThis.PortfolioCompare.render(root, view?.instruments ?? [], selected, filters.comparison ??= {}, open);
      return;
    }
    if (!selected) {
      if (page === "simulator" && globalThis.PortfolioSimulator) {
        globalThis.PortfolioSimulator.render(root, { view: null, row: null });
      } else if (page === "research" && globalThis.PortfolioResearch?.library) {
        refreshEvidence = refreshResearch;
        globalThis.PortfolioResearch.library(root, () => {
          if (current?.view === view && page === "research") refreshEvidence?.();
        });
      } else if (page === "history" && globalThis.PortfolioHistory) {
        const snapshot = current;
        refreshEvidence = globalThis.PortfolioHistory.render(root, {
          view, row: null,
          describe: (row) => globalThis.PortfolioResearch?.describe(row) ?? {},
          refresh: reason => {
            if (current?.view !== snapshot.view) return;
            if (reason === "fx") globalThis.PortfolioMarket?.refresh();
            if (page === "history") refreshEvidence?.(reason);
            else if (reason === "fx" && ["compare", "research"].includes(page)) refreshEvidence?.();
          },
        });
      } else {
        root.append(note((view ? "No holdings returned for this profile." : "Holdings require a validated portfolio. Check the connection status above.") + " Explore public Research and History or model contributions in Simulator without an account."));
      }
      return;
    }
    holding().selectedIndex = view.instruments.indexOf(selected);
    const ctx = context();
    if (page === "coverage") {
      refreshEvidence = coveragePanel(root, ctx, filters.coverageView ??= {});
    } else if (page === "overview" || page === "risk") {
      const items = records(ctx);
      const values = items.map(({ value }) => value).filter(number);
      const summary = element("details", undefined, "pi-basis");
      summary.append(element("summary", `Market value ${ctx.money(sum(values))} · ${values.length}/${counted(items.length, "row")} · ${ctx.equity === null ? "Equity share unavailable" : "Share of account equity"}`),
        note(`${ctx.basis} · Equity ${ctx.money(ctx.equity)}. Only reconciled 1× real longs qualify, using reported exposure or same-currency units × current price. Shares use positive equity. Bars cap at 100%. Missing or unsupported values appear as —. Opening rates are direction-aware. Prices in the display currency use indicative ECB conversion where available.`));
      if (globalThis.PortfolioSimulator?.clockRule) summary.append(note(globalThis.PortfolioSimulator.clockRule));
      root.append(summary);
      refreshEvidence = page === "overview" ? overview(root, ctx, items, filters) : risk(root, ctx, items);
    } else {
      const module = { research: globalThis.PortfolioResearch, simulator: globalThis.PortfolioSimulator, history: globalThis.PortfolioHistory }[page];
      if (!module) root.append(note("This module could not load. Reload the dashboard to retry."));
      else {
        const recheck = module.render(root, ctx);
        if (page === "research") refreshEvidence = refreshResearch;
        if (page === "history") refreshEvidence = recheck;
      }
    }
  }

  function sync(snapshot) {
    const { view, state, fx, preferred } = snapshot;
    if (ready && current && current.view === view && current.state === state &&
        current.fx === fx && current.preferred === preferred) {
      if (page === "risk") refreshEvidence?.("clock");
      return;
    }
    if (view !== current?.view) {
      reset();
      selected = view?.instruments.reduce((best, row) => {
        const value = globalThis.PortfolioSimulator?.marketValue(view, row);
        return !best || (number(value) && value > (globalThis.PortfolioSimulator?.marketValue(view, best) ?? -1)) ? row : best;
      }, null) ?? null;
    }
    const repaint = !ready || current?.fx !== fx || current?.preferred !== preferred;
    current = snapshot;
    const message = get("intelligence-source");
    const status = view ? `${view.environment === "demo" ? "Demo" : "Real"} · snapshot ${state} · ${display(view, preferred, fx).basis}` : `Portfolio data · ${state}`;
    message.hidden = !!view && ["current", "partial"].includes(state) && !status.includes("FX unavailable");
    if (message.textContent !== status) message.textContent = status;
    message.dataset.state = state;
    if (!ready) {
      holding().replaceChildren(...(view?.instruments ?? []).map((item) => element("option", `${title(item)} · ${item.displayName}`)));
      holding().disabled = !selected;
    }
    if (repaint) render();
    else if (page === "risk") refreshEvidence?.("state");
  }

  if (typeof document !== "undefined") {
    for (const control of buttons()) control.addEventListener("click", () => open(control.dataset.piPage));
    holding().addEventListener("change", () => {
      const item = current?.view?.instruments[holding().selectedIndex];
      if (item) open(["overview", "coverage", "risk", "compare"].includes(page) ? "research" : page, item);
    });
  }
  globalThis.PortfolioIntelligence = Object.freeze({ sync, reset, open, display, breakdown, share, stress, lookThrough, compare, concentration, tokenRisk, componentRisk, coverageStats, annualDepth, priorityCoverage });
})();
