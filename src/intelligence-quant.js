// Daily examples use one validated US session vector. Token events instead use
// the confirmed, gap-free UTC observations from the existing Coin Metrics reader.
(() => {
  "use strict";
  const day = 86400000, elapsed = (a, b) => (Date.parse(b) - Date.parse(a)) / day;
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const positive = n => Number.isFinite(n) && n > 0;
  const events = [
    ["Pandemic · 2020", "2019-12-31", "2020-12-31"],
    ["Inflation downturn · 2022", "2021-12-31", "2022-12-30"]
  ];
  // Returns are fractions. A flat interval has no drawdown episode.
  function drawdown(values) {
    let high = 0, peak = 0, low = 0, loss = 0;
    const depths = values.map((v, i) => {
      if (v >= values[high]) high = i;
      const depth = v / values[high] - 1;
      if (depth < loss) { peak = high; low = i; loss = depth; }
      return depth;
    });
    const recovery = loss < 0 ? values.findIndex((v, i) => i > low && v >= values[peak]) : -1;
    return { depths, loss, peak, low, recovery };
  }

  // A contribution can stay positive while the linked basket falls from
  // a prior high. Reconstruct only the linked basket, never omitted assets.
  function basketDrawdown(path, weight) {
    if (!positive(weight) || weight > 1 + 1e-12 || !path.length || path[0] !== 0) return null;
    const levels = path.map(delta => weight + delta);
    return levels.every(positive) ? drawdown(levels) : null;
  }

  function moments(x, y = x) {
    if (x.length < 90 || x.length !== y.length || !x.every(Number.isFinite) || !y.every(Number.isFinite)) return null;
    const n = x.length, a = sum(x) / n, b = sum(y) / n;
    let xx = 0, yy = 0, xy = 0, diff = 0;
    for (let i = 0; i < n; i++) {
      const u = x[i] - a, v = y[i] - b;
      xx += u * u;
      yy += v * v;
      xy += u * v;
      diff += (u - v) ** 2;
    }
    if (![xx, yy, xy, diff].every(Number.isFinite)) return null;
    return {
      annualVol: Math.sqrt(xx / (n - 1) * 252),
      downside: Math.sqrt(sum(x.map(r => Math.min(0, r) ** 2)) / n),
      trackingError: Math.sqrt(diff / (n - 1) * 252),
      beta: yy > n * 1e-24 ? xy / yy : null,
      correlation: xx > n * 1e-24 && yy > n * 1e-24 ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : null
    };
  }

  // Hypothetical gross return. Use then-current cash and then-share close,
  // never the vendor's dividend-adjusted series. Starting at an ex-date close
  // earns no distribution for that session.
  function reinvest(series) {
    const payouts = new Map(series.dividends.map(d => [d.date, d.amount]));
    const splits = new Map(series.splits.map(d => [d.date, d.ratio]));
    let shares = 1;
    return series.rows.map((row, i) => {
      if (i) shares *= (splits.get(row.date) ?? 1) * (1 + (payouts.get(row.date) ?? 0) / row.close);
      return { ...row, gross: shares * row.close };
    });
  }

  function performance(rows, basis, rates, amount) {
    if (!["splitClose", "adjusted", "gross"].includes(basis) || rows.length < 2 || !positive(amount) || amount > 1e9 ||
        (rates && (rates.length !== rows.length || !rates.every(q => positive(q?.rate))))) return null;
    const dates = rows.map(r => r.date), base = rows[0][basis], last = rows.at(-1);
    const prices = rows.map((r, i) => r[basis] * (rates ? rates[i].rate : 1));
    const values = prices.map(p => amount * (p / prices[0]));
    const days = elapsed(dates[0], last.date);
    if (!values.every(v => positive(v) && v <= 1e15) || !prices.every(positive) || !positive(days)) return null;
    const asset = last[basis] / base - 1, price = last.splitClose / rows[0].splitClose - 1;
    const fx = rates ? rates.at(-1).rate / rates[0].rate - 1 : 0;
    const total = values.at(-1) / amount - 1;
    if (![asset, price, fx, total].every(Number.isFinite) ||
        Math.abs(total - (asset + fx + asset * fx)) > 1e-9 * Math.max(1, Math.abs(total))) return null;
    const changes = values.slice(1).map((v, i) => v / values[i] - 1);
    const annual = days >= 365 ? (1 + total) ** (365.2425 / days) - 1 : null;
    return { dates, values, changes, prices, total, asset, price, fx, annual, draw: drawdown(values), stats: moments(changes) };
  }

  // Identify calendar endpoints on the full validated session vector first.
  // The last partial year cannot establish a final trading day.
  function calendarYears({ series, dates, values }) {
    const endpoints = series.rows.filter((r, i, rows) => rows[i + 1] &&
      r.date.slice(0, 4) !== rows[i + 1].date.slice(0, 4));
    const years = [];
    for (let i = 1; i < endpoints.length; i++) {
      const from = endpoints[i - 1].date, to = endpoints[i].date;
      const a = dates.indexOf(from), b = dates.indexOf(to);
      if (a >= 0 && b > a) years.push({ from, to, change: values[b] / values[a] - 1 });
    }
    return years;
  }

  function trailingThree({ dates, values }, i) {
    const anniversary = new Date(dates[i]);
    if (dates[i].endsWith("-02-29")) anniversary.setUTCDate(28);
    anniversary.setUTCFullYear(anniversary.getUTCFullYear() - 3);
    const limit = anniversary.toISOString().slice(0,10);
    const start = dates.findLastIndex(d => d <= limit);
    if (start < 0) return null;
    const days = elapsed(dates[start], dates[i]);
    return { from: dates[start], annual: (values[i] / values[start]) ** (365.2425 / days) - 1 };
  }

  // No silently normalised partial portfolio. Each term represents an initial
  // share of ALL covered long value under a buy-and-hold scenario. This sum
  // is a contribution to change, not a path for the unobserved portfolio.
  function eventImpact(inputs, total, start, end) {
    const days = elapsed(start, end);
    if (!positive(total) || !Number.isInteger(days) || days < 90 || days > 366) return null;
    const parts = [];
    for (const { symbol, value, series } of inputs) {
      if (!series || !positive(value)) continue;
      const i = series.dates.indexOf(start);
      if (i < 0 || series.symbol !== symbol || series.exchange !== "Coin Metrics" || series.source ||
          series.currency !== "USD" || series.basis !== "PriceUSD" || series.calendar !== "Every UTC day" ||
          series.dates[i + days] !== end) return null;
      const prices = series.prices.slice(i, i + days + 1);
      if (prices.length !== days + 1 || !prices.every((p, j) => positive(p) && elapsed(start, series.dates[i + j]) === j)) return null;
      parts.push({ symbol, impacts: prices.map(p => value / total * (p / prices[0] - 1)) });
    }
    if (new Set(parts.map(p => p.symbol)).size < 2) return null;
    const impacts = parts[0].impacts.map((_, i) => sum(parts.map(p => p.impacts[i])));
    if (!impacts.every(Number.isFinite)) return null;
    const trough = Math.min(...impacts), index = impacts.indexOf(trough);
    const date = new Date(Date.parse(start) + index * day).toISOString().slice(0, 10);
    return { trough, date, endImpact: impacts.at(-1), days, contributions: parts.map(p => [p.symbol, p.impacts[index]]) };
  }
  globalThis.PortfolioQuant = Object.freeze({ events, reinvest, performance, elapsed, moments, drawdown, basketDrawdown, eventImpact, calendarYears, trailingThree });
})();
