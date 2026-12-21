// Fixed US educational examples only. EOD responses do not echo a listing ID.
// Never use this map to infer a match to a broker position or a gross return.
// https://eodhd.com/help/plans
// https://eodhd.com/financial-apis/quick-start-with-our-financial-data-apis
// https://eodhd.com/help/methodology
// https://eodhd.com/financial-apis/api-splits-dividends
import { sessions } from "./market-calendar.mjs";

// Review changes before admitting new corporate actions to the fixed interval.
// https://investor.apple.com/dividend-history/
// https://ir.tesla.com/press-release/tesla-announces-five-one-stock-split
// https://ir.tesla.com/press-release/tesla-announces-three-one-stock-split
// https://www.sec.gov/Archives/edgar/data/1018724/000110465922065872/tm2215904d1_8k.htm
const actions = {
  AAPL: { "2020-08-31": 4 },
  MSFT: {},
  TSLA: { "2020-08-31": 5, "2022-08-25": 3 },
  VTI: {},
  AMZN: { "2022-06-06": 20 },
  MCD: {}
};
export const samples = Object.freeze(Object.keys(actions));
export class MarketIssue extends Error {}
const requireValid = (condition, reason = "Unresolved corporate actions") => {
  if (!condition) throw new MarketIssue(reason);
};
const positive = x => Number.isFinite(x) && x > 0 && x < 1_000_000;
const dates = new Set(sessions);

// Public CIKs from issuer filings, independent of the downloaded payload.
// https://www.sec.gov/Archives/edgar/data/36405/000168386325004087/f41666d1.htm
// https://corporate.mcdonalds.com/corpmcd/investors/shareholder-resources.html
const companies = {
  AAPL: [320193, "apple inc"], MSFT: [789019, "microsoft corporation"],
  TSLA: [1318605, "tesla inc"], AMZN: [1018724, "amazon.com inc"], MCD: [63908, "mcdonalds corporation"]
};
const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function verifyListing(symbol, general, now) {
  const reason = "Listing identity unresolved";
  requireValid(samples.includes(symbol) && general?.Code === symbol && general.CurrencyCode === "USD" &&
    typeof general.Name === "string" && /^[A-Za-z .’',-]{4,90}$/.test(general.Name) &&
    validDate(general.UpdatedAt) && general.UpdatedAt >= sessions.at(-1) &&
    general.UpdatedAt <= new Date(now).toISOString().slice(0, 10), reason);
  const { Code, Name, Exchange, CurrencyCode, Type, UpdatedAt } = general;
  const identity = { Code, Name, Exchange, CurrencyCode, Type, UpdatedAt };
  if (symbol === "VTI") {
    // Changes to the underlying benchmark or name must not create an
    // automatic security link. This is always a public comparison only.
    requireValid(Type === "ETF" && Exchange === "NYSE ARCA" && (!Object.hasOwn(general, "IsDelisted") || general.IsDelisted === false) &&
      ["Vanguard Total Stock Market Index Fund ETF Shares", "Vanguard Morningstar Total Stock Market ETF",
        "Vanguard Morningstar Total Stock Market Index Fund ETF Shares"].includes(Name), reason);
    return identity;
  }
  const { CIK, PrimaryTicker, IPODate, IsDelisted } = general;
  const [cik, name] = companies[symbol];
  requireValid(Type === "Common Stock" && Exchange === (symbol === "MCD" ? "NYSE" : "NASDAQ") &&
    CIK === String(cik).padStart(10, "0") && PrimaryTicker === symbol + ".US" && IsDelisted === false &&
    validDate(IPODate) && IPODate >= "1900-01-01" && IPODate <= sessions[0] &&
    Name.toLowerCase().replace(/[’',]/g, "").replace(/\.$/, "") === name, reason);
  return { ...identity, CIK, PrimaryTicker, IPODate, IsDelisted };
}

// Check each response as it arrives. A subsequent network failure must not
// obscure an already observed calendar or corporate action contradiction.
export function verifyPrices(symbol, eod, now) {
  requireValid(now >= Date.UTC(2026, 11, 19), "Incomplete session");
  requireValid(samples.includes(symbol) && Array.isArray(eod) && eod.length === sessions.length, "Invalid sessions");
  for (const [i, item] of eod.entries()) {
    requireValid(item?.date === sessions[i], "Invalid sessions");
    requireValid(positive(item.close) && positive(item.adjusted_close), "Invalid prices");
  }
  return eod;
}

export function verifySplits(symbol, splits) {
  requireValid(samples.includes(symbol) && Array.isArray(splits) && splits.length === Object.keys(actions[symbol]).length);
  const splitMap = new Map();
  for (const item of splits) {
    requireValid(dates.has(item?.date) && !splitMap.has(item.date) && typeof item.split === "string" &&
      /^\d{1,6}(?:\.\d{1,8})?\/\d{1,6}(?:\.\d{1,8})?$/.test(item.split));
    const [numerator, denominator] = item.split.split("/").map(Number);
    const ratio = numerator / denominator;
    requireValid(positive(ratio) && actions[symbol][item.date] === ratio);
    splitMap.set(item.date, ratio);
  }
  return splitMap;
}

export function normalizeSample(symbol, eod, splits, dividends, general, now) {
  const identity = verifyListing(symbol, general, now);
  verifyPrices(symbol, eod, now);
  const splitMap = verifySplits(symbol, splits), cashMap = new Map();
  requireValid(Array.isArray(dividends) &&
    dividends.length === (["TSLA", "AMZN"].includes(symbol) ? 0 : symbol === "VTI" ? 43 : 44));
  for (const item of dividends) {
    // Historical cash per old share, never the current split-restated amount.
    requireValid(dates.has(item?.date) && item.date !== sessions[0] && !cashMap.has(item.date) &&
      !splitMap.has(item.date) && item.currency === "USD" && item.period === "Quarterly" &&
      positive(item.unadjustedValue));
    cashMap.set(item.date, item.unadjustedValue);
  }
  // https://news.microsoft.com/source/2025/09/15/microsoft-announces-quarterly-dividend-increase-6/
  // https://corporate.mcdonalds.com/content/dam/sites/corp/nfl/pdf/Q4_25_Dividend_Release.pdf
  if (symbol === "MSFT") requireValid(cashMap.get("2025-11-20") === 0.91);
  if (symbol === "MCD") requireValid(cashMap.get("2025-12-01") === 1.86);
  if (symbol === "AAPL") requireValid(cashMap.get("2025-11-10") === 0.26);
  // Vanguard reports to cents. Keep the historical precision for calculations.
  // https://workplace.vanguard.com/assets/corp/fund_communications/pdf_publish/us-products/investment-profiles/0970.pdf
  if (symbol === "VTI") requireValid(Math.round(cashMap.get("2025-12-22") * 100) === 95);
  const ordered = map => [...map].sort(([a], [b]) => a.localeCompare(b));
  const rows = eod.map((item, i) => {
    const { date, close, adjusted_close: adjusted } = item;
    if (i > 0) {
      const prior = eod[i - 1];
      const exCash = prior.close - (cashMap.get(date) ?? 0);
      const observed = adjusted / prior.adjusted_close;
      const expected = close * (splitMap.get(date) ?? 1) / exCash;
      // Even with empty event arrays, reconcile every adjacent factor.
      // Reject unexplained changes, material outliers and unsupported events.
      requireValid(exCash > 0 && Math.abs(observed - expected) <= 0.0001 &&
        Math.abs(observed - 1) <= 0.30, "Unreconciled price or action");
    }
    return { date, close, adjusted };
  });
  let factor = 1;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    row.splitClose = row.close / factor;
    requireValid(positive(row.splitClose), "Invalid prices");
    factor *= splitMap.get(row.date) ?? 1;
  }
  return {
    symbol, identity, currency: "USD", rows,
    splits: ordered(splitMap).map(([date, ratio]) => ({ date, ratio })),
    dividends: ordered(cashMap).map(([date, amount]) => ({ date, amount, currency: "USD" }))
  };
}

// Persist only validated fields. Replay the same checks on every disk read.
export function recheckSample(symbol, data, now) {
  const sample = normalizeSample(symbol,
    data.rows.map(row => ({ date: row.date, close: row.close, adjusted_close: row.adjusted })),
    data.splits.map(item => ({ date: item.date, split: item.ratio + "/1" })),
    data.dividends.map(item => ({ date: item.date, currency: "USD", period: "Quarterly", unadjustedValue: item.amount })),
    data.identity, now);
  requireValid(JSON.stringify(sample) === JSON.stringify(data), "Invalid saved series");
  return sample;
}
