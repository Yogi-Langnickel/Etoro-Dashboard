// ECB euro reference rates. Fixed public archive, no user input or account context.
import { expectedRateDate, publicationDay } from "./ecb-fx.mjs";
export const HISTORY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";
const currencies = new Set(["AUD", "USD", "GBP", "CAD", "CHF", "JPY", "NZD", "HKD", "NOK", "SEK"]);
const limit = 12_000_000;
const unavailable = (status = 503) => Object.assign(new Error("Historical reference rates unavailable"), { status });
function requireValid(condition) { if (!condition) throw unavailable(); }

// A small, closed grammar for this specific ECB document. Never parse entities,
// execute XML or guess whether unknown content belongs to a particular day.
export function parseHistory(xml, now = Date.now()) {
  requireValid(typeof xml === "string" && xml.length <= limit);
  const header = /^<\?xml version="1.0" encoding="UTF-8"\?>\s*<gesmes:Envelope xmlns:gesmes="http:\/\/www.gesmes.org\/xml\/2002-08-01" xmlns="http:\/\/www.ecb.int\/vocabulary\/2002-08-01\/eurofxref">\s*<gesmes:subject>Reference rates<\/gesmes:subject>\s*<gesmes:Sender>\s*<gesmes:name>European Central Bank<\/gesmes:name>\s*<\/gesmes:Sender>\s*<Cube>\s*/;
  let cursor = header.exec(xml)?.[0].length;
  requireValid(cursor);
  const day = /<Cube time="(\d{4}-\d\d-\d\d)">\s*/y;
  const quote = /<Cube currency="([A-Z]{3})" rate="((?:0|[1-9]\d{0,8})(?:\.\d{1,12})?)"\s*\/>\s*/y;
  const close = /<\/Cube>\s*/y;
  const today = new Date(now).toISOString().slice(0, 10);
  const rows = [];
  let previous;
  while (xml.startsWith("<Cube ", cursor)) {
    day.lastIndex = cursor;
    const date = day.exec(xml)?.[1];
    requireValid(date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) &&
      date <= today && (!previous || date < previous));
    previous = date;
    cursor = day.lastIndex;
    const rates = {}, seen = new Set();
    while (xml.startsWith("<Cube ", cursor)) {
      quote.lastIndex = cursor;
      const entry = quote.exec(xml);
      requireValid(entry && entry[1] !== "EUR" && !seen.has(entry[1]) && Number(entry[2]) > 0);
      seen.add(entry[1]);
      if (currencies.has(entry[1])) rates[entry[1]] = Number(entry[2]);
      cursor = quote.lastIndex;
    }
    close.lastIndex = cursor;
    requireValid(seen.size && close.test(xml));
    cursor = close.lastIndex;
    // Restrict analysis to the modern TARGET schedule. Missing observations
    // remain gaps. In particular, never substitute an older weekday's rate.
    if (date >= "2010-01-01") {
      requireValid(publicationDay(new Date(date)) && rows.length < 6500);
      rows.push({ date, rates });
    }
  }
  requireValid(/^<\/Cube>\s*<\/gesmes:Envelope>\s*$/.test(xml.slice(cursor)) && rows.length >= 2);
  return { source: "ECB", basis: "units-per-EUR", receivedAt: new Date(now).toISOString(),
    expected: expectedRateDate(now), rows };
}

async function boundedXml(response) {
  if (Number(response.headers.get("content-length")) > limit || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, body = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    requireValid(size <= limit);
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

export function createFxHistory({ fetchImpl = fetch, now = Date.now, timeoutMs = 30000 } = {}) {
  let cached, pending, next = 0, status = 503;
  return async () => {
    const at = now();
    if (cached && at - Date.parse(cached.receivedAt) < 3600000 && cached.expected === expectedRateDate(at)) return cached;
    if (pending) return pending;
    if (at < next) throw unavailable(status);
    const controller = new AbortController();
    let timer;
    const read = async () => {
      const response = await fetchImpl(HISTORY_URL, { method: "GET", redirect: "error", credentials: "omit", signal: controller.signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const retry = response.headers.get("retry-after");
        const seconds = /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry) - now()) / 1000;
        throw Object.assign(unavailable(response.status === 429 ? 429 : 503), { seconds });
      }
      return parseHistory(await boundedXml(response), now());
    };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { reject(unavailable()); controller.abort(); }, timeoutMs);
    });
    pending = Promise.race([read(), timeout]).then(data => {
      cached = data;
      return data;
    }).catch(error => {
      status = error?.status === 429 ? 429 : 503;
      next = now() + Math.max(60, Number.isFinite(error?.seconds) ? error.seconds : 0) * 1000;
      throw unavailable(status);
    }).finally(() => { clearTimeout(timer); pending = null; });
    return pending;
  };
}
