// Historical observations remain separate from broker prices and account returns.
(() => {
  "use strict";
  const DAY = 86400000, MIN = 20;
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const validDate = d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && iso(d) === d;
  const numeric = Number.isFinite;
  const positive = n => numeric(n) && n > 0 && n <= 1e16;
  const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
  const check = test => { if (!test) throw new Error("Invalid historical evidence"); };
  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const percentChange = (value, base) => positive(base) && numeric(value) && numeric((value / base - 1) * 100) ? (value / base - 1) * 100 : null;

  function analyse(input) {
    const { prices, dates } = input;
    let peak = 0, maxDrawdown = null, last = -1;
    const returns = [], drawdowns = [];
    for (const [i, price] of prices.entries()) {
      if (positive(price)) { peak = Math.max(peak, price); last = i; }
      const depth = percentChange(price, peak);
      if (depth !== null) maxDrawdown = Math.min(maxDrawdown ?? 0, depth);
      drawdowns.push(depth);
      if (i) returns.push(positive(price) && positive(prices[i - 1]) ? Math.log(price) - Math.log(prices[i - 1]) : null);
    }
    const sample = returns.filter(numeric);
    const mean = average(sample);
    const volatility = sample.length < MIN ? null :
      100 * Math.sqrt(sample.reduce((ss, n) => ss + (n - mean) ** 2, 0) / (sample.length - 1));
    const momentum = last >= MIN && returns.slice(last - MIN, last).every(numeric) ? percentChange(prices[last], prices[last - MIN]) : null;
    const observed = prices.filter(positive).length;
    return { ...input, returns, drawdowns, observed, count: sample.length, asOf: dates[last] ?? null,
      volatility, momentum, maxDrawdown: observed >= 2 ? maxDrawdown : null, drawdown: observed >= 2 ? drawdowns[last] : null };
  }

  function correlate(a, b, includeRolling = true) {
    if (a.calendar !== b.calendar || a.exchange !== b.exchange || a.currency !== b.currency || a.basis !== b.basis ||
        a.dates.length !== b.dates.length || a.dates.some((date, i) => date !== b.dates[i])) return null;
    const common = [];
    for (const [i, x] of a.returns.entries()) {
      const y = b.returns[i];
      if (numeric(x) && numeric(y)) common.push({ i, x, y });
    }
    const summary = list => {
      const n = list.length;
      let r = null;
      if (n >= MIN) {
        const mx = average(list.map(p => p.x)), my = average(list.map(p => p.y));
        let xx = 0, yy = 0, xy = 0;
        for (const { x, y } of list) {
          xx += (x - mx) ** 2;
          yy += (y - my) ** 2;
          xy += (x - mx) * (y - my);
        }
        // Treat round-off around constant log returns as zero variance.
        if (xx > n * 1e-26 && yy > n * 1e-26) r = Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));
      }
      return { n, r, from: n ? a.dates[list[0].i] : null, to: n ? a.dates[list.at(-1).i + 1] : null };
    };
    const rolling = [];
    for (let i = MIN - 1; includeRolling && i < common.length; i++) {
      if (common[i].i - common[i - MIN + 1].i === MIN - 1) rolling.push({ ...summary(common.slice(i - MIN + 1, i + 1)), i: common[i].i + 1 });
    }
    return { ...summary(common), dropped: a.returns.length - common.length, rolling };
  }

  function publicSeries(payload) {
    check(exact(payload, ["ok", "data"]) && payload.ok === true && exact(payload.data, ["start", "end", "assets", "receivedAt"]));
    const { start, end, assets, receivedAt } = payload.data;
    check(validDate(start) && validDate(end) && start < end && Date.parse(end) - Date.parse(start) <= 1830 * DAY);
    check(typeof receivedAt === "string" && numeric(Date.parse(receivedAt)) && new Date(receivedAt).toISOString() === receivedAt &&
      end < receivedAt.slice(0, 10) && Date.parse(receivedAt) <= Date.now() + 60000 && exact(assets, ["BTC", "ETH"]));
    const dates = [];
    for (let d = Date.parse(start); d <= Date.parse(end); d += DAY) dates.push(iso(d));
    return ["BTC", "ETH"].map(symbol => {
      const records = new Map();
      check(Array.isArray(assets[symbol]) && assets[symbol].length <= dates.length);
      let previous = "";
      for (const row of assets[symbol]) {
        check(exact(row, ["date", "price", "supply", "cap", "transactions", "active"]) &&
          validDate(row.date) && row.date >= start && row.date <= end && row.date > previous &&
          [row.price, row.supply, row.cap].every(n => n === null || positive(n)) &&
          [row.active, row.transactions].every(n => n === null || (Number.isSafeInteger(n) && n >= 0)));
        previous = row.date;
        records.set(row.date, row);
      }
      return analyse({ symbol, dates, currency: "USD", basis: "PriceUSD", calendar: "Every UTC day", exchange: "Coin Metrics",
        prices: dates.map(d => records.get(d)?.price ?? null), records, receivedAt });
    });
  }

  // Local, non-networked subset of the finance-risk-diagnostics manifest.
  // Exact files are selected by the user. No path from a manifest is opened.
  const id = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(value);
  function assertVintage(stamp, calendar) {
    check(typeof stamp === "string" && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.test(stamp) &&
      validDate(stamp.slice(0, 10)) && Date.parse(stamp) <= Date.now());
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: calendar.timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(Date.parse(stamp));
    const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    check([p.year, p.month, p.day].join("-") + "T" + [p.hour, p.minute, p.second].join(":") >= calendar.sessions.at(-1) + "T" + calendar.close_time);
  }

  async function localSeries(files) {
    const manifest = files.filter(f => f.name.endsWith(".json"));
    check(manifest.length === 1 && files.length >= 2 && files.length <= 13 && new Set(files.map(f => f.name)).size === files.length &&
      files.reduce((size, f) => size + f.size, 0) <= 8_000_000 && manifest[0].size <= 300000);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const text = decoder.decode(await manifest[0].arrayBuffer());
    const data = JSON.parse(text);
    // Only simple ASCII metadata is accepted. A canonical round trip rejects
    // duplicate keys before any series are used.
    check(!text.includes("\\") && JSON.stringify(data) === text.replace(/\s/g, ""));
    check(exact(data, ["schema_version", "calendar", "series"]) && data.schema_version === 1 && Array.isArray(data.series) &&
      data.series.length === files.length - 1);
    const c = data.calendar;
    check(exact(c, ["id", "timezone", "session", "close_time", "source", "source_as_of", "sessions"]) &&
      id(c.id) && id(c.source) && typeof c.timezone === "string" && /^(UTC|[A-Za-z_]+\/[A-Za-z_]+)$/.test(c.timezone) &&
      c.session === "regular" && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(c.close_time) &&
      Array.isArray(c.sessions) && c.sessions.length >= 2 && c.sessions.length <= 8000 &&
      c.sessions.every((date, i) => validDate(date) && (!i || date > c.sessions[i - 1])));
    assertVintage(c.source_as_of, c);
    const calendar = [c.id, c.timezone, c.session, c.close_time, c.source, c.source_as_of].join(" · ");
    const out = [], seen = new Set(), consumed = new Set();
    const index = new Map(c.sessions.map((date, i) => [date, i]));
    for (const s of data.series) {
      check(exact(s, ["symbol", "exchange", "currency", "csv", "sha256", "source", "source_as_of", "timestamp_meaning",
        "price_basis", "volume_basis", "raw_close_basis", "calendar_id"]) && id(s.symbol) && /^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(s.symbol) &&
        !seen.has(s.symbol) && !["BTC", "ETH"].includes(s.symbol) && id(s.exchange) && /^[A-Z0-9]{4}$/.test(s.exchange) &&
        typeof s.currency === "string" && /^[A-Z]{3}$/.test(s.currency) && !["XXX", "GBX", "ZAC"].includes(s.currency) &&
        id(s.csv) && s.csv.endsWith(".csv") && !consumed.has(s.csv) && typeof s.sha256 === "string" && /^[a-f0-9]{64}$/.test(s.sha256) &&
        id(s.source) && s.timestamp_meaning === "exchange_session_date" && ["split_adjusted", "total_return_adjusted"].includes(s.price_basis) &&
        ["reported_shares", "unknown"].includes(s.volume_basis) && ["unadjusted", "unknown"].includes(s.raw_close_basis) && s.calendar_id === c.id);
      assertVintage(s.source_as_of, c);
      const file = files.find(f => f.name === s.csv);
      check(file);
      const bytes = await file.arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      check([...digest].map(b => b.toString(16).padStart(2, "0")).join("") === s.sha256);
      consumed.add(s.csv);
      seen.add(s.symbol);
      const lines = decoder.decode(bytes).split(/\r?\n/);
      if (lines.at(-1) === "") lines.pop();
      const header = lines.shift();
      check(["date,close,volume", "date,close,volume,raw_close"].includes(header) && lines.length <= c.sessions.length);
      const prices = Array(c.sessions.length).fill(null);
      let last = -1;
      for (const line of lines) {
        const [date, ...values] = line.split(",");
        const i = index.get(date);
        check(i > last && values.length === header.split(",").length - 1 && values.every((v, j) => v === "" ||
          (v.length <= 48 && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && (j === 1 ? numeric(Number(v)) : positive(Number(v))))));
        prices[i] = values[0] === "" ? null : Number(values[0]);
        last = i;
      }
      out.push(analyse({ symbol: s.symbol, exchange: s.exchange, currency: s.currency, basis: s.price_basis,
        calendar, dates: c.sessions, prices, source: s.source, receivedAt: s.source_as_of }));
    }
    return out;
  }

  let cryptoSeries = [], local = [], matches = new WeakMap(), generation = 0, active = null, notice = "";
  function reset() {
    generation++;
    active?.abort();
    active = null;
    cryptoSeries = [];
    local = [];
    matches = new WeakMap();
    notice = "";
  }
  function linked(row) {
    if (!row || row.fieldReasons?.symbol) return null;
    if (matches.has(row)) {
      if (compatible(row, matches.get(row))) return matches.get(row);
      matches.delete(row);
    }
    const research = globalThis.PortfolioResearch?.describe(row);
    return research?.confirmed && research.assetClass === "Crypto"
      ? cryptoSeries.find(s => s.symbol === row.symbol) : null;
  }
  function compatible(row, candidate) {
    if (!candidate || row.fieldReasons?.symbol || row.symbol !== candidate.symbol) return false;
    // Revalidate even a previously confirmed file after a research refresh.
    // The shared resolver includes publications, SEC frames and issuer conflicts.
    if (!globalThis.PortfolioResearch?.listing) return false;
    const listing = globalThis.PortfolioResearch.listing(row);
    if (listing?.conflict || [listing?.assetClass, row.assetClass].some(cls => cls && !["Equity", "ETF"].includes(cls))) return false;
    if (listing && (candidate.currency !== "USD" || row.assetClass && listing.assetClass !== row.assetClass)) return false;
    const aliases = new Map([["NASDAQ", "XNAS"], ["NASDAQ STOCK MARKET", "XNAS"], ["NYSE ARCA", "ARCX"],
      ["NYSE", "XNYS"], ["NEW YORK STOCK EXCHANGE", "XNYS"], ["LONDON STOCK EXCHANGE", "XLON"], ["ASX", "XASX"]]);
    const sameVenue = name => !name || candidate.exchange === (aliases.get(name.toUpperCase()) ?? name.toUpperCase());
    return sameVenue(row.exchangeName) && sameVenue(listing?.exchange) &&
      (!row.assetCurrency || candidate.currency === row.assetCurrency);
  }
  function describe(row) {
    const s = linked(row);
    return { momentum: s?.momentum ?? null, volatility: s?.volatility ?? null, drawdown: s?.drawdown ?? null, asOf: s?.asOf ?? null };
  }
  const format = n => !numeric(n) ? "—" : n !== 0 && Math.abs(n) < 0.0001 ? String(n) : n.toLocaleString("en-AU", { maximumFractionDigits: 4 });
  const pct = n => numeric(n) ? format(n) + "%" : "—";
  function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  const note = text => node("p", text, "pi-note");
  function button(text, fn) {
    const b = node("button", text, "pi-button");
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function link(label, url) {
    const n = node("a", label);
    n.href = url;
    n.target = "_blank";
    n.rel = "noopener noreferrer";
    const source = node("span", undefined, "pi-h-link");
    source.append(n, node("code", url));
    return source;
  }
  function table(root, title, columns, rows) {
    const wrap = node("div", undefined, "pi-scroll");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", title);
    if (title !== "Correlation heatmap") wrap.classList.add("pi-h-records");
    const grid = node("table"), head = node("thead"), line = node("tr"), body = node("tbody");
    for (const col of columns) line.append(node("th", col));
    head.append(line);
    for (const cells of rows) {
      const tr = node("tr");
      for (const [i, value] of cells.entries()) {
        const td = node("td");
        td.dataset.label = columns[i];
        td.append(value ?? "—");
        tr.append(td);
      }
      body.append(tr);
    }
    grid.append(head, body);
    grid.setAttribute("aria-label", title);
    wrap.append(grid);
    root.append(wrap);
  }
  function graph(root, values, dates, label, low, high, formatter, data, timeAxis = false) {
    const chart = node("div", undefined, "pi-h-chart");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 800 160");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("preserveAspectRatio", "none");
    const start = Date.parse(dates[0]), span = Date.parse(dates.at(-1)) - start;
    const x = i => 800 * (timeAxis ? (Date.parse(dates[i]) - start) / span : i / (dates.length - 1));
    let path = "", gap = true;
    values.forEach((v, i) => {
      if (timeAxis && i && Date.parse(dates[i]) - Date.parse(dates[i - 1]) > DAY * (data[i] === "OneWeek" ? 7.5 : 1.5)) gap = true;
      if (numeric(v)) path += (gap ? "M" : "L") + x(i).toFixed(2) + " " + (3 + 154 * (high - v) / (high - low)).toFixed(2);
      gap = !numeric(v);
    });
    const curve = document.createElementNS(svg.namespaceURI, "path");
    curve.setAttribute("d", path);
    const cursor = document.createElementNS(svg.namespaceURI, "line");
    cursor.setAttribute("y1", "0");
    cursor.setAttribute("y2", "160");
    cursor.setAttribute("stroke", "var(--muted)");
    svg.append(curve, cursor);
    const slider = node("input"), output = node("output");
    Object.assign(slider, { type: "range", min: 0, max: dates.length - 1, value: dates.length - 1 });
    slider.setAttribute("aria-label", label + " observation");
    function inspect() {
      const i = slider.valueAsNumber;
      cursor.setAttribute("x1", x(i));
      cursor.setAttribute("x2", x(i));
      output.textContent = dates[i] + " · " + formatter(values[i]);
      slider.setAttribute("aria-valuetext", output.textContent);
    }
    inspect();
    slider.addEventListener("input", inspect);
    const detail = node("details");
    detail.append(node("summary", "Accessible values by date"));
    detail.addEventListener("toggle", () => {
      if (detail.open && detail.children.length === 1) table(detail, label, [timeAxis ? "Candle start" : "End date", label, "Input"], dates.map((d, i) => [d, formatter(values[i]), data[i]]));
    });
    const scale = timeAxis ? format : formatter;
    chart.append(node("h4", label), note(dates[0].slice(0, 10) + " to " + dates.at(-1).slice(0, 10) +
      " · scale " + scale(low) + " – " + scale(high)), svg, slider, output, detail);
    root.append(chart);
  }

  function comparisons(root, list) {
    if (list.length < 2) { root.append(note("Two comparable series are required for correlations.")); return; }
    root.append(node("h3", "Daily correlation"), note("Pearson r on identical adjacent log returns. Blue indicates positive and amber negative. A dash means incompatible inputs, fewer than 20 shared returns or effectively zero variance. Samples may differ."));
    const chart = node("div"), pairs = [], matrix = list.map(s => [s.symbol]);
    const choose = (a, b, pair) => {
      chart.replaceChildren();
      const values = Array(a.dates.length).fill(null);
      const starts = Array(a.dates.length).fill("Gap / short window");
      for (const win of pair.rolling) {
        values[win.i] = win.r;
        starts[win.i] = "From " + win.from;
      }
      if (pair.rolling.length) graph(chart, values, a.dates, a.symbol + " / " + b.symbol + " · rolling 20 returns", -1, 1, format, starts);
      else chart.append(note("No complete 20-return rolling window."));
    };
    let first = true;
    for (let i = 0; i < list.length; i++) {
      matrix[i][i + 1] = "·";
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        // Only the first chart needs rolling windows until another pair is selected.
        const result = correlate(a, b, first);
        const name = a.symbol + " / " + b.symbol;
        const control = result ? button(name, () => choose(a, b, correlate(a, b))) : name;
        pairs.push([control, result ? format(result.r) : "Incompatible", result?.from, result?.to, result?.n, result?.dropped]);
        if (result && result.rolling.length && first) { choose(a, b, result); first = false; }
        for (const [p, q] of [[i, j], [j, i]]) {
          const r = result?.r;
          matrix[p][q + 1] = node("span", numeric(r) ? r.toFixed(3) : "—", !numeric(r) ? "" : r < 0 ? "pi-h-neg" : "pi-h-pos");
        }
      }
    }
    table(root, "Correlation heatmap", ["Series", ...list.map(s => s.symbol)], matrix);
    root.append(note("Select a compatible pair to inspect the trailing 20 consecutive returns at each date."));
    table(root, "Correlation evidence", ["Pair", "r", "First", "Last", "Shared", "Dropped"], pairs);
    root.append(chart);
  }

  function observations(root, s) {
    const prices = s.prices;
    const changes = [];
    for (let i = 0; i < prices.length; i++) {
      if (!positive(prices[i])) continue;
      const year = s.dates[i].slice(0, 4);
      if (changes.at(-1)?.year !== year) changes.push({ year, from: i });
      changes.at(-1).to = i;
    }
    if (changes.length) {
      root.append(node("h4", "Price history by observed year · " + s.currency));
      table(root, "Yearly price context", ["From", "To", "First", "Last", "Change"], changes.map(({ from, to }) =>
        [s.dates[from], s.dates[to], format(prices[from]), format(prices[to]), from < to ? pct(percentChange(prices[to], prices[from])) : "—"]));
      graph(root, s.drawdowns, s.dates, s.symbol + " drawdown from observed peak", -100, 0, pct, prices.map(v => s.currency + " " + format(v)));
    }
    if (s.records) {
      root.append(node("h4", "Network activity · " + s.symbol), note("Last available observation and value 30 UTC days earlier. Active addresses are not people. Supply and market capitalisation follow Coin Metrics conventions. No realised value, MVRV or holder classification is inferred."));
      table(root, "Network metrics", ["Metric", "Observed", "Latest", "30 days earlier", "Change"],
        [["Market cap USD", "cap"], ["Supply " + s.symbol, "supply"], ["Active addresses", "active"], ["Transactions", "transactions"]].map(([label, field]) => {
          const row = [...s.records.values()].reverse().find(item => numeric(item[field]));
          const past = row && s.records.get(iso(Date.parse(row.date) - 30 * DAY))?.[field];
          return [label, row?.date, format(row?.[field]), format(past), pct(percentChange(row?.[field], past))];
        }));
    }
  }


  // A broker candle is descriptive only. This path never feeds analyse(),
  // portfolio valuation, or any public-source adapter.
  function brokerHistory(panel, row) {
    if (row.fieldReasons?.symbol || !row.symbol || !globalThis.loadHoldingHistory) {
      panel.append(note("Broker chart unavailable. A verified instrument symbol is required."));
      return;
    }
    const chart = node("div"), controls = node("div", undefined, "pi-presets");
    const status = note("Choose a window to request eToro prices. Coverage depends on the returned candles.");
    status.setAttribute("role", "status");
    controls.append(node("strong", "eToro chart"));
    const periods = [["1m", "1 month"], ["1y", "1 year"], ["5y", "5 years"], ["max", "Max window"]];
    let loading = false;
    const buttons = periods.map(([period, title]) => button(title, async () => {
      const ticket = generation;
      if (!chart.isConnected || loading) return;
      loading = true;
      for (const control of buttons) {
        control.setAttribute("aria-disabled", "true");
        control.setAttribute("aria-pressed", String(control.textContent === title));
      }
      status.textContent = "Loading " + row.symbol + "…";
      chart.replaceChildren();
      try {
        const result = await globalThis.loadHoldingHistory(row, period);
        if (!chart.isConnected || generation !== ticket) return;
        const { points, cache } = result;
        const dates = points.map(p => p.at), closes = points.map(p => p.close);
        const expiry = Date.parse(cache.expiresAt);
        const evidence = points.length + " " + (result.interval === "OneDay" ? "daily" : "weekly") +
          " candles · fetched " + cache.cachedAt.slice(0, 19).replace("T", " ") + " UTC · candle starts in UTC";
        const stale = cache.state === "stale" || Date.now() >= expiry;
        status.textContent = (stale ? "Stale · " : "") + evidence;
        if (!stale) setTimeout(() => {
          if (status.isConnected && status.textContent === evidence) status.textContent = "Expired · " + evidence;
        }, expiry - Date.now() + 1);
        if (points.length < 2) {
          chart.append(note("Only one observation returned · " + dates[0] + " · close " + closes[0]));
          return;
        }
        const minimum = Math.min(...closes), maximum = Math.max(...closes);
        const padding = minimum === maximum ? Math.max(1, maximum * .01) : 0;
        graph(chart, closes, dates, row.symbol + " · eToro close · unit unverified", minimum - padding, maximum + padding,
          String, points.map(() => result.interval), true);
      } catch (error) {
        if (!chart.isConnected || generation !== ticket) return;
        status.textContent = error?.status === 429 ? "Rate limited. Retry later." :
          "No verified chart returned for this symbol and window. Try another window or inspect the connection.";
      } finally {
        loading = false;
        for (const control of buttons) control.setAttribute("aria-disabled", "false");
      }
    }));
    controls.append(...buttons);
    panel.append(controls, status, chart, note("Breaks include market closures and missing intervals. Currency, session, completion and adjustments are unverified. Excluded from risk calculations and portfolio returns."));
  }

  function diagnostics(root, series) {
    const metrics = node("dl", undefined, "pi-h-metrics");
    for (const [name, value] of [
      ["20 intervals", pct(series.momentum)], ["Daily volatility", pct(series.volatility)],
      ["Drawdown", pct(series.drawdown)], ["Worst drawdown", pct(series.maxDrawdown)],
    ]) {
      const group = node("div");
      group.append(node("dt", name), node("dd", value));
      metrics.append(group);
    }
    root.append(metrics, note(series.observed + " prices · " + (series.dates.length - series.observed) +
      " gaps · " + series.count + " adjacent returns · last price " + (series.asOf ?? "unavailable")));
  }

  function render(root, ctx) {
    const panel = node("section", undefined, "pi-history");
    root.replaceChildren(panel);
    const row = ctx.row;
    panel.append(node("h3", row ? row.symbol + " · instrument history" : "Public instrument histories"));
    const riskHistory = node("div");
    let previous;
    function recheck() {
      if (!row) return;
      const match = linked(row);
      const candidate = local.find(s => s.symbol === row.symbol);
      const confirmable = compatible(row, candidate);
      if (previous && previous.match === match && previous.confirmable === confirmable) return;
      if (previous) riskHistory.replaceChildren();
      previous = { match, confirmable };
      if (match) {
        riskHistory.append(note((match.records ? "Coin Metrics · confirmed identity" : "Local assertion · " + match.source) +
          " · " + match.currency + " · " + match.basis + " · " + match.receivedAt));
        diagnostics(riskHistory, match);
        observations(riskHistory, match);
      } else {
        riskHistory.append(note("No compatible linked risk history. Volatility, drawdown and correlations are unavailable for this holding."));
        if (confirmable) {
          riskHistory.append(button("Confirm same equity or ETF listing · " + row.symbol + " · " + candidate.exchange + " · " + candidate.currency,
            () => {
              if (compatible(row, candidate)) matches.set(row, candidate);
              recheck();
            }));
        } else if (candidate) {
          riskHistory.append(note("Local series excluded. Check the issuer, class, venue and currency against Research."));
        } else if (["BTC", "ETH"].includes(row.symbol) && row.assetClass === "Crypto") {
          riskHistory.append(note("Confirm the token in Research and load the public comparison below."));
        }
      }
    }
    if (row) {
      recheck();
      panel.append(riskHistory);
      brokerHistory(panel, row);
    }
    const status = note(notice);
    status.setAttribute("role", "status");
    const actions = node("div", undefined, "pi-presets");
    async function load(files) {
      if (active) return;
      const ticket = generation;
      const request = new AbortController();
      active = request;
      if (!files) cryptoSeries = [];
      notice = files ? "Validating local files…" : "Loading public history…";
      ctx.refresh();
      try {
        if (files) {
          const result = await localSeries(files);
          if (ticket !== generation) return;
          local = result;
          matches = new WeakMap();
          notice = "Local hashes match. Check listing and source declarations before linking.";
        } else {
          const response = await fetch("/api/research/crypto-history", { method: "GET", signal: request.signal, credentials: "omit", redirect: "error", cache: "no-store" });
          if (ticket !== generation) return;
          if (response.status === 429) { notice = "Rate limited. Public series cleared. Retry later."; return; }
          check(response.ok);
          const result = publicSeries(await response.json());
          if (ticket !== generation) return;
          cryptoSeries = result;
          notice = "Public comparison loaded. Dates and gaps are shown below.";
        }
      } catch {
        if (ticket === generation) notice = files ? "Import rejected. Check file selection, hashes, dates and format. Prior series unchanged."
          : "Public history unavailable. Public series cleared.";
      } finally {
        if (ticket === generation) { active = null; ctx.refresh(); }
      }
    }
    const fetchButton = button("Load BTC + ETH history", () => load());
    fetchButton.disabled = Boolean(active);
    actions.append(fetchButton);
    const provider = note("Optional fixed request for five years of completed UTC days. No account input is sent. Coin Metrics PriceUSD is the daily USD reference price at UTC day end, excluding distributions.");
    const sources = node("details");
    sources.append(node("summary", "Public sources and terms"),
      note("Inside Yogi OS, select and copy a URL to visit the publisher."),
      link("Coin Metrics Community", "https://community-api.coinmetrics.io/v4/"),
      link("PriceUSD", "https://github.com/coinmetrics/docs-website/blob/master/asset-metrics/market/priceusd.md"),
      link("Non-commercial use", "https://creativecommons.org/licenses/by-nc/4.0/"));
    const details = node("details");
    const pick = node("input");
    Object.assign(pick, { type: "file", multiple: true, accept: ".json,.csv", disabled: Boolean(active) });
    pick.setAttribute("aria-label", "Choose public history manifest and CSV files");
    pick.addEventListener("change", () => { if (pick.files.length) void load(Array.from(pick.files)); });
    details.append(node("summary", "Compare local public equity or ETF histories"),
      note("Choose a finance-risk-diagnostics v1 manifest and its CSV files together. Use public data you have rights to analyse. Session only. Import replaces the previous local set. No upload. SHA-256 checks file consistency only. Source, listing, adjustments, calendar completeness and finalisation remain user assertions."),
      note("Use simple file names, UTC Z vintages, regular sessions, four-character market codes and major currencies. Supply every expected session including missing closes. Up to 12 symbols, 8,000 sessions and 8 MB total."),
      node("pre", '{"schema_version":1,"calendar":{"id":"…","timezone":"…","session":"regular","close_time":"HH:MM:SS","source":"…","source_as_of":"…","sessions":["YYYY-MM-DD","…"]},"series":[{"symbol":"…","exchange":"…","currency":"…","csv":"….csv","sha256":"…","source":"…","source_as_of":"…","timestamp_meaning":"exchange_session_date","price_basis":"split_adjusted","volume_basis":"unknown","raw_close_basis":"unknown","calendar_id":"…"}]}'),
      note("CSV header date,close,volume with optional raw_close. Blank for unavailable values. Split-adjusted excludes distributions. Use total_return_adjusted for reinvested distributions. Volume and raw_close are unused."), pick);
    const crypto = node("details");
    crypto.open = !row || row.assetClass === "Crypto";
    crypto.append(node("summary", "Public BTC and ETH comparison"), provider, actions, sources);
    panel.append(details, crypto, status);
    const list = [...cryptoSeries, ...local];
    if (list.length || active) panel.append(button("Clear histories", () => { reset(); ctx.refresh(); }));
    if (!list.length) return recheck;
    panel.append(node("h3", "Comparison series · independent of portfolio returns"), note("Momentum uses 20 consecutive price intervals. Daily volatility is the sample standard deviation of adjacent log returns, with at least 20 returns. Missing sessions break returns. Current and worst drawdowns compare observed prices to the running high. Gaps may conceal peaks and losses. Dashes mean unavailable."));
    const inspect = node("section", undefined, "pi-card");
    const select = s => {
      inspect.hidden = false;
      inspect.replaceChildren(node("h3", s.symbol + " · " + (s.source ?? "Coin Metrics") + " · " + s.basis),
        note(s.calendar + " · " + s.exchange + " · " + s.currency + " · requested " + s.dates[0] + " to " + s.dates.at(-1) +
          (s.source ? " · local snapshot " : " · fetched ") + s.receivedAt));
      diagnostics(inspect, s);
      observations(inspect, s);
    };
    table(panel, "Price history coverage", ["Inspect", "Last price date", "Prices", "Missing", "Returns", "Momentum", "Daily vol.", "Drawdown", "Worst", "Source"],
      list.map(s => [button(s.symbol, () => select(s)), s.asOf, s.observed, s.dates.length - s.observed, s.count, pct(s.momentum), pct(s.volatility), pct(s.drawdown),
        pct(s.maxDrawdown), s.source ? "Local assertion" : s.asOf === iso(Date.now() - DAY) ? "Public · through yesterday" : "Public · stale / partial"]));
    inspect.hidden = true;
    if (!row) select(list[0]);
    panel.append(inspect, note("Only identical market, currency, session calendar and adjustment basis qualify. Comparisons are descriptive. Low correlation does not guarantee diversification."));
    comparisons(panel, list);
    return recheck;
  }

  globalThis.PortfolioHistory = Object.freeze({ render, describe, reset, analyse, correlate, publicSeries, localSeries, compatible });
})();
