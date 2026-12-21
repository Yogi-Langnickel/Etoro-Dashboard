import test from "node:test";
import assert from "node:assert/strict";
import "../src/intelligence-sources.js";
import "../src/intelligence-issuers.js";
import "../src/intelligence-research.js";

const examples = [
  ["GEV", 1996810, "GE Vernova Inc.", "GE Vernova LLC", "NYSE"],
  ["DPZ", 1286681, "DOMINOS PIZZA INC", "Domino's Pizza Inc", "Nasdaq"]
];

test("public naming exceptions require every reviewed listing and directory field", () => {
  const { secondaryAlias } = globalThis.PortfolioIssuerLinks;
  for (const [symbol, cik, name, displayName, exchange] of examples) {
    const row = { symbol, displayName, exchangeName: exchange, assetClass: "Equity", assetCurrency: "USD" };
    const record = { symbol, cik, name, exchange, secondary: true, assetClass: "Equity" };
    assert.ok(secondaryAlias(row, record));
    const wrong = exchange === "NYSE" ? "Nasdaq" : "NYSE";
    for (const patch of [{ symbol: symbol + ".A" }, { cik: 7 }, { displayName: displayName + " A" },
      { assetCurrency: "GBP" }, { assetClass: "ETF" }, { exchangeName: wrong }, { fieldReasons: { cik: "Conflict" } }]) {
      assert.equal(secondaryAlias({ ...row, ...patch }, record), false);
    }
    for (const patch of [{ exchange: wrong }, { cik: 7 }, { name: name + " ADR" }, { secondary: false }]) {
      assert.equal(secondaryAlias(row, { ...record, ...patch }), false);
    }
  }
});

test("a directory punctuation exception requires the exact reviewed archive name and issuer", async t => {
  const { refreshControl, archiveControl, archive, resolve, reset } = globalThis.PortfolioResearch;
  const node = () => ({ append() {}, setAttribute() {}, addEventListener(key, fn) { this[key] = fn; } });
  const prior = globalThis.fetch;
  t.after(() => { reset(); globalThis.fetch = prior; delete globalThis.document; });
  globalThis.document = { createElement: node };
  const [symbol, cik, name, displayName, exchange] = examples[1];
  const row = { symbol, displayName, exchangeName: exchange, assetCurrency: "USD", assetClass: "Equity" };
  const receivedAt = new Date().toISOString();
  const directory = { source: "JANalytics", receivedAt, rows: [{ symbol, cik, name, exchange,
    profileDate: "2025-05-12", omitRevenue: false, facts: { net: { value: 2000000, end: "2024-12-31" } } }] };
  const company = { symbol, cik, name: "Domino’s Pizza, Inc.", history: [{
    start: "2024-01-01", end: "2024-12-31", filed: "2025-02-01", accession: "0000000001-25-000001",
    form: "10-K", currency: "USD", taxonomy: "us-gaap", amounts: { net: 2000000 }
  }] };
  const data = { source: "ZanderL1337", revision: "52ffbbfad9272e6c35fd0e93053b8854033a2384", receivedAt, rows: [company] };
  globalThis.fetch = route => route.endsWith("annual-facts") ? new Response(null, { status: 503 }) :
    Response.json({ ok: true, data: route.endsWith("public-universe") ? directory : data });
  await refreshControl(node(), () => {}).click();
  const control = archiveControl(node(), () => {});
  await control.click();
  assert.equal(archive(row)?.cik, cik);
  assert.equal(archive({ ...row, exchangeName: "NYSE" }), null);
  company.name += " Class A";
  await control.click();
  assert.equal(archive(row), null);
  company.cik++;
  await control.click();
  assert.equal(resolve(row), null);
});
