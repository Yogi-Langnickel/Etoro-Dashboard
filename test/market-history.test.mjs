import assert from "node:assert/strict";
import { chmod, link, mkdtemp, readFile, realpath, rm, symlink, writeFile, mkdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { samples, normalizeSample } from "../src/market-actions.mjs";
import { sessions } from "../src/market-calendar.mjs";
import { marketStore, marketConfigStatus, quarantineSample } from "../src/market-store.mjs";
import { createMarketHistory } from "../src/market-history.mjs";
import { createRequestHandler } from "../src/server.mjs";
import { loadOfflineEtoroConfig, denyOfflineProviderFetch } from "../src/offline-config.mjs";

const epoch = Date.UTC(2026, 11, 23);
async function sandbox(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "synthetic-market-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, root: join(home, ".etoro-dashboard-market"), store: marketStore(home) };
}

// Synthetic closes, dates from a fixed exchange calendar, reviewed issuer
// actions for gate checks. Never copies an actual provider price or response.
function synthetic(symbol) {
  const splits = {
    TSLA: [{ date: "2020-08-31", split: "5/1" }, { date: "2022-08-25", split: "3/1" }],
    AMZN: [{ date: "2022-06-06", split: "20/1" }],
    AAPL: [{ date: "2020-08-31", split: "4/1" }]
  }[symbol] ?? [];
  const last = { AAPL: ["2025-11-10", 0.26], MSFT: ["2025-11-20", 0.91],
    MCD: ["2025-12-01", 1.86], VTI: ["2025-12-22", 0.951] }[symbol];
  const div = last ? Array.from({ length: symbol === "VTI" ? 43 : 44 }, (_, i) => ({
    date: i === 39 ? last[0] : sessions.find(date => date.startsWith((2016 + Math.floor(i / 4)) +
      "-" + ["01", "04", "07", "10"][i % 4] + "-")),
    unadjustedValue: i === 39 ? last[1] : 0.1, period: "Quarterly", currency: "USD"
  })) : [];
  let value = 1000;
  const eod = sessions.map(date => {
    value /= Number(splits.find(row => row.date === date)?.split.split("/")[0] ?? 1);
    value -= div.find(row => row.date === date)?.unadjustedValue ?? 0;
    return { date, close: value, adjusted_close: 100 };
  });
  const [Name, cik] = {
    AAPL: ["Apple Inc", 320193], MSFT: ["Microsoft Corporation", 789019],
    TSLA: ["Tesla Inc", 1318605], AMZN: ["Amazon.com Inc", 1018724],
    MCD: ["McDonald's Corporation", 63908], VTI: ["Vanguard Total Stock Market Index Fund ETF Shares"]
  }[symbol];
  const fundamentals = {
    Code: symbol, Name, Exchange: symbol === "MCD" ? "NYSE" : symbol === "VTI" ? "NYSE ARCA" : "NASDAQ",
    CurrencyCode: "USD", UpdatedAt: "2026-12-19", Type: cik ? "Common Stock" : "ETF",
    ...(cik && { CIK: String(cik).padStart(10, "0"), PrimaryTicker: symbol + ".US", IPODate: "2001-01-01", IsDelisted: false })
  };
  return { eod, splits, div, fundamentals };
}
function fetchSynthetic(url, options) {
  assert.equal(url.origin, "https://eodhd.com");
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers, undefined);
  assert.equal(url.searchParams.get("api_token"), "demo");
  const [, , source, listing] = url.pathname.split("/");
  const symbol = listing.split(".")[0];
  assert.ok(samples.includes(symbol));
  return Response.json(synthetic(symbol)[source]);
}

test("fixed US completed sessions and independent adjustment checks reject missing, duplicate and suspicious prices", () => {
  assert.equal(sessions.length, 2758);
  assert.ok(sessions.includes("2024-11-29")); // early close
  for (const date of ["2018-12-05", "2025-01-09", "2024-03-29", "2024-11-28", "2026-12-25"]) {
    assert.ok(!sessions.includes(date));
  }
  const normalize = ({ eod, splits, div, fundamentals }) => normalizeSample("AAPL", eod, splits, div, fundamentals, epoch);
  const good = normalize(synthetic("AAPL"));
  assert.equal(good.rows[0].splitClose, 250);
  assert.equal(good.rows.at(-1).splitClose, good.rows.at(-1).close);
  assert.equal(good.dividends.at(-1).currency, "USD");
  for (const mutate of [
    x => x.eod.pop(), x => { x.eod[1] = x.eod[2]; }, x => { x.eod.at(-1).date = "2026-12-25"; },
    x => { x.eod[42].close = "42"; }, x => { x.eod[30].adjusted_close = 0; },
    x => { x.eod[35].adjusted_close = 150; x.eod[35].close *= 1.5; },
    x => { x.splits[0].split = "1/4"; }, x => { x.splits[0].split = "4/0"; }, x => x.splits.pop(),
    x => { x.div[1].period = "Special"; }, x => { x.div[3].currency = "GBP"; },
    x => { x.div[0].date = x.div[1].date; }, x => { x.div[0].unadjustedValue = 0.9; },
    x => { x.div[39].unadjustedValue = 0.2601; }, x => { x.div = []; }
  ]) {
    const bad = synthetic("AAPL");
    mutate(bad);
    assert.throws(() => normalize(bad));
  }
});

test("resume, coalescing, restart, atomic revision, failed replacement, stale staging and corruption", async t => {
  const { store, root } = await sandbox(t);
  let now = epoch, count = 0;
  const market = createMarketHistory({ store, intervalMs: 0, now: () => now, fetchImpl: (url, options) => {
    if (++count === 5) throw new Error("synthetic failure");
    return fetchSynthetic(url, options);
  } });
  assert.equal((await market()).status, "empty");
  assert.equal(count, 0);
  const a = market("resume");
  assert.equal(a, market("resume"));
  const partial = await a;
  assert.equal(partial.status, "partial");
  assert.equal(partial.series.length, 1);
  assert.equal((await market("resume")).calls, 0);
  now += 61_000;
  const complete = await market("resume");
  assert.equal(complete.calls, 20);
  assert.equal(complete.status, "ready");
  assert.ok(complete.bytes > 0);
  assert.equal(count, 25);
  const reboot = createMarketHistory({ store, now: () => now, fetchImpl: () => assert.fail("unexpected network") });
  assert.deepEqual((await reboot("resume")).series, complete.series);
  const file = join(root, "AAPL-v1.json");
  const old = await store.read("AAPL", now);
  const changed = structuredClone(old.current.sample);
  for (const row of changed.rows) row.adjusted *= 0.99;
  const received = new Date(++now).toISOString();
  await assert.rejects(store.save(changed, received, old, AbortSignal.abort()));
  assert.deepEqual(await store.read("AAPL", now), old);
  await writeFile(file + ".part", "interrupted", { mode: 0o600 });
  await assert.rejects(store.save(changed, received, old, new AbortController().signal));
  await utimes(file + ".part", new Date(0), new Date(0));
  await store.save(changed, received, old, new AbortController().signal);
  const revised = await store.read("AAPL", now);
  assert.deepEqual(revised.previous, old.current);
  assert.equal((await reboot()).series[0].revision, true);
  await assert.rejects(store.save(changed, received, old, new AbortController().signal));
  await writeFile(file, (await readFile(file, "utf8")).replace("USD", "GBP"));
  const bad = await reboot("resume");
  assert.equal(bad.calls, 0);
  assert.equal(bad.status, "partial");
  assert.equal(bad.series.length, 5);
  assert.deepEqual(bad.issues, [{ symbol: "AAPL", reason: "Check saved file or permissions" }]);
});

test("provider refusal, throttling, oversized or malformed data do not overwrite known good history", async t => {
  const { store } = await sandbox(t);
  const seeded = await createMarketHistory({ store, now: () => epoch, intervalMs: 0, fetchImpl: fetchSynthetic })("resume");
  assert.equal(seeded.status, "ready");
  for (const [code, reason] of [[401, "Authentication failed"], [402, "Access denied"], [403, "Access denied"],
    [429, "Rate limited"], [503, "Provider unavailable"], [200, "Invalid response"], [201, "Provider unavailable"]]) {
    const market = createMarketHistory({ store, now: () => epoch + 1000, fetchImpl: () =>
      new Response("private", { status: code, headers: { "retry-after": "120" } }) });
    const result = await market("refresh");
    assert.equal(result.calls, 1);
    assert.equal(result.issues[0].reason, reason);
    assert.equal(result.status, "partial");
    assert.deepEqual(result.series, seeded.series);
    if (code === 429) assert.equal(result.retryAt, new Date(epoch + 121000).toISOString());
    assert.equal((await market("refresh")).calls, 0);
  }
  const large = await createMarketHistory({ store, now: () => epoch + 1000, fetchImpl: () =>
    new Response("a".repeat(2_000_001)) })("refresh");
  assert.equal(large.issues[0].reason, "Response too large");
  const full = await createMarketHistory({ intervalMs: 0, fetchImpl: fetchSynthetic, now: () => epoch + 1000,
    store: { ...store, save: async () => { throw new Error("ENOSPC"); } } })("refresh");
  assert.equal(full.issues[0].reason, "Storage unavailable");
  assert.deepEqual(full.series, seeded.series);
});

test("identity gate rejects wrong issuer, currency, class, venue, future vintage and incomplete sessions", () => {
  const { eod, div, splits, fundamentals } = synthetic("AAPL");
  for (const mismatch of [
    { CIK: "0000000001" }, { CIK: 320193 }, { Code: "aapl" }, { PrimaryTicker: "AAPL.DE" },
    { Name: "Apple Inc ADR" }, { Name: "Apple Inc Class A" }, { Exchange: "NYSE" },
    { CurrencyCode: "GBX" }, { Type: "ETF" }, { IsDelisted: true }, { IPODate: "2017-01-01" },
    { UpdatedAt: "2027-01-01" }, { UpdatedAt: "2026-02-29" }, { UpdatedAt: undefined }
  ]) assert.throws(() => normalizeSample("AAPL", eod, splits, div, { ...fundamentals, ...mismatch }, epoch));
  assert.throws(() => normalizeSample("AAPL", eod, splits, div, { ...fundamentals, UpdatedAt: "2026-12-18" },
    Date.UTC(2026, 11, 18, 19)));
  const ordered = normalizeSample("AAPL", eod, splits, div.reverse(), fundamentals, epoch);
  assert.ok(ordered.dividends[0].date < ordered.dividends.at(-1).date);
  assert.equal(ordered.identity.PrimaryTicker, "AAPL.US");
  const etf = synthetic("VTI");
  assert.throws(() => normalizeSample("VTI", etf.eod, etf.splits, etf.div, { ...etf.fundamentals, Exchange: "NYSE" }, epoch));
});

test("config preflight remains value blind, private and separate from acquisition", async t => {
  const { home, root } = await sandbox(t);
  assert.equal(await marketConfigStatus(home), "missing");
  await mkdir(root, { mode: 0o700 });
  const file = join(root, "eodhd.key");
  await writeFile(file, "invalid input", { mode: 0o600 });
  assert.equal(await marketConfigStatus(home), "invalid");
  await writeFile(file, "synthetic-test-only\n");
  assert.equal(await marketConfigStatus(home), "configured-unverified");
  await chmod(file, 0o644);
  assert.equal(await marketConfigStatus(home), "invalid");
  await chmod(file, 0o600);
  await link(file, join(home, "other"));
  assert.equal(await marketConfigStatus(home), "invalid");
  await rm(file);
  await symlink(join(home, "other"), file);
  assert.equal(await marketConfigStatus(home), "invalid");
  await chmod(root, 0o755);
  assert.equal(await marketConfigStatus(home), "invalid");
  await assert.rejects(marketStore(home).read("AAPL", epoch));
});

test("local quarantine is fixed, refuses links and preserves any previous evidence", async t => {
  const { home, root, store } = await sandbox(t);
  await mkdir(root, { mode: 0o700 });
  const file = join(root, "AAPL-v1.json");
  const target = join(root, "AAPL-quarantine", "saved-v1.json");
  await writeFile(file, "damaged", { mode: 0o600 });
  await assert.rejects(quarantineSample("../AAPL", home));
  await quarantineSample("AAPL", home);
  assert.equal(await store.read("AAPL", epoch), null);
  await writeFile(file, "damaged again", { mode: 0o600 });
  await assert.rejects(quarantineSample("AAPL", home));
  assert.equal(await readFile(target, "utf8"), "damaged");
  const linkPath = join(root, "MSFT-v1.json");
  await symlink(file, linkPath);
  await assert.rejects(store.read("MSFT", epoch));
  await assert.rejects(quarantineSample("MSFT", home));
  assert.equal(await readFile(file, "utf8"), "damaged again");
});

test("deliberate market operations require local origin and explicit header, deny account inputs and offline replay", async () => {
  const host = "localhost:4173";
  const headers = { host, origin: "http://" + host, "x-market-request": "1" };
  const calls = [];
  const options = { fetchMarketHistory: action => { calls.push(action); return {}; },
    loadConfig: () => assert.fail("account configuration") };
  async function status(request, extra) {
    let result;
    await createRequestHandler({ ...options, ...extra })(request, { writeHead(code) { result = code; }, end() {} });
    return result;
  }
  for (const action of ["resume", "refresh"]) {
    const url = "/api/research/market-history/" + action;
    const request = { method: "POST", url, headers };
    assert.equal(await status({ ...request, method: "GET" }), 405);
    assert.equal(await status({ ...request, headers: { host } }), 403);
    assert.equal(await status({ ...request, headers: { host, origin: headers.origin } }), 403);
    assert.equal(await status({ ...request, headers: { ...headers, origin: "null" } }), 403);
    assert.equal(await status({ ...request, headers: { ...headers, host: "example.com" } }), 403);
    assert.equal(await status({ ...request, url: url + "?symbol=ABC" }), 400);
    assert.equal(await status({ ...request, headers: { ...headers, "content-length": "1" } }), 400);
    assert.equal(await status({ ...request, headers: { ...headers, "transfer-encoding": "chunked" } }), 400);
    assert.equal(await status(request, { loadConfig: loadOfflineEtoroConfig }), 503);
    assert.equal(await status(request, { fetchEndpoint: denyOfflineProviderFetch }), 503);
    assert.equal(await status(request), 200);
  }
  assert.deepEqual(calls, ["resume", "refresh"]);
});

test("a disputed series is withheld on local replay and resume, across restart and failed replacement", async t => {
  const { store, home, root } = await sandbox(t);
  let now = epoch;
  const options = { store, now: () => now, intervalMs: 0, fetchImpl: fetchSynthetic };
  const seeded = await createMarketHistory(options)("resume");
  assert.equal(seeded.status, "ready");
  const prior = await readFile(join(root, "AAPL-v1.json"), "utf8");
  now += 1000;
  const market = createMarketHistory({ ...options, fetchImpl: (url, options) => {
    if (url.pathname === "/api/fundamentals/AAPL.US") {
      return Response.json({ ...synthetic("AAPL").fundamentals, IsDelisted: true });
    }
    if (url.pathname === "/api/div/MSFT.US") return Response.json([]);
    if (url.pathname === "/api/eod/TSLA.US") return Response.json(synthetic("TSLA").eod.slice(1));
    if (url.pathname === "/api/splits/TSLA.US") throw new Error("unreachable");
    return fetchSynthetic(url, options);
  } });
  const confirmBlocked = data => {
    assert.equal(data.status, "partial");
    assert.deepEqual(data.series.map(s => s.symbol), ["VTI", "AMZN", "MCD"]);
    assert.deepEqual(data.issues.filter(issue => issue.reason.startsWith("Evidence conflict")).map(i => i.symbol),
      ["AAPL", "MSFT", "TSLA"]);
  };
  confirmBlocked(await market("refresh"));
  confirmBlocked(await market());
  confirmBlocked(await market("resume"));
  assert.equal(await readFile(join(root, "AAPL-v1.json"), "utf8"), prior);

  const restart = createMarketHistory({ ...options, store: marketStore(home) });
  confirmBlocked(await restart());
  const resumed = await restart("resume");
  confirmBlocked(resumed);
  assert.equal(resumed.calls, 0);
  const limited = createMarketHistory({ ...options, fetchImpl: () => new Response(null, { status: 429 }) });
  confirmBlocked(await limited("refresh"));
  const full = createMarketHistory({ ...options, store: { ...store, save: async () => { throw new Error("ENOSPC"); } } });
  confirmBlocked(await full("refresh"));
  confirmBlocked(await restart());

  now += 1000;
  const rechecked = await restart("refresh");
  assert.equal(rechecked.calls, 24);
  assert.equal(rechecked.status, "ready");
  assert.deepEqual((await createMarketHistory(options)()).series, rechecked.series);
});

test("a crash before recording a dispute leaves revalidation mandatory", async t => {
  const { store, home, root } = await sandbox(t);
  const options = { store, now: () => epoch, intervalMs: 0, fetchImpl: fetchSynthetic };
  assert.equal((await createMarketHistory(options)("resume")).status, "ready");
  const saved = await store.read("AAPL", epoch);
  await store.beginCheck("AAPL", saved, epoch);
  const restart = createMarketHistory({ ...options, store: marketStore(home), now: () => epoch + 1000 });
  assert.equal((await restart()).series.length, 5);
  await assert.rejects(store.beginCheck("AAPL", saved, epoch));
  await utimes(join(root, "AAPL-v1.json.checking"), new Date(0), new Date(0));
  assert.equal((await restart("resume")).series.length, 5);
  assert.equal((await restart("refresh")).series.length, 6);
});

test("VTI listing requires an omitted or explicitly false delisting indicator", () => {
  const { eod, splits, div, fundamentals } = synthetic("VTI");
  const check = fields => normalizeSample("VTI", eod, splits, div, { ...fundamentals, ...fields }, epoch);
  assert.equal(check({}).symbol, "VTI");
  assert.equal(check({ IsDelisted: false }).symbol, "VTI");
  for (const IsDelisted of [1, 0, true, null, undefined, "false", "true", [], {}]) {
    assert.throws(() => check({ IsDelisted }));
  }
});
