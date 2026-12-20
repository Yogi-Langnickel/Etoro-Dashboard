import assert from "node:assert/strict";
import test from "node:test";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";

const { equities, releases } = globalThis.PortfolioSources;
const { coverage, metrics } = globalThis.PortfolioResearch;
const issuers = [...equities, ...releases];
const day = value => Date.parse(value) / 86400000;
const listing = ({ symbol, exchange }) => ({ symbol, exchangeName: exchange, assetClass: "Equity", assetCurrency: "USD" });

test("bundled annual reports retain the issuer, source vintage, units and consecutive fiscal periods", () => {
  assert.equal(new Set(issuers.map(rec => rec.symbol)).size, issuers.length);
  assert.ok(issuers.length >= 22);
  for (const rec of issuers) {
    assert.ok(rec.summary && rec.thesis && rec.risk && rec.test);
    assert.equal(rec.history.length, 5);
    assert.ok((rec.signed ?? rec.filed) > rec.period && (rec.signed ?? rec.filed) <= rec.checked);
    assert.equal(rec.current, rec.history.at(-1).amounts);
    assert.equal(rec.prior, rec.history.at(-2).amounts);
    assert.equal(coverage(listing(rec)).years, rec.history.length);
    assert.equal(coverage({ ...listing(rec), assetCurrency: "GBX" }).years, 0);
    for (const [i, { start, end, filing, amounts, signed, filed }] of rec.history.entries()) {
      assert.ok(filing.startsWith("https://www.sec.gov/Archives/edgar/data/" + rec.cik + "/"));
      assert.ok((signed ?? filed) >= end && (signed ?? filed) <= rec.checked);
      assert.ok(day(end) - day(start) >= 363 && day(end) - day(start) <= 370);
      if (i) assert.equal(day(start), day(rec.history[i - 1].end) + 1);
      assert.ok(Object.values(amounts).every(Number.isFinite));
      assert.ok(amounts.revenue > 0 && Number.isFinite(amounts.net));
      if (amounts.capex != null) assert.ok(amounts.capex >= 0 && Number.isFinite(amounts.cashFlow));
    }
  }
});

test("issuer comparisons are distinct from daily quotes and require exact listing identity", () => {
  const profiles = issuers.filter(rec => rec.performance);
  assert.ok(profiles.length >= 9);
  for (const rec of profiles) {
    const { rows, benchmark } = rec.performance;
    assert.equal(benchmark, "S&P 500");
    assert.equal(rows.length, 6);
    assert.deepEqual(rows[0].slice(1), [100, 100]);
    assert.equal(coverage(listing(rec)).performanceYears, 5);
    assert.equal(coverage({ ...listing(rec), exchangeName: "LSE" }).performanceYears, 0);
    for (const [i, [period, stock, index]] of rows.entries()) {
      assert.ok(Number.isFinite(stock) && stock > 0 && Number.isFinite(index) && index > 0);
      if (i) {
        const elapsed = day(period) - day(rows[i - 1][0]);
        assert.ok(elapsed >= 363 && elapsed <= 371);
      }
    }
  }
});

test("filing arithmetic preserves negative cash after capex and split-adjusted comparatives", () => {
  const oracle = issuers.find(rec => rec.symbol === "ORCL");
  assert.equal(metrics(oracle.current).free, -23686);
  const netflix = issuers.find(rec => rec.symbol === "NFLX");
  // All annual columns in the 2025 filing reflect the same ten-for-one split.
  for (const { amounts } of netflix.history.slice(0, 2)) {
    assert.equal(amounts.eps, undefined);
    assert.equal(amounts.shares, undefined);
  }
  for (const { amounts: { eps, net, shares } } of netflix.history.slice(-3)) {
    assert.ok(Math.abs(eps - net / shares) < 0.005);
  }
  assert.equal(metrics(issuers.find(rec => rec.symbol === "JPM").current).free, null);
});
