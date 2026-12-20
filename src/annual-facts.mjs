// SEC public cross-sections, independent of portfolio, eToro and local files.
// https://www.sec.gov/search-filings/edgar-application-programming-interfaces
import { setTimeout as sleep } from "node:timers/promises";

const directory = "https://www.sec.gov/files/company_tickers_exchange.json";
const frames = "https://data.sec.gov/api/xbrl/frames/us-gaap/";
const userAgent = "Etoro-Dashboard/1.1 (+https://github.com/Yogi-Langnickel/Etoro-Dashboard)";
const concepts = {
  net: "NetIncomeLoss",
  revenue: "RevenueFromContractWithCustomerExcludingAssessedTax",
  operating: "OperatingIncomeLoss",
  cashFlow: "NetCashProvidedByUsedInOperatingActivities",
  assets: "Assets",
  liabilities: "Liabilities"
};
const instant = key => key === "assets" || key === "liabilities";
const unavailable = (status = 503) => Object.assign(new Error("Public annual facts unavailable"), { status });
const validCik = n => Number.isSafeInteger(n) && n > 0 && n <= 9999999999;
const day = value => {
  const ms = Date.parse(value);
  return typeof value === "string" && Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === value ? ms / 86400000 : NaN;
};

function listings(source) {
  if (JSON.stringify(source?.fields) !== '["cik","name","ticker","exchange"]' ||
      !Array.isArray(source.data) || source.data.length > 50000) throw unavailable();
  const unique = new Map();
  for (const line of source.data) {
    if (!Array.isArray(line)) continue;
    const [cik, name, symbol, exchange] = line;
    if (!["NYSE", "Nasdaq"].includes(exchange) || typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) continue;
    const valid = line.length === 4 && validCik(cik) && typeof name === "string" && name.trim() && name.length <= 140 &&
      !/[\p{Cc}\p{Cf}]/u.test(name);
    unique.set(symbol, !valid || unique.has(symbol) ? null : { cik, symbol, exchange, name });
  }
  const accepted = [...unique.values()].filter(Boolean);
  if (!accepted.length) throw unavailable();
  return accepted;
}

function normalizeFrame(frame, tag, period, today) {
  if (frame?.taxonomy !== "us-gaap" || frame.tag !== tag || frame.ccp !== period ||
      frame.uom !== "USD" || !Array.isArray(frame.data) || !frame.data.length ||
      frame.data.length > 30000 || frame.pts !== frame.data.length) throw unavailable();
  const values = new Map();
  const target = Number(period.slice(2, 6));
  for (const row of frame.data) {
    const cik = row?.cik;
    if (!validCik(cik)) continue;
    const end = day(row.end);
    const duration = end - day(row.start);
    const valid = Number.isSafeInteger(row.val) && typeof row.accn === "string" && /^\d{10}-\d{2}-\d{6}$/.test(row.accn) &&
      end <= today && Math.abs(end - day(target + "-12-31")) <= 183 &&
      (period.endsWith("I") ? row.start == null : duration >= 360 && duration <= 371);
    values.set(cik, !valid || values.has(cik) ? null : { start: row.start, end: row.end, accession: row.accn, value: row.val });
  }
  return values;
}

function report(cik, frames) {
  // A period's ratios use one source filing and one duration only.
  const anchor = frames.net?.get(cik) ?? frames.revenue?.get(cik);
  if (!anchor) return null;
  const { start, end, accession } = anchor;
  const amounts = {};
  for (const [key, frame] of Object.entries(frames)) {
    const fact = frame.get(cik);
    if (fact?.accession === accession && fact.end === end && (instant(key) || fact.start === start)) {
      amounts[key] = fact.value;
    }
  }
  return { start, end, accession, amounts };
}

async function readJson(url, fetchImpl, signal) {
  const res = await fetchImpl(url, { method: "GET", credentials: "omit", redirect: "error", signal,
    headers: { "User-Agent": userAgent, Accept: "application/json" } });
  const limit = 6_000_000;
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > limit) {
    void res.body?.cancel().catch(() => {});
    const error = unavailable([429, 403].includes(res.status) ? 429 : 503);
    const retry = res.headers.get("retry-after");
    error.retryAt = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    throw error;
  }
  let size = 0, body = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > limit) throw unavailable();
    body += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

async function load(fetchImpl, now, signal, wait) {
  const roster = listings(await readJson(directory, fetchImpl, signal));
  const date = new Date(now());
  // Allow four months after calendar year end for reporting. Each company's
  // actual start/end remain authoritative. These are not point-in-time data.
  const year = date.getUTCFullYear() - (date.getUTCMonth() < 4 ? 2 : 1);
  const [current, prior] = [{}, {}];
  let missing = 0;
  for (const [key, tag] of Object.entries(concepts)) {
    for (const group of [current, prior]) {
      signal.throwIfAborted();
      await wait(250, undefined, { signal });
      const period = "CY" + (group === current ? year : year - 1) + (instant(key) ? "Q4I" : "");
      try {
        const result = await readJson(frames + tag + "/USD/" + period + ".json", fetchImpl, signal);
        group[key] = normalizeFrame(result, tag, period, Math.floor(now() / 86400000));
      } catch (error) {
        if (signal.aborted || error.status === 429 || ++missing > 3) throw error;
      }
    }
  }
  const rows = [];
  for (const identity of roster) {
    const latest = report(identity.cik, current);
    if (!latest) continue;
    const earlier = report(identity.cik, prior);
    rows.push({ ...identity, latest, earlier: earlier && day(latest.start) === day(earlier.end) + 1 ? earlier : null });
  }
  if (!rows.length) throw unavailable();
  return { source: "SEC XBRL frames", year, receivedAt: new Date(now()).toISOString(), missing, rows };
}

export function createAnnualFactsReader({ fetchImpl = fetch, now = Date.now, wait = sleep, timeoutMs = 45000 } = {}) {
  let pending, cached, next = 0, status;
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
    pending = Promise.race([load(fetchImpl, now, controller.signal, wait), timeout]).then(data => {
      cached = data;
      next = now() + (data.missing ? 600000 : 3600000);
      return data;
    }).catch(error => {
      cached = null;
      status = error?.status === 429 ? 429 : 503;
      next = Math.max(now() + 600000, Number.isFinite(error?.retryAt) ? error.retryAt : 0);
      throw unavailable(status);
    }).finally(() => { clearTimeout(timer); pending = null; });
    return pending;
  };
}
