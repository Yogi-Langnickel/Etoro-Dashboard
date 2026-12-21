// Opt-in technical evaluation only. No Dashboard, credentials, account inputs,
// disk cache or price output. The public example isn't a production data feed.
// https://eodhd.com/financial-apis/api-for-historical-data-and-volumes
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { createFxHistory } from "../src/fx-history.mjs";

import { sessions as marketSessions } from "../src/market-calendar.mjs";
export const sessions = marketSessions.filter(date => date <= "2025-12-31");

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
