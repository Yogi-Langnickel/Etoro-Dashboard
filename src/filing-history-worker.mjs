// Decode only the reviewed Parquet ranges transferred from filing-history.mjs.
// No URLs, account configuration or user-supplied file paths in the worker.
import { parentPort, workerData } from "node:worker_threads";
import { parquetMetadata, parquetRead } from "hyparquet";

const gaap = new Map(Object.entries({
  RevenueFromContractWithCustomerExcludingAssessedTax: "revenue",
  Revenues: "revenue", SalesRevenueNet: "revenue",
  NetIncomeLoss: "net", OperatingIncomeLoss: "operating", GrossProfit: "gross",
  NetCashProvidedByUsedInOperatingActivities: "cashFlow", Assets: "assets", Liabilities: "liabilities"
}));
const ifrs = new Map(Object.entries({
  Revenue: "revenue", RevenueFromContractsWithCustomers: "revenue", ProfitLoss: "net",
  ProfitLossFromOperatingActivities: "operating", GrossProfit: "gross",
  CashFlowsFromUsedInOperatingActivities: "cashFlow", Assets: "assets", Liabilities: "liabilities"
}));
function day(value) {
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value) || value > "2026-12-20") return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms / 86400000 : NaN;
}

export function collectAnnual(issuers, columns) {
  for (let i = 0; i < columns.period.length; i++) {
    if (columns.period[i] !== "annual" || columns.fiscal_period[i] !== "FY") continue;
    const symbol = columns.symbol[i], name = columns.entity_name[i], cik = columns.cik[i];
    const form = columns.form[i], taxonomy = columns.taxonomy[i], currency = columns.unit[i];
    const concept = columns.concept[i], value = columns.value[i], end = columns.period_end[i];
    const start = columns.start_date[i], filed = columns.filed[i], accession = columns.accession_number[i];
    const fetched = columns.fetched_at[i];
    const foreign = ["20-F", "40-F", "20-F/A", "40-F/A"].includes(form);
    if (!foreign && !["10-K", "10-K/A"].includes(form)) continue;
    const key = taxonomy === "us-gaap" ? gaap.get(concept) : foreign && taxonomy === "ifrs-full" && ifrs.get(concept);
    if (!key || typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) ||
        typeof cik !== "string" || !/^\d{10}$/.test(cik) || !Number(cik) || typeof name !== "string" ||
        !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
        !["USD", "EUR", "CAD", "GBP", "AUD", "JPY", "CNY", "CHF", "TWD", "KRW", "BRL", "INR"].includes(currency) ||
        (!foreign && currency !== "USD") || !Number.isSafeInteger(value) || end < "2015-01-01" ||
        !(day(fetched) >= day(filed) && day(filed) >= day(end)) || typeof accession !== "string" || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    const instant = key === "assets" || key === "liabilities";
    const duration = day(end) - day(start);
    if (instant ? start !== null : !(duration >= 360 && duration <= 371)) continue;
    if (!issuers.has(symbol)) issuers.set(symbol, { name, symbol, cik: Number(cik), periods: new Map() });
    const issuer = issuers.get(symbol);
    if (issuer.name !== name || issuer.cik !== Number(cik)) issuer.conflict = true;
    // Preserve the newest filing per fiscal end. Never backfill one accession
    // from another. Conflicting same-day filings and duplicated tags fail closed.
    let item = issuer.periods.get(end);
    if (!item || filed > item.filed) {
      item = { end, filed, fetched, accession, form, taxonomy, currency, amounts: {} };
      issuer.periods.set(end, item);
    }
    if (filed < item.filed) continue;
    if (!instant) item.start ??= start;
    if (fetched !== item.fetched || accession !== item.accession || form !== item.form || taxonomy !== item.taxonomy ||
        currency !== item.currency || (!instant && item.start !== start) || Object.hasOwn(item.amounts, key)) {
      item.conflict = true;
      continue;
    }
    if (key === "revenue") item.revenueTag = concept;
    item.amounts[key] = value;
  }
}

export function annualChains(issuers) {
  const result = [];
  for (const { name, symbol, cik, periods, conflict } of issuers.values()) {
    if (conflict) continue;
    const history = [];
    for (const item of [...periods.values()].sort((a, b) => b.end.localeCompare(a.end))) {
      const later = history.at(-1);
      if (item.conflict || !item.start || item.amounts.net === undefined ||
          (later && (day(later.start) !== day(item.end) + 1 || item.currency !== later.currency ||
           item.taxonomy !== later.taxonomy || item.form.split("/")[0] !== later.form.split("/")[0]))) break;
      const amounts = Object.values(item.amounts).map(Math.abs);
      if (amounts.some(n => n >= 1e9) && amounts.some(n => n > 0 && n < 10000)) break;
      history.push(item);
      if (history.length === 10) break;
    }
    if (history.length && history[0].end >= "2024-01-01") result.push({ name, symbol, cik, history: history.reverse() });
  }
  return result;
}

async function decode({ file, metadata: footer }) {
  const metadata = parquetMetadata(footer);
  const issuers = new Map();
  const columns = ["period", "symbol", "cik", "entity_name", "form", "taxonomy", "unit", "concept",
    "value", "period_end", "start_date", "fiscal_period", "filed", "accession_number", "fetched_at"];
  const size = 1048576;
  for (const rowStart of [0, size]) {
    const data = Object.fromEntries(columns.map(name => [name, new Array(size)]));
    await parquetRead({ file, metadata, rowStart, rowEnd: rowStart + size, columns,
      onChunk({ columnName, columnData, rowStart: offset }) {
        const column = data[columnName];
        for (let i = 0; i < columnData.length; i++) column[offset - rowStart + i] = columnData[i];
      }
    });
    collectAnnual(issuers, data);
  }
  return annualChains(issuers);
}

if (parentPort) parentPort.postMessage(await decode(workerData));
