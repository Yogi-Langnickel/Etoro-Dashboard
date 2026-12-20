// Fixed US market cross-section, independently of any portfolio. The publisher
// selects US GAAP frame tags by priority. Accessions and start dates are absent.
// https://github.com/JANalytics/us-stock-universe/blob/main/enrich_fundamentals.py
const url = "https://raw.githubusercontent.com/JANalytics/us-stock-universe/main/us_listed_companies.csv";
const unavailable = (status = 503) => Object.assign(new Error("Public company data unavailable"), { status });
const flows = {
  revenue: "Revenue", net: "NetIncome", operating: "OperatingIncome", gross: "GrossProfit",
  cashFlow: "OCF", capex: "CapEx", dividends: "Dividends", buybacks: "Buybacks",
};
const balances = {
  assets: "Assets", liabilities: "Liabilities", equity: "Equity", cash: "Cash",
  currentAssets: "AssetsCurrent", currentLiabilities: "LiabilitiesCurrent",
};
const columns = Object.entries({ ...flows, ...balances }).map(([key, field]) =>
  [key, field, field + (Object.hasOwn(flows, key) ? " Period End" : " As Of")]);

// Parse only CSV data, never formulas. Quoted commas, newlines and doubled
// quotes are legal. Fail the whole response if a column could have shifted.
function* parse(text) {
  let row = [], field = "", quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (field.length > 16384 || row.length > 300) throw unavailable();
    if (quoted) {
      if (ch === undefined) throw unavailable();
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === undefined || [",", "\r", "\n"].includes(ch)) {
      if (ch === undefined && !row.length && !field && !closed) return;
      row.push(field);
      field = "";
      closed = false;
      if (ch !== ",") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        yield row;
        row = [];
      }
    } else if (closed || (ch === '"' && field)) throw unavailable();
    else if (ch === '"') quoted = true;
    else field += ch;
  }
}

function date(value, today) {
  return /^20\d\d-\d\d-\d\d$/.test(value) && value <= today && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

function listing(get, symbol, today) {
  const cik = get("CIK"), name = get("SEC Company Name"), exchange = get("SEC Exchange");
  const tickers = get("SEC Tickers").split(", "), venues = get("SEC Exchanges").split(", ");
  const index = tickers.indexOf(symbol);
  if (!/^[1-9]\d{0,9}$/.test(cik) || !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
      name !== get("SEC Name") || !["NYSE", "Nasdaq"].includes(exchange) ||
      get("Exchange") !== exchange.toUpperCase() || index < 0 || tickers.lastIndexOf(symbol) !== index ||
      tickers.length !== venues.length || venues[index] !== exchange || !date(get("Profile Fetched"), today)) return null;
  const form = get("Latest Annual Form").split("/")[0];
  // Foreign issuers supply identity only. No assumption that these CSV
  // amounts are dollars or that receipts equal the underlying common stock.
  if (["20-F", "40-F"].includes(form) && [form, form + "/A"].includes(get("Latest Annual Form")) &&
      ["Ordinary Shares", "Common Stock"].includes(get("Security Type")) &&
      ["operating", "other"].includes(get("Entity Type")) &&
      get("Security Name") && !/\b(class|ads|adr|depositary|depository|preferred|units|warrants)\b/i.test(get("Security Name"))) {
    return { symbol, exchange, name, cik: Number(cik), profileDate: get("Profile Fetched"), form };
  }
  if (get("Security Type") !== "Common Stock" || !["10-K", "10-K/A"].includes(get("Latest Annual Form")) ||
      get("Entity Type") !== "operating") return null;
  const facts = {};
  const sic = get("SIC Code");
  // The publisher's chosen revenue tag can be only a subset of a financial
  // institution's income. Omit it there and where the classification is absent.
  const omitRevenue = !/^\d{3,4}(?:\.0)?$/.test(sic) || (Number(sic) >= 6000 && Number(sic) < 7000);
  for (const [key, field, asOf] of columns) {
    if (omitRevenue && key === "revenue") continue;
    const raw = get(field), end = get(asOf);
    if (!/^-?(0|[1-9]\d{0,15})(?:\.0+)?$/.test(raw) || !Number.isSafeInteger(Number(raw)) || !date(end, today)) continue;
    facts[key] = { value: Number(raw), end };
  }
  // A reported value may be in millions despite a dollar tag. Never
  // guess a multiplier, even where the date and issuer agree.
  const scaleFlags = [];
  for (const [key, fact] of Object.entries(facts)) {
    if (fact.value !== 0 && Math.abs(fact.value) < 10000 &&
        Object.values(facts).some(other => other.end === fact.end && Math.abs(other.value) >= 1e9)) {
      scaleFlags.push(key);
      delete facts[key];
    }
  }
  if (!facts.net && !facts.revenue) return null;
  return { symbol, exchange, name, cik: Number(cik), facts, scaleFlags, profileDate: get("Profile Fetched"), omitRevenue };
}

function normalize(text, receivedAt) {
  const csv = parse(text), headers = csv.next().value;
  const index = new Map(headers.map((key, position) => [key, position]));
  const required = ["Ticker", "CIK", "SEC Company Name", "SEC Name", "SEC Exchange", "Exchange",
    "SEC Tickers", "SEC Exchanges", "Security Type", "Latest Annual Form", "Entity Type", "SIC Code",
    "Profile Fetched", ...columns.flatMap(([, field, asOf]) => [field, asOf])];
  if (index.size !== headers.length || !required.every(field => index.has(field))) throw unavailable();
  const unique = new Map(), issuers = new Map();
  let count = 0;
  for (const row of csv) {
    if (++count > 12000 || row.length !== headers.length) throw unavailable();
    const get = key => row[index.get(key)];
    const symbol = get("Ticker");
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) continue;
    const item = listing(get, symbol, receivedAt.slice(0, 10));
    if (item) {
      const previous = issuers.get(item.cik);
      issuers.set(item.cik, previous === undefined || previous === item.name ? item.name : null);
    }
    unique.set(symbol, unique.has(symbol) ? null : item);
  }
  const accepted = [...unique.values()].filter(item => item && issuers.get(item.cik) === item.name);
  const rows = accepted.filter(item => !item.form);
  const foreign = accepted.filter(item => item.form);
  if (!rows.length) throw unavailable();
  return { source: "JANalytics", receivedAt, rows, foreign };
}

async function load(fetchImpl, now, signal) {
  const response = await fetchImpl(url, { method: "GET", credentials: "omit", redirect: "error", signal });
  const limit = 10_000_000;
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    void response.body?.cancel().catch(() => {});
    const error = unavailable(response.status === 429 ? 429 : 503);
    const retry = response.headers.get("retry-after");
    error.retryAt = /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : Date.parse(retry);
    throw error;
  }
  const decoder = new TextDecoder("utf8", { fatal: true });
  let size = 0, text = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw unavailable();
    text += decoder.decode(chunk, { stream: true });
  }
  return normalize(text + decoder.decode(), new Date(now()).toISOString());
}

export function createPublicUniverseReader({ fetchImpl = fetch, now = Date.now, timeoutMs = 30000 } = {}) {
  let cached, pending, next = 0, status;
  return async () => {
    if (pending) return pending;
    if (now() < next) {
      if (cached) return cached;
      throw unavailable(status);
    }
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(unavailable()); }, timeoutMs);
    });
    pending = Promise.race([load(fetchImpl, now, controller.signal), timeout]).then(result => {
      cached = result;
      next = now() + 3600000;
      return result;
    }).catch(error => {
      cached = null;
      status = error.status === 429 ? 429 : 503;
      next = Math.max(now() + 600000, Number.isFinite(error.retryAt) ? error.retryAt : 0);
      throw unavailable(status);
    }).finally(() => { clearTimeout(timer); pending = null; });
    return pending;
  };
}
