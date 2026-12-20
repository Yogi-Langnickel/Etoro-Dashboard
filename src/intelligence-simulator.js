// A new scenario always starts with a single normalized, in-memory portfolio.
// Never substitute margin, cash deposits or liquidation value for market value.
(() => {
  "use strict";
  const limit = 1e15;
  const finite = n => Number.isFinite(n) && Math.abs(n) <= limit;
  const positive = n => finite(n) && n > 0;
  const valid = n => finite(n) ? n : null;
  const close = (a, b) => finite(a) && finite(b) && Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9;
  const reconciles = (a, b) => finite(a) && finite(b) && Math.abs(a - b) <= 0.02;
  const code = s => typeof s === "string" && /^[A-Z]{3}$/.test(s);
  const ratio = (n, d) => finite(n) && positive(d) ? valid(n / d * 100) : null;

  function equity(view) {
    const { equity: value, availableCash, totalInvested, unrealizedPnl } = view;
    if (!positive(value) || view.arithmetic?.equity === "mismatch") return null;
    if ([availableCash, totalInvested, unrealizedPnl].every(finite) &&
      !reconciles(value, availableCash + totalInvested + unrealizedPnl)) return null;
    return value;
  }

  function available(view) {
    const { availableCash, accountBalance, frozenCash } = view;
    if (!finite(availableCash) || availableCash < 0 || view.arithmetic?.cash === "mismatch") return null;
    if (finite(accountBalance) && finite(frozenCash) && !reconciles(accountBalance, availableCash + frozenCash)) return null;
    return availableCash;
  }

  // Missing cost, mark or denomination need not erase evidenced exposure.
  function realLong(row) {
    if (row.assetClass != null && !["Equity", "ETF", "Crypto", "Fund", "Bond", "Commodity", "Currency"].includes(row.assetClass)) return false;
    if (!["direct", "copy"].includes(row.scope) || !positive(row.units) ||
      !Array.isArray(row.positions) || !row.positions.length || row.positionsOmittedCount !== 0 ||
      row.positions.length !== row.positionCount) return false;
    let total = 0;
    for (const lot of row.positions) {
      if (lot.direction !== "long" || lot.settlementType !== "real" || lot.leverage !== 1 ||
        !positive(lot.units) || (lot.assetCurrency !== null && lot.assetCurrency !== row.assetCurrency)) return false;
      total += lot.units;
    }
    return close(total, row.units);
  }

  const clockRule = "Earlier UTC dates than the snapshot fetch are flagged stale, including possible market closures. This flags age only, not a provider deadline. Quote-derived market values require same-day times. Independently reported account exposure remains separate.";

  function quote(view, row) {
    const lots = row.positions ?? [];
    const times = lots.map(lot => lot.rateUpdatedAt).filter(time => time != null);
    const validTimes = times.filter(time => typeof time === "string" && Number.isFinite(Date.parse(time)) &&
      new Date(time).toISOString() === time).sort();
    const first = validTimes[0], last = validTimes.at(-1);
    const range = first ? " · " + first + (last !== first ? " – " + last : "") : "";
    const fetched = Date.parse(view.cache?.cachedAt ?? view.breakdownUpdatedAt);
    const snapshot = Date.parse(view.breakdownUpdatedAt);
    const unusable = reason => ({ label: reason + range, price: null, seed: null, mark: null });
    if (times.length !== validTimes.length) return unusable("Invalid quote time");
    if (Date.parse(last) > Date.now()) return unusable("Future quote");
    if (Date.parse(last) > fetched || Date.parse(last) > snapshot) return unusable("Conflicting quote time");
    const supplied = lots.map(lot => lot.currentPrice).filter(price => price != null);
    if (supplied.some(p => !positive(p) || p !== supplied[0] || (row.currentPrice != null && p !== row.currentPrice))) {
      return unusable("Conflicting quotes");
    }
    const price = positive(row.currentPrice) ? row.currentPrice : null;
    if (!price) return unusable("Price unavailable");
    if (!first || times.length !== lots.length || row.positionsOmittedCount || !Number.isFinite(fetched)) {
      return { label: "Quote time unknown or partial" + range, price, seed: null, mark: null };
    }
    const stale = first.slice(0, 10) < new Date(fetched).toISOString().slice(0, 10);
    return { label: (stale ? "Stale quote" : "Quote") + range, price, seed: price, mark: stale ? null : price };
  }

  function marketValue(view, row) {
    if (!realLong(row) || !code(view.currency) || view.currency !== view.accountCurrency) return null;
    const rates = row.positions.map(lot => lot.currentPrice).filter(price => price !== null);
    if (rates.some(price => !positive(price) || price !== rates[0] ||
      (row.currentPrice !== null && price !== row.currentPrice))) return null;
    if (row.currentPrice !== null && !positive(row.currentPrice)) return null;
    const { mark } = quote(view, row);
    const comparable = row.assetCurrency === view.currency && positive(mark);
    const native = comparable ? mark * row.units : null;
    if (comparable && !positive(native)) return null;
    if (row.currentExposure === null) return native;
    if (!positive(row.currentExposure) || (comparable && !reconciles(native, row.currentExposure))) return null;
    return row.currentExposure;
  }

  // A net opening rate is only a cost proxy after proving the position mix.
  function openingCost(row) {
    const aggregate = row.averageOpenPrice;
    if (aggregate !== null && !positive(aggregate)) return null;
    const prices = row.positions.map(lot => lot.openPrice);
    if (prices.some(p => p !== null && !positive(p))) return null;
    const quoted = positive(aggregate) ? valid(aggregate * row.units) : null;
    const known = row.positions.filter(lot => lot.openPrice !== null);
    const lots = known.reduce((sum, lot) => sum + lot.units * lot.openPrice, 0);
    if (prices.includes(null)) {
      // Every missing lot must have a feasible positive residual acquisition cost.
      const remaining = row.units - known.reduce((sum, lot) => sum + lot.units, 0);
      if (!positive(quoted) || !positive(remaining) || !(quoted > lots) || (quoted - lots) / remaining > 1e12) return null;
      return quoted;
    }
    if (!positive(lots) || (aggregate !== null && !close(lots, quoted))) return null;
    return lots;
  }

  function blocked(ctx) {
    if (!ctx.row || !ctx.view) return "Holding scenarios require a validated portfolio and a supported position.";
    if (!positive(ctx.rate) || !code(ctx.currency)) return "Current display FX is unavailable. Select account currency.";
    if (ctx.row.scope !== "direct") return "Copy positions are excluded from direct purchase scenarios.";
    if (!realLong(ctx.row)) return "Requires complete, reconciled 1× real long positions. Shorts, mixed directions, CFDs, contracts and leveraged positions are excluded.";
    if (!code(ctx.row.assetCurrency)) return "A consistent native currency is required for a purchase.";
    return null;
  }

  // Annual effective return, end-of-period deposits. Calculate each year's
  // contributions from counts so no deposit or purchase can be counted twice.
  function project(initial, { purchase, fee, recurring, frequency, years, annual }) {
    const factor = (1 + annual / 100) ** (1 / frequency);
    let value = initial;
    const series = [];
    for (let year = 0; year <= years; year++) {
      if (year > 0) {
        for (let k = 0; k < frequency; k++) value = value * factor + recurring;
      }
      const contributions = purchase + fee + year * frequency * recurring;
      const growth = !year || !annual ? 0 : value - initial - year * frequency * recurring;
      if (![value, contributions, growth].every(finite)) return null;
      series.push({ year, contributions, growth, value });
    }
    return series;
  }

  function stressBase(ctx) {
    const { view, row, describe, rate } = ctx;
    const selected = describe(row)?.assetClass;
    const all = { label: "All covered holdings", value: 0, count: 0, missing: 0 };
    const group = { label: selected, value: 0, count: 0, missing: 0 };
    let unknown = 0;
    for (const item of view.instruments) {
      if (item === row) continue;
      const category = describe(item)?.assetClass;
      if (!category) unknown++;
      const mark = marketValue(view, item);
      for (const scope of selected && selected === category ? [group, all] : [all]) {
        if (mark === null) scope.missing++;
        else { scope.value += mark * rate; scope.count++; }
      }
    }
    return { group: selected ? group : null, all, unknown };
  }

  function projectionError({ purchase, fee, recurring, years, frequency, annual }) {
    if (![purchase, recurring, fee].every(n => finite(n) && n >= 0 && n <= 1e12)) return "Enter non-negative amounts up to one trillion.";
    if (!Number.isInteger(years) || years < 1 || years > 30 || ![1, 4, 12, 26, 52].includes(frequency) ||
      !finite(annual) || annual < -100 || annual > 1000) return "Use 1–30 whole years, a listed frequency and an annual return from −100% to 1,000%.";
    if (!purchase && fee) return "The upfront fee requires a purchase.";
    return null;
  }

  // This illustration cannot inherit a portfolio balance, converted mark or units.
  function accumulate(args) {
    const error = projectionError(args);
    return error ? { error } : { series: project(args.purchase, args) };
  }

  function simulate(ctx, a) {
    const reason = blocked(ctx);
    if (reason) return { error: reason };
    const { view, row, rate } = ctx;
    const { deposit, purchase, price, fx, fee, target, decline } = a;
    const error = projectionError(a);
    if (error) return { error };
    if (!finite(deposit) || deposit < 0 || deposit > 1e12) {
      return { error: "Enter non-negative amounts up to one trillion." };
    }
    if (!positive(price) || !positive(fx) || (row.assetCurrency === ctx.currency && fx !== 1)) {
      return { error: "Enter a positive native price and exchange rate. Identical currencies use 1." };
    }
    if ((target !== null && !(finite(target) && target >= 0 && target <= 100)) ||
      !finite(decline) || decline < 0 || decline > 100) return { error: "Use percentages from 0 to 100 for targets and shocks." };
    const spend = purchase + fee;
    const delta = Math.abs(spend - deposit) <= Number.EPSILON * Math.max(spend, deposit) ? 0 : spend - deposit;
    const existing = Math.max(0, delta);
    const unallocated = Math.max(0, -delta);
    const cash = available(view);
    if (existing && (cash === null || existing > cash * rate + Number.EPSILON * Math.max(existing, cash * rate))) {
      return { error: "Purchase plus fees exceeds evidenced funding. Increase the deposit or reduce the purchase." };
    }
    const unitPrice = price * fx;
    const extra = purchase / unitPrice;
    const quantity = row.units + extra;
    const marked = row.units * unitPrice;
    const revised = marked + purchase;
    if (![unitPrice, quantity, marked, revised].every(positive) || !finite(extra) || (purchase && (extra === 0 || quantity === row.units))) {
      return { error: "Price, quantity or value exceeds calculation precision. Adjust the assumptions." };
    }
    const cost = openingCost(row);
    const weighted = cost === null ? null : valid((cost + purchase / fx) / quantity);
    const breakEven = cost === null ? null : valid((cost + spend / fx) / quantity);
    const recovery = positive(breakEven) ? ratio(Math.max(0, breakEven - price), price) : null;
    const before = equity(view);
    const live = marketValue(view, row);
    const revalued = before !== null && live !== null ? valid((before - live) * rate + marked) : null;
    const after = revalued !== null ? valid(revalued + deposit - fee) : null;

    // Two alternative targets from the re-marked starting portfolio.
    // Fixed deposit D: (H + P)/(E + D - F) = t.
    // Deposit-only with D = P + F: (H + P)/(E + P) = t.
    let fixed = null, fresh = null;
    if (target !== null && positive(after) && positive(revalued)) {
      const t = target / 100;
      // A zero-principal scenario incurs no fee. A target inside the fee
      // jump has no exact positive purchase solution.
      if (marked >= t * (revalued + deposit)) fixed = 0;
      else if (t * after > marked) fixed = valid(t * after - marked);
      if (marked >= t * revalued) fresh = 0;
      else if (t < 1) fresh = valid((t * revalued - marked) / (1 - t) + fee);
    }
    const stress = stressBase(ctx);
    const scopes = [{ label: "Selected holding", value: 0, count: 0, missing: 0 }, stress.group, stress.all].filter(Boolean);
    const shocks = [...new Set([10, 20, 30, 50, 75, 80, 100, decline])].sort((x, y) => x - y).map(percent => ({
      percent, incremental: purchase * (percent / 100),
      losses: scopes.map(scope => finite(revised + scope.value) ? (revised + scope.value) * (percent / 100) : null),
    }));
    return {
      existing, unallocated, extra, quantity, marked, revised, weighted, breakEven, recovery,
      allocation: ratio(revised, after), current: ratio(live, before), after,
      fixed, fresh, feasible: fixed !== null && (fixed === 0 || fixed + fee <= deposit || (cash !== null && fixed + fee <= deposit + cash * rate)),
      series: project(revised, a), scopes, shocks, unknown: stress.unknown,
    };
  }

  // DOM nodes and closures belong only to the mounted view. Replacing the
  // view on selection / environment changes discards all assumptions.
  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function table(title, columns) {
    const container = node("div", undefined, "pi-sim-scroll");
    container.tabIndex = 0;
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", title);
    const grid = node("table");
    const head = node("tr");
    for (const column of columns) {
      const cell = node("th", column);
      cell.scope = "col";
      head.append(cell);
    }
    const body = node("tbody");
    const header = node("thead");
    header.append(head);
    grid.append(node("caption", title), header, body);
    container.append(grid);
    return { container, add(label, cells) {
      const row = node("tr");
      const name = node("th", label);
      name.scope = "row";
      row.append(name);
      for (const [i, content] of cells.entries()) {
        const cell = node("td");
        cell.dataset.label = columns[i + 1];
        cell.append(content);
        row.append(cell);
      }
      body.append(row);
    } };
  }

  const scenarios = ["A", "B"];
  const percent = n => finite(n) ? n.toLocaleString("en-AU", { maximumFractionDigits: 3 }) + "%" : "—";
  const precise = n => finite(n) ? String(n) : "—";
  const compact = value => !finite(value) ? "—" : Math.abs(value) < 1e-6 && value !== 0 ?
    value.toExponential(6) : value.toLocaleString("en-AU", { maximumSignificantDigits: 8 });
  const nativePrice = (value, code) => finite(value) ? code + " " + compact(value) : "—";

  function button(label, apply) {
    const control = node("button", label, "icon-button");
    control.type = "button";
    control.addEventListener("click", apply);
    return control;
  }
  const frequencies = [[52, "Weekly"], [26, "Fortnightly"], [12, "Monthly"], [4, "Quarterly"], [1, "Yearly"]];

  function assumptions(ctx, fields, price) {
    const { row, currency, rates } = ctx;
    const same = row?.assetCurrency === currency;
    const seed = same ? 1 : positive(rates?.[row?.assetCurrency]) && positive(rates?.[currency])
      ? rates[currency] / rates[row.assetCurrency] : null;
    const grid = table("Editable assumptions · " + currency, ["Input", "A", "B"]);
    for (const [key, label, initial, min = 0, max = 1e12] of [
      ["price", "Purchase price · " + row?.assetCurrency, price],
      ["deposit", "New funding", 0], ["purchase", "Purchase before fee", 0],
      ["fee", "One-off fee", 0],
      ["fx", currency + " per " + row?.assetCurrency + (row?.assetCurrency === "GBX" ? " · GBX = pence · 100 per GBP" : ""), seed, 0, limit],
      ["target", "Target weight % (optional)", null, 0, 100],
      ["recurring", "Recurring investment", 0], ["frequency", "Every period", 12],
      ["years", "Years", 10, 1, 30], ["annual", "Annual return %", 0, -100, 1000],
      ["decline", "Price shock · decline %", 30, 0, 100],
    ]) {
      if (!row && ["deposit", "price", "fx", "target", "decline"].includes(key)) continue;
      grid.add(label, fields.map((scenario, i) => {
        const input = node(key === "frequency" ? "select" : "input");
        if (key === "frequency") {
          for (const [value, text] of frequencies) input.append(new Option(text, String(value)));
        } else {
          input.type = "number";
          input.min = String(min);
          input.max = String(max);
          input.step = key === "years" ? "1" : "any";
          input.autocomplete = "off";
          input.required = key !== "target";
          if (key === "fx" && same) input.readOnly = true;
        }
        input.setAttribute("aria-label", "Scenario " + scenarios[i] + " · " + label);
        const funded = row && i === 0 && (key === "deposit" || key === "purchase");
        input.value = funded ? "1000" : initial == null ? "" : String(initial);
        scenario[key] = input;
        return input;
      }));
    }
    return grid.container;
  }

  function read(fields) {
    const args = {};
    for (const [key, input] of Object.entries(fields)) {
      if (key === "target" && !input.value && input.validity.valid) args[key] = null;
      else args[key] = input.value && input.validity.valid ? Number(input.value) : NaN;
    }
    return args;
  }

  function plot(results, year, money) {
    const svg = (tag, attrs) => {
      const item = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attrs)) item.setAttribute(name, value);
      return item;
    };
    const chart = svg("svg", { viewBox: "0 0 480 146", "aria-hidden": true });
    const data = results.flatMap(result => result.series ?? []);
    const maximum = Math.max(...data.map(p => p.value), 0);
    const end = Math.max(...data.map(p => p.year), 1);
    const x = n => 5 + n / end * 470;
    const y = n => 140 - n / (maximum || 1) * 132;
    for (const fraction of [0, 0.5, 1]) {
      chart.append(svg("line", { x1: 5, x2: 475, y1: y(maximum * fraction), y2: y(maximum * fraction), stroke: "var(--line)" }));
    }
    results.forEach((result, i) => {
      if (!result.series) return;
      const points = result.series.map(p => x(p.year) + "," + y(p.value)).join(" ");
      chart.append(svg("polyline", { points, fill: "none", stroke: i ? "var(--good)" : "var(--accent)",
        "stroke-width": 2.5, "stroke-dasharray": i ? "6 4" : "none" }));
    });
    const cursor = svg("line", { y1: 0, y2: 145, stroke: "var(--text)", "stroke-dasharray": "3 3" });
    chart.append(cursor);
    const status = node("p", undefined, "pi-sim-legend");
    status.setAttribute("aria-live", "polite");
    year.max = String(end);
    const update = () => {
      const current = Number(year.value);
      cursor.setAttribute("x1", x(current));
      cursor.setAttribute("x2", x(current));
      status.replaceChildren(node("strong", "Year " + current));
      results.forEach((result, i) => status.append(node("span", scenarios[i] + (i ? " dashed · " : " solid · ") + money(result.series?.[current]?.value))));
    };
    year.oninput = update;
    update();
    return [status, chart, node("p", "Vertical scale 0 to " + money(maximum) + " · Years 0–" + end + ". Lines end at each horizon.")];
  }

  function render(root, ctx) {
    const reason = blocked(ctx);
    const standalone = Boolean(reason);
    const { view, row, currency } = standalone ? { currency: "AUD" } : ctx;
    const panel = node("section", undefined, "pi-simulator");
    panel.append(node("h3", standalone ? "Standalone accumulation · AUD" : "Compare scenarios · " + row.symbol));
    root.replaceChildren(panel);
    if (standalone) panel.append(node("p", reason, "pi-sim-warning"),
      node("p", "Independent illustration using only your AUD inputs. No holdings, account cash or FX enter these scenarios. Enter an initial purchase and any recurring contributions. The fee is paid separately and earns no return."));
    const format = new Intl.NumberFormat("en-AU", { style: "currency", currency, currencyDisplay: "code" });
    const money = n => finite(n) ? format.format(n) : "—";
    const display = n => finite(n) ? money(n * ctx.rate) : "—";
    const native = n => nativePrice(n, row.assetCurrency);
    const baseline = standalone ? null : marketValue(view, row);
    const observed = standalone ? null : quote(view, row);
    const fields = [{}, {}];
    const inputs = assumptions(standalone ? { currency } : ctx, fields, observed?.mark);
    const notice = node("p", undefined, "pi-sim-warning");
    notice.setAttribute("role", "status");
    const headline = node("div", undefined, "pi-sim-headline");
    headline.setAttribute("aria-live", "polite");
    const summary = node("div");
    const actions = node("div", undefined, "pi-sim-actions");
    const adoption = node("span");
    const canAdopt = !standalone && !observed.mark && positive(observed.price);
    function adopt() {
      for (const field of fields) field.price.value = String(observed.price);
      adoption.textContent = "Applied to A + B.";
      refresh();
    }
    if (!standalone) {
      const intro = node("p", compact(row.units) + (row.units === 1 ? " unit · " : " units · ") + display(baseline) + " covered value · " +
        display(available(view)) + " cash · " + currency + " scenarios");
      panel.append(intro);
      if (!observed.mark) {
        const warning = node("div", undefined, "pi-sim-warning");
        warning.append(node("span", canAdopt
          ? native(observed.price) + " · " + (observed.seed ? "Stale" : "Time unverified") + ". Hypothetical use only."
          : observed.label + ". Enter a hypothetical price below."));
        if (canAdopt) warning.append(button("Use observed price for A + B", adopt), adoption);
        panel.append(warning);
      } else panel.append(node("p", "Starting price " + native(observed.price) + " · " + observed.label));
      actions.append(node("strong", "Fund & invest in A · " + currency));
      for (const amount of [250, 1000, 5000]) actions.append(button(amount.toLocaleString("en-AU"), () => {
        fields[0].deposit.value = fields[0].purchase.value = String(amount);
        refresh();
      }));
    }
    const copy = button("Copy A to B", () => {
      for (const key of Object.keys(fields[0])) fields[1][key].value = fields[0][key].value;
      adoption.textContent = "";
      refresh();
    });
    const reset = button("Reset both", () => {
      render(root, ctx);
      root.querySelector("button, input")?.focus();
    });
    actions.append(copy, reset);
    panel.append(notice, headline, actions);
    const controls = node("div", undefined, "pi-sim-actions");
    controls.append(node("strong", "Years · both scenarios"));
    for (const years of [5, 10, 15, 20]) controls.append(button(String(years), () => {
      for (const field of fields) field.years.value = String(years);
      refresh();
    }));
    const chartArea = node("div", undefined, "pi-sim-chart");
    const graph = node("div");
    const year = node("input");
    year.type = "range";
    year.min = "0";
    year.max = "10";
    year.value = "10";
    year.setAttribute("aria-label", "Inspect projection year");
    chartArea.append(node("h4", standalone ? "Hypothetical accumulation" : "Hypothetical holding value"), controls, graph, year);
    const annual = node("details");
    const schedule = node("div");
    annual.append(node("summary", "Annual values, contributions and growth"), schedule);
    const stress = node("div", undefined, "pi-sim-stress");
    const method = node("details");
    method.append(node("summary", "How these figures work"));
    if (!standalone) method.append(
      node("p", "eToro " + view.environment + " · " + (view.providerUpdatedAt ?? "provider time unknown") +
        " · " + precise(row.units) + " units · " + row.assetCurrency + " " + precise(observed.price) +
        " · " + observed.label + " · Equity " + display(equity(view))),
      node("p", clockRule),
      node("p", "The initial price comes from position rates where available. FX starts at 1 for identical currencies, otherwise from the displayed ECB reference where available. Enter a rate when absent. Scenario FX stays constant. Account conversion stays at the dashboard reference."),
      node("p", "Revised equity replaces the selected market value with units × assumed price × FX, adds the deposit once and subtracts the fee. Purchases move cash into units. Weight = revised holding ÷ positive revised equity. Missing or conflicting current exposure and account data limit these comparisons."),
      node("p", "Both targets start before the simulated purchase. Fixed funding keeps the entered deposit and deducts the entered fee. Required principal = target × revised equity − revalued holding. Fresh funding ignores the entered deposit and existing cash. Required deposit = (target × revalued equity − revalued holding) ÷ (1 − target) + fee. Already at or above target requires zero. A 100% target or one crossed by the fee alone may have no exact solution."),
      node("p", "Average rate weights opening prices and the new purchase by units. Break-even includes the new fee. Recovery is the non-negative rise from the assumed price. Historical fees, taxes, spreads, sale costs and historical FX are unknown. These are native-price illustrations, not tax cost bases."),
    );
    method.append(node("p", "Annual return is effective. Each period compounds by (1 + annual rate) raised to 1 ÷ periods per year, followed by a fresh contribution. Contributions count purchase, fee and recurring payments. Growth excludes the upfront fee and any starting holding. Unallocated cash is outside this projection. A dash indicates unavailable evidence, an unset target, an out-of-range result or a shorter horizon."),
    );
    const side = node("div");
    side.append(inputs);
    if (!standalone) panel.append(node("p", "Illustrations only. New funding pays first, then available cash. Your assumed price and FX revalue existing units. Returns and fees are editable."));
    const comparison = node("div", undefined, "pi-sim-comparison");
    comparison.append(side, summary);
    panel.append(comparison, chartArea, annual, stress, method);

    function refresh() {
      const args = fields.map(read);
      const results = standalone ? args.map(accumulate) : args.map(a => simulate(ctx, a));
      const notices = [];
      if (!standalone) {
        if (ctx.stale || ctx.isStale?.()) notices.push("Stale snapshot. Comparisons use retained values. Refresh for a new starting point.");
        if (baseline === null || equity(view) === null) notices.push("Reconciled market value and positive equity required for weights and targets.");
        if (openingCost(row) === null) notices.push("Missing or inconsistent opening costs. Average and break-even unavailable.");
      }
      const issues = results.map((r, i) => {
        if (!r.error) return r.series ? null : "Projection exceeds the supported numeric range.";
        return !standalone && !positive(args[i].price)
          ? "enter a positive " + row.assetCurrency + " purchase price" + (!positive(args[i].fx) ? " and FX rate." : ".")
          : r.error;
      });
      if (issues[0] && issues[0] === issues[1]) notices.push("A + B · " + issues[0]);
      else issues.forEach((issue, i) => { if (issue) notices.push(scenarios[i] + " · " + issue); });
      notice.textContent = notices.join(" ");
      headline.replaceChildren();
      results.forEach((result, i) => {
        if (result.error) return;
        const card = node("section", undefined, "pi-sim-card");
        card.dataset.scenario = scenarios[i];
        card.append(node("h4", scenarios[i] + " · " + money(args[i].purchase) + " purchase"));
        const metrics = node("dl");
        const metric = (label, value) => metrics.append(node("dt", label), node("dd", value));
        if (standalone) {
          metric("Paid in", money(result.series?.at(-1).contributions));
          metric("After " + args[i].years + " y", money(result.series?.at(-1).value));
        } else {
          metric("Extra units", compact(result.extra));
          metric("New average", native(result.weighted));
          metric("Equity share", percent(result.current) + " → " + percent(result.allocation));
          if (args[i].target !== null) metric("Fresh deposit to " + percent(args[i].target), money(result.fresh));
        }
        card.append(metrics);
        headline.append(card);
      });
      const grid = table("Results · " + currency, ["Metric", "A", "B"]);
      const add = (label, getter) => grid.add(label, results.map((r, i) => r.error ? "—" : getter(r, args[i])));
      if (!standalone) {
        add("Revised quantity", r => compact(r.quantity));
        add("Revised holding", r => money(r.revised));
        add("Revised equity", r => money(r.after));
        for (const drop of [50, 80]) {
          add("Holding loss · −" + drop + "%", r => money(r.shocks.find(s => s.percent === drop).losses[0]));
        }
        add("Break-even incl. fee", r => native(r.breakEven));
        add("Recovery required", r => percent(r.recovery));
        add("Existing cash used", r => money(r.existing));
        add("New cash left", r => money(r.unallocated));

        add("Target principal · fixed funding", r => money(r.fixed) + (r.fixed !== null && !r.feasible ? " · funding shortfall or cash unknown" : ""));
        add("Target deposit · fresh only", r => money(r.fresh));
      }
      add("Contributions incl. upfront fee", r => money(r.series?.at(-1).contributions));
      add("Growth on invested value", r => money(r.series?.at(-1).growth));
      add("Value at horizon", (r, a) => money(r.series?.at(-1).value) + " · " + a.years + " y");
      if (standalone) add("Growth after fee", (r, a) => money(r.series ? r.series.at(-1).growth - a.fee : null));
      else add("Added loss at chosen shock", (r, a) => money(r.shocks.find(s => s.percent === a.decline).incremental));
      summary.replaceChildren(grid.container);
      if (results.every(r => r.error)) {
        const guide = node("section", undefined, "pi-sim-guide");
        const needsPrice = !standalone && args.some(a => !positive(a.price));
        guide.append(node("h4", needsPrice ? "Choose a hypothetical price" : "Check the assumptions"),
          node("p", needsPrice
            ? "Set the purchase price in " + row.assetCurrency + " for each scenario. Results appear as soon as its inputs are valid."
            : "Resolve the highlighted issues above to compare scenarios."));
        if (needsPrice) {
          const manual = node("div", undefined, "pi-sim-actions");
          fields.forEach((field, i) => manual.append(button("Enter price for " + scenarios[i], () => field.price.focus())));
          guide.append(manual);
          if (canAdopt) guide.append(node("p", "Or apply the observed price to both. Its timing is unverified. This replaces both price inputs."),
            button("Apply " + native(observed.price) + " to A + B", () => {
              adopt();
              fields[0].price.focus();
            }));
          guide.append(node("p", "Compare extra units, average price, allocation and potential losses. Adjust funding separately from the purchase."));
        }
        summary.replaceChildren(guide);
      }

      const priorHorizon = year.max;
      const atEnd = year.value === priorHorizon;
      chartArea.hidden = annual.hidden = !results.some(r => r.series);
      graph.replaceChildren(...plot(results, year, money));
      if (atEnd) { year.value = year.max; year.oninput(); }
      const annualGrid = table("End of each year · " + currency, ["Year", "A value", "A paid in", "A growth", "B value", "B paid in", "B growth"]);
      for (let i = 0; i <= Number(year.max); i++) {
        annualGrid.add(String(i), results.flatMap(r => ["value", "contributions", "growth"].map(key => money(r.series?.[i]?.[key]))));
      }
      schedule.replaceChildren(annualGrid.container);
      if (standalone) return;
      stress.replaceChildren(node("h4", "Immediate downside · losses in " + currency),
        node("p", "Equal declines apply to covered real 1× longs at unchanged FX. Each scope is separate. Added loss compares the purchase with cash at the same assumed price. Excludes fees, cash, unsupported exposures and any omitted rows."));
      const validResult = results.find(r => !r.error);
      stress.hidden = !validResult;
      if (!validResult) return;
      const declines = [...new Set(results.flatMap(r => r.shocks?.map(s => s.percent) ?? []))].sort((x, y) => x - y);
      if (validResult.scopes.length === 3) stress.append(node("p", "Class coverage excludes " + validResult.unknown + " unclassified other rows."));
      for (const scope of validResult.scopes) {
        const losses = table(scope.label + " · " + (1 + scope.count) + " covered · " + scope.missing + " excluded", ["Decline", "A loss", "B loss"]);
        for (const d of declines) {
          losses.add(percent(d), results.map(r => r.error || !finite(scope.value + r.revised) ? "—" : money((scope.value + r.revised) * (d / 100))));
        }
        stress.append(losses.container);
      }
      if (validResult.scopes.length < 3) stress.append(node("p", "Combined class shock unavailable. Selected asset class unverified."));
    }

    inputs.addEventListener("input", event => {
      if (fields.some(f => f.price === event.target)) adoption.textContent = "";
      refresh();
    });
    refresh();
  }

  globalThis.PortfolioSimulator = Object.freeze({ render, marketValue, equity, simulate, accumulate, quote, clockRule });
})();
