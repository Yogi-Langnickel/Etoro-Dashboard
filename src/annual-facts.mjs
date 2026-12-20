// SEC public cross-sections, independent of portfolio, eToro and local files.
// https://www.sec.gov/search-filings/edgar-application-programming-interfaces
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const directory = "https://www.sec.gov/files/company_tickers_exchange.json";
const frames = "https://data.sec.gov/api/xbrl/frames/us-gaap/";
const project = "Etoro-Dashboard/1.2 (+https://github.com/Yogi-Langnickel/Etoro-Dashboard)";
// Dedicated opt-in identification. Do not use account configuration, browser
// input, ambient SEC variables or a contact belonging to another project.
async function identification(path) {
  if (!path) return project;
  let file;
  try {
    if (await realpath(path) !== path) throw unavailable();
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() ||
        (stat.mode & 0o077) || stat.size > 255) throw unavailable();
    const { buffer, bytesRead } = await file.read(Buffer.alloc(256), 0, 256, 0);
    const contact = buffer.subarray(0, bytesRead).toString("utf8").replace(/\r?\n$/, "");
    if (bytesRead !== stat.size || !/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(contact)) throw unavailable();
    return project + " " + contact;
  } catch (error) {
    if (error.code === "ENOENT") return project;
    throw unavailable();
  } finally {
    await file?.close();
  }
}

const concepts = {
  net: "NetIncomeLoss",
  revenue: "RevenueFromContractWithCustomerExcludingAssessedTax",
  operating: "OperatingIncomeLoss",
  cashFlow: "NetCashProvidedByUsedInOperatingActivities",
  capex: "PaymentsToAcquirePropertyPlantAndEquipment",
  gross: "GrossProfit",
  dividends: "PaymentsOfDividends",
  buybacks: "PaymentsForRepurchaseOfCommonStock",
  cash: "CashAndCashEquivalentsAtCarryingValue",
  equity: "StockholdersEquity",
  currentAssets: "AssetsCurrent",
  currentLiabilities: "LiabilitiesCurrent",
  assets: "Assets",
  liabilities: "Liabilities"
};
const instant = key => ["assets", "liabilities", "currentAssets", "currentLiabilities", "cash", "equity"].includes(key);
const unavailable = (status = 503) => Object.assign(new Error("Public annual facts unavailable"), { status });
const validCik = n => Number.isSafeInteger(n) && n > 0 && n <= 9999999999;
const day = value => {
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === value ? ms / 86400000 : NaN;
};

function listings(source) {
  if (JSON.stringify(source?.fields) !== '["cik","name","ticker","exchange"]' ||
      !Array.isArray(source.data) || source.data.length > 50000) throw unavailable();
  const unique = new Map();
  for (const line of source.data) {
    if (!Array.isArray(line)) continue;
    const [cik, name, symbol, exchange] = line;
    if (typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) continue;
    const valid = ["NYSE", "Nasdaq"].includes(exchange) && line.length === 4 && validCik(cik) && typeof name === "string" && name.trim() && name.length <= 140 &&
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

async function refusal(response) {
  if (response.status === 403 && response.body) {
    let title = "";
    try {
      for await (const chunk of response.body) {
        title += Buffer.from(chunk).toString("utf8", 0, 4096 - title.length);
        if (title.length >= 4096 || title.includes("</title>")) break;
      }
    } catch { return 403; }
    return /<title>SEC\.gov\s*\|\s*Request Rate Threshold Exceeded<\/title>/i.test(title) ? 429 : 403;
  }
  void response.body?.cancel().catch(() => {});
  return [403, 429].includes(response.status) ? response.status : 503;
}

async function readJson(url, fetchImpl, signal, userAgent, now) {
  const res = await fetchImpl(url, { method: "GET", credentials: "omit", redirect: "error", signal,
    headers: { "User-Agent": userAgent, Accept: "application/json" } });
  const limit = 6_000_000;
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > limit) {
    const error = unavailable(await refusal(res));
    const retry = res.headers.get("retry-after");
    error.retryAt = /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : Date.parse(retry);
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

async function load(fetchImpl, now, signal, wait, contactPath) {
  const agent = await identification(contactPath);
  signal.throwIfAborted();
  const roster = listings(await readJson(directory, fetchImpl, signal, agent, now));
  const date = new Date(now());
  // Allow four months after calendar year end for reporting. Each company's
  // actual start/end remain authoritative. These are not point-in-time data.
  const year = date.getUTCFullYear() - (date.getUTCMonth() < 4 ? 2 : 1);
  // Keep only normalized rows between requests. Fetch the latest periods first.
  const annual = Array.from({ length: 5 }, () => ({}));
  let missing = 0;
  for (const [offset, group] of annual.entries()) {
    for (const [key, tag] of Object.entries(concepts)) {
      // Five years of core flows, two of capital returns and instant facts.
      if (offset > 1 && (instant(key) || ["dividends", "buybacks"].includes(key))) continue;
      signal.throwIfAborted();
      await wait(250, undefined, { signal });
      const period = "CY" + (year - offset) + (instant(key) ? "Q4I" : "");
      try {
        const result = await readJson(frames + tag + "/USD/" + period + ".json", fetchImpl, signal, agent, now);
        group[key] = normalizeFrame(result, tag, period, Math.floor(now() / 86400000));
      } catch (error) {
        if (signal.aborted || [403, 429].includes(error.status) || Number.isFinite(error.retryAt) || ++missing > 3) throw error;
      }
    }
  }
  const rows = [];
  for (const identity of roster) {
    const periods = [];
    for (const group of annual) {
      const item = report(identity.cik, group);
      if (!item || (periods.length && day(periods.at(-1).start) !== day(item.end) + 1)) break;
      periods.push(item);
    }
    if (periods.length) {
      const [latest, earlier = null, ...older] = periods;
      rows.push({ ...identity, latest, earlier, older });
    }
  }
  if (!rows.length) throw unavailable();
  return { source: "SEC XBRL frames", year, receivedAt: new Date(now()).toISOString(), missing, rows };
}

export function createAnnualFactsReader({ fetchImpl = fetch, now = Date.now, wait = sleep, timeoutMs = 120000,
  contactPath = fetchImpl === fetch ? join(homedir(), ".config", "etoro", "sec-user-agent.txt") : null } = {}) {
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
    pending = Promise.race([load(fetchImpl, now, controller.signal, wait, contactPath), timeout]).then(data => {
      cached = data;
      next = now() + (data.missing ? 600000 : 3600000);
      return data;
    }).catch(error => {
      cached = null;
      status = [403, 429].includes(error?.status) ? error.status : 503;
      next = Math.max(now() + 600000, Number.isFinite(error?.retryAt) ? error.retryAt : 0);
      throw unavailable(status);
    }).finally(() => { clearTimeout(timer); pending = null; });
    return pending;
  };
}
