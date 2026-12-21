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
