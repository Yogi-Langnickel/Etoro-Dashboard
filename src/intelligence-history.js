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

  const tokens = new Map([
    ["BTC", "Bitcoin"], ["ETH", "Ethereum"], ["LTC", "Litecoin"], ["XRP", "XRP"], ["DOGE", "Dogecoin"], ["ADA", "Cardano"],
    ["SOL", "Solana"], ["BCH", "Bitcoin Cash"], ["DOT", "Polkadot"], ["LINK", "Chainlink"], ["AVAX", "Avalanche"], ["XLM", "Stellar"]
  ]);
  const network = symbol => ["BTC", "ETH"].includes(symbol);
  function publicSeries(payload) {
    check(exact(payload, ["ok", "data"]) && payload.ok === true &&
      exact(payload.data, ["start", "end", "assets", "receivedAt", "limited", "failed"]));
    check(typeof payload.data.limited === "boolean" && Number.isInteger(payload.data.failed) &&
      payload.data.failed >= (payload.data.limited ? 1 : 0) && payload.data.failed < 6);
    const { start, end, assets, receivedAt } = payload.data;
    check(validDate(start) && validDate(end) && start < end && Date.parse(end) - Date.parse(start) <= 3655 * DAY);
    check(typeof receivedAt === "string" && numeric(Date.parse(receivedAt)) && new Date(receivedAt).toISOString() === receivedAt &&
      end < receivedAt.slice(0, 10) && Date.parse(receivedAt) <= Date.now() + 60000 && exact(assets, [...tokens.keys()]));
    const dates = [];
    for (let d = Date.parse(start); d <= Date.parse(end); d += DAY) dates.push(iso(d));
    return [...tokens.keys()].map(symbol => {
      const records = new Map();
      check(Array.isArray(assets[symbol]) && assets[symbol].length <= dates.length);
      let previous = "";
      for (const row of assets[symbol]) {
        check(exact(row, ["date", "price", "supply", "cap", "transactions", "active"]) &&
          validDate(row.date) && row.date >= start && row.date <= end && row.date > previous &&
          [row.price, row.supply, row.cap].every(n => n === null || positive(n)) &&
          [row.active, row.transactions].every(n => n === null || (Number.isSafeInteger(n) && n >= 0)));
        if (!network(symbol)) check([row.supply, row.cap, row.active, row.transactions].every(v => v === null));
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
        !seen.has(s.symbol) && !tokens.has(s.symbol) && id(s.exchange) && /^[A-Z0-9]{4}$/.test(s.exchange) &&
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

  let confirmedTokens = new WeakSet();
  let cryptoSeries = [], retained = [], local = [], matches = new WeakMap(), generation = 0, active = null, notice = "";
  function reset() {
    globalThis.PortfolioMarket?.reset();
    generation++;
    fxRequest?.abort();
    fxRequest = null;
    archive = null;
    fxNotice = "";
    active?.abort();
    active = null;
    cryptoSeries = [];
    retained = [];
    confirmedTokens = new WeakSet();
    local = [];
    matches = new WeakMap();
    notice = "";
  }
  // PriceUSD is a protocol reference price, distinct from a trading pair.
  // Approval binds to one snapshot row and cannot override a conflicting listing.
  function nativeToken(row) {
    if (!tokens.has(row?.symbol) || row.fieldReasons?.symbol || row.assetClass !== "Crypto" || row.assetCurrency !== "USD" ||
        !["CRYPTO", "CRYPTOCURRENCY", "CRYPTOCURRENCIES", "DIGITAL CURRENCY"].includes(row.exchangeName?.toUpperCase()) ||
        !globalThis.PortfolioResearch?.listing) return false;
    const listing = globalThis.PortfolioResearch.listing(row);
    if (listing && (listing.conflict || listing.assetClass !== "Crypto")) return false;
    const name = row.displayName?.toUpperCase();
    return name === tokens.get(row.symbol).toUpperCase() || (row.symbol === "XRP" && name === "RIPPLE") ||
      (row.symbol === "XLM" && name === "STELLAR LUMENS");
  }
  function linked(row) {
    if (!row || row.fieldReasons?.symbol) return null;
    if (matches.has(row)) {
      if (compatible(row, matches.get(row))) return matches.get(row);
      matches.delete(row);
    }
    if (!nativeToken(row)) {
      confirmedTokens.delete(row);
      return null;
    }
    const research = globalThis.PortfolioResearch?.describe(row);
    return confirmedTokens.has(row) || (research?.confirmed && research.assetClass === "Crypto")
      ? cryptoSeries.find(s => s.symbol === row.symbol) : null;
  }
  function compatible(row, candidate) {
    if (!candidate || tokens.has(candidate.symbol) || row.fieldReasons?.symbol || row.symbol !== candidate.symbol) return false;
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
    return { momentum: s?.momentum ?? null, volatility: s?.volatility ?? null, drawdown: s?.drawdown ?? null, asOf: s?.asOf ?? null,
      confirmable: !s && nativeToken(row) && cryptoSeries.some(series => series.symbol === row.symbol),
      provider: s?.source ? "Local assertion" : s?.records ? "Coin Metrics" : null,
      first: s?.dates.find((_, i) => positive(s.prices[i])) ?? null, count: s?.count ?? 0,
      gaps: s ? s.dates.length - s.observed : null };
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

  // Each endpoint uses its own indicative cross. No interpolation, current
  // FX, assumed execution time, or conversion of undated reporting months.
  let archive = null, fxRequest = null, fxNotice = "";
  const fxStatus = () => fxNotice || "Load historical FX in Coverage.";
  const fxSource = "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html";
  function fxDay(date) {
    const utc = new Date(date);
    if ([0, 6].includes(utc.getUTCDay()) || ["01-01", "05-01", "12-25", "12-26"].includes(date.slice(5))) return false;
    // Match the server's modern TARGET calendar (Gregorian Easter).
    const year = utc.getUTCFullYear(), a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const offset = h + l - 7 * m + 114;
    const sunday = Date.UTC(year, Math.floor(offset / 31) - 1, offset % 31 + 1);
    return utc.getTime() !== sunday - 2 * DAY && utc.getTime() !== sunday + DAY;
  }
  function readArchive(payload) {
    check(exact(payload, ["ok", "data"]) && payload.ok === true &&
      exact(payload.data, ["source", "basis", "receivedAt", "expected", "rows"]));
    const { source, basis, receivedAt, expected, rows } = payload.data;
    check(source === "ECB" && basis === "units-per-EUR" && validDate(expected) &&
      typeof receivedAt === "string" && numeric(Date.parse(receivedAt)) && new Date(receivedAt).toISOString() === receivedAt &&
      Date.parse(receivedAt) <= Date.now() + 60000 && expected <= receivedAt.slice(0, 10) &&
      Array.isArray(rows) && rows.length >= 2 && rows.length <= 6500);
    const quotes = new Map();
    let previous;
    for (const row of rows) {
      check(exact(row, ["date", "rates"]) && validDate(row.date) && fxDay(row.date) &&
        row.date >= "2010-01-01" && row.date <= receivedAt.slice(0, 10) && (!previous || row.date < previous) &&
        row.rates && typeof row.rates === "object" && !Array.isArray(row.rates));
      for (const [code, value] of Object.entries(row.rates)) {
        check(["AUD", "USD", "GBP", "CHF", "JPY", "CAD", "NZD", "HKD", "SEK", "NOK"].includes(code) && positive(value) && value <= 1e9);
      }
      previous = row.date;
      quotes.set(row.date, { ...row.rates, EUR: 1 });
    }
    return { quotes, receivedAt, expected, last: rows[0].date };
  }
  function rateAt(date, currency) {
    if (!validDate(date) || date >= iso(Date.now())) return null;
    if (currency === "AUD") return { date, rate: 1 };
    // Only known TARGET closures can move this date. A missing weekday stays unavailable.
    while (!fxDay(date)) date = iso(Date.parse(date) - DAY);
    const rates = archive?.quotes.get(date);
    const code = currency === "GBX" ? "GBP" : currency;
    if (!positive(rates?.AUD) || !positive(rates?.[code])) return null;
    const rate = rates.AUD / rates[code] / (currency === "GBX" ? 100 : 1);
    return positive(rate) ? { date, rate } : null;
  }
  function attribution(from, to, first, last, currency) {
    if (!positive(first) || !positive(last) || from >= to) return null;
    const start = rateAt(from, currency), end = rateAt(to, currency);
    if (!start || !end) return null;
    const asset = (last / first - 1) * 100, fx = (end.rate / start.rate - 1) * 100;
    const interaction = asset * fx / 100;
    const aud = (last * end.rate / (first * start.rate) - 1) * 100;
    if (![asset, fx, interaction, aud].every(numeric)) return null;
    return { asset, fx, interaction, aud, from, to, startRate: start.rate, endRate: end.rate,
      startDate: start.date, endDate: end.date };
  }
  function audPerformance(performance, column = 1) {
    const rows = performance?.rows;
    if (!Array.isArray(rows) || rows.length < 2 || !rows.every(([date], i) =>
      validDate(date) && (!i || date > rows[i - 1][0]))) return null;
    return attribution(rows[0][0], rows.at(-1)[0], rows[0][column], rows.at(-1)[column], "USD");
  }
  function audTrailing(series, months) {
    const window = trailing(series, months);
    if (!window) return null;
    return attribution(window.from, window.to, series.prices[series.dates.indexOf(window.from)],
      series.prices.at(-1), series.currency);
  }
  function attributionNotes(root, currency) {
    root.append(note("AUD return = asset return + currency return + their interaction (asset × currency in decimals). Rounding can affect displayed totals."));
    if (currency === "AUD") return root.append(note("AUD listing. No FX conversion."));
    root.append(note("Calculated from ECB reference rates, AUD per EUR ÷ " + currency +
      " per EUR. Indicative only, generally published around 16:00 CET. Uses completed calendar dates, stepping back only over weekends and TARGET holidays. Missing dates or currencies stay unavailable. Rates and market closes are not simultaneous. Excludes investor fees and tax."),
      note(fxStatus()), link("ECB reference rates", fxSource));
  }
  function rateLabel(value, start) {
    return value ? (start ? value.startDate : value.endDate) + " · " + format(start ? value.startRate : value.endRate) : "—";
  }
  // An issuer's annualised return is one observation for the entire horizon.
  // Do not invent annual prices or infer intermediate drawdowns from it.
  function fundPerformance(rec, years, basis = "nav") {
    if (rec?.assetClass !== "ETF" || !rec.annualized || !validDate(rec.asOf) ||
        ![1, 3, 5, 10].includes(years) || !["nav", "market"].includes(basis)) return null;
    const to = rec.asOf, from = (Number(to.slice(0, 4)) - years) + to.slice(4);
    const [, nav, index] = years === 1 ? [1, rec.nav, rec.index] : rec.annualized.find(row => row[0] === years) ?? [];
    const rate = basis === "market" ? rec.marketAnnualized?.[years] : nav;
    if (!validDate(from) || !numeric(rate) || !numeric(index) || rate <= -100 || index <= -100) return null;
    const final = 100 * (1 + rate / 100) ** years, reference = 100 * (1 + index / 100) ** years;
    if (!positive(final) || !positive(reference)) return null;
    return { from, to, asset: final - 100, benchmark: reference - 100,
      change: attribution(from, to, 100, final, "USD"), benchmarkChange: attribution(from, to, 100, reference, "USD") };
  }
  function illustration(root, period) {
    const { from, to, asset, benchmark, change, benchmarkChange } = period;
    const amount = value => numeric(value) ? (10000 * (1 + value / 100)).toLocaleString("en-AU", { maximumFractionDigits: 2 }) : "—";
    root.replaceChildren(node("h4", from + " to " + to + " · cumulative return"),
      note("USD " + pct(asset) + " · benchmark " + pct(benchmark) + " · difference " + format(asset - benchmark) + " pp"));
    if (!change || !benchmarkChange) {
      root.append(note("AUD illustration needs exact dates and compatible rates."));
      return;
    }
    root.append(node("strong", "AUD 10,000 → AUD " + amount(change.aud) + " · " + pct(change.aud)),
      note("Benchmark AUD " + amount(benchmarkChange.aud) + " · " + pct(benchmarkChange.aud)),
      note("Asset " + pct(asset) + " + FX " + pct(change.fx) + " + interaction " + format(change.interaction) + " pp."),
      note("ECB dates and AUD per USD · " + rateLabel(change, true) + " → " + rateLabel(change, false)));
  }
  function fundPanel(panel, rec) {
    if (!fundPerformance(rec, 5)) return;
    const section = node("details", undefined, "pi-history");
    const select = node("select", undefined, "pi-fund-period"), output = node("div");
    const controls = node("div", undefined, "pi-controls pi-choice");
    output.setAttribute("aria-live", "polite");
    const label = node("label", "Fund return period and basis");
    for (const basis of ["nav", "market"]) for (const years of [1, 3, 5, 10]) {
      if (!fundPerformance(rec, years, basis)) continue;
      const option = node("option", (basis === "nav" ? "NAV" : "Market value") + " · " + years + (years === 1 ? " year" : " years"));
      option.value = basis + "-" + years;
      select.append(option);
    }
    select.value = "nav-5";
    const update = () => {
      const [basis, years] = select.value.split("-");
      illustration(output, fundPerformance(rec, Number(years), basis));
      attributionNotes(output, "USD");
    };
    select.addEventListener("change", update);
    label.append(select);
    controls.append(label);
    section.append(node("summary", "Fund growth · USD and AUD illustration"), controls, output,
      note("Hypothetical total return with reinvestment. Rounded issuer annualised rates compounded over the selected years to the reporting date. Benchmark · " +
        (rec.returnIndex ?? rec.benchmark) + ". NAV measures net asset value. " +
        (rec.marketBasis ? "Market value basis · " + rec.marketBasis : "") + " No daily prices or account returns."));
    update();
    panel.append(section);
    return update;
  }
  function issuerWindow(root, rec) {
    const { rows, benchmark, filing, basis } = rec.performance;
    const controls = node("div", undefined, "pi-controls"), output = node("div");
    output.setAttribute("aria-live", "polite");
    const selector = (title, initial) => {
      const label = node("label", title), select = node("select");
      for (const [i, [date]] of rows.entries()) {
        const option = node("option", date);
        option.value = String(i);
        select.append(option);
      }
      select.value = String(initial);
      label.append(select);
      controls.append(label);
      return select;
    };
    const start = selector("Issuer start", 0), end = selector("Issuer end", rows.length - 1);
    const update = () => {
      const first = rows[Number(start.value)], last = rows[Number(end.value)];
      if (first[0] >= last[0]) return output.replaceChildren(note("Choose an end after the start."));
      illustration(output, { from: first[0], to: last[0],
        asset: percentChange(last[1], first[1]), benchmark: percentChange(last[2], first[2]),
        change: attribution(first[0], last[0], first[1], last[1], "USD"),
        benchmarkChange: attribution(first[0], last[0], first[2], last[2], "USD") });
      output.append(note(fxStatus()));
    };
    for (const select of [start, end]) select.addEventListener("change", update);
    update();
    root.append(node("h4", "Issuer total return · hypothetical growth"), controls, output,
      note("Rounded USD index with reinvested dividends versus " + benchmark + ". Annual observations only. No account performance. " + (basis ?? "")),
      link("Issuer report", filing ?? rec.filing));
    const full = node("div");
    root.append(full);
    issuerPanel(full, rec.performance);
    return () => {
      update();
      const expanded = full.firstElementChild?.open;
      full.replaceChildren();
      issuerPanel(full, rec.performance);
      if (expanded && full.firstElementChild) full.firstElementChild.open = true;
    };
  }
  function issuerPanel(panel, performance) {
    const result = audPerformance(performance);
    if (!result) {
      panel.append(note(performance.rows.some(([d]) => !validDate(d)) ?
        "AUD return unavailable. These issuer periods omit exact dates." :
        "AUD return needs compatible dated FX. " + fxStatus()));
      return;
    }
    const detail = node("details", undefined, "pi-history");
    const benchmark = audPerformance(performance, 2);
    detail.append(node("summary", "Full span " + result.from + " to " + result.to + " · Issuer return in AUD " + pct(result.aud) + " · " + performance.benchmark + " " + pct(benchmark?.aud)),
      note("Retrospective conversion of the USD total-return index on the published reporting dates. " +
        "FX movement " + pct(result.fx) + " · interaction " + pct(result.interaction) + "."));
    const [base] = performance.rows;
    table(detail, "Issuer total return from " + result.from, ["Period", "ECB date · AUD/USD", "USD", "FX", "Interaction", "AUD", "Benchmark AUD"],
      performance.rows.slice(1).map(([date, price, index]) => {
        const change = attribution(base[0], date, base[1], price, "USD");
        return [date, rateLabel(change, false), pct(change?.asset), pct(change?.fx), pct(change?.interaction),
          pct(change?.aud), pct(attribution(base[0], date, base[2], index, "USD")?.aud)];
      }));
    detail.append(note("Base date " + result.from + " · ECB date and AUD per USD " + rateLabel(result, true)));
    attributionNotes(detail, "USD");
    panel.append(detail);
  }
  async function loadFx(ctx) {
    if (fxRequest) return;
    const request = new AbortController();
    fxRequest = request;
    fxNotice = "Loading historical ECB rates…";
    ctx.refresh("fx");
    try {
      const response = await fetch("/api/research/fx-history", { method: "GET", credentials: "omit",
        signal: request.signal, redirect: "error", cache: "no-store" });
      if (!response.ok) throw new Error("No rates", { cause: response.status });
      const result = readArchive(await response.json());
      if (fxRequest !== request) return;
      archive = result;
      fxNotice = (result.last < result.expected ? "Stale · " : "") + "ECB · " + result.quotes.size +
        " dates through " + result.last + " · fetched " + result.receivedAt.slice(0, 16).replace("T", " ") + " UTC";
    } catch (error) {
      if (fxRequest === request) fxNotice = (error.cause === 429 ? "ECB rate limited. Retry later." : "Historical FX unavailable.") +
        (archive ? " Stale ECB evidence retained through " + archive.last + " · fetched " + archive.receivedAt : "");
    } finally {
      if (fxRequest === request) { fxRequest = null; ctx.refresh("fx"); }
    }
  }
  function fxControl(root, ctx) {
    const box = node("div", undefined, "research-refresh");
    const run = button("Load historical FX", () => loadFx(ctx));
    run.className = "icon-button";
    const status = note("");
    status.setAttribute("role", "status");
    const update = () => {
      run.setAttribute("aria-disabled", String(Boolean(fxRequest)));
      status.textContent = fxNotice || "ECB · indicative AUD returns for dated histories";
    };
    update();
    box.append(run, status);
    root.append(box);
    return { run, update };
  }

  function comparisons(root, list) {
    if (list.length < 2) { root.append(note("Two comparable series are required for correlations.")); return; }
    root.append(node("h3", "Daily correlation"), note("Pearson r on identical adjacent log returns. Blue indicates positive and amber negative. Brighter bands begin at absolute correlations of 0.40, 0.60 and 0.80. A dash means incompatible inputs, fewer than 20 shared returns or effectively zero variance. Samples may differ."));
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
          const band = Math.abs(r) >= .8 ? 3 : Math.abs(r) >= .6 ? 2 : Math.abs(r) >= .4 ? 1 : 0;
          const color = !numeric(r) || r === 0 ? "" : (r < 0 ? "pi-h-neg" : "pi-h-pos") + " level-" + band;
          matrix[p][q + 1] = node("span", numeric(r) ? r.toFixed(3) : "—", color);
        }
      }
    }
    table(root, "Correlation heatmap", ["Series", ...list.map(s => s.symbol)], matrix);
    root.append(note("Select a compatible pair to inspect the trailing 20 consecutive returns at each date."));
    table(root, "Correlation evidence", ["Pair", "r", "First", "Last", "Shared", "Dropped"], pairs);
    root.append(chart);
  }

  // Clamp to the last valid day while preserving the UTC time of day.
  function monthsBefore(to, months) {
    const date = new Date(to), day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() - months, 1);
    date.setUTCDate(Math.min(day, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    return date.getTime();
  }

  // A public token can have less history than the common requested calendar.
  // Never shorten fixed horizons, hide gaps or infer a token's launch date.
  const observedStart = s => s.records && s.exchange === "Coin Metrics" && s.basis === "PriceUSD"
    ? s.prices.findIndex(positive) : 0;

  // Trailing calendar periods end at the last expected session. Never
  // move an endpoint to conceal an absent price. Equities use the supplied
  // expected session on or immediately before the calendar anniversary.
  function trailing(s, months) {
    const { dates, prices } = s;
    const to = dates.at(-1);
    const anchor = months ? iso(monthsBefore(to, months)) : null;
    const start = months ? dates.findLastIndex(d => d <= anchor) : observedStart(s);
    if (start < 0 || start >= dates.length - 1 || !prices.slice(start).every(positive)) return null;
    const from = dates[start], days = (Date.parse(to) - Date.parse(from)) / DAY;
    const rate = (prices.at(-1) / prices[start]) ** (365.2425 / days);
    return { from, to, change: percentChange(prices.at(-1), prices[start]),
      annual: days >= 365 && numeric(rate) && numeric(rate * 100) ? (rate - 1) * 100 : null };
  }
  function recovery(s) {
    if (!numeric(s.maxDrawdown) || s.maxDrawdown >= 0 || !s.prices.slice(observedStart(s)).every(positive)) return null;
    const low = s.drawdowns.indexOf(s.maxDrawdown);
    const peak = s.drawdowns.lastIndexOf(0, low);
    const index = s.prices.findIndex((price, i) => i > low && price >= s.prices[peak]);
    return { peak: s.dates[peak], trough: s.dates[low], recovered: s.dates[index] ?? null,
      days: index < 0 ? null : (Date.parse(s.dates[index]) - Date.parse(s.dates[low])) / DAY };
  }
  function rollingChanges(s, span) {
    let count = 0;
    return s.prices.map((price, i) => {
      count = positive(price) ? count + 1 : 0;
      return count > span ? percentChange(price, s.prices[i - span]) : null;
    });
  }
  function performance(root, s) {
    const total = s.basis === "total_return_adjusted";
    const heading = total ? "Total return" : "Price return";
    const windows = [["1m", 1], ["3m", 3], ["6m", 6], ["1y", 12], ["3y", 36], ["5y", 60], ["10y", 120], ["Max", 0]];
    const detail = node("details");
    detail.append(node("summary", heading + " by period · " + s.currency),
      note("End ÷ start − 1. Annualised over at least 365 days using 365.2425 days per year. Uses the expected session on or before each anniversary. Gaps and short histories show a dash. " +
        (total ? "Local total-return adjustment as declared." : "Excludes distributions.")));
    if (observedStart(s) > 0) detail.append(note("Requested " + s.dates[0] + " to " + s.dates.at(-1) +
      ". Max and recovery start at the first observed Coin Metrics price on " + s.dates[observedStart(s)] +
      ". Earlier missing prices still count as gaps."));
    table(detail, heading + " by period", ["Window", "From", "To", heading, "Annualised"], windows.map(([label, months]) => {
      const period = trailing(s, months);
      return [label, period?.from, period?.to, pct(period?.change), pct(period?.annual)];
    }));
    if (archive || s.currency === "AUD") {
      table(detail, "AUD attribution", ["Window", s.currency, "FX", "Interaction", "AUD", "Start FX · date and rate", "End FX · date and rate"],
        windows.map(([label, months]) => {
          const value = audTrailing(s, months);
          return [label, pct(value?.asset), pct(value?.fx), pct(value?.interaction), pct(value?.aud),
            rateLabel(value, true), rateLabel(value, false)];
        }));
      attributionNotes(detail, s.currency);
    } else detail.append(note("Load historical FX in Coverage for AUD attribution."));
    const result = recovery(s);
    if (result) detail.append(note("Worst drawdown · peak " + result.peak + " · trough " + result.trough +
      (result.recovered ? " · recovered " + result.recovered + " (" + result.days + " calendar days from trough)." : " · no recovery by " + s.dates.at(-1) + ".")));
    else detail.append(note("Recovery requires a decline and an uninterrupted series."));
    root.append(detail);
    const panel = node("div"), options = node("div", undefined, "pi-presets");
    const show = span => {
      const values = span ? rollingChanges(s, span) : s.prices;
      const sample = values.filter(numeric);
      panel.replaceChildren();
      if (sample.length < 2) panel.append(note("Too few complete windows for a chart."));
      else {
        const min = Math.min(...sample), max = Math.max(...sample);
        const padding = min === max ? Math.max(1, Math.abs(max) * .01) : 0;
        graph(panel, values, s.dates, s.symbol + " · " + (span ? "rolling " + span + " intervals · " + heading : s.currency + " · " + s.basis),
          min - padding, max + padding, span ? pct : format,
          s.dates.map((date, i) => span && i >= span ? s.dates[i - span] + " to " + date : s.basis));
      }
      for (const [choice, button] of controls) button.setAttribute("aria-pressed", String(choice === span));
    };
    const controls = [0, 20, 60].map(span => [span, button(span ? "Rolling " + span : "Level", () => show(span))]);
    options.append(...controls.map(([, control]) => control));
    root.append(options, panel);
    show(0);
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
      performance(root, s);
      root.append(node("h4", "First to last observation within each year · " + s.currency),
        note("These dates may cover partial years and exclude the move from the prior year’s final observation."));
      table(root, "Yearly price context", ["From", "To", "First", "Last", "Change"], changes.map(({ from, to }) =>
        [s.dates[from], s.dates[to], format(prices[from]), format(prices[to]), from < to ? pct(percentChange(prices[to], prices[from])) : "—"]));
      graph(root, s.drawdowns, s.dates, s.symbol + " drawdown from observed peak", -100, 0, pct, prices.map(v => s.currency + " " + format(v)));
    }
    if (s.records && network(s.symbol)) {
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
    const periods = [["1m", "1 month", 1], ["1y", "1 year", 12], ["5y", "5 years", 60], ["max", "Max window", 0]];
    let loading = false;
    const buttons = periods.map(([period, title, months]) => button(title, async () => {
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
        const { cache } = result;
        // The provider limits counts, which can span much longer than the
        // chosen duration. Clip by actual UTC starts without inferring sessions.
        const cutoff = months ? monthsBefore(result.points.at(-1).at, months) : null;
        const points = months ? result.points.filter(p => Date.parse(p.at) >= cutoff) : result.points;
        const dates = points.map(p => new Date(p.at).toISOString()), closes = points.map(p => p.close);
        const expiry = Date.parse(cache.expiresAt);
        const shorter = months && Date.parse(dates[0]) > cutoff;
        const evidence = points.length + " " + (result.interval === "OneDay" ? "daily" : "weekly") +
          (points.length === 1 ? " candle" : " candles") + " · UTC starts " + dates[0].slice(0, 10) + " to " +
          dates.at(-1).slice(0, 10) + (shorter ? " · shorter than " + title : "") +
          " · fetched " + cache.cachedAt.slice(0, 19).replace("T", " ") + " UTC";
        const stale = cache.state === "stale" || Date.now() >= expiry;
        status.textContent = (stale ? "Stale · " : "") + evidence;
        if (!stale) setTimeout(() => {
          if (status.isConnected && status.textContent === evidence) status.textContent = "Expired · " + evidence;
        }, expiry - Date.now() + 1);
        if (points.length < 2) {
          chart.append(note("Only one observation in this window · " + dates[0] + " · close " + closes[0]));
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
    panel.append(controls, status, chart, note("Windows end at the last returned candle start. Max requests up to 1,000 weekly candles. Breaks include market closures and missing intervals. Currency, session, completion and adjustments are unverified. Excluded from risk calculations and portfolio returns."));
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
    const gaps = series.dates.length - series.observed;
    root.append(metrics, note(series.observed + (series.observed === 1 ? " price · " : " prices · ") +
      gaps + (gaps === 1 ? " gap · " : " gaps · ") + series.count +
      (series.count === 1 ? " adjacent return · last price " : " adjacent returns · last price ") + (series.asOf ?? "unavailable")));
  }

  async function load(ctx, files) {
    if (active) return;
    const ticket = generation;
    const request = new AbortController();
    active = request;
    if (!files && cryptoSeries.length) {
      retained = cryptoSeries;
      cryptoSeries = [];
    }
    notice = files ? "Validating local files…" : "Loading public history…";
    ctx.refresh("history");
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
        if (response.status === 429) { notice = "Rate limited. Retry later."; return; }
        check(response.ok);
        const payload = await response.json();
        const result = publicSeries(payload);
        if (ticket !== generation) return;
        cryptoSeries = result.filter(series => series.observed);
        check(cryptoSeries.length > 0);
        retained = [];
        notice = "Coin Metrics · " + cryptoSeries.length + "/" + tokens.size + " public series · fetched " +
          payload.data.receivedAt.slice(0, 10) + (payload.data.failed ? " · partial." : ".") +
          (payload.data.limited ? " Rate limited. Retry later." : "");
      }
    } catch {
      if (ticket === generation) notice = files ? "Import rejected. Check file selection, hashes, dates and format. Prior series unchanged."
        : "Public history unavailable.";
    } finally {
      if (ticket === generation) { active = null; ctx.refresh("history"); }
    }
  }

  const historyNotice = () => notice + (retained.length ? " Prior prices retained for inspection only." : "");
  function refreshControl(root, ctx) {
    const box = node("div", undefined, "research-refresh");
    const run = button("Load crypto history", () => load(ctx));
    run.className = "icon-button";
    const status = note("");
    status.setAttribute("role", "status");
    const update = () => {
      run.setAttribute("aria-disabled", String(Boolean(active)));
      status.textContent = historyNotice() || "Coin Metrics · up to ten years · USD";
    };
    update();
    box.append(run, status);
    root.append(box);
    return { run, update };
  }

  function render(root, ctx) {
    const panel = node("section", undefined, "pi-history");
    root.replaceChildren(panel);
    globalThis.PortfolioMarket?.mount(root, "history", ctx.view, ctx.row);
    const row = ctx.row;
    panel.append(node("h3", row ? row.symbol + " · instrument history" : "Public instrument histories"));
    const published = node("div"), riskHistory = node("div");
    let previous, refreshPublished;
    function recheck() {
      if (!row) return;
      const stock = globalThis.PortfolioMarket?.linked(row);
      const match = linked(row);
      const report = globalThis.PortfolioResearch?.resolve?.(row);
      const candidate = local.find(s => s.symbol === row.symbol);
      const confirmable = compatible(row, candidate);
      const native = nativeToken(row);
      const available = native && cryptoSeries.some(s => s.symbol === row.symbol);
      if (previous && previous.stock === stock && previous.report === report && previous.match === match && previous.candidate === candidate &&
          previous.confirmable === confirmable && previous.native === native && previous.available === available && previous.fxNotice === fxNotice) return;
      // Keep the user's date and basis controls mounted across FX reads.
      // A different identity or late conflict must retract the old report.
      if (previous?.report !== report) {
        published.replaceChildren();
        refreshPublished = null;
        if (report?.performance) refreshPublished = issuerWindow(published, report);
        if (report?.annualized) {
          refreshPublished = fundPanel(published, report);
          published.append(link("Fund report · " + report.asOf, report.url));
        }
      } else if (previous?.fxNotice !== fxNotice) refreshPublished?.();
      if (previous) riskHistory.replaceChildren();
      previous = { stock, report, match, candidate, confirmable, native, available, fxNotice };
      if (stock) riskHistory.append(note("EODHD · " + stock.symbol + " historical sample through " + stock.rows.at(-1).date +
        ". Use Historical investment above for drawdown and volatility."));
      if (match) {
        riskHistory.append(note((match.records ? "Coin Metrics · confirmed identity" : "Local assertion · " + match.source) +
          " · " + match.currency + " · " + match.basis + " · " + match.receivedAt));
        diagnostics(riskHistory, match);
        observations(riskHistory, match);
      } else {
        if (!stock) riskHistory.append(note("No linked daily history. Check Coverage for historical stock samples or load the applicable series below."));
        if (confirmable) {
          riskHistory.append(button("Confirm same equity or ETF listing · " + row.symbol + " · " + candidate.exchange + " · " + candidate.currency,
            () => {
              if (compatible(row, candidate)) matches.set(row, candidate);
              recheck();
            }));
        } else if (candidate) {
          riskHistory.append(note("Local series excluded. Check the issuer, class, venue and currency against Research."));
        } else if (available) {
          riskHistory.append(note("Confirm the underlying asset only. Reference prices exclude trading costs, leverage and distributions."),
            button("Confirm native " + tokens.get(row.symbol) + " · " + row.symbol, () => {
              if (nativeToken(row)) confirmedTokens.add(row);
              recheck();
            }));
        } else if (row.assetClass === "Crypto") {
          riskHistory.append(note(nativeToken(row) ? "Load public crypto history below. Confirm the native asset once prices are available." :
            "No supported native asset with matching symbol, name, venue and USD denomination."));
        }
      }
    }
    if (row) {
      recheck();
      panel.append(published, riskHistory);
      brokerHistory(panel, row);
    }
    const status = note(historyNotice());
    status.setAttribute("role", "status");
    const actions = node("div", undefined, "pi-presets");
    const fetchButton = button("Load crypto history", () => load(ctx));
    fetchButton.setAttribute("aria-disabled", String(Boolean(active)));
    actions.append(fetchButton);
    const provider = note("Up to six fixed public requests cover up to ten years of completed UTC days for 12 assets. Network metrics are limited to BTC and ETH. No account input is sent. Coin Metrics PriceUSD is the daily USD reference price at UTC day end, excluding distributions.");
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
    pick.addEventListener("change", () => { if (pick.files.length) void load(ctx, Array.from(pick.files)); });
    details.append(node("summary", "Compare local public equity or ETF histories"),
      note("Choose a finance-risk-diagnostics v1 manifest and its CSV files together. Use public data you have rights to analyse. Session only. Import replaces the previous local set. No upload. SHA-256 checks file consistency only. Source, listing, adjustments, calendar completeness and finalisation remain user assertions."),
      note("Use simple file names, UTC Z vintages, regular sessions, four-character market codes and major currencies. Supply every expected session including missing closes. The 12 public crypto tickers are reserved. Up to 12 other symbols, 8,000 sessions and 8 MB total."),
      node("pre", '{"schema_version":1,"calendar":{"id":"…","timezone":"…","session":"regular","close_time":"HH:MM:SS","source":"…","source_as_of":"…","sessions":["YYYY-MM-DD","…"]},"series":[{"symbol":"…","exchange":"…","currency":"…","csv":"….csv","sha256":"…","source":"…","source_as_of":"…","timestamp_meaning":"exchange_session_date","price_basis":"split_adjusted","volume_basis":"unknown","raw_close_basis":"unknown","calendar_id":"…"}]}'),
      note("CSV header date,close,volume with optional raw_close. Blank for unavailable values. Split-adjusted excludes distributions. Use total_return_adjusted for reinvested distributions. Volume and raw_close are unused."), pick);
    const crypto = node("details");
    crypto.open = !row || row.assetClass === "Crypto";
    crypto.append(node("summary", "Public crypto comparison · BTC, ETH and ten more"), provider, actions, sources);
    const library = node("div");
    const historical = fxControl(panel, ctx);
    panel.append(details, crypto, status, library);
    showLibrary(library, row, ctx);
    // A pending request may finish after a different holding's broker chart
    // was opened. Only the affected public evidence is replaced.
    return reason => {
      recheck();
      if (reason !== "history" && reason !== "fx") return;
      historical.update();
      status.textContent = historyNotice();
      fetchButton.setAttribute("aria-disabled", String(Boolean(active)));
      pick.disabled = Boolean(active);
      library.replaceChildren();
      showLibrary(library, row, ctx);
    };
  }

  function showLibrary(panel, row, ctx) {
    const list = [...cryptoSeries, ...local];
    if (retained.length) {
      const prior = node("details");
      prior.append(node("summary", "Stale public series · excluded from current diagnostics"));
      table(prior, "Prior public reference prices", ["Asset", "Last observation", "PriceUSD", "Retrieved"],
        retained.map(s => [s.symbol, s.asOf, format(s.records.get(s.asOf)?.price), s.receivedAt]));
      panel.append(prior);
    }
    if (list.length || active || retained.length || archive || fxRequest) panel.append(button("Clear histories", () => {
      // Clearing invalidates pending broker reads too. Remount the holding's
      // chart and status, while public-only views need just the library.
      reset();
      ctx.refresh(row ? "clear" : "history");
    }));
    if (!list.length) return;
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
  }

  globalThis.PortfolioHistory = Object.freeze({ render, describe, fxControl, fxStatus, rateAt, issuerPanel, fundPanel, fundPerformance, audPerformance, audTrailing, attribution, comparison: linked, nativeToken, refreshControl, reset, trailing, recovery, rollingChanges, analyse, correlate, publicSeries, localSeries, compatible });
})();
