// The ten public ordinary-share lines in the Finance Brief preflight roster.
// No broker symbols, account selections or inferred portfolio matches.
const venues = [
  ["XNYS", "US", "NYSE", "USA", "USD", { TYL: "US9022521051", ACM: "US00766T1007" }],
  ["XNAS", "US", "NASDAQ", "USA", "USD", { ADSK: "US0527691069", TTEK: "US88162G1031" }],
  ["XETR", "XETRA", "XETRA", "Germany", "EUR", { SAP: "DE0007164600", GBF: "DE0005909006" }],
  ["XPAR", "PA", "PA", "France", "EUR", { DSY: "FR0014003TT8", SPIE: "FR0012757854" }],
  ["XASX", "AU", "AU", "Australia", "AUD", { MND: "AU000000MND5", TNE: "AU000000TNE8" }]
];

export function roster() {
  return venues.flatMap(([mic, suffix, exchange, country, currency, symbols]) =>
    Object.entries(symbols).map(([code, isin]) => ({
      id: mic + ":" + code, alias: code + "." + suffix, code, isin, suffix, exchange, country, currency,
      conflict: false, latest: null, eod: new Map(), splits: new Map(), dividends: new Map(),
      windows: { splits: [], dividends: [] }
    })));
}

function check(ok) {
  if (!ok) throw new Error("Unusable receipt");
}

const dayMs = 86400000;
const positive = n => Number.isFinite(n) && n > 0;

function date(value) {
  check(typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value));
  const ms = Date.parse(value);
  check(new Date(ms).toISOString().slice(0, 10) === value);
  return ms;
}

function timestamp(value, day) {
  check(typeof value === "string" && value.slice(0, 10) === day &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{6})?Z$/.test(value));
  return Date.parse(value);
}

function catalog(stocks, r, rows, at) {
  const group = stocks.filter(s => s.suffix === r.vendor_symbol);
  const symbols = group.map(s => s.code).sort().join("%2C");
  check(group.length && r.listing_id === "CATALOG:" + r.vendor_symbol &&
    [r.date_from, r.date_to, r.from, r.to].every(x => x === null) &&
    r.request_url === "https://eodhd.com/api/exchange-symbol-list/" + r.vendor_symbol + "?symbols=" + symbols + "&fmt=json");
  for (const s of group) {
    const matches = rows.filter(row => row.Code === s.code);
    const row = matches[0];
    if (matches.length !== 1 || rows.length !== group.length || row.Exchange !== s.exchange ||
        row.Country !== s.country || row.Currency !== s.currency || row.Type !== "Common Stock" || row.Isin !== s.isin) {
      s.conflict = true;
    } else {
      s.identity = true;
      s.latest = Math.max(s.latest, at);
    }
  }
}

function event(s, endpoint, row) {
  if (endpoint === "eod") {
    const { open, high, low, close, adjusted_close: adjusted, volume } = row;
    check([open, high, low, close, adjusted].every(positive) && low <= Math.min(open, close) &&
      high >= Math.max(open, close) && Number.isSafeInteger(volume) && volume > 0);
    return { open, high, low, close, adjusted, volume };
  }
  if (endpoint === "splits") {
    check(typeof row.split === "string" && /^\d{1,6}(?:\.\d{1,8})?\/\d{1,6}(?:\.\d{1,8})?$/.test(row.split));
    const [numerator, denominator] = row.split.split("/").map(Number);
    check(positive(numerator) && positive(denominator) && numerator !== denominator);
    return { ratio: numerator / denominator };
  }
  check(row.currency === s.currency && positive(row.unadjustedValue) && positive(row.value));
  return { cash: row.unadjustedValue, restated: row.value };
}

export function acceptReceipt(stocks, r, rows, day, now) {
  const at = timestamp(r.retrieved_at_utc, day);
  check(timestamp(r.requested_at_utc, day) <= at && at <= now &&
    r.provider === "EODHD" && r.edition_id === "recurring" && r.launch_agent === "local.financebrief.recurring" &&
    r.source_tier === "Free-sized standard allowance" && r.http_status === 200 && r.outcome === "usable" &&
    r.payload_valid === true && r.error_code === null && r.provider_published_at_utc === null &&
    Array.isArray(rows) && rows.every(row => row && typeof row === "object" && !Array.isArray(row)));
  if (r.endpoint === "exchange-symbol-list") return catalog(stocks, r, rows, at);

  const s = stocks.find(item => item.id === r.listing_id);
  const { endpoint, from, to } = r;
  const path = endpoint === "dividends" ? "div" : endpoint;
  check(s && r.vendor_symbol === s.alias && ["eod", "splits", "dividends"].includes(endpoint) &&
    date(to) <= date(day) && date(day) - date(to) < 14 * dayMs &&
    date(to) - date(from) === (endpoint === "eod" ? 0 : 180 * dayMs) &&
    r.date_from === from && r.date_to === to &&
    r.request_url === "https://eodhd.com/api/" + path + "/" + s.alias + "?from=" + from + "&to=" + to + "&fmt=json");
  check(endpoint === "eod" ? rows.length === 1 : rows.length <= 181);
  const observed = new Map();
  for (const row of rows) {
    date(row.date);
    check(row.date >= from && row.date <= to && !observed.has(row.date));
    observed.set(row.date, event(s, endpoint, row));
  }
  // Compare overlapping snapshots in both directions, including disappearing events.
  const history = s[endpoint], windows = s.windows[endpoint];
  for (const key of history.keys()) {
    if (key >= from && key <= to && !observed.has(key)) s.conflict = true;
  }
  for (const [key, value] of observed) {
    if (history.has(key) ? JSON.stringify(history.get(key)) !== JSON.stringify(value) :
        windows?.some(w => w.from <= key && key <= w.to)) s.conflict = true;
    history.set(key, value);
  }
  windows?.push({ from, to });
  s.latest = Math.max(s.latest, at);
}

// Diagnostic only. Adjacent calendar dates avoid bridging missed sessions.
// An empty event response supports a consistency check, never a no-event assertion.
export function reconcile(s) {
  let checks = 0, eventChecks = 0;
  for (const key of s.splits.keys()) if (s.dividends.has(key)) s.conflict = true;
  for (const [key, bar] of s.eod) {
    const previous = new Date(date(key) - dayMs).toISOString().slice(0, 10);
    const prior = s.eod.get(previous);
    if (!prior || !Object.values(s.windows).every(group => group.some(w => w.from <= previous && w.to >= key))) continue;
    const cash = s.dividends.get(key)?.cash ?? 0;
    const ratio = s.splits.get(key)?.ratio ?? 1;
    const expected = bar.close * ratio / (prior.close - cash);
    const observed = bar.adjusted / prior.adjusted;
    if (!positive(expected) || !positive(observed) || Math.abs(observed - expected) > 0.0001) s.conflict = true;
    else {
      checks++;
      if (cash || ratio !== 1) eventChecks++;
    }
  }
  return { checks, eventChecks };
}
