// Synthetic 90-day UTC observations. No account data or provider requests.
import assert from "node:assert/strict";
import test from "node:test";
import "../src/intelligence.js";
const { tokenRisk } = globalThis.PortfolioIntelligence;
const now = Date.UTC(2026, 11, 20, 12);
const day = 86400000;

function token(symbol, value, amplitude) {
  const dates = Array.from({ length: 91 }, (_, i) => new Date(now - (91 - i) * day).toISOString().slice(0, 10));
  const prices = [100];
  for (let i = 0; i < 90; i++) prices.push(prices.at(-1) * (1 + (i % 2 ? amplitude : -amplitude)));
  return { symbol, value, series: { symbol, dates, prices, exchange: "Coin Metrics", calendar: "Every UTC day",
    basis: "PriceUSD", currency: "USD", asOf: dates.at(-1), receivedAt: new Date(now).toISOString() } };
}
const a = token("A", 10, .01), b = token("B", 20, .02);
const other = { symbol: "Excluded", value: 70 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8);

test("simple changes use whole covered weights and sample covariance despite partial coverage", () => {
  const result = tokenRisk([a, b, other, { value: null }], now);
  assert.equal(result.total, 100);
  assert.equal(result.covered, 30);
  assert.equal(result.included, 2);
  assert.equal(result.count, 90);
  assert.equal(result.from, a.series.dates[0]);
  assert.equal(result.to, b.series.dates.at(-1));
  const factor = Math.sqrt(90 / 89);
  close(result.sigma, 50 * factor);
  close(result.components[0].covariance, 100 * 50 * 90 / 89);
  close(result.components[1].marginal, 200 * factor);
  close(result.components[0].contribution, 10 * factor);
  close(result.components[1].contribution, 40 * factor);
  close(result.benefit, 0);
});

test("opposing movements reduce risk and signed components reconcile to volatility", () => {
  const short = token("B", 20, -.02);
  const result = tokenRisk([a, short, other], now);
  const [one, two] = result.components;
  assert.ok(one.contribution < 0);
  close(one.contribution + two.contribution, result.sigma);
  close(result.benefit, 20 * Math.sqrt(90 / 89));
  close(result.benefit + result.sigma, result.standalone);
  const copy = tokenRisk([a, { ...a, value: 5 }, short, other], now);
  assert.equal(copy.included, 3);
  assert.equal(copy.components.length, 2);
  assert.equal(copy.components[0].weight, 15 / 105);
  assert.equal(tokenRisk([a, { ...a }, other], now), null);
  assert.equal(tokenRisk([a, structuredClone(a), short], now), null);
});

test("incompatible or incomplete series suppress the whole linked calculation", () => {
  for (const patch of [{ source: "Local assertion" }, { basis: "Raw" }, { calendar: "Weekdays" }, { exchange: "Other" },
    { currency: "EUR" }, { asOf: a.series.dates.at(-2) }, { symbol: "B" }, { prices: a.series.prices.slice(1) },
    { receivedAt: new Date(now - 1).toISOString() }, { receivedAt: new Date(now + 1).toISOString() },
    { dates: a.series.dates.map((date, i) => i === 17 ? a.series.dates[16] : date) }]) {
    assert.equal(tokenRisk([{ ...a, series: { ...a.series, ...patch } }, b, token("C", 40, .03)], now), null);
  }
  for (const bad of [null, NaN, 0, -1, "3", Infinity, Number.MIN_VALUE]) {
    const broken = structuredClone(a);
    broken.series.prices[50] = bad;
    assert.equal(tokenRisk([broken, b], now), null);
  }
  assert.equal(tokenRisk([a, b], now + day), null);
});

test("invalid weights, zero individual variance and exact cancellation cannot produce marginal risk", () => {
  for (const value of [-1, NaN, "0", 0, Infinity]) assert.equal(tokenRisk([a, b, { value }], now), null);
  assert.equal(tokenRisk([a, token("B", 20, 0)], now), null);
  assert.equal(tokenRisk([a, token("B", 10, -.01)], now), null);
  assert.equal(tokenRisk([a, { ...b, value: null }, other], now), null);
});
