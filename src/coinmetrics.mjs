// Each fixed group stays below 10,000 daily records over ten years.
// Only the original pair has network metrics. No browser inputs or account data.
import { setTimeout as sleep } from "node:timers/promises";
const groups = [
  { assets: ["btc", "eth"], network: true },
  { assets: ["ltc", "xrp"] },
  { assets: ["doge", "ada"] },
  { assets: ["sol", "bch"] },
  { assets: ["dot", "link"] },
  { assets: ["avax", "xlm"] },
];
const day = 86_400_000;
const maxBytes = 2_000_000;
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
const unavailable = (status = 503) => Object.assign(new Error("Public history unavailable"), { status });

function range(now) {
  const end = Math.floor(now / day) * day - day;
  // Include the base observation for an exact ten-year return.
  const from = new Date(end), month = from.getUTCMonth();
  from.setUTCFullYear(from.getUTCFullYear() - 10);
  if (from.getUTCMonth() !== month) from.setUTCDate(0); // Leap day → 28 February.
  return { start: isoDay(from), end: isoDay(end) };
}

// Coin Metrics v4 encodes decimal values as strings, unlike the broker DTO.
// Preserve independently valid metrics when an unrelated field is unavailable.
function decimal(input, count = false) {
  if (typeof input !== "string" || input.length > 80 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input)) return null;
  const n = Number(input);
  return count ? (Number.isSafeInteger(n) ? n : null) : (n > 0 && n <= 1e16 ? n : null);
}

function normalize(payload, { start, end }, group) {
  if (!Array.isArray(payload?.data) || payload.data.length > 3655 * group.assets.length || payload.next_page_token || payload.next_page_url || payload.error) throw unavailable();
  const assets = Object.fromEntries(group.assets.map(asset => [asset.toUpperCase(), []]));
  for (const row of payload.data) {
    if (!group.assets.includes(row?.asset) || typeof row.time !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0{1,9})?Z$/.test(row.time)) throw unavailable();
    const date = row.time.slice(0, 10);
    const rows = assets[row.asset.toUpperCase()];
    if (date < start || date > end || !Number.isFinite(Date.parse(date)) || isoDay(date) !== date || rows.at(-1)?.date >= date) throw unavailable();
    rows.push({ date, price: decimal(row.PriceUSD), supply: group.network ? decimal(row.SplyCur) : null,
      cap: group.network ? decimal(row.CapMrktCurUSD) : null, active: group.network ? decimal(row.AdrActCnt, true) : null,
      transactions: group.network ? decimal(row.TxCnt, true) : null });
  }
  if (!Object.values(assets).some(rows => rows.some(r => r.price !== null))) throw unavailable();
  return assets;
}

async function boundedJson(response) {
  if (Number(response.headers.get("content-length")) > maxBytes || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const decoder = new TextDecoder("utf8", { fatal: true });
  let size = 0, body = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw unavailable();
    body += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

export function createCryptoHistory({ fetchImpl = fetch, now = Date.now, timeoutMs = 60000, wait = sleep } = {}) {
  let cached, pending, next = 0, status = 503;
  return async () => {
    const at = now();
    const dates = range(at);
    if (cached?.end === dates.end && at - Date.parse(cached.receivedAt) < (cached.limited || cached.failed ? 60000 : 3600000)) return cached;
    if (pending) return pending;
    if (at < next) throw unavailable(status);
    const controller = new AbortController();
    let timer;
    const readGroup = async group => {
      const url = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=" + group.assets.join(",") +
        "&metrics=PriceUSD" + (group.network ? ",CapMrktCurUSD,SplyCur,AdrActCnt,TxCnt" : "") +
        "&frequency=1d&page_size=10000&start_time=" + dates.start + "&end_time=" + dates.end;
      const response = await fetchImpl(url, { method: "GET", redirect: "error", credentials: "omit", signal: controller.signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const retry = response.headers.get("retry-after");
        const seconds = /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry) - now()) / 1000;
        throw Object.assign(unavailable(response.status === 429 ? 429 : 503), { seconds, denied: [401, 403].includes(response.status) });
      }
      return normalize(await boundedJson(response), dates, group);
    };
    const read = async () => {
      const assets = Object.fromEntries(groups.flatMap(group => group.assets.map(key => [key.toUpperCase(), []])));
      let success = 0, limited = false;
      for (const group of groups) {
        if (group !== groups[0]) await wait(1000, undefined, { signal: controller.signal });
        controller.signal.throwIfAborted();
        try {
          Object.assign(assets, await readGroup(group));
          success++;
        } catch (error) {
          controller.signal.throwIfAborted();
          limited = error.status === 429;
          if (limited || error.denied || error.seconds > 0) {
            status = limited ? 429 : 503;
            next = now() + Math.max(60, Number.isFinite(error.seconds) ? error.seconds : 0) * 1000;
            if (!success) throw error;
            break;
          }
        }
      }
      if (!success) throw unavailable();
      return { ...dates, receivedAt: new Date(now()).toISOString(), assets, limited, failed: groups.length - success };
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
