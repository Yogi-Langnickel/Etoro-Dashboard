import test from "node:test";
import assert from "node:assert/strict";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";
const { exactAnnualPairs, archiveDifferences, averageReturns } = globalThis.PortfolioResearch;
const issuer = symbol => [...PortfolioSources.equities, ...PortfolioSources.releases].find(rec => rec.symbol === symbol);
const archive = primary => ({
  symbol: primary.symbol, cik: primary.cik, form: "10-K", taxonomy: "us-gaap", currency: "USD",
  history: structuredClone(primary.history)
});

test("five-year cross-check requires same issuer, annual dates, accounting basis and both amounts", () => {
  const report = issuer("AMD"), rec = archive(report);
  assert.equal(exactAnnualPairs(rec, report), true);
  for (const patch of [{ cik: 1 }, { symbol: "OTHER" }, { issuerOnly: true }, { currency: "AUD" }, { taxonomy: "ifrs-full" },
    { retained: true }, { form: "20-F" }, { history: rec.history.slice(1) }]) {
    assert.equal(exactAnnualPairs({ ...rec, ...patch }, report), false);
  }
  for (const patch of [{ sector: "Financials" }, { local: true }, { frame: true }, { secondary: true }, { thesis: "" }]) {
    assert.equal(exactAnnualPairs(rec, { ...report, ...patch }), false);
  }
  for (const patch of [{ start: "2024-06-01" }, { end: "2024-06-01" }, { amounts: { net: 0 } }]) {
    const changed = archive(report);
    Object.assign(changed.history[2], patch);
    assert.equal(exactAnnualPairs(changed, report), false);
  }
  rec.history[1].amounts.net += 0.000001;
  assert.equal(exactAnnualPairs(rec, report), false);
});

test("review explanations apply only to checked period, both filing vintages and exact amount pair", () => {
  const cases = [
    ["ANET", 2, "0001596532-24-000043", "operating", 2257.249, "vintage"],
    ["ANET", 2, "0001596532-24-000043", "net", 2087.321, "precision"],
    ["LLY", 1, "0000059478-23-000082", "cashFlow", 7084.4, "reclassification"],
    ["AMD", 4, "0000002488-26-000018", "cashFlow", 7709, "continuing"],
    ["PLTR", 1, "0001321655-23-000011", "net", -373.705, "attribution"],
    ["WMT", 0, "0000104169-22-000012", "revenue", 567762, "sales"]
  ];
  for (const [symbol, index, accession, key, value, reason] of cases) {
    const report = structuredClone(issuer(symbol)), rec = archive(report);
    const row = rec.history[index];
    Object.assign(row, { accession, form: "10-K", revenueTag: "RevenueFromContractWithCustomerExcludingAssessedTax" });
    row.amounts[key] = value;
    const classify = () => archiveDifferences(rec, report)[0]?.reason;
    assert.equal(classify(), reason);
    if (key === "revenue") {
      row.revenueTag = "Revenues";
      assert.equal(classify(), "unknown");
    }
    row.accession = "0000000000-00-000001";
    assert.equal(classify(), "unknown");
    row.accession = accession;
    row.amounts[key] += 0.000001;
    assert.equal(classify(), "unknown");
    row.amounts[key] = value;
    report.history[index].filing = "https://example.invalid";
    assert.equal(classify(), "unknown");
    rec.cik++;
    assert.deepEqual(archiveDifferences(rec, report), []);
  }
});

test("JANalytics scale warning keeps observations unadjusted and period-specific", () => {
  const rec = archive(issuer("ANET"));
  const primary = { ...issuer("ANET"), history: null, secondary: true,
    facts: { net: { end: rec.history.at(-1).end, value: 0.003511 } } };
  const [diff] = archiveDifferences(rec, primary);
  assert.equal(diff.reason, "scale");
  assert.equal(diff.reference, 0.003511);
  assert.equal(diff.value, 3511.4);
});

test("average returns require consecutive positive reported balances in the same vintage", () => {
  const current = { start: "2025-01-01", end: "2025-12-31", filing: "one", amounts: { net: -15, assets: 200, equity: 120 } };
  const prior = { end: "2024-12-31", filing: "one", amounts: { assets: 100, equity: 80 } };
  assert.deepEqual(averageReturns(current, prior), { averageROA: -10, averageROE: -15 });
  for (const patch of [{ end: "2024-12-30" }, { filing: "two" }]) {
    assert.deepEqual(averageReturns(current, { ...prior, ...patch }), {});
  }
  for (const balance of [undefined, -1, 0, Infinity]) {
    assert.deepEqual(averageReturns(current, { ...prior, amounts: { equity: balance } }), { averageROA: null, averageROE: null });
  }
});
