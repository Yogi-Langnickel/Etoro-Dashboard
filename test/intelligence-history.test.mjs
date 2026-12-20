// Entirely synthetic public series. No account access or network.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createCryptoHistory } from "../src/coinmetrics.mjs";
import { createRequestHandler } from "../src/server.mjs";
import { denyOfflineProviderFetch } from "../src/offline-config.mjs";
const source = await readFile(new URL("../src/intelligence-history.js", import.meta.url), "utf8");
const sandbox = { crypto: webcrypto, TextDecoder };
runInNewContext(source, sandbox);
const { analyse, correlate, publicSeries, localSeries } = sandbox.PortfolioHistory;
const now = Date.parse("2026-02-01T12:00:00Z");
const dates = Array.from({ length: 31 }, (_, i) => "2026-01-" + String(i + 1).padStart(2, "0"));
const rows = dates.map((date, index) => ({ time: date + "T00:00:00.000000000Z", asset: "btc", PriceUSD: String(10 + index), AdrActCnt: "0" }));
const json = data => Response.json({ data });
const series = (prices, patch) => analyse({ prices, dates: dates.slice(0, prices.length), currency: "USD", exchange: "XNAS", calendar: "X", basis: "split_adjusted", ...patch });

test("fixed crypto universe coalesces, drops unrelated keys and preserves numeric fields without coercing malformed metrics", async () => {
  let calls = 0;
  const get = createCryptoHistory({ now: () => now, fetchImpl: async (url, opts) => {
    calls++;
    assert.equal(url, "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc,eth&metrics=PriceUSD,CapMrktCurUSD,SplyCur,AdrActCnt,TxCnt&frequency=1d&page_size=10000&start_time=2021-02-01&end_time=2026-01-31");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers, undefined);
    return json([{ ...rows[0], SplyCur: "NaN", CapMrktCurUSD: "1e3", TxCnt: 1, unexpected: "redacted" }, ...rows.slice(1)]);
  } });
  const [data, other] = await Promise.all([get(), get()]);
  assert.equal(data, other);
  assert.equal(data, await get());
  assert.equal(calls, 1);
  assert.deepEqual(data.assets.BTC[0], { date: "2026-01-01", price: 10, active: 0, supply: null, cap: null, transactions: null });
  const [btc, eth] = publicSeries({ ok: true, data });
  assert.equal(btc.count, 30);
  assert.equal(eth.count, 0);
  assert.equal(eth.drawdown, null);
  assert.equal(btc.momentum, 100);
  assert.equal(correlate(btc, eth).r, null);
  for (const patch of [{ price: "10" }, { date: "2025-02-30" }, { active: -1 }, { extra: "redacted" }]) {
    const copy = structuredClone(data);
    Object.assign(copy.assets.BTC[0], patch);
    assert.throws(() => publicSeries({ ok: true, data: copy }));
  }
});

test("invalid dates, duplicates, unknown identities, overflow, pagination and timeout fail closed", async () => {
  for (const fetchImpl of [
    async () => json([rows[0], rows[0]]), async () => json([{ ...rows[0], asset: "other" }]),
    async () => json([{ ...rows[0], time: "2025-02-29T00:00:00Z" }]),
    async () => json([{ ...rows[0], time: "2026-02-01T00:00:00Z" }]),
    async () => Response.json({ data: rows, next_page_url: "other" }),
    async () => new Response(" ".repeat(2000001)), async () => new Promise(() => {})
  ]) {
    await assert.rejects(createCryptoHistory({ now: () => now, fetchImpl, timeoutMs: 20 })(), { status: 503 });
  }
});

test("public 429 honours provider retry clock", async () => {
  let calls = 0, time = now;
  const get = createCryptoHistory({ now: () => time, fetchImpl: async () => {
    calls++;
    return new Response("untrusted", { status: 429, headers: { "Retry-After": "120" } });
  } });
  await assert.rejects(get(), { status: 429 });
  time += 90000;
  await assert.rejects(get(), { status: 429 });
  assert.equal(calls, 1);
  time += 31000;
  await assert.rejects(get(), { status: 429 });
  assert.equal(calls, 2);
});

test("history GET protects host and origin, rejects parameters, never loads configuration and redacts failures", async () => {
  let calls = 0, configs = 0;
  const call = async (patch, fetchCryptoHistory = async () => { calls++; throw Object.assign(new Error("secret message"), { status: 429 }); }) => {
    const handler = createRequestHandler({ fetchCryptoHistory, loadConfig: () => { configs++; } });
    const result = {};
    await handler({ method: "GET", url: "/api/research/crypto-history", headers: { host: "localhost:4173" }, ...patch },
      { writeHead(status, headers) { Object.assign(result, { status, headers }); }, end(body) { result.body = String(body); } });
    assert.equal(result.headers["cache-control"], "no-store");
    assert.doesNotMatch(result.body, /secret message/);
    return result.status;
  };
  assert.equal(await call({ method: "POST" }), 405);
  assert.equal(await call({ headers: { host: "external.example" } }), 403);
  assert.equal(await call({ headers: { host: "localhost:4173", origin: "https://external.example" } }), 403);
  assert.equal(await call({ url: "/api/research/crypto-history?symbol=AAA" }), 400);
  assert.equal(await call({}, denyOfflineProviderFetch), 503);
  assert.equal(await call({}), 429);
  assert.equal(calls, 1);
  assert.equal(configs, 0);
});

test("drawdown, adjacent log volatility, sparse and incompatible pairs, constant samples and rolling gaps", () => {
  const a = series(Array.from({ length: 31 }, (_, i) => i % 2 ? 50 : 100));
  const b = series(a.prices.map(n => 100 / n));
  assert.equal(a.maxDrawdown, -50);
  assert.equal(a.drawdown, 0);
  assert.ok(Math.abs(a.volatility - Math.log(2) * 100 * Math.sqrt(30 / 29)) < 1e-9);
  assert.ok(Math.abs(correlate(a, b).r + 1) < 1e-12);
  assert.equal(correlate(a, b).rolling.length, 11);
  assert.equal(correlate(a, series(a.prices.map(() => 10))).r, null);
  for (const patch of [{ currency: "AUD" }, { exchange: "XNYS" }, { calendar: "Y" }, { basis: "total_return_adjusted" }, { dates: dates.slice(1) }]) {
    assert.equal(correlate(a, series(b.prices, patch)), null);
  }
  const sparse = series(b.prices.map((p, i) => i === 11 ? null : p));
  assert.equal(sparse.momentum, null);
  assert.equal(sparse.count, 28);
  assert.equal(correlate(a, sparse).dropped, 2);
  assert.equal(correlate(a, sparse).rolling.length, 0);
  assert.equal(correlate(a, series(b.prices.map((p, i) => i <= 19 ? p : null))).r, null);
});

test("local issuer input requires matching digest, explicit calendar, chronological rows and known adjustment", async () => {
  const file = (name, text) => ({ name, size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  const csv = "date,close,volume\n2026-01-01,15,\n2026-01-03,12,1";
  const vintage = "2026-01-03T21:00:00Z";
  const files = (patch, content = csv) => [
    file("data.json", JSON.stringify({ schema_version: 1, calendar: { id: "test", session: "regular", timezone: "America/New_York", close_time: "16:00:00",
      source: "synthetic", source_as_of: vintage, sessions: dates.slice(0, 3) },
    series: [{ symbol: "AAA", exchange: "XNAS", source: "synthetic", currency: "USD", source_as_of: vintage,
      csv: "AAA.csv", sha256: createHash("sha256").update(content).digest("hex"), timestamp_meaning: "exchange_session_date",
      price_basis: "split_adjusted", volume_basis: "unknown", raw_close_basis: "unknown", calendar_id: "test", ...patch }] })),
    file("AAA.csv", content)
  ];
  const [item] = await localSeries(files());
  assert.equal(item.count, 0);
  assert.equal(item.observed, 2);
  assert.equal(item.prices[1], null);
  for (const patch of [{ sha256: "1".repeat(64) }, { csv: "../AAA.csv" }, { price_basis: "raw" }, { currency: "GBX" },
    { source_as_of: "2026-01-03T20:59:59Z" }, { calendar_id: "other" }]) await assert.rejects(localSeries(files(patch)));
  for (const content of [csv + "\n2026-01-03,12,1", csv.replace("15", "NaN"), csv.replace("15", "0")]) {
    await assert.rejects(localSeries(files({}, content)));
  }
});


test("local listing confirmation rejects conflicting venue, denomination, class and unresolved identity", () => {
  const { compatible } = sandbox.PortfolioHistory;
  const input = { symbol: "AAA", exchange: "XNAS", currency: "USD" };
  const row = { symbol: "AAA", assetCurrency: "USD", assetClass: "Equity", exchangeName: "Nasdaq" };
  assert.equal(compatible(row, input), true);
  for (const patch of [{ symbol: "ZZZ" }, { assetCurrency: "AUD" }, { exchangeName: "NYSE" }, { assetClass: "Crypto" },
    { fieldReasons: { symbol: "Missing" } }]) assert.equal(compatible({ ...row, ...patch }, input), false);
  sandbox.PortfolioSources = { equities: [{ symbol: "AAA", exchange: "NYSE Arca", assetClass: "Equity" }] };
  assert.equal(compatible({ ...row, exchangeName: null }, input), false);
});

test("profile reset invalidates pending success and failure, failed retry removes price evidence", async () => {
  let click, signal, refreshes = 0, finish;
  const context = {
    AbortController,
    PortfolioResearch: { describe: () => ({ confirmed: true, assetClass: "Crypto" }) },
    document: { createElement: () => ({
      append() {}, setAttribute() {},
      addEventListener(name, listener) { if (name === "click" && this.textContent === "Load BTC + ETH history") click = listener; }
    }) },
    fetch(url, options) {
      assert.equal(url, "/api/research/crypto-history");
      signal = options.signal;
      return new Promise(resolve => { finish = resolve; });
    }
  };
  runInNewContext(source, context);
  const api = context.PortfolioHistory;
  const row = { symbol: "BTC" };
  const data = await createCryptoHistory({ now: () => now, fetchImpl: async () => json(rows) })();
  const response = () => Response.json({ ok: true, data });
  api.render({ replaceChildren() {} }, { row, refresh() { refreshes++; } });
  for (const old of [response(), new Response(null, { status: 429 })]) {
    const later = click();
    api.reset();
    const previous = refreshes;
    assert.equal(signal.aborted, true);
    finish(old);
    await later;
    assert.equal(refreshes, previous);
    assert.equal(api.describe(row).momentum, null);
  }
  const load = click();
  finish(response());
  await load;
  assert.equal(api.describe(row).momentum, 100);
  const retry = click();
  finish(new Response(null, { status: 429 }));
  await retry;
  assert.equal(api.describe(row).momentum, null);
});
