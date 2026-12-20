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
  const title = (row) => `${row.symbol} · ${scope(row)}`;
  const unknown = "Unclassified";

  function display(view, preferred, fx) {
    const account = view.accountCurrency ?? view.currency;
    const requested = preferred ?? "AUD";
    const rates = fx?.rates ?? null;
    const cross = rates?.[requested] / rates?.[account];
    const currency = number(cross) && cross > 0 ? requested : account;
    const rate = currency === account ? 1 : cross;
    const formatter = new Intl.NumberFormat("en-AU", { style: "currency", currency, currencyDisplay: "code" });
    return {
      currency, rate, rates,
      basis: currency !== account ? `${currency} from ${account} · ECB ${fx.rateDate} × ${rate.toPrecision(8)} indicative`
        : currency === requested ? `${account} account currency` : `${requested} FX unavailable · using account ${account}`,
      money: (amount) => number(amount) && Math.abs(amount * rate) <= 1e15 ? formatter.format(amount * rate) : "—",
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
    for (const value of values) {
      const cell = element("td");
      cell.append(value ?? "—");
      row.append(cell);
    }
    body.append(row);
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
  function overview(root, ctx, rows, filters) {
    const controls = element("div", undefined, "pi-controls");
    const find = element("input");
    find.type = "search";
    find.autocomplete = "off";
    find.maxLength = 120;
    find.placeholder = "Symbol or name";
    find.value = filters.query ?? "";
    const classes = dropdown(["All classes", ...new Set(rows.map((item) => item.group))]);
    const coverage = dropdown(["All coverage", "Dated research", "Research gaps", "No market value"]);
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
    const count = note("");
    count.setAttribute("role", "status");
    root.append(controls, count);
    const body = table(root, "Intelligence by holding, scroll for more columns", [
      "Holding", "Class", "Market value", "Equity share", "Unrealised P/L", "Opening rate", "Native quote",
      "Margin", "Liquidation", "Net exposure", "Momentum", "Volatility", "Drawdown", "History to",
      "Research metric", "Evidence date", "Observation", "Event",
    ]);
    const render = () => {
      Object.assign(filters, { query: find.value, classes: classes.value, coverage: coverage.value, sort: sort.value, order: order.value });
      const query = find.value.trim().toLowerCase();
      const sortBy = sorts[sort.value];
      const matched = rows.filter((item) =>
        `${item.name} ${item.row.displayName}`.toLowerCase().includes(query) &&
        (!classes.selectedIndex || classes.value === item.group) &&
        [true, !!item.evidence.asOf, !item.evidence.asOf, !number(item.value)][coverage.selectedIndex]
      ).sort((a, b) => compare(sortBy(a), sortBy(b), order.selectedIndex === 0));
      count.textContent = `${matched.length} of ${rows.length} rows · ${matched.filter((item) => item.evidence.asOf).length} with dated research. Scroll across for history and evidence. Select a symbol for details.`;
      body.replaceChildren();
      for (const { row, name, group, value, allocation, history, evidence } of matched) {
        const holding = element("div", undefined, "pi-holding");
        const simulate = button("Simulate", () => open("simulator", row), `Simulate ${name}`);
        holding.append(button(name, () => open("research", row), `Research ${name}`), element("span", row.displayName), simulate);
        const native = (price) => number(price) ? `${price} ${row.assetCurrency ?? "(unit unknown)"}` : "—";
        const observed = globalThis.PortfolioSimulator?.quote?.(ctx.view, row);
        const quoteCell = element("div", native(observed?.price));
        quoteCell.append(element("span", observed?.label ?? "Quote unavailable"));
        addRow(body, [
          holding, group, ctx.money(value), bar(allocation), ctx.money(row.unrealizedPnl), native(row.averageOpenPrice),
          quoteCell, ctx.money(row.investedValue), ctx.money(row.netValue), ctx.money(row.currentExposure),
          percent(history.momentum), percent(history.volatility), percent(history.drawdown), history.asOf,
          evidence.metric, evidence.asOf, evidence.summary ?? "Research unavailable", evidence.event,
        ]);
      }
    };
    find.addEventListener("input", render);
    for (const control of [classes, coverage, sort, order]) control.addEventListener("change", render);
    render();
    root.append(note("— means unavailable or unsupported. Opening rate is the provider’s direction-aware net rate. Price history and dated research are separate from eToro account values. Open History or Research for sources, methods and gaps."));
    if (globalThis.PortfolioSimulator?.clockRule) root.append(note(globalThis.PortfolioSimulator.clockRule));
    return () => {
      // Preserve search focus, typed text and sort controls on a late history response.
      for (const item of rows) item.history = globalThis.PortfolioHistory?.describe(item.row) ?? {};
      render();
    };
  }

  function stressPanel(root, ctx, groups) {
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
      Object.assign(field, { type: "number", min: "0", max: "100", step: "any", value: "20", autocomplete: "off" });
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

  function risk(root, ctx, rows) {
    const grid = element("div", undefined, "pi-grid");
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
      const body = table(card, `Allocation by ${dimension}`, ["Group", "Valued rows", "Value", "Equity share"]);
      for (const { name, known, count, value } of groups) addRow(body, [name, `${known}/${count}`, money(value), bar(share(value, ctx.equity))]);
      grid.append(card);
    }
    root.append(note("Each table groups the same holdings. Denomination is the provider asset currency. It does not measure revenue or hedged FX exposure. Issuer and fund classifications come from Research. Sector and geography exclude undisclosed look-through."));
    stressPanel(root, ctx, classes);
    holdingsPanel(root, ctx, rows);
  }

  let refreshOverviewHistory = null;
  let current = null, selected = null, page = "overview", filters = {}, ready = false;
  const get = (id) => document.getElementById(id);
  const buttons = () => document.querySelectorAll("[data-pi-page]");
  const holding = () => get("intelligence-holding");
  const content = () => get("intelligence-content");
  function reset() {
    globalThis.PortfolioResearch?.reset();
    globalThis.PortfolioHistory?.reset();
    current = null;
    refreshOverviewHistory = null;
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
    active?.scrollIntoView({ block: "nearest" });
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
      refresh: () => {
        if (current?.view !== view) return;
        // Public histories cover the snapshot, while local research follows one holding.
        if (origin === "history" && page === "overview") refreshOverviewHistory?.();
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
    refreshOverviewHistory = null;
    root.replaceChildren();
    for (const control of buttons()) {
      control.disabled = !view?.instruments.length && !availableWithoutHolding(control.dataset.piPage);
      control.setAttribute("aria-pressed", String(control.dataset.piPage === page));
    }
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
      root.append(note(`Covered market value ${ctx.money(sum(values))} · ${values.length}/${items.length} rows · ${ctx.equity === null ? "Equity denominator unavailable or inconsistent" : "Equity " + ctx.money(ctx.equity)}. Shares use positive account equity. Only reconciled 1× real longs qualify, using current exposure or same-currency units × current price. Bars cap at 100%.`));
      if (page === "overview") refreshOverviewHistory = overview(root, ctx, items, filters);
      else risk(root, ctx, items);
    } else {
      const module = { research: globalThis.PortfolioResearch, simulator: globalThis.PortfolioSimulator, history: globalThis.PortfolioHistory }[page];
      if (!module) root.append(note("This module could not load. Reload the dashboard to retry."));
      else module.render(root, ctx);
    }
  }

  function sync(snapshot) {
    const { view, state, fx, preferred } = snapshot;
    if (ready && current && current.view === view && current.state === state &&
        current.fx === fx && current.preferred === preferred) return;
    if (view !== current?.view) {
      reset();
      selected = view?.instruments[0] ?? null;
    }
    const repaint = !ready || current?.fx !== fx || current?.preferred !== preferred;
    current = snapshot;
    const panel = get("portfolio-intelligence");
    const message = get("intelligence-source");
    const uncertain = view?.coverage && [view.coverage.copyHoldingsStatus, view.coverage.manualHoldingsStatus].includes("incomplete");
    const status = view ?
      `eToro ${view.environment} · ${state} · fetched ${view.cache.cachedAt} · aggregate ${view.providerUpdatedAt ?? "time unknown"} · breakdown ${view.breakdownUpdatedAt ?? "time unknown"} · ${view.omittedRowCount} omitted · ${view.incompleteRowCount} incomplete${uncertain ? " · incomplete scope" : ""} · ${display(view, preferred, fx).basis}` :
      `Portfolio data · ${state}`;
    if (message.textContent !== status) message.textContent = status;
    message.dataset.state = state;
    if (!panel.open) {
      if (repaint) {
        ready = false;
        refreshOverviewHistory = null;
        content().replaceChildren();
      }
      return;
    }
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
