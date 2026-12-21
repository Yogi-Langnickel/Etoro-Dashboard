import assert from "node:assert/strict";
import test from "node:test";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";
import "../src/intelligence-history.js";
import "../src/intelligence-compare.js";

const { financials, points } = globalThis.PortfolioCompare;
const { equities, releases } = globalThis.PortfolioSources;

test("shared reporting dates require all issuers, rebase each benchmark and keep missing FX unavailable", () => {
  const { commonSeries } = globalThis.PortfolioCompare;
  const report = rows => ({ rec: { performance: { rows } } });
  const a = report([["2020-12-31", 100, 100], ["2021-12-31", 150, 120], ["2022-12-30", 60, 80], ["2023-12-31", 300, 90]]);
  const b = report([["2020-12-31", 100, 100], ["2021-12-31", 80, 100], ["2022-12-31", 99, 90], ["2023-12-31", 40, 100]]);
  const result = commonSeries([a, b], "2021-12-31", false);
  assert.deepEqual(result.available, ["2020-12-31", "2021-12-31"]);
  assert.deepEqual(result.series[0], [["2021-12-31", 100, 100], ["2023-12-31", 200, 75]]);
  assert.deepEqual(result.series[1].at(-1), ["2023-12-31", 50, 100]);
  assert.equal(commonSeries([a, b], "2021-12-31", true).series[1].at(-1)[1], null);
  assert.equal(commonSeries([a, b], "2022-12-30", false).series, null);
  for (const invalid of [{}, report([["2021-12", 100, 100], ["2023-12", 80, 100]]),
    report([["2020-12-31", 100, 100], ["2021-12-31", 0, 110]]),
    report([["2021-12-31", 100, 100], ["2021-12-31", 110, 120]])]) {
    assert.equal(commonSeries([a, invalid]), null);
  }
});

test("comparison retains supported issuer trends and excludes partial, raw and sector-specific ratios", () => {
  const rec = equities.find(r => r.symbol === "MSFT");
  const annual = financials(rec);
  assert.equal(annual.current.free, 182935 - 115948);
  assert.equal(annual.revenueGrowth, 100 * (331839 / 281724 - 1));
  assert.equal(annual.conversion, 182935 / 133749);
  assert.equal(points({ rec, annual }, "netMargin").at(-1)[1], 133749 / 331839 * 100);
  assert.equal(points({ rec, annual }, "free")[0][1], 89035 - 23886);
  const bank = releases.find(r => r.symbol === "JPM");
  assert.equal(financials(bank).current.net, bank.current.net);
  assert.deepEqual(points({ rec: bank, annual: financials(bank) }, "netMargin"), []);
  for (const extra of [{ secondary: true }, { local: true }, { frame: true }, { assetClass: "ETF" }, { symbol: "SYN" }]) {
    assert.deepEqual(financials({ ...rec, ...extra }), {});
  }
  assert.deepEqual(financials(null), {});
});

test("proxy returns keep each peer series and exclude other share classes and unavailable fund spans", () => {
  const report = symbol => releases.find(rec => rec.symbol === symbol);
  const { commonSeries } = globalThis.PortfolioCompare;
  const result = commonSeries(["ANET", "NFLX", "PLTR", "GOOG", "TSLA"].map(symbol => ({ rec: report(symbol) })));
  assert.deepEqual(result.series.map(series => series.at(-1).map(x => typeof x === "number" ? +x.toFixed(2) : x)), [
    ["2025-12-31", 721, 163], ["2025-12-31", 173.4, 138.27], ["2025-12-31", 754.78, 258.38],
    ["2025-12-31", 360.95, 138.27], ["2025-12-31", 191, 233]
  ]);
  assert.equal(commonSeries([{ rec: report("GOOGL") }, { rec: report("GOOG") }]), null);
  assert.equal(report("GOOGL").valuation, undefined);
  const smaller = PortfolioSources.funds.find(fund => fund.symbol === "QQQM");
  assert.equal(PortfolioHistory.fundPerformance(smaller, 10), null);
  assert.equal(PortfolioHistory.fundPerformance(smaller, 10, "market"), null);
  assert.ok(Math.abs(PortfolioHistory.fundPerformance(smaller, 5).asset - ((1.164 ** 5 - 1) * 100)) < 1e-10);
});

test("retrospective multiples use class-specific EPS and compatible split basis with post-period filings", () => {
  const closes = { ANET: [110.53, 131.03], GOOG: [190.44, 313.80], META: [585.51, 660.09],
    NFLX: [89.132, 93.76], PLTR: [75.63, 177.75], TSLA: [403.84, 449.72] };
  for (const [symbol, prices] of Object.entries(closes)) {
    const rec = releases.find(r => r.symbol === symbol);
    for (const [i, [date, multiple]] of points({ rec }, "pe").entries()) {
      const period = rec.history.at(i - 2);
      assert.equal(date, period.end);
      assert.ok((period.filed ?? period.signed) > date);
      assert.ok(rec.valuation[i][3].startsWith("https://www.sec.gov/Archives/edgar/data/" + rec.cik + "/"));
      const eps = symbol === "GOOG" ? [8.03, 10.8][i] : period.amounts.eps;
      assert.ok(Math.abs(multiple * eps - prices[i]) < 1e-10);
    }
  }
});

test("published indices remain separate from historical P/E and raw filing tags", () => {
  const rec = { performance: { rows: [["2020-12", 100, 100], ["2021-12", 110, 115]] },
    valuation: [["2021-01-01", 10, 1], ["2022-01-01", 20, -1], ["2023-01-01", 15, 0], ["2024-01-01", "10", 5]] };
  const archive = { history: [{ end: "2022-12-31", amounts: { net: -2, revenue: 0 } }, { end: "2023-12-31", amounts: { net: 7 } }] };
  assert.deepEqual(points({ rec }, "performance"), [["2020-12", 100], ["2021-12", 110]]);
  assert.deepEqual(points({ rec }, "pe").map(p => p[1]), [10, null, null, null]);
  assert.deepEqual(points({ archive }, "archiveRevenue").map(p => p[1]), [0, undefined]);
  assert.deepEqual(points({ archive }, "archiveNet").map(p => p[1]), [-2, 7]);
  assert.deepEqual(points({ archive, annual: {} }, "net"), []);
});
