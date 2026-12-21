import test from "node:test";
import assert from "node:assert/strict";
import "../src/intelligence-sources.js";
import "../src/intelligence-issuers.js";
import "../src/intelligence-research.js";

const { match } = globalThis.PortfolioIssuerLinks;
const listing = (symbol, displayName, exchangeName, assetCurrency) =>
  ({ symbol, displayName, exchangeName, assetCurrency, assetClass: "Equity" });

test("international overviews retain issuer scope, currency, dates and distinct annual observations", () => {
  const { describe, resolve, archive, coverage } = globalThis.PortfolioResearch;
  const { reports } = globalThis.PortfolioIssuerLinks;
  assert.equal(new Set(reports.map(r => r.symbol)).size, reports.length);
  for (const report of reports) {
    const row = listing(report.symbol, report.name, report.exchange, report.quote);
    const info = coverage(row);
    assert.equal(info.provider, "Issuer overview");
    assert.equal(info.issuerOnly, true);
    assert.equal(info.comparable, false);
    assert.equal(info.currency, report.currency);
    assert.equal(info.date, describe(row).asOf);
    assert.equal(describe(row).confirmed, false);
    assert.equal(resolve(row), null);
    assert.equal(archive(row), null);
    assert.equal(new URL(report.source).protocol, "https:");
    assert.ok([5, 10].includes(info.years));
    for (const [i, item] of info.history.entries()) {
      const days = (Date.parse(item.end) - Date.parse(item.start)) / 86400000 + 1;
      assert.ok([364, 365, 366, 371].includes(days));
      if (i) assert.equal(Date.parse(item.start) - Date.parse(info.history[i - 1].end), 86400000);
      assert.ok(Object.values(item.amounts).every(Number.isFinite));
      assert.ok(Object.isFrozen(item.amounts));
    }
    for (const patch of [{ symbol: row.symbol.toLowerCase() }, { exchangeName: "NYSE" }, { assetCurrency: "USD" },
      { assetClass: "ETF" }, { displayName: row.displayName + " ADR" }, { cik: 1 }, { fieldReasons: { displayName: "Conflict" } }]) {
      const other = { ...row, ...patch };
      assert.equal(coverage(other).date, null);
      assert.equal(describe(other).asOf, null);
    }
  }
  const csl = coverage(listing("CSL.ASX", "CSL Limited", "Sydney", "AUD"));
  assert.equal(csl.currency, "USD");
  assert.ok(!csl.metrics.includes("revenue"));
  const cba = coverage(listing("CBA.ASX", "Commonwealth Bank of Australia", "Sydney", "AUD"));
  for (const { amounts } of cba.history) assert.ok(amounts.assets > amounts.liabilities && !("revenue" in amounts));
  const adidas = coverage(listing("ADS.DE", "Adidas AG", "FRA", "EUR"));
  assert.equal(adidas.history.find(r => r.end === "2023-12-31").amounts.net, -58);
});

test("external listings identify only the issuer and the archive reporting basis", () => {
  for (const [row, key, cik, currency, taxonomy] of [
    [listing("BHP.ASX", "BHP Group Limited", "Sydney", "AUD"), "BHP", 811809, "USD", "ifrs-full"],
    [listing("ASML.NV", "ASML Holding NV", "Euronext Amsterdam", "EUR"), "ASML", 937966, "EUR", "us-gaap"],
    [listing("SAP.DE", "SAP SE", "FRA", "EUR"), "SAP", 1000184, "EUR", "ifrs-full"],
    [listing("SAN.PA", "Sanofi", "Euronext Paris", "EUR"), "SNY", 1121404, "EUR", "ifrs-full"],
    [listing("STLAM.MI", "Stellantis NV", "Borsa Italiana", "EUR"), "STLA", 1605484, "EUR", "ifrs-full"],
    [listing("NOVN.ZU", "Novartis AG", "SIX", "CHF"), "NVS", 1114448, "USD", "ifrs-full"],
    [listing("GSK.L", "GlaxoSmithKline", "LSE", "GBX"), "GSK", 1131399, "GBP", "ifrs-full"],
    [listing("AZN.ST", "AstraZeneca PLC", "Stockholm  Stock Exchange", "SEK"), "AZN", 901832, "USD", "ifrs-full"],
    [listing("9988.HK", "Alibaba Group Holding Ltd (Hong Kong)", "Hong Kong Exchanges", "HKD"), "BABA", 1577552, "CNY", "us-gaap"],
    [listing("WBC.ASX", "Westpac Banking Corporation", "Sydney", "AUD"), "WEBNF", 719245, "AUD", "ifrs-full"],
    [listing("9888.HK", "Baidu Inc", "Hong Kong Exchanges", "HKD"), "BAIDF", 1329099, "CNY", "us-gaap"],
    [listing("PSON.L", "Pearson", "LSE", "GBX"), "PSO", 938323, "GBP", "ifrs-full"]
  ]) {
    const link = match(row);
    assert.deepEqual([link.symbol, link.cik, link.currency, link.taxonomy], [key, cik, currency, taxonomy]);
    assert.equal(new URL(link.url).protocol, "https:");
    assert.ok(Object.isFrozen(link));
    assert.equal(globalThis.PortfolioResearch.resolve(row), null);
    assert.equal(globalThis.PortfolioResearch.archive(row), null, "Map without archive data cannot supply facts");
    for (const key of ["symbol", "displayName", "assetCurrency", "assetClass", "exchangeName"]) {
      assert.equal(match({ ...row, [key]: null }), null);
      assert.equal(match({ ...row, fieldReasons: { [key]: "Conflict" } }), null);
    }
  }
});

test("issuer bridge rejects plausible but conflicting listings, wrappers and denominations", () => {
  const rio = listing("RIO.L", "Rio Tinto PLC", "LSE", "GBX");
  assert.equal(match(rio).cik, 863064);
  for (const patch of [{ displayName: "Rio Tinto Limited" }, { displayName: "Rio Tinto PLC ADR" },
    { displayName: "Rio Tinto PLC Class B" }, { symbol: "rio.l" }, { symbol: "RIO.L " },
    { exchangeName: "Sydney" }, { assetCurrency: "GBP" }, { assetClass: "ETF" }, { cik: 77 }]) {
    assert.equal(match({ ...rio, ...patch }), null);
  }
  assert.equal(match(listing("RIO.ASX", "Rio Tinto Limited", "Sydney", "AUD")), null);
  assert.equal(match(listing("WPL.ASX", "Woodside Energy Group Ltd", "Sydney", "AUD")), null);
  assert.equal(match(listing("STLAM.MI", "Stellantis NV", "Euronext Paris", "EUR")), null);
  assert.equal(match(listing("89988.HK", "Alibaba Group Holding Ltd (Hong Kong)", "Hong Kong Exchanges", "CNY")), null);
});

test("abbreviated directory labels require the complete reviewed NYSE tuple", () => {
  const { secondaryAlias } = globalThis.PortfolioIssuerLinks;
  const row = listing("UNH", "UnitedHealth", "NYSE", "USD");
  const record = { symbol: "UNH", assetClass: "Equity", secondary: true, cik: 731766, exchange: "NYSE", name: "UNITEDHEALTH GROUP INC" };
  assert.ok(secondaryAlias(row, record));
  for (const patch of [{ symbol: "UNH.A" }, { displayName: "UnitedHealth Class A" }, { displayName: "UnitedHealth ADR" },
    { displayName: "UnitedHealth 2x" }, { displayName: "United" }, { displayName: "UnitedHealth " },
    { cik: 730 }, { assetClass: "ETF" }, { fieldReasons: { symbol: "Ambiguous" } },
    { exchangeName: "Nasdaq" }, { assetCurrency: "AUD" }]) {
    assert.equal(secondaryAlias({ ...row, ...patch }, record), false);
  }
  for (const patch of [{ name: "UNITEDHEALTH GROUP HOLDINGS" }, { name: "UNITEDHEALTH GROUP INC CLASS A" },
    { exchange: "Nasdaq" }, { secondary: false }, { cik: 730 }, { symbol: "UNH.A" }, { assetClass: "ETF" }]) {
    assert.equal(secondaryAlias(row, { ...record, ...patch }), false);
  }
});

test("a reviewed alias resolves through refreshed directory data until issuer identity changes", async () => {
  const { refreshControl, coverage } = globalThis.PortfolioResearch;
  const row = listing("UNH", "UnitedHealth", "NYSE", "USD");
  const company = { symbol: "UNH", cik: 731766, name: "UNITEDHEALTH GROUP INC", exchange: "NYSE",
    profileDate: "2025-04-01", omitRevenue: false, facts: { net: { value: 5000000, end: "2024-12-31" } } };
  const previousFetch = globalThis.fetch, previousDocument = globalThis.document;
  try {
    globalThis.document = { createElement: () => ({ append() {}, setAttribute() {}, addEventListener(name, fn) { this[name] = fn; } }) };
    globalThis.fetch = route => route === "/api/research/public-universe" ? Response.json({
      ok: true, data: { source: "JANalytics", receivedAt: new Date().toISOString(), rows: [company] }
    }) : new Response(null, { status: 429 });
    const refresh = refreshControl(document.createElement("div"), () => {});
    await refresh.click();
    assert.equal(coverage(row).provider, "JANalytics");
    assert.equal(coverage({ ...row, displayName: "UnitedHealth Class A" }).provider, null);
    company.cik += 1;
    await refresh.click();
    assert.equal(coverage(row).provider, null);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("a refreshed 20-F directory or conflicting archive CIK revokes the issuer and local history", async t => {
  await import("../src/intelligence-history.js");
  const { refreshControl, archiveControl, resolve, conflictReason, archive, listing: lookup } = globalThis.PortfolioResearch;
  const priorFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = priorFetch; delete globalThis.document; globalThis.PortfolioResearch.reset(); });
  const node = () => ({ append() {}, setAttribute() {}, addEventListener(name, fn) { this[name] = fn; } });
  globalThis.document = { createElement: node };
  const row = listing("MSFT", "Microsoft", "Nasdaq", "USD");
  const eligible = () => globalThis.PortfolioHistory.compatible(row, { symbol: row.symbol, exchange: "XNAS", currency: "USD" });
  const directory = { source: "JANalytics", receivedAt: new Date().toISOString(), rows: [{
    symbol: "SYN", cik: 3, name: "Synthetic", exchange: "NYSE", profileDate: "2025-01-01",
    omitRevenue: false, facts: { net: { value: 100, end: "2024-12-31" } }
  }], foreign: [{ symbol: "MSFT", name: "Other", cik: 2, form: "20-F", exchange: "NYSE", profileDate: "2025-01-01" }] };
  const company = { symbol: "MSFT", name: "Microsoft", cik: 1, history: [{
    start: "2024-01-01", end: "2024-12-31", filed: "2025-02-01", accession: "0000000001-25-000001",
    form: "10-K", currency: "USD", taxonomy: "us-gaap", amounts: { net: 21000000 }
  }] };
  const data = { source: "ZanderL1337", revision: "52ffbbfad9272e6c35fd0e93053b8854033a2384",
    receivedAt: new Date().toISOString(), rows: [company] };
  globalThis.fetch = route => route.endsWith("annual-facts") ? new Response(null, { status: 503 }) :
    Response.json({ ok: true, data: route.endsWith("public-universe") ? directory : data });
  const refresh = refreshControl(node(), () => {});
  const history = archiveControl(node(), () => {});
  assert.ok(resolve(row));
  assert.ok(eligible());
  await refresh.click();
  assert.equal(resolve(row), null);
  assert.equal(eligible(), false);
  assert.match(conflictReason(row), /20-F.*CIK/);
  directory.foreign[0].cik = 789019;
  await refresh.click();
  assert.match(conflictReason(row), /20-F.*venue/);
  directory.foreign[0].symbol = "ABCD";
  await refresh.click();
  assert.ok(eligible());
  assert.equal(lookup(listing("ABCD", "Unrelated", "Sydney", "AUD")), null);
  await history.click();
  assert.equal(resolve(row), null);
  assert.equal(eligible(), false);
  assert.match(conflictReason(row), /archive.*CIK/);
  company.cik = 789019;
  await history.click();
  assert.ok(resolve(row));
  assert.ok(archive(row));
  assert.ok(eligible());
});
