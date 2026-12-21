import assert from "node:assert/strict";
import test from "node:test";
import { sessions } from "../scripts/verify-market-sample.mjs";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";

const { equities, releases, funds } = globalThis.PortfolioSources;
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
  assert.equal(profiles.length, 19);
  const peers = { ANET: "NYSE Composite", GOOG: "RDG Internet Composite", META: "Meta compensation peers",
    NFLX: "RDG Internet Composite", PLTR: "S&P 500 Information Technology", TSLA: "SIC 3711 motor vehicles" };
  for (const rec of profiles) {
    const { rows, benchmark } = rec.performance;
    assert.equal(benchmark, peers[rec.symbol] ?? "S&P 500");
    if (peers[rec.symbol]) {
      assert.ok(rec.performance.filing.startsWith("https://www.sec.gov/Archives/edgar/data/" + rec.cik + "/"));
      assert.deepEqual(rows.map(r => r[0]), [2020, 2021, 2022, 2023, 2024, 2025].map(y => y + "-12-31"));
    }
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

test("Microsoft uses fiscal dates and Amazon uses the last trading day and its rounded benchmark", () => {
  const msft = issuers.find(rec => rec.symbol === "MSFT").performance;
  const amzn = issuers.find(rec => rec.symbol === "AMZN").performance;
  assert.equal(new URL(msft.filing).hostname, "www.microsoft.com");
  assert.equal(new URL(amzn.filing).hash, "#page=91");
  assert.deepEqual(msft.rows.map(row => row[0]), [2021, 2022, 2023, 2024, 2025, 2026].map(y => y + "-06-30"));
  assert.deepEqual(msft.rows.at(-1), ["2026-06-30", 143.49, 187.57]);
  assert.deepEqual(amzn.rows.map(row => row[0]), [2020, 2021, 2022, 2023, 2024, 2025].map(y =>
    sessions.filter(date => date.startsWith(y + "-12-")).at(-1)));
  assert.deepEqual(amzn.rows.at(-1), ["2025-12-31", 142, 196]);
});

test("fund NAV returns retain the issuer's calendar and overlapping annualised horizons separately", () => {
  const calendar = funds.filter(rec => rec.calendar);
  assert.deepEqual(calendar.map(rec => rec.symbol), ["IVV", "IVW", "IWB", "SOXX", "IWF", "IYW", "IWM"]);
  for (const rec of calendar) {
    assert.deepEqual(rec.calendar.map(row => row[0]), [2021, 2022, 2023, 2024, 2025]);
    assert.equal(new URL(rec.url).hostname, "www.ishares.com");
    assert.ok(rec.calendar[1][1] < 0);
  }
  const multi = funds.filter(rec => rec.annualized);
  assert.deepEqual(multi.map(rec => rec.symbol), ["IVV", "IVW", "IWB", "SPY", "VOO", "VTI", "VGT", "XLK", "SOXX", "IWF", "IYW", "QQQ", "IWM", "QQQM"]);
  for (const rec of multi) {
    assert.equal(rec.asOf, "2026-09-30");
    assert.deepEqual(rec.annualized.map(row => row[0]), rec.symbol === "QQQM" ? [3, 5] : [3, 5, 10]);
    assert.ok([...rec.annualized, ...rec.calendar ?? []].every(row => row.length === 3 && row.every(Number.isFinite)));
    assert.equal(rec.performance, undefined);
    if (rec.symbol !== "QQQ") {
      assert.deepEqual(Object.keys(rec.marketAnnualized), rec.symbol === "QQQM" ? ["1", "3", "5"] : ["1", "3", "5", "10"]);
      assert.ok(rec.marketBasis.includes("midpoint"));
    }
    if (rec.highlights) {
      const { nav, paid, returns } = rec.highlights;
      assert.equal(nav.length, 6);
      assert.equal(paid.length, 5);
      assert.equal(returns.length, 5);
      for (const [i, total] of returns.entries()) {
        // Distribution timing means the simple cash result is only a cross-check.
        assert.ok(Math.abs((nav[i + 1] + paid[i]) / nav[i] - 1 - total / 100) < .01);
      }
    }
  }
  assert.deepEqual(multi.find(rec => rec.symbol === "QQQ").annualized[1], [5, 16.33, 16.56]);
  assert.deepEqual(calendar.find(rec => rec.symbol === "IVV").calendar[1], [2022, -18.13, -18.11]);
});

test("JPM year-end closes use the issuer's EPS basis and a separate reinvested stock index", () => {
  const jpm = issuers.find(rec => rec.symbol === "JPM");
  assert.deepEqual(jpm.performance.rows.at(-1), ["2025-12-31", 289.18, 196.12]);
  assert.deepEqual(jpm.valuation.map(row => row[1]), [239.71, 322.22]);
  for (const [date, , eps] of jpm.valuation) {
    assert.equal(jpm.history.find(year => year.end === date).amounts.eps, eps);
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
