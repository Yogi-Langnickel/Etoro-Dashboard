// Opt-in technical evaluation only. No Dashboard, credentials, account inputs,
// disk cache or price output. The public example isn't a production data feed.
// https://eodhd.com/financial-apis/api-for-historical-data-and-volumes
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { createFxHistory } from "../src/fx-history.mjs";

// Fixed completed calendar years with a common base close. Early closes are
// sessions. Include exchange closures for Bush and Carter. Recheck the
// exchange calendars, extraordinary closures and actions before extending.
// https://www.nyse.com/trade/hours-calendars
// https://ir.nasdaq.com/news-releases/news-release-details/nasdaq-announces-closure-its-us-markets-honor-national-day
// https://www.nyse.com/publicdocs/nyse/markets/american-options/rule-interpretations/2025/National_Day_of_Mourning_20250102.pdf
const closed = [
  "0101 0118 0215 0325 0530 0704 0905 1124 1226",
  "0102 0116 0220 0414 0529 0704 0904 1123 1225",
  "0101 0115 0219 0330 0528 0704 0903 1122 1205 1225",
  "0101 0121 0218 0419 0527 0704 0902 1128 1225",
  "0101 0120 0217 0410 0525 0703 0907 1126 1225",
  "0101 0118 0215 0402 0531 0705 0906 1125 1224",
  "0117 0221 0415 0530 0620 0704 0905 1124 1226",
  "0102 0116 0220 0407 0529 0619 0704 0904 1123 1225",
  "0101 0115 0219 0329 0527 0619 0704 0902 1128 1225",
  "0101 0109 0120 0217 0418 0526 0619 0704 0901 1127 1225",
].map(year => new Set(year.split(" ")));
export const sessions = ["2015-12-31"];
for (let at = Date.UTC(2016, 0, 1); at < Date.UTC(2026, 0, 1); at += 86400000) {
  const date = new Date(at);
  if ([0, 6].includes(date.getUTCDay())) continue;
  const iso = date.toISOString().slice(0, 10);
  if (!closed[date.getUTCFullYear() - 2016].has(iso.slice(5).replace("-", ""))) sessions.push(iso);
}
const cases = {
  // https://investor.apple.com/faq/default.aspx and https://investor.apple.com/dividend-history/
  AAPL: [["2020-08-31", 4, 0], ["2025-11-10", 1, 0.26]],
  // https://ir.tesla.com/press-release/tesla-announces-three-one-stock-split
  TSLA: [["2022-08-25", 3, 0]],
  // https://ir.aboutamazon.com/faqs/default.aspx
  AMZN: [["2022-06-06", 20, 0]],
  VTI: []
};
const positive = n => Number.isFinite(n) && n > 0;
function requireValid(ok) { if (!ok) throw new Error("Sample failed validation"); }
export function verifySample(symbol, data, rates) {
  requireValid(Object.hasOwn(cases, symbol) && Array.isArray(data));
  let last = -1;
  for (const row of data) {
    const index = sessions.indexOf(row?.date, last + 1);
    requireValid(index > last && positive(row.close) && positive(row.adjusted_close));
    last = index;
  }
  const missing = sessions.length - data.length;
  if (missing) return { received: data.length, missing, actions: null, audReconciled: false };
  // Split ratio and Chicago Booth dividend factor. The vendor adjusts prior
  // closes, which does not itself demonstrate a specific reinvestment policy.
  const actions = cases[symbol].map(([date, split, dividend]) => {
    const i = sessions.indexOf(date);
    const adjusted = data[i].adjusted_close / data[i - 1].adjusted_close;
    const expected = split * data[i].close / (data[i - 1].close - dividend);
    return { date, agreesWithinOneBasisPoint: Math.abs(adjusted - expected) <= 0.0001 };
  });
  const rate = date => {
    const row = rates.get(date);
    requireValid(positive(row?.AUD) && positive(row?.USD));
    return row.AUD / row.USD;
  };
  const a = data[0], b = data.at(-1), x = rate(a.date), y = rate(b.date);
  const asset = b.adjusted_close / a.adjusted_close - 1, fx = y / x - 1;
  const aud = b.adjusted_close * y / (a.adjusted_close * x) - 1;
  return { received: data.length, missing, actions, audReconciled: Math.abs(aud - (asset + fx + asset * fx)) < 1e-10 };
}

async function run() {
  const { rows } = await createFxHistory()();
  const rates = new Map(rows.map(row => [row.date, row.rates]));
  for (const symbol of Object.keys(cases)) {
    const url = new URL("https://eodhd.com/api/eod/" + symbol + ".US");
    url.search = new URLSearchParams({ api_token: "demo", from: sessions[0], to: sessions.at(-1),
      period: "d", order: "a", fmt: "json" });
    const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      console.log(symbol, "HTTP", response.status);
      throw new Error("Sample unavailable");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      requireValid(size <= 2_000_000);
      chunks.push(chunk);
    }
    const result = verifySample(symbol, JSON.parse(Buffer.concat(chunks).toString("utf8")), rates);
    console.log(symbol, JSON.stringify(result));
    if (!result.audReconciled || result.actions.some(item => !item.agreesWithinOneBasisPoint)) process.exitCode = 1;
    await wait(1000);
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3 || process.argv[2] !== "--public-demo") {
    console.error("Use --public-demo for the four fixed public sample checks.");
    process.exitCode = 2;
  } else {
    try { await run(); }
    catch { console.error("Stopped. Public sample unavailable or invalid."); process.exitCode = 1; }
  }
}
