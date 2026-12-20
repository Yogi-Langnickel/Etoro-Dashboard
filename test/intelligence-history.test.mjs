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
const wait = async () => {};
const now = Date.parse("2026-02-01T12:00:00Z");
const dates = Array.from({ length: 31 }, (_, i) => "2026-01-" + String(i + 1).padStart(2, "0"));
const rows = dates.map((date, index) => ({ time: date + "T00:00:00.000000000Z", asset: "btc", PriceUSD: String(10 + index), AdrActCnt: "0" }));
const json = data => Response.json({ data });
const series = (prices, patch) => analyse({ prices, dates: dates.slice(0, prices.length), currency: "USD", exchange: "XNAS", calendar: "X", basis: "split_adjusted", ...patch });

test("fixed crypto universe coalesces, drops unrelated keys and preserves numeric fields without coercing malformed metrics", async () => {
  let calls = 0;
  const get = createCryptoHistory({ wait, now: () => now, fetchImpl: async (url, opts) => {
    calls++;
    const group = ["btc,eth", "ltc,xrp", "doge,ada", "sol,bch", "dot,link", "avax,xlm"][calls - 1];
    assert.equal(url, "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=" + group +
      "&metrics=PriceUSD" + (calls === 1 ? ",CapMrktCurUSD,SplyCur,AdrActCnt,TxCnt" : "") +
      "&frequency=1d&page_size=10000&start_time=2016-01-31&end_time=2026-01-31");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers, undefined);
    if (calls > 1) return json(rows.map(row => ({ ...row, asset: group.split(",")[0] })));
    return json([{ ...rows[0], SplyCur: "NaN", CapMrktCurUSD: "1e3", TxCnt: 1, unexpected: "redacted" }, ...rows.slice(1)]);
  } });
  const [data, other] = await Promise.all([get(), get()]);
  assert.equal(data, other);
  assert.equal(data, await get());
  assert.equal(calls, 6);
  assert.equal(data.assets.LTC[0].active, null);
  assert.equal(data.assets.SOL[0].price, 10);
  assert.equal(data.failed, 0);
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
    await assert.rejects(createCryptoHistory({ wait, now: () => now, fetchImpl, timeoutMs: 20 })(), { status: 503 });
  }
});

test("public 429 honours provider retry clock", async () => {
  let calls = 0, time = now;
  const get = createCryptoHistory({ wait, now: () => time, fetchImpl: async () => {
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

function localFiles() {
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
  return { files, csv };
}

test("local issuer input requires matching digest, explicit calendar, chronological rows and known adjustment", async () => {
  const { files, csv } = localFiles();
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


test("local equity files cannot shadow any public native token on a comparison axis", async () => {
  const { files } = localFiles();
  for (const symbol of ["BTC", "ETH", "LTC", "XRP", "DOGE", "ADA", "SOL", "BCH", "DOT", "LINK", "AVAX", "XLM"]) {
    await assert.rejects(localSeries(files({ symbol })));
  }
});

test("local listing confirmation rejects conflicting venue, denomination, class and unresolved identity", () => {
  const context = { PortfolioResearch: { listing: () => null } };
  runInNewContext(source, context);
  const { compatible } = context.PortfolioHistory;
  const input = { symbol: "AAA", exchange: "XNAS", currency: "USD" };
  const row = { symbol: "AAA", assetCurrency: "USD", assetClass: "Equity", exchangeName: "Nasdaq" };
  assert.equal(compatible(row, input), true);
  for (const patch of [{ symbol: "ZZZ" }, { assetCurrency: "AUD" }, { exchangeName: "NYSE" }, { assetClass: "Crypto" },
    { fieldReasons: { symbol: "Missing" } }]) assert.equal(compatible({ ...row, ...patch }, input), false);
  context.PortfolioResearch.listing = () => ({ exchange: "NYSE Arca", assetClass: "Equity" });
  assert.equal(compatible({ ...row, exchangeName: null }, input), false);
});

test("local histories respect the same issuer, fund and SEC conflicts as Research", async () => {
  let refresh;
  const item = { name: "Sample", exchange: "Nasdaq", cik: 888888, earlier: null,
    latest: { accession: "0000000001-25-000001", start: "2025-01-01", end: "2025-12-31", amounts: { net: 123 } } };
  const context = {
    AbortController,
    document: { createElement: () => ({ append() {}, setAttribute() {}, addEventListener(_, fn) { refresh = fn; } }) },
    fetch: async () => Response.json({ ok: true, data: { source: "SEC XBRL frames", year: 2025, missing: 0,
      receivedAt: "2026-05-01T00:00:00.000Z", rows: [{ ...item, symbol: "AMD" }, { ...item, symbol: "SYN", cik: 222, exchange: "NYSE" }] } }),
  };
  for (const name of ["sources", "research"]) {
    runInNewContext(await readFile(new URL("../src/intelligence-" + name + ".js", import.meta.url), "utf8"), context);
  }
  runInNewContext(source, context);
  const { compatible } = context.PortfolioHistory;
  const match = (symbol, exchange, row = {}, currency = "USD") => compatible({ symbol, ...row }, { symbol, exchange, currency });
  for (const [symbol, mic, assetClass] of [["AMD", "XNAS", "Equity"], ["GLD", "ARCX", "ETF"]]) {
    assert.equal(match(symbol, "XNYS"), false);
    assert.equal(match(symbol, mic), true);
    assert.equal(match(symbol, mic, { assetClass, exchangeName: mic }), true);
    assert.equal(match(symbol, mic, { assetClass: assetClass === "ETF" ? "Equity" : "ETF" }), false);
    assert.equal(match(symbol, mic, { exchangeName: "NYSE" }), false);
    assert.equal(match(symbol, mic, {}, "AUD"), false);
  }
  context.PortfolioResearch.refreshControl({ append() {} }, () => {});
  await refresh();
  assert.equal(match("AMD", "XNAS"), false, "SEC identifier contradicts the included issuer");
  assert.equal(match("SYN", "XNAS"), false);
  assert.equal(match("SYN", "XNYS"), true);
  assert.equal(match("SYN", "XNYS", { assetClass: "ETF" }), false);
});

test("a later listing conflict retracts accepted diagnostics without replacing broker controls", async () => {
  const nodes = [];
  function createElement() {
    const el = {
      dataset: {}, classList: { add() {} }, append() {}, replaceChildren() {}, setAttribute() {},
      addEventListener(name, fn) { this[name] = fn; }
    };
    nodes.push(el);
    return el;
  }
  let listing = null;
  const context = {
    AbortController, TextDecoder, crypto: webcrypto,
    document: { createElement, createElementNS: createElement },
    PortfolioResearch: { describe: () => ({}), listing: () => listing },
    loadHoldingHistory: () => assert.fail("must require a deliberate chart read"),
  };
  runInNewContext(source, context);
  const api = context.PortfolioHistory;
  const row = { symbol: "AAA", assetClass: "Equity" };
  let refreshes = 0, finish;
  const ready = new Promise(resolve => { finish = resolve; });
  const mount = () => api.render(createElement(), { row, refresh() { if (++refreshes === 2) finish(); } });
  mount();
  const picker = nodes.find(node => node.type === "file");
  picker.files = localFiles().files();
  picker.change();
  await ready;
  const recheck = mount();
  nodes.find(node => node.textContent?.startsWith("Confirm same equity")).click();
  assert.equal(api.describe(row).asOf, "2026-01-03");
  const chartCount = () => nodes.filter(node => node.textContent === "eToro chart").length;
  const before = chartCount();
  listing = { conflict: true };
  recheck();
  assert.ok(nodes.some(node => node.textContent?.startsWith("Local series excluded")));
  assert.equal(chartCount(), before);
  listing = null;
  assert.equal(api.describe(row).asOf, null, "require fresh confirmation after a known conflict");
});

test("profile reset invalidates pending success and failure, failed retry removes price evidence", async () => {
  let click, signal, refreshes = 0, finish;
  const context = {
    AbortController,
    PortfolioResearch: { describe: () => ({ confirmed: true, assetClass: "Crypto" }), listing: () => null },
    document: { createElement: () => ({
      append() {}, setAttribute() {},
      addEventListener(name, listener) { if (name === "click" && this.textContent === "Load crypto history") click = listener; }
    }) },
    fetch(url, options) {
      assert.equal(url, "/api/research/crypto-history");
      signal = options.signal;
      return new Promise(resolve => { finish = resolve; });
    }
  };
  runInNewContext(source, context);
  const api = context.PortfolioHistory;
  const row = { symbol: "BTC", displayName: "Bitcoin", assetCurrency: "USD", assetClass: "Crypto", exchangeName: "Digital Currency" };
  const data = await createCryptoHistory({ wait, now: () => now, fetchImpl: async () => json(rows) })();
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

test("broker charts are deliberate, isolated from diagnostics and reject late results and failures", async () => {
  const elements = [];
  const clicks = new Map();
  let resolve, reject, calls = 0;
  const row = { symbol: "AAA", assetClass: "Equity" };
  const context = {
    loadHoldingHistory(holding, period) {
      assert.equal(holding, row);
      assert.equal(period, "1y");
      calls++;
      return new Promise((ok, fail) => { resolve = ok; reject = fail; });
    },
    document: { createElement: () => {
      const el = {
        append() {}, setAttribute(name, value) { this[name] = value; }, replaceChildren() {}, isConnected: true,
        addEventListener(type, handler) { if (type === "click") clicks.set(this.textContent, handler); }
      };
      elements.push(el);
      return el;
    } }
  };
  runInNewContext(source, context);
  const api = context.PortfolioHistory;
  api.render({ replaceChildren() {} }, { row });
  assert.equal(calls, 0);
  const load = clicks.get("1 year");
  const control = elements.find(el => el.textContent === "1 year");
  const limited = load();
  assert.equal(control["aria-disabled"], "true");
  assert.ok(!control.disabled, "loading should retain keyboard focus");
  await clicks.get("1 month")();
  assert.equal(calls, 1);
  reject({ status: 429 });
  await limited;
  assert.equal(control["aria-disabled"], "false");
  assert.ok(elements.some(el => /Rate limited/.test(el.textContent)));
  const late = load();
  api.reset();
  resolve({ points: [{ at: "2026-01-01T00:00:00.000Z", close: 90 }], cache: { state: "stale" } });
  await late;
  assert.equal(calls, 2);
  assert.equal(elements.some(el => /one observation/.test(el.textContent)), false);
  assert.equal(api.describe(row).asOf, null);
});

test("a mid-refresh throttle preserves validated groups, stops further reads and respects retry delay", async () => {
  let time = now, calls = 0;
  const get = createCryptoHistory({ wait, now: () => time, fetchImpl: async () => {
    calls++;
    if (calls === 1) return json(rows);
    return new Response(null, { status: 429, headers: { "Retry-After": "180" } });
  } });
  const data = await get();
  assert.equal(calls, 2);
  assert.equal(data.failed, 5);
  assert.equal(data.limited, true);
  assert.equal(publicSeries({ ok: true, data })[0].count, 30);
  time += 120000;
  await assert.rejects(get(), { status: 429 });
  assert.equal(calls, 2);
  for (const patch of [{ limited: 1 }, { failed: -1 }, { failed: 0 }, { assets: { ...data.assets, OTHER: [] } }]) {
    assert.throws(() => publicSeries({ ok: true, data: { ...data, ...patch } }));
  }
});

test("native prices require validated matching asset, exact name and denomination even on confirmation", () => {
  const state = { PortfolioResearch: { listing: () => null } };
  runInNewContext(source, state);
  const { nativeToken } = state.PortfolioHistory;
  const row = { symbol: "LTC", displayName: "Litecoin", assetClass: "Crypto", exchangeName: "Digital Currency", assetCurrency: "USD" };
  assert.equal(nativeToken(row), true);
  for (const patch of [{ symbol: "ltc" }, { displayName: "Leveraged Litecoin" }, { assetClass: "ETF" },
    { exchangeName: "NYSE" }, { assetCurrency: "GBP" }, { fieldReasons: { symbol: "missing" } }]) {
    assert.equal(nativeToken({ ...row, ...patch }), false);
  }
  state.PortfolioResearch.listing = () => ({ assetClass: "Equity" });
  assert.equal(nativeToken(row), false);
});

test("trailing returns use calendar anniversaries, require every expected session and cap annualisation to long windows", () => {
  const { trailing, recovery, rollingChanges } = sandbox.PortfolioHistory;
  const d = Array.from({ length: 367 }, (_, i) => new Date(Date.UTC(2023, 1, 28 + i)).toISOString().slice(0, 10));
  const item = series(d.map((_, i) => i === 1 ? 50 : i === 366 ? 200 : 100), { dates: d });
  assert.equal(trailing(item, 12).from, "2023-02-28");
  assert.equal(trailing(item, 12).change, 100);
  assert.ok(Math.abs(trailing(item, 12).annual - (2 ** (365.2425 / 366) - 1) * 100) < 1e-10);
  assert.equal(trailing(item, 3).annual, null);
  assert.equal(trailing(item, 36), null);
  assert.equal(recovery(item).days, 1);
  assert.equal(recovery(item).recovered, "2023-03-02");
  assert.equal(recovery(series([100, 70, 95])).days, null);
  const partial = series([100, 70, null, 95, 90, 190]);
  assert.equal(recovery(partial), null);
  assert.equal(trailing(partial, 0), null);
  assert.deepEqual([...rollingChanges(partial, 2)], [null, null, null, null, null, 100]);
});

test("the ten-year request includes the matching anniversary base even after leap day", async () => {
  const get = createCryptoHistory({ wait, now: () => Date.parse("2024-03-01T12:00:00Z"), fetchImpl: async url => {
    assert.match(url, /start_time=2014-02-28&end_time=2024-02-29/);
    return new Response(null, { status: 429 });
  } });
  await assert.rejects(get(), { status: 429 });
});

test("broker windows clip excess candle counts to elapsed UTC months and disclose short spans", async () => {
  const elements = [];
  const createElement = () => {
    const el = { isConnected: true, append() {}, setAttribute() {}, replaceChildren() {},
      addEventListener(name, handler) { this[name] = handler; } };
    elements.push(el);
    return el;
  };
  let times;
  const context = {
    document: { createElement, createElementNS: createElement },
    loadHoldingHistory: async (_, period) => ({
      points: times.map((at, i) => ({ at, close: 100 + i })),
      interval: ["5y", "max"].includes(period) ? "OneWeek" : "OneDay",
      cache: { state: "stale", cachedAt: "2026-03-31T12:00:00Z" }
    })
  };
  runInNewContext(source, context);
  context.PortfolioHistory.render({ replaceChildren() {} }, { row: { symbol: "AAA" } });
  const status = elements.find(el => el.textContent?.startsWith("Choose a window"));
  const click = label => elements.find(el => el.textContent === label).click();
  assert.ok(elements.some(el => /up to 1,000 weekly candles/.test(el.textContent)));
  times = ["2024-02-29T11:59:59Z", "2024-02-29T12:00:00Z", "2024-03-31T12:00:00Z"];
  await click("1 month");
  assert.match(status.textContent, /2 daily candles · UTC starts 2024-02-29 to 2024-03-31/);
  assert.doesNotMatch(status.textContent, /shorter/);
  times = ["2022-09-30T12:00:00Z", "2023-02-28T12:00:00Z", "2024-02-29T12:00:00Z"];
  await click("1 year");
  assert.match(status.textContent, /2 daily candles · UTC starts 2023-02-28 to 2024-02-29/);
  times = ["2018-05-01T00:00:00Z", "2020-03-01T00:00:00Z", "2025-02-28T00:00:00Z"];
  await click("5 years");
  assert.match(status.textContent, /2 weekly candles · UTC starts 2020-03-01 to 2025-02-28 · shorter than 5 years/);
  await click("Max window");
  assert.match(status.textContent, /3 weekly candles · UTC starts 2018-05-01 to 2025-02-28/);
  await click("1 month");
  assert.match(status.textContent, /1 daily candle · .*shorter than 1 month/);
});

test("only Coin Metrics Max and recovery may start at the first observed price", () => {
  const { trailing, recovery } = sandbox.PortfolioHistory;
  const token = prices => series(prices, { exchange: "Coin Metrics", basis: "PriceUSD", records: new Map() });
  const asset = token([null, null, 100, 60, 125]);
  assert.equal(asset.dates[0], "2026-01-01");
  assert.equal(asset.dates.length - asset.observed, 2);
  assert.equal(trailing(asset, 0).from, "2026-01-03");
  assert.equal(trailing(asset, 0).change, 25);
  assert.equal(recovery(asset).days, 1);
  assert.equal(recovery(asset).peak, "2026-01-03");
  assert.equal(trailing(asset, 1), null);
  for (const partial of [token([null, 100, null, 60, 125]), token([null, 100, 60, 125, null]),
    token([null, null]), series([null, 100, 60, 125])]) {
    assert.equal(trailing(partial, 0), null);
    assert.equal(recovery(partial), null);
  }
});
