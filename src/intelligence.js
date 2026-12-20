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

  function records(ctx) {
    return ctx.view.instruments.map((row) => {
      const evidence = ctx.describe(row);
      const history = globalThis.PortfolioHistory?.describe(row) ?? {};
      const value = globalThis.PortfolioSimulator?.marketValue(ctx.view, row) ?? null;
      return {
        row, evidence, history, value, allocation: share(value, ctx.equity),
        name: title(row), group: evidence.assetClass || unknown,
        symbol: row.fieldReasons?.symbol ? null : row.symbol,
        sector: evidence.sector || unknown, geography: evidence.geography || unknown,
        industry: row.industryName || unknown, denomination: row.assetCurrency || unknown,
      };
    });
  }

  // Preserve missing rows per group. A sum of no known amounts is unavailable.
  function breakdown(rows, key) {
    const groups = new Map();
    for (const item of rows) {
      const name = item[key] ?? item.name;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    return [...groups].map(([name, members]) => {
      const values = members.map((item) => item.value).filter(number);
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
    const coverage = dropdown(["All coverage", "Dated research", "Research gaps", "No market value", "Partial holdings", "Price history"]);
    const sorts = {
      "Market value": (item) => item.value, "Symbol": (item) => item.name, "Class": (item) => item.group,
      "P/L": (item) => item.row.unrealizedPnl, "Equity share": (item) => item.allocation,
      "Margin": (item) => item.row.investedValue, "Momentum": (item) => item.history.momentum,
      "Volatility": (item) => item.history.volatility, "Drawdown": (item) => item.history.drawdown,
      "Research date": (item) => item.evidence.asOf,
    };
    const sort = dropdown(Object.keys(sorts)), order = dropdown(["Descending", "Ascending"]);
    for (const [name, control] of Object.entries({ classes, coverage, sort, order })) {
      if ([...control.options].some((option) => option.value === filters[name])) control.value = filters[name];
    }
    controls.append(label("Search", find), label("Asset class", classes), label("Coverage", coverage), label("Sort by", sort), label("Order", order));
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
      Object.assign(filters, { query: find.value, classes: classes.value, coverage: coverage.value, sort: sort.value, order: order.value });
      const query = find.value.trim().toLowerCase();
      const sortBy = sorts[sort.value] ?? sorts["Market value"];
      const matched = rows.filter((item) =>
        `${item.name} ${item.row.displayName}`.toLowerCase().includes(query) &&
        (!classes.selectedIndex || classes.value === item.group) &&
        [true, !!item.evidence.asOf, !item.evidence.asOf, !number(item.value), item.row.completeness !== "complete", !!item.history.asOf][coverage.selectedIndex]
      ).sort((a, b) => compare(sortBy(a), sortBy(b), order.selectedIndex === 0));
      const linked = matched.filter(item => item.evidence.asOf);
      const fraction = share(sum(linked.map(item => item.value).filter(number)) ?? 0, sum(matched.map(item => item.value).filter(number)));
      count.textContent = matched.length
        ? `${matched.length} of ${rows.length} holdings · ${linked.length} with dated research (${percent(fraction)} of covered value)`
        : "No holdings match. Clear the search or change filters.";
      const pageSize = 25;
      const last = Math.max(0, Math.ceil(matched.length / pageSize) - 1);
      filters.page = Math.max(0, Math.min(last, filters.page ?? 0));
      previous.disabled = !filters.page;
      next.disabled = filters.page === last;
      range.textContent = `Page ${filters.page + 1} of ${last + 1}`;
      pages.hidden = !last;
      body.replaceChildren();
      for (const { row, name, group, value, allocation, history, evidence } of matched.slice(filters.page * pageSize, (filters.page + 1) * pageSize)) {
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
        const research = element("div", evidence.asOf || status || "No dated report", "pi-coverage");
        if (status === "Listing conflict" || status === "Confirm identity in Research") research.className += " pi-caution";
        if (evidence.metric) research.append(element("span", evidence.metric));
        else if (evidence.asOf && evidence.summary) research.append(element("span", evidence.summary));
        if (history.asOf) research.append(element("span", "History to " + history.asOf));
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
        section.append(note(`${fund.name} · ${percent(100 * fund.coverage)} of fund disclosed here · ${fund.values.filter(number).length}/${fund.values.length} valued rows`));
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

  function risk(root, ctx, rows, prior) {
    const grid = element("div", undefined, "pi-grid");
    root.append(element("h3", "Whole portfolio · concentration and exposure"));
    const classes = breakdown(rows, "group");
    const scopeTotals = breakdown(rows, "symbol");
    const largest = scopeTotals.filter(({ value }) => number(value)).slice(0, 5);
    const topValue = sum(largest.map(({ value }) => value));
    const exposures = rows.map(({ row }) => row.currentExposure).filter(number);
    const { view, money } = ctx;
    root.append(note(`Available cash ${money(view.availableCash)} · used margin ${money(view.usedMargin)} · signed net exposure ${money(sum(exposures))} across ${exposures.length}/${rows.length} rows. Offsetting positions can hide gross exposure.`));
    root.append(note(largest.length ?
      `Largest ${largest.length} covered instruments · ${money(topValue)} · ${percent(share(topValue, ctx.equity))} of equity. Matching symbols combine direct and copy values. Missing values can change the ranking.` :
      "No market values to rank. Margin and net exposure may still be available."));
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
        more.append(element("summary", `Show remaining ${groups.length - 5} groups`));
        append(more, groups.slice(5));
        card.append(more);
      }
      grid.append(card);
    }
    root.append(note("Each table groups the same holdings. Denomination is the provider asset currency. It does not measure revenue or hedged FX exposure. Issuer and fund classifications come from Research. Sector and geography exclude undisclosed look-through."));
    const fields = stressPanel(root, ctx, classes, prior);
    holdingsPanel(root, ctx, rows);
    return () => {
      const latest = records(ctx);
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
    const library = root.querySelector?.(".research-library");
    render();
    // Keep in-progress user-selected files only if the current listing is still eligible.
    if (attachment?.open) {
      const replacement = root.querySelector('input[type="file"]')?.closest("details");
      if (replacement) replacement.replaceWith(attachment);
      else root.prepend(note("US filings updated. Review the listing before attaching local facts."));
    }
    if (library?.open) root.querySelector(".research-library")?.replaceWith(library);
    if (focused?.isConnected && root.contains(focused)) focused.focus({ preventScroll: true });
  }

  let refreshEvidence = null;
  let current = null, selected = null, page = "overview", filters = {}, ready = false;
  const get = (id) => document.getElementById(id);
  const buttons = () => document.querySelectorAll("[data-pi-page]");
  const holding = () => get("intelligence-holding");
  const content = () => get("intelligence-content");
  function reset() {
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
    return ["history", "research"].includes(target) || (target === "simulator" && Boolean(globalThis.PortfolioSimulator));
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
        // Filings may change matches on any visible page. Never reset scenario inputs.
        if (reason === "filings" || page === "overview") refreshEvidence?.();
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
    ready = true;
    refreshEvidence = null;
    root.replaceChildren();
    for (const control of buttons()) {
      control.disabled = !view?.instruments.length && !availableWithoutHolding(control.dataset.piPage);
      control.setAttribute("aria-pressed", String(control.dataset.piPage === page));
    }
    get("intelligence-picker").hidden = !selected || ["overview", "risk"].includes(page);
    if (!selected) {
      if (page === "simulator" && globalThis.PortfolioSimulator) {
        globalThis.PortfolioSimulator.render(root, { view: null, row: null });
      } else if (page === "research" && globalThis.PortfolioResearch?.library) {
        globalThis.PortfolioResearch.library(root);
      } else if (page === "history" && globalThis.PortfolioHistory) {
        const snapshot = current;
        globalThis.PortfolioHistory.render(root, {
          view, row: null,
          describe: (row) => globalThis.PortfolioResearch?.describe(row) ?? {},
          refresh: () => { if (current?.view === snapshot.view && page === "history") render(); },
        });
      } else {
        root.append(note((view ? "No holdings returned for this profile." : "Holdings require a validated portfolio. Check the connection status above.") + " Explore public Research and History or model contributions in Simulator without an account."));
      }
      return;
    }
    holding().selectedIndex = view.instruments.indexOf(selected);
    const ctx = context();
    if (page === "overview" || page === "risk") {
      const items = records(ctx);
      const values = items.map(({ value }) => value).filter(number);
      const summary = element("details", undefined, "pi-basis");
      summary.append(element("summary", `Market value ${ctx.money(sum(values))} · ${values.length}/${items.length} rows · ${ctx.equity === null ? "Equity share unavailable" : "Share of account equity"}`),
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
        current.fx === fx && current.preferred === preferred) return;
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
    const status = view ? `${view.environment === "demo" ? "Demo" : "Real"} · ${state} · ${display(view, preferred, fx).basis}` : `Portfolio data · ${state}`;
    message.hidden = !!view && ["current", "partial"].includes(state) && !status.includes("FX unavailable");
    if (message.textContent !== status) message.textContent = status;
    message.dataset.state = state;
    if (!ready) {
      holding().replaceChildren(...(view?.instruments ?? []).map((item) => element("option", `${title(item)} · ${item.displayName}`)));
      holding().disabled = !selected;
    }
    if (repaint) render();
  }

  if (typeof document !== "undefined") {
    for (const control of buttons()) control.addEventListener("click", () => open(control.dataset.piPage));
    holding().addEventListener("change", () => {
      const item = current?.view?.instruments[holding().selectedIndex];
      if (item) open(["overview", "risk"].includes(page) ? "research" : page, item);
    });
  }
  globalThis.PortfolioIntelligence = Object.freeze({ sync, reset, open, display, breakdown, share, stress, lookThrough, compare });
})();
