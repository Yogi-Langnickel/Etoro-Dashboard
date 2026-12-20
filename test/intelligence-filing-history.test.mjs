import test from "node:test";
import assert from "node:assert/strict";
import { createFilingHistoryReader } from "../src/filing-history.mjs";
import { annualChains, collectAnnual } from "../src/filing-history-worker.mjs";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";

const redirect = (location = "https://us.aws.cdn.hf.co/xet-bridge-us/synthetic") =>
  new Response(null, { status: 302, headers: { location } });

test("archive accepts only the reviewed CDN hop and exact range bytes, without credentials or private errors", async () => {
  for (const location of ["https://other.invalid/xet-bridge-us/f", "http://us.aws.cdn.hf.co/xet-bridge-us/f",
    "https://us.aws.cdn.hf.co/other", "https://user@us.aws.cdn.hf.co/xet-bridge-us/f"]) {
    let calls = 0;
    await assert.rejects(createFilingHistoryReader({ fetchImpl: () => { calls++; return redirect(location); } })(),
      { message: "Filing archive unavailable" });
    assert.equal(calls, 1);
  }
  const seen = [];
  const load = createFilingHistoryReader({ fetchImpl(url, init) {
    seen.push([url, init.credentials, init.redirect, init.headers]);
    if (seen.length === 1) return redirect();
    return new Response(new Uint8Array(20320), { status: 206, headers: {
      "content-length": "20320", "content-range": "bytes 147079229-147099548/147099549"
    } });
  } });
  await assert.rejects(load(), { status: 503 });
  assert.equal(seen.length, 2);
  assert.match(seen[0][0], /^https:\/\/huggingface\.co\/datasets\/ZanderL1337\/financial-fundamentals\/resolve\/[0-9a-f]{40}\/facts\.parquet$/);
  assert.deepEqual(seen[0].slice(1), ["omit", "manual", undefined]);
  assert.deepEqual(seen[1].slice(1), ["omit", "error", { Range: "bytes=147079229-147099548" }]);
});

test("denial and timeout stop the request chain and preserve provider cooldown", async () => {
  let calls = 0, now = 0;
  const load = createFilingHistoryReader({ now: () => now, fetchImpl() {
    calls++;
    return new Response("private", { status: 429, headers: { "retry-after": "1800" } });
  } });
  await Promise.all([assert.rejects(load(), { status: 429 }), assert.rejects(load(), { status: 429 })]);
  now += 1799000;
  await assert.rejects(load(), { status: 429 });
  assert.equal(calls, 1);
  now += 1000;
  await assert.rejects(load(), { status: 429 });
  assert.equal(calls, 2);
  await assert.rejects(createFilingHistoryReader({ fetchImpl: () => new Promise(() => {}), timeoutMs: 25 })(), { status: 503 });
});

function facts(...patches) {
  const base = { period: "annual", symbol: "SYN", cik: "0000000001", entity_name: "Synthetic Inc",
    form: "10-K", taxonomy: "us-gaap", unit: "USD", fiscal_period: "FY", start_date: "2025-01-01",
    period_end: "2025-12-31", fetched_at: "2026-06-01", filed: "2026-01-23", accession_number: "0000999999-26-000001",
    concept: "NetIncomeLoss", value: -2300000 };
  const issuers = new Map();
  for (const patch of patches) collectAnnual(issuers,
    Object.fromEntries(Object.entries({ ...base, ...patch }).map(([key, value]) => [key, [value]])));
  return annualChains(issuers);
}

test("filing chains enforce taxonomy, currency, full fiscal years, accession and revision consistency", () => {
  const previous = { start_date: "2024-01-01", period_end: "2024-12-31" };
  const amended = { form: "10-K/A", filed: "2026-02-13", accession_number: "0000999999-26-000002", value: 0 };
  const [record] = facts(previous, {}, { concept: "Revenues", value: 4e6 }, amended);
  assert.equal(record.history.length, 2);
  assert.deepEqual(record.history[1].amounts, { net: 0 });
  assert.equal(record.history[0].amounts.net, -2.3e6);
  for (const bad of [{ start_date: "2025-10-01" }, { start_date: "2025-01-07" }, { unit: "EUR" },
    { filed: "2025-12-01" }, { period: "quarterly" }, { form: "10-Q" }, { fiscal_period: "Q4" },
    { value: "-2000" }, { concept: "ProfitLoss" }, { taxonomy: "ifrs-full" }, { accession_number: "broken" }]) {
    assert.deepEqual(facts(bad), []);
  }
  assert.deepEqual(facts({}, {}), []);
  assert.deepEqual(facts({}, { cik: "0000000002" }), []);
  assert.deepEqual(facts({}, { accession_number: amended.accession_number }), []);
  assert.deepEqual(facts({ value: 3511 }, { concept: "Revenues", value: 2e9 }), []);
  const foreign = { form: "20-F", unit: "EUR", taxonomy: "ifrs-full", concept: "ProfitLoss" };
  assert.equal(facts(foreign, { ...foreign, ...previous, unit: "USD" })[0].history.length, 1);
  assert.equal(facts({}, { ...previous, period_end: "2024-12-30" })[0].history.length, 1);
  assert.equal(facts({}, { ...previous, ...foreign })[0].history.length, 1);
});

test("independent issuer map requires the same CIK and name, never links a security or an ADR price", async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = oldFetch;
    delete globalThis.document;
    delete globalThis.PortfolioIssuerLinks;
    globalThis.PortfolioResearch.reset();
  });
  const node = () => ({ append() {}, setAttribute() {}, addEventListener(event, callback) { this[event] = callback; } });
  globalThis.document = { createElement: node };
  const data = { source: "ZanderL1337", revision: "52ffbbfad9272e6c35fd0e93053b8854033a2384",
    receivedAt: new Date().toISOString(), rows: facts({ form: "20-F", taxonomy: "ifrs-full", concept: "ProfitLoss", unit: "EUR" }) };
  globalThis.fetch = async () => Response.json({ ok: true, data });
  const { resolve, archiveControl, archive, reset } = globalThis.PortfolioResearch;
  const row = { symbol: "SYN.DE", displayName: "Synthetic", assetCurrency: "EUR", exchangeName: "Xetra", assetClass: "Equity" };
  const association = { symbol: "SYN", name: "Synthetic Inc", cik: 1, currency: "EUR", taxonomy: "ifrs-full", url: "https://example.invalid" };
  globalThis.PortfolioIssuerLinks = { match: () => association };
  let updates = 0;
  const refresh = () => archiveControl(node(), () => updates++).click();
  const late = refresh();
  reset();
  await late;
  assert.equal(updates, 0);
  assert.equal(archive(row), null);
  await refresh();
  assert.equal(archive(row).history[0].amounts.net, -2.3);
  assert.equal(archive(row).currency, "EUR");
  assert.equal(archive(row).issuerOnly, true);
  assert.equal(resolve(row), null);
  association.currency = "USD";
  assert.equal(archive(row), null);
  association.currency = "EUR";
  association.taxonomy = "us-gaap";
  assert.equal(archive(row), null);
  association.taxonomy = "ifrs-full";
  association.name = "Unrelated Corp";
  assert.equal(archive(row), null);
  association.name = "Synthetic Inc";
  association.cik = 3;
  assert.equal(archive(row), null);
  association.cik = 1;
  data.rows[0].history[0].amounts.net = "0";
  await refresh();
  assert.equal(archive(row).retained, true);
  assert.equal(archive(row).history[0].amounts.net, -2.3);
});

test("sector-gated operating ratios require complete inputs and positive denominators", () => {
  const { metrics, comparable } = globalThis.PortfolioResearch;
  const data = metrics({ currentAssets: 25, currentLiabilities: 35, equity: 80, net: 20, cashFlow: 15, debt: 40, dividends: 10 });
  assert.equal(data.workingCapital, -10);
  assert.equal(data.cashConversion, 0.75);
  assert.equal(data.returnOnEquity, 25);
  assert.equal(data.debtToEquity, 0.5);
  assert.equal(data.payout, 50);
  assert.equal(metrics({ cashFlow: 10, net: -5 }).cashConversion, null);
  assert.equal(metrics({ debt: 20, equity: 0 }).debtToEquity, null);
  assert.equal(comparable({ sector: "Financials" }), false);
  assert.equal(comparable({ sector: "Technology", frame: true }), false);
});
