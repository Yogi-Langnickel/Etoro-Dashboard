// Synthetic fixtures only. Exercise the production composition boundary.
import test from "node:test";
import assert from "node:assert/strict";
import { composePortfolioSnapshot, normalizeAggregatePortfolio, normalizeInstrumentBreakdown } from "../src/portfolio-contract.mjs";
import { syntheticAggregate, syntheticBreakdown } from "./portfolio-fixture.mjs";
import "../src/intelligence-simulator.js";

const { simulate, marketValue, equity } = globalThis.PortfolioSimulator;
function context() {
  const view = composePortfolioSnapshot("demo", normalizeAggregatePortfolio(syntheticAggregate()),
    normalizeInstrumentBreakdown(syntheticBreakdown()), [{ instrumentId: 1, symbol: "AAA", displayName: "Synthetic A" }]);
  return { view, row: view.instruments[0], currency: "USD", rate: 1, describe: item => ({ assetClass: item.group ?? "Equity" }) };
}
const base = {
  deposit: 0, purchase: 0, fee: 0, price: 110, fx: 1, target: null, recurring: 0, frequency: 12,
  years: 10, annual: 0, decline: 30,
};
const run = (ctx, changes = {}) => simulate(ctx, { ...base, ...changes });
const approx = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-8, String(a) + " vs " + b);

test("equity and current allocation use provider market exposure, never margin or liquidation", () => {
  const ctx = context();
  ctx.row.netValue = 200;
  ctx.row.investedValue = 300;
  const result = run(ctx);
  assert.equal(marketValue(ctx.view, ctx.row), 110);
  approx(result.current, 110 / 1010 * 100);
  approx(result.allocation, result.current);
  assert.equal(result.fixed, null);
  assert.equal(result.after, 1010);
  ctx.row.currentExposure = null;
  assert.equal(marketValue(ctx.view, ctx.row), 110);
  ctx.row.assetCurrency = ctx.row.positions[0].assetCurrency = "GBP";
  assert.equal(marketValue(ctx.view, ctx.row), null);
  assert.equal(run(ctx).after, null);
  assert.equal(run(ctx).quantity, 1);
});

test("existing cash, deposit and mixed funding reconcile exactly, including upfront fee", () => {
  const ctx = context();
  const cash = run(ctx, { purchase: 100, fee: 5 });
  const funding = run(ctx, { deposit: 205, purchase: 100, fee: 5 });
  const mixed = run(ctx, { deposit: 10, purchase: 100, fee: 5 });
  assert.deepEqual([cash.existing, cash.unallocated, cash.after], [105, 0, 1005]);
  assert.deepEqual([funding.existing, funding.unallocated, funding.after], [0, 100, 1210]);
  assert.deepEqual([mixed.existing, mixed.unallocated, mixed.after], [95, 0, 1015]);
  approx(cash.allocation, 210 / 1005 * 100);
  approx(funding.allocation, 210 / 1210 * 100);
  assert.equal(funding.series.at(-1).contributions, 105);
  assert.equal(funding.series.at(-1).value, 210);
  assert.equal(run(ctx, { deposit: 50 }).after, 1060);
  assert.ok(run(ctx, { purchase: 900, fee: 1 }).error);
  ctx.view.arithmetic.cash = "mismatch";
  assert.ok(run(ctx, { purchase: 1 }).error);
  assert.equal(run(ctx, { purchase: 2, deposit: 2 }).existing, 0);
});

test("GBX native prices use display FX per penny without a second sterling conversion", () => {
  const ctx = context();
  ctx.row.assetCurrency = ctx.row.positions[0].assetCurrency = "GBX";
  ctx.currency = "AUD";
  ctx.rate = 1.5;
  const result = run(ctx, { deposit: 1000, purchase: 1000, price: 250, fx: 2 / 100 });
  approx(result.extra, 200);
  approx(result.revised, 1005);
  approx(result.weighted, (100 + 200 * 250) / 201);
});

test("fractional acquisition lots with native prices and AUD FX re-mark equity once", () => {
  const ctx = context();
  ctx.currency = "AUD";
  ctx.rate = 1.5;
  ctx.row.positionCount = 2;
  ctx.row.positions = [0.25, 0.75].map((units, i) => ({ ...ctx.row.positions[0], units, openPrice: i ? 110 : 70 }));
  const result = run(ctx, { purchase: 80, fee: 4, deposit: 100, price: 80, fx: 2 });
  assert.equal(result.extra, 0.5);
  assert.equal(result.quantity, 1.5);
  assert.equal(result.revised, 240);
  assert.equal(result.after, 1606); // USD 900 outside the holding × 1.5 + AUD 160 mark + 100 − 4
  approx(result.weighted, (0.25 * 70 + 0.75 * 110 + 40) / 1.5);
  approx(result.breakEven, 142 / 1.5);
  approx(result.recovery, (142 / 120 - 1) * 100);
  ctx.row.averageOpenPrice = null;
  assert.equal(run(ctx).weighted, 100);
  ctx.row.averageOpenPrice = 200;
  assert.equal(run(ctx).weighted, null);
});

test("two target equations solve for a fixed deposit and fresh-only capital", () => {
  const ctx = context();
  const result = run(ctx, { target: 50, deposit: 100, fee: 10, purchase: 100 });
  assert.equal(result.fixed, 440);
  assert.equal(result.fresh, 800);
  assert.equal(result.feasible, true);
  assert.equal(run(ctx, { deposit: 100, fee: 10, purchase: result.fixed }).allocation, 50);
  assert.equal(run(ctx, { deposit: result.fresh, fee: 10, purchase: result.fresh - 10 }).allocation, 50);
  assert.equal(run(ctx, { target: 0 }).fresh, 0);
  assert.equal(run(ctx, { target: 100 }).fresh, null);
  assert.equal(run(ctx, { target: 100 }).fixed, 900);
  ctx.view.availableCash = null;
  assert.equal(run(ctx, { target: 30 }).feasible, false);
});

test("period end contributions, growth and fees stay distinct through 1–30 years", () => {
  const ctx = context();
  const r = run(ctx, { years: 2, frequency: 1, recurring: 10, purchase: 90, fee: 2, annual: 10 });
  assert.equal(r.series.length, 3);
  approx(r.series[1].value, 230);
  approx(r.series[2].value, 263);
  approx(r.series[2].growth, 43);
  approx(r.series[2].contributions, 112);
  const monthly = run(ctx, { years: 30, recurring: 10, annual: 5 });
  approx(monthly.series.at(-1).value, 110 * (1.05 ** 30) + 10 * ((1.05 ** 30 - 1) / (1.05 ** (1 / 12) - 1)));
  assert.equal(monthly.series.at(-1).contributions, 3600);
  assert.equal(run(ctx, { frequency: 52, years: 1, annual: -100, recurring: 2 }).series[1].value, 2);
  assert.equal(run(ctx, { annual: -100 }).series[1].value, 0);
  assert.equal(run(ctx, { annual: 1000, years: 30 }).series, null);
});

test("group and whole-book losses use only eligible rows and report missing coverage", () => {
  const ctx = context();
  const copy = { ...ctx.row, scope: "copy" };
  ctx.view.instruments.push(copy, { ...ctx.row, symbol: "BBB", group: "ETF" }, { ...ctx.row, symbol: "CCC", units: null });
  assert.equal(marketValue(ctx.view, copy), 110);
  assert.ok(run({ ...ctx, row: copy }).error);
  const r = run(ctx, { purchase: 50, deposit: 100, decline: 25 });
  assert.deepEqual(r.shocks.map(s => s.percent), [10, 20, 25, 30, 50, 75, 80, 100]);
  assert.deepEqual(r.shocks[2].losses, [40, 67.5, 95]);
  assert.equal(r.shocks[2].incremental, 12.5);
  assert.deepEqual(r.shocks.at(-1).losses, [160, 270, 380]);
  assert.equal(r.scopes[1].missing, 1);
  assert.equal(r.scopes[2].missing, 1);
  ctx.describe = () => ({ assetClass: null });
  assert.equal(run(ctx).scopes.length, 2);
});

test("short, leveraged, mixed, CFD, contract and incomplete positions never use acquisition math", () => {
  for (const patch of [{ leverage: 2 }, { leverage: null }, { direction: "short" }, { settlementType: "cfd" },
    { settlementType: "realFutures" }, { settlementType: "marginTrade" }, { units: 0 }, { units: "1" }, { assetCurrency: "AUD" }]) {
    const ctx = context();
    Object.assign(ctx.row.positions[0], patch);
    assert.equal(marketValue(ctx.view, ctx.row), null);
    assert.ok(run(ctx).error);
  }
  const ctx = context();
  ctx.row.positions.push({ ...ctx.row.positions[0], direction: "short" });
  ctx.row.positionCount++;
  assert.ok(run(ctx).error);
  ctx.row.positions.pop();
  ctx.row.positionsOmittedCount = 1;
  assert.ok(run(ctx).error);
});

test("missing and inconsistent provider evidence is scoped to affected results", () => {
  const ctx = context();
  ctx.stale = true; // Retained snapshot remains usable for an explicitly stale illustration.
  ctx.row.averageOpenPrice = ctx.row.positions[0].openPrice = null;
  const r = run(ctx, { purchase: 55 });
  assert.equal(r.weighted, null);
  assert.equal(r.breakEven, null);
  assert.equal(r.extra, 0.5);
  assert.equal(r.after, 1010);
  ctx.row.currentExposure = 1;
  assert.equal(run(ctx).allocation, null);
  ctx.row.currentExposure = 110;
  ctx.row.positions[0].currentPrice = 111;
  assert.equal(marketValue(ctx.view, ctx.row), null);
  ctx.row.positions[0].currentPrice = 110;
  for (const e of [null, 0, -1, 1000, "1010", Infinity]) {
    ctx.view.equity = e;
    assert.equal(equity(ctx.view), null);
    assert.equal(run(ctx).allocation, null);
  }
});

test("invalid assumptions never produce plausible scenario numbers", () => {
  const ctx = context();
  for (const patch of [{ years: 0 }, { years: 31 }, { years: 1.25 }, { price: 0 }, { price: Infinity },
    { purchase: -1 }, { purchase: "1" }, { fee: 1 }, { fx: -2 }, { fx: 2 }, { target: 101 }, { decline: -1 },
    { annual: NaN }, { annual: -101 }, { recurring: null }, { deposit: true }, { frequency: 13 }]) {
    assert.ok(run(ctx, patch).error);
  }
});

test("a fee-only jump is not a zero-principal target solution and decimal funding does not require phantom cash", () => {
  const ctx = context();
  assert.equal(run(ctx, { purchase: 20, fee: 15, target: 11 }).fixed, null);
  ctx.view.availableCash = null;
  assert.equal(run(ctx, { purchase: 0.1, fee: 0.2, deposit: 0.3 }).existing, 0);
});

test("standalone accumulation compounds only entered AUD principal, not fees or provider values", () => {
  const { accumulate } = globalThis.PortfolioSimulator;
  const inputs = { purchase: 100, recurring: 10, fee: 7, years: 2, annual: 10, frequency: 1 };
  const result = accumulate({ ...inputs, price: 999, fx: 123, units: 10, equity: 1e5, deposit: 2000 });
  assert.deepEqual(Object.keys(result), ["series"]);
  assert.equal(result.series[0].value, 100);
  approx(result.series[2].value, 142);
  approx(result.series[2].growth, 22);
  assert.equal(result.series[2].contributions, 127);
  assert.equal(accumulate(base).series.at(-1).value, 0);
  for (const changes of [{ years: 31 }, { annual: -101 }, { frequency: 2 }, { purchase: 0 }, { fee: -1 }, { recurring: "5" }]) {
    assert.ok(accumulate({ ...inputs, ...changes }).error);
  }
});

test("incompatible product classes override contradictory 1× real long lots", () => {
  for (const assetClass of ["Futures", "Options", "Derivative", "Index", "CFD"]) {
    const ctx = context();
    ctx.row.assetClass = assetClass;
    assert.equal(marketValue(ctx.view, ctx.row), null);
    assert.ok(run(ctx).error);
  }
});

test("partial opening lots cannot imply a negative or zero cost for the unpriced remainder", () => {
  const ctx = context();
  ctx.row.positionCount = 2;
  ctx.row.positions = [500, null].map(openPrice => ({ ...ctx.row.positions[0], units: 0.5, openPrice }));
  for (const price of [500, 200]) {
    ctx.row.positions[0].openPrice = price;
    const result = run(ctx, { purchase: 55 });
    assert.deepEqual([result.weighted, result.breakEven, result.recovery], [null, null, null]);
    assert.equal(result.extra, 0.5);
    assert.equal(result.revised, 165);
  }
  ctx.row.positions[0].openPrice = 75;
  assert.equal(run(ctx).weighted, 100);
});

test("quote timing gates derived marks and suggested prices independently from exposure", () => {
  const { quote } = globalThis.PortfolioSimulator;
  const { view, row } = context();
  view.cache = { cachedAt: "2026-01-01T00:00:03.000Z" };
  assert.equal(quote(view, row).seed, 110);
  for (const [instant, reason] of [
    ["2020-01-01T00:00:00.000Z", /stale/i], [null, /unknown/i],
    ["2090-01-01T00:00:00.000Z", /future/i], ["2026-02-30T00:00:00.000Z", /invalid/i],
    ["2026-01-01T00:00:02.000Z", /conflict/i],
  ]) {
    row.positions[0].rateUpdatedAt = instant;
    const q = quote(view, row);
    assert.match(q.label, reason);
    assert.equal(q.seed, /stale/i.test(q.label) ? 110 : null);
    if (/future|invalid|conflict/i.test(q.label)) assert.equal(q.price, null);
    assert.equal(marketValue(view, row), 110);
    row.currentExposure = null;
    assert.equal(marketValue(view, row), null);
    row.currentExposure = 110;
  }
  row.positionCount = 2;
  row.positions = ["2025-12-31T22:00:00.000Z", "2026-01-01T00:00:00.000Z"]
    .map(rateUpdatedAt => ({ ...row.positions[0], units: 0.5, rateUpdatedAt }));
  assert.match(quote(view, row).label, /stale.*2025-12-31.*2026-01-01/i);
  assert.equal(quote(view, row).mark, null);
});

test("undated inputs require an explicit assumption and a funded AUD 1,000 shock never alters broker evidence", () => {
  const ctx = context();
  ctx.currency = "AUD";
  ctx.rate = 1.5;
  ctx.row.positions[0].rateUpdatedAt = null;
  const q = globalThis.PortfolioSimulator.quote(ctx.view, ctx.row);
  assert.deepEqual([q.price, q.seed, q.mark], [110, null, null]);
  const args = { deposit: 1000, purchase: 1000, fx: 1.5, recurring: 100, annual: 0 };
  assert.ok(run(ctx, { ...args, price: q.seed }).error);
  for (const years of [5, 10, 15, 20]) {
    const r = run(ctx, { ...args, price: q.price, years });
    approx(r.extra, 1000 / 165);
    approx(r.weighted, (100 + 1000 / 1.5) / (1 + 1000 / 165));
    approx(r.allocation, 1165 / 2515 * 100);
    approx(r.shocks.find(item => item.percent === 80).losses[0], 932);
    approx(r.series.at(-1).value, 1165 + 1200 * years);
    assert.equal(globalThis.PortfolioSimulator.quote(ctx.view, ctx.row).mark, null);
  }
  ctx.row.positions[0].currentPrice = 111;
  assert.equal(globalThis.PortfolioSimulator.quote(ctx.view, ctx.row).price, null);
});
