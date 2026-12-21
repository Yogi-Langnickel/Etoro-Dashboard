import assert from "node:assert/strict";
import test from "node:test";
import { sessions } from "../src/market-calendar.mjs";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";
import "../src/intelligence-history.js";
import "../src/intelligence.js";
import "../src/intelligence-quant.js";
import "../src/intelligence-market.js";

const { validate, rangeFor, linked } = globalThis.PortfolioMarket;
const { performance, reinvest, moments, drawdown, eventImpact } = globalThis.PortfolioQuant;
const { componentRisk } = globalThis.PortfolioIntelligence;
const now = Date.UTC(2026, 11, 21);
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, String(x) + " vs " + String(y));

function example() {
  const rows = sessions.map((date, i) => {
    const close = (10 + (i % 2)) * (date < "2022-06-06" ? 20 : 1);
    return { date, close, adjusted: 10 + (i % 2), splitClose: close / (date < "2022-06-06" ? 20 : 1) };
  });
  return { symbol: "AMZN", currency: "USD", rows, revision: false, receivedAt: new Date(now).toISOString(),
    splits: [{ date: "2022-06-06", ratio: 20 }], dividends: [], identity: {
      Code: "AMZN", CurrencyCode: "USD", Name: "Amazon.com Inc", Exchange: "NASDAQ", CIK: "0001018724",
      Type: "Common Stock", UpdatedAt: "2026-12-18", IPODate: "1997-05-15", IsDelisted: false, PrimaryTicker: "AMZN.US"
    } };
}

test("browser authenticates the session vector, identity and arithmetic before rendering", async () => {
  const payload = s => ({ ok: true, data: { series: [s], status: "partial", bytes: 8, calls: 4, issues: [], retryAt: null } });
  const accepted = await validate(payload(example()), now);
  assert.equal(accepted.series[0].rows.length, 2758);
  for (const change of [
    s => s.rows.pop(), s => { s.rows[11].date = s.rows[10].date; }, s => { s.rows[1].close = "220"; },
    s => { s.rows[0].splitClose += 1; }, s => { s.rows[8].adjusted += .01; },
    s => { s.splits[0].ratio = 1/20; }, s => { s.identity.CIK = "0000000000"; },
    s => { s.identity.Name = "Amazon.com Inc ADR"; }, s => { s.identity.Type = "ADR"; },
    s => { s.identity.Exchange = "NYSE"; }, s => { s.identity.IsDelisted = true; },
    s => { s.identity.PrimaryTicker = "AMZN.L"; }, s => { s.identity.CurrencyCode = "GBP"; }
  ]) {
    const s = example();
    change(s);
    await assert.rejects(validate(payload(s), now));
  }
});

test("matches require both provider identity and an independently resolved US stock", () => {
  const series = [example()];
  const row = { symbol: "AMZN", displayName: "Amazon", assetCurrency: "USD", assetClass: "Equity", exchangeName: "Nasdaq" };
  assert.equal(linked(row, series), series[0]);
  for (const fields of [{ displayName: "" }, { assetCurrency: "CAD" }, { exchangeName: "NYSE" }, { assetClass: "ETF" },
    { displayName: "Amazon Class A" }, { symbol: "AMZN.L" }, { cik: 123 }, { fieldReasons: { symbol: "ambiguous" } }]) {
    assert.equal(linked({ ...row, ...fields }, series), null);
  }
});

test("hypothetical reinvestment uses old-share cash once, separate from vendor factors and split-only prices", () => {
  const rows = reinvest({ rows: [
    { date: "2019-12-31", close: 100, adjusted: 35, splitClose: 50 },
    { date: "2020-01-02", close: 50, adjusted: 35, splitClose: 50 },
    { date: "2020-12-31", close: 51, adjusted: 36, splitClose: 51 }
  ], splits: [{ date: "2020-01-02", ratio: 2 }], dividends: [{ date: "2020-12-31", amount: 1 }] });
  const rates = [1, 1.05, 1.1].map(rate => ({ rate }));
  const result = performance(rows, "gross", rates, 10000);
  close(result.price, .02);
  close(result.asset, .04);
  close(result.fx, .10);
  close(result.total, .144);
  close(result.values.at(-1), 11440);
  close(result.annual, 1.144 ** (365.2425 / 366) - 1);
  close(performance(rows, "adjusted", null, 100).asset, 36/35 - 1);
  assert.equal(performance(rows, "gross", [rates[0], null, rates[2]], 100), null);
  assert.equal(performance(rows, "close", null, 100), null);
  assert.deepEqual(rangeFor("YTD"), ["2025-12-31", "2026-12-18"]);
  assert.deepEqual(rangeFor("10 years"), ["2016-12-18", "2026-12-18"]);
});

test("drawdown, recovery, minimum paired returns and degenerate series", () => {
  const d = drawdown([110, 120, 105, 90, 101, 120, 95]);
  assert.deepEqual([d.peak,d.low,d.loss,d.recovery], [1,3,-.25,5]);
  assert.equal(drawdown([100, 10, 95]).recovery, -1);
  const x = Array.from({ length: 90 }, (_,i) => i % 2 ? .01 : -.01);
  assert.equal(moments(x.slice(1)), null);
  assert.equal(moments(x, x.slice(1)), null);
  assert.equal(moments(x, x.map(() => .02)).beta, null);
  const stats = moments(x, x.map(n => n * -2));
  close(stats.correlation, -1);
  close(stats.beta, -.5);
  close(stats.annualVol, Math.sqrt(90 * .0001 / 89 * 252));
  close(stats.trackingError, 3 * stats.annualVol);
});

test("contributions retain original weights and events never impute missing days", () => {
  const dates = Array.from({length: 91}, (_,i) => new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10));
  const group = (symbol, value, step) => ({ symbol, value, series: { symbol, dates, currency: "USD",
    basis: "PriceUSD", exchange: "Coin Metrics", calendar: "Every UTC day", prices: dates.map((_,i) => i%2 ? 100 + step : 100) } });
  const a = group("A", 10, -10), b = group("B", 20, 2);
  const result = componentRisk(new Map([["A",a],["B",b]]), 100, dates, 2);
  close(result.components[0].weight, .1);
  close(result.components[0].contribution + result.components[1].contribution, result.sigma);
  assert.ok(result.components[1].contribution < 0);
  const event = () => eventImpact([a,b], 100, dates[0], dates.at(-1));
  close(event().trough, -.006);
  close(event().endImpact, 0);
  a.series.prices[40] = null;
  assert.equal(event(), null);
});

test("a positive contribution path can have a drawdown within the linked basket", () => {
  const { basketDrawdown } = globalThis.PortfolioQuant;
  const path = [0, .05, .02, .03, .06];
  const result = basketDrawdown(path, .10);
  close(result.loss, -.20);
  assert.deepEqual([result.peak, result.low, result.recovery], [1, 2, 4]);
  assert.equal(basketDrawdown(path.slice(0, 4), .10).recovery, -1);
  assert.equal(basketDrawdown(path, 0), null);
});

test("VTI requires matching cents and unambiguous delisting evidence, and stays unlinked", async () => {
  const identity = { Code: "VTI", CurrencyCode: "USD", Exchange: "NYSE ARCA", Type: "ETF",
    Name: "Vanguard Total Stock Market Index Fund ETF Shares", UpdatedAt: "2026-12-18" };
  const payload = amount => {
    const dividends = [...sessions.slice(1,43), "2025-12-22"].map(date =>
      ({ date, currency: "USD", amount: date === "2025-12-22" ? amount : .01 }));
    let close = 100;
    const rows = sessions.map(date => {
      close -= dividends.find(d => d.date === date)?.amount ?? 0;
      return { date, close, splitClose: close, adjusted: 100 };
    });
    const series = [{ ...example(), symbol: "VTI", identity, rows, splits: [], dividends }];
    return { ok: true, data: { series, status: "partial", bytes: 8, calls: 4, issues: [], retryAt: null } };
  };
  const valid = await validate(payload(.951), now);
  assert.equal(linked({ symbol: "VTI", assetClass: "ETF", assetCurrency: "USD" }, valid.series), null);
  await assert.rejects(validate(payload(.85), now));
  for (const value of [true, null, 0, "false"]) {
    identity.IsDelisted = value;
    await assert.rejects(validate(payload(.951), now));
  }
  identity.IsDelisted = false;
  await validate(payload(.951), now);
});

test("calendar and rolling statistics need complete windows and use actual year lengths", () => {
  const { calendarYears, trailingThree } = globalThis.PortfolioQuant;
  const series = example(), dates = series.rows.map(row => row.date);
  const values = dates.map((date, i) => 1.1 ** ((Date.parse(date) - Date.parse(dates[0])) / 86400000 / 365.2425));
  const line = { series, dates, values };
  const years = calendarYears(line);
  assert.equal(years.length, 10);
  assert.equal(years.at(-1).to, "2025-12-31");
  assert.equal(calendarYears({ ...line, dates: dates.slice(1), values: values.slice(1) }).length, 9);
  close(years[0].change, values[dates.indexOf("2016-12-30")] / values[0] - 1);
  const leap = trailingThree(line, dates.indexOf("2024-02-29"));
  assert.equal(leap.from, "2021-02-26");
  close(leap.annual, .1);
  assert.equal(trailingThree(line, 100), null);
  const sample = Array.from({ length: 90 }, (_,i) => i % 3 ? .01 : -.02);
  close(moments(sample).downside, Math.sqrt(.02 ** 2 / 3));
  close(moments(sample, sample.map(n => -n)).correlation, -1);
});
