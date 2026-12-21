// All quotes, rates and inputs here are synthetic.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { parseHistory, HISTORY_URL, createFxHistory } from "../src/fx-history.mjs";
import { sessions, verifySample } from "../scripts/verify-market-sample.mjs";

const now = Date.parse("2025-02-05T22:00:00Z");
const xml = `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender>
<Cube><Cube time="2025-02-05"><Cube currency="AUD" rate="1.8"/><Cube currency="USD" rate="1.5"/><Cube currency="GBP" rate="1"/></Cube>
<Cube time="2025-01-31"><Cube currency="AUD" rate="2"/><Cube currency="USD" rate="2"/><Cube currency="GBP" rate="1"/><Cube currency="MXN" rate="20"/></Cube>
</Cube></gesmes:Envelope>`;
const source = await readFile(new URL("../src/intelligence-history.js", import.meta.url), "utf8");
function browser(fetch) {
  const context = {
    fetch, AbortController,
    document: { createElement: () => ({
      setAttribute(k, v) { this[k] = v; }, append() {}, addEventListener(k, fn) { this[k] = fn; }
    }) }
  };
  runInNewContext(source, context);
  const api = context.PortfolioHistory;
  const control = api.fxControl({ append() {} }, { refresh() {} });
  return { api, control, load: control.run.click };
}
const payload = () => ({ ok: true, data: parseHistory(xml, now) });
const fiscal = { rows: [["2025-02-02", 100, 100], ["2025-02-05", 110, 80]] };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10);

test("ECB archive accepts fixed currencies only and rejects invalid markup, dates, rates and ambiguity", () => {
  const result = parseHistory(xml, now);
  assert.equal(result.expected, "2025-02-05");
  assert.equal(result.rows[1].rates.MXN, undefined);
  for (const invalid of [
    xml.replace("1.8", "0"), xml.replace("1.8", "NaN"), xml.replace("1.8", "-1"),
    xml.replace("1.8", "1e3"), xml.replace("AUD", "EUR"), xml.replace("AUD", "USD"),
    xml.replace("2025-02-05", "2025-02-06"), xml.replace("2025-01-31", "2025-02-05"),
    xml.replace("2025-01-31", "2025-02-01"), xml.replace("2025-02-05", "2024-02-30"),
    xml.replace("<Cube>", "<Cube><!-- comment -->"), "<!DOCTYPE x>" + xml, xml.slice(0, -4)
  ]) assert.throws(() => parseHistory(invalid, now));
});

test("fixed ECB requests coalesce, cache, refuse redirects, redact failures and honour backoff", async () => {
  let time = now, calls = 0;
  const load = createFxHistory({ now: () => time, fetchImpl: async (url, opts) => {
    assert.equal(url, HISTORY_URL);
    assert.equal(opts.method, "GET");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers, undefined);
    assert.equal(opts.redirect, "error");
    return ++calls === 1 ? new Response(xml) : new Response("untrusted", { status: 429, headers: { "Retry-After": "600" } });
  } });
  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(a, b);
  assert.equal(a, await load());
  assert.equal(calls, 1);
  time += 3600000;
  await assert.rejects(load(), { status: 429 });
  time += 500000;
  await assert.rejects(load(), { status: 429 });
  assert.equal(calls, 2);
  time += 101000;
  await assert.rejects(load(), { status: 429 });
  assert.equal(calls, 3);
  for (const fetchImpl of [
    async () => new Response(xml, { headers: { "content-length": "12000001" } }),
    async () => new Response("<invalid>"), async () => new Promise(() => {})
  ]) await assert.rejects(createFxHistory({ fetchImpl, timeoutMs: 20 })(), { status: 503 });
});

test("AUD attribution reconciles currency and interaction, aligned endpoint dates, GBX and AUD", async () => {
  const { api, load } = browser(async (url, options) => {
    assert.equal(url, "/api/research/fx-history");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    return Response.json(payload());
  });
  assert.equal(api.audPerformance(fiscal), null);
  assert.equal(api.fxStatus(), "Load historical FX in Coverage.");
  await load();
  assert.match(api.fxStatus(), /ECB .*through 2025-02-05/);
  const result = api.audPerformance(fiscal);
  assert.equal(result.startDate, "2025-01-31");
  assert.equal(result.endDate, "2025-02-05");
  near(result.asset, 10);
  near(result.fx, 20);
  near(result.interaction, 2);
  near(result.aud, 32);
  near(result.asset + result.fx + result.interaction, result.aud);
  near(api.audPerformance(fiscal, 2).aud, -4);
  const change = currency => api.attribution("2025-01-31", "2025-02-05", 100, 110, currency);
  near(change("GBX").endRate, 0.018);
  near(change("GBP").endRate, 1.8);
  near(change("GBP").aud, change("GBX").aud);
  near(change("EUR").aud, -1);
  near(change("AUD").aud, 10);
  assert.equal(change("JPY"), null);
  assert.equal(api.attribution("2025-02-03", "2025-02-05", 100, 110, "USD"), null);
  assert.equal(api.attribution("2025-02-05", "2025-01-31", 100, 110, "USD"), null);
  for (const input of [0, -1, Infinity, "1", null]) {
    assert.equal(api.attribution("2025-01-31", "2025-02-05", input, 110, "USD"), null);
  }
  assert.equal(api.audPerformance({ rows: [["2025-01", 100], ["2025-02", 110]] }), null);
  const series = { dates: ["2025-01-31", "2025-02-03", "2025-02-05"], prices: [100, 0, 110], currency: "USD" };
  assert.equal(api.audTrailing(series, 0), null);
  near(api.audTrailing({ ...series, prices: [100, 101, 110] }, 0).aud, 32);
});

test("TARGET Easter closures roll back to Thursday, missing currency and ordinary weekdays stay unknown", async () => {
  const dates = xml.replace("2025-02-05", "2025-04-22").replace("2025-01-31", "2025-04-17")
    .replaceAll('<Cube currency="GBP" rate="1"/>', '<Cube currency="HKD" rate="8"/><Cube currency="NOK" rate="12"/><Cube currency="SEK" rate="11"/>');
  const data = parseHistory(dates, Date.parse("2025-04-23"));
  const { api, load } = browser(async () => Response.json({ ok: true, data }));
  await load();
  for (const currency of ["HKD", "SEK", "NOK"]) {
    const result = api.attribution("2025-04-21", "2025-04-22", 10, 12, currency);
    assert.equal(result.startDate, "2025-04-17");
    near(result.aud, 8);
    assert.equal(api.attribution("2025-04-16", "2025-04-22", 10, 12, currency), null);
  }
  assert.equal(api.attribution("2025-04-21", "2025-04-22", 10, 12, "GBP"), null);
});

test("issuer fund illustrations separate NAV, issuer market returns and benchmark with exact endpoint FX", async () => {
  const calendar = xml.replace("2025-01-31", "2020-02-05");
  const { api, load } = browser(async () => Response.json({ ok: true, data: parseHistory(calendar, now) }));
  const rec = { assetClass: "ETF", asOf: "2025-02-05", annualized: [[5, 10, 5]], marketAnnualized: { 5: -2 } };
  assert.equal(api.fundPerformance(rec, 5).change, null);
  await load();
  const nav = api.fundPerformance(rec, 5), market = api.fundPerformance(rec, 5, "market");
  near(nav.asset, 61.051);
  near(nav.change.aud, 93.2612);
  near(nav.benchmarkChange.aud, 100 * (1.05 ** 5 * 1.2 - 1));
  near(market.asset, 100 * (.98 ** 5 - 1));
  assert.equal(api.fundPerformance(rec, 3), null);
  assert.equal(api.fundPerformance(rec, 5, "raw"), null);
  assert.equal(api.fundPerformance({ ...rec, marketAnnualized: {} }, 5, "market"), null);
  assert.equal(api.fundPerformance({ ...rec, annualized: [[5, "10", 5]] }, 5), null);
});

test("malformed FX never links, retained dated evidence survives a failure and late responses cannot undo Clear", async () => {
  let finish, signal;
  const { api, load, control } = browser(async (_, options) => {
    signal = options.signal;
    return new Promise(resolve => { finish = resolve; });
  });
  for (const invalid of [{ AUD: "2" }, { USD: -1 }, { XXX: 2 }]) {
    const data = payload();
    Object.assign(data.data.rows[0].rates, invalid);
    const bad = load();
    finish(Response.json(data));
    await bad;
    assert.equal(api.audPerformance(fiscal), null);
  }
  const first = load();
  control.update();
  assert.equal(control.run["aria-disabled"], "true");
  finish(Response.json(payload()));
  await first;
  const next = load();
  finish(new Response(null, { status: 429 }));
  await next;
  assert.match(api.fxStatus(), /rate limited.*retained through 2025-02-05/);
  near(api.audPerformance(fiscal).aud, 32);
  const late = load();
  api.reset();
  assert.equal(signal.aborted, true);
  finish(Response.json(payload()));
  await late;
  assert.equal(api.fxStatus(), "Load historical FX in Coverage.");
  assert.equal(api.audPerformance(fiscal), null);
});

test("technical sample rejects holiday sessions, duplicates and unreconciled actions without supplying investment data", () => {
  assert.equal(sessions.length, 2515);
  for (const day of ["2018-12-05", "2025-01-09", "2022-06-20"]) assert.ok(!sessions.includes(day));
  assert.ok(sessions.includes("2021-12-31"));
  const rates = new Map([[sessions[0], { AUD: 2, USD: 1 }], [sessions.at(-1), { AUD: 1.2, USD: 1 }]]);
  const data = sessions.map(date => ({ date, close: date < "2020-08-31" ? 400 : date < "2025-11-10" ? 100 : 99.74, adjusted_close: 99.74 }));
  const sample = verifySample("AAPL", data, rates);
  assert.ok(sample.audReconciled && sample.actions.every(a => a.agreesWithinOneBasisPoint));
  assert.equal(verifySample("AAPL", data.slice(1), rates).missing, 1);
  assert.throws(() => verifySample("AAPL", [...data, data.at(-1)], rates));
  assert.throws(() => verifySample("AAPL", [{ date: "2025-01-09", close: 10, adjusted_close: 10 }], rates));
  assert.throws(() => verifySample("UNKNOWN", data, rates));
  data[0].adjusted_close = 0;
  assert.throws(() => verifySample("AAPL", data, rates));
});
