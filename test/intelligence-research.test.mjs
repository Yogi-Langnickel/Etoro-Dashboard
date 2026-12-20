// Public issuer references and artificial holding shapes only. No account imports.
import test from "node:test";
import assert from "node:assert/strict";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";

const { describe, companyFacts, metrics, render, reset } = globalThis.PortfolioResearch;
const { equities, funds, tokens } = globalThis.PortfolioSources;
const equity = { symbol: "MSFT", assetCurrency: "USD", assetClass: "Equity", exchangeName: "Nasdaq" };
test("listing conflicts and partial identity do not silently attach source data", () => {
  assert.equal(describe(equity).confirmed, true);
  for (const patch of [
    { assetClass: "ETF" }, { assetClass: null }, { assetCurrency: "CAD" }, { exchangeName: "NYSE" },
    { symbol: "MSFT.RTH" }, { symbol: "msft" }, { assetCurrency: null }, { fieldReasons: { symbol: "Unresolved" } }
  ]) {
    const info = describe({ ...equity, ...patch });
    assert.equal(info.confirmed, false);
    assert.equal(info.metric, null);
    assert.equal(info.companyKey, null);
    assert.equal(info.constituents, null);
  }
});

test("equity calculations preserve signed amounts, avoid spurious zeroes and use later reported GAAP EPS", () => {
  assert.equal(metrics({ revenue: 0, operating: 10 }).operatingMargin, null);
  assert.equal(metrics({ revenue: 100, net: -4 }).netMargin, -4);
  assert.equal(metrics({ cashFlow: 10, capex: 20, dividends: 5 }).cover, -2);
  assert.equal(metrics({ cashFlow: 10, capex: 10, dividends: 0 }).cover, null);
  assert.equal(metrics({ capex: 5 }).free, null);
  assert.equal(metrics(equities[0].current).free, 66987);
  for (const item of equities) {
    assert.equal(item.valuation.length, 2);
    const [date, price, eps] = item.valuation[1];
    assert.equal(eps, item.symbol === "AAPL" ? item.prior.eps : item.current.eps);
    assert.ok(describe({ ...equity, symbol: item.symbol }).metric.endsWith("FY" + date.slice(0, 4) + " P/E " + Number((price / eps).toFixed(2)) + "×"));
  }
});

test("dated partial ETF holdings are fractional and link only to confirmed common stock issuers", () => {
  for (const fund of funds) {
    const info = describe({ symbol: fund.symbol, assetClass: "ETF", assetCurrency: "USD", exchangeName: fund.exchange });
    assert.equal(info.constituentsDate, "2026-09-30");
    assert.equal(info.constituents.length, fund.symbol === "VOO" ? 10 : 9);
    assert.ok(info.constituents.reduce((sum, x) => sum + x.weight, 0) < 1);
    assert.equal(Object.keys(fund.weights).length, 10);
    assert.equal(info.constituents.filter(x => x.companyKey === "Alphabet").length, 1);
    assert.equal(new Set(info.constituents.map(x => x.companyKey)).size, info.constituents.length);
    assert.ok(info.constituents.every(x => x.weight > 0 && x.weight < 1));
  }
  const fundInfo = describe({ ...equity, symbol: "IVV", exchangeName: "NYSE Arca", assetClass: "ETF" });
  assert.ok(Math.abs(fundInfo.constituents.find(x => x.companyKey === "Alphabet").weight - 0.0551) < 1e-12);
  for (const symbol of ["GOOG", "GOOGL", "TSLA", "AMD", "AVGO", "AMZN", "META", "MU"]) {
    const match = describe({ ...equity, symbol });
    assert.equal(match.confirmed, true);
    assert.equal(match.companyKey, symbol.startsWith("GOOG") ? "Alphabet" : symbol);
    assert.equal(match.sector, null);
    assert.equal(describe({ ...equity, symbol, exchangeName: "NYSE" }).confirmed, false);
    assert.equal(describe({ ...equity, symbol, assetClass: null }).companyKey, null);
  }
  assert.equal(describe({ ...equity, symbol: "IVV", exchangeName: "NYSE Arca", assetClass: "ETF" }).constituents[0].weight, 8.37 / 100);
});

test("local match is scoped to one snapshot object, rejects conflicts and clears on reset", () => {
  const controls = [];
  const node = () => ({ isConnected: true, append() {}, setAttribute() {}, addEventListener(_, handler) { controls.push([this.textContent, handler]); } });
  globalThis.document = { createElement: node };
  try {
    for (const record of tokens) {
      const row = { symbol: record.symbol, assetClass: "Crypto", displayName: "Synthetic" };
      controls.length = 0;
      assert.equal(describe(row).confirmed, false);
      render({ append() {}, focus() {} }, { row, refresh() {} });
      controls.find(([text]) => text.startsWith("Confirm "))[1]();
      assert.equal(describe(row).confirmed, true);
      assert.equal(describe({ ...row }).confirmed, false);
      assert.ok(describe(row).summary.includes(record.trust));
      reset();
      assert.equal(describe(row).confirmed, false);
    }
  } finally {
    delete globalThis.document;
  }
});

function synthetic() {
  const periods = [
    { start: "2024-01-01", end: "2024-12-31", val: 1000000 },
    { start: "2025-01-01", end: "2025-12-31", val: 2000000 }
  ].map(item => ({ ...item, filed: "2026-02-10", form: "10-K", fp: "FY", accn: "0000000001-26-000001" }));
  return { cik: 1, entityName: "Synthetic Corp", facts: { "us-gaap": { Revenues: { units: { USD: periods } } } } };
}
test("Companyfacts requires numeric issuer match, valid annual periods and unambiguous observations", () => {
  assert.equal(companyFacts(synthetic(), 2), null);
  assert.equal(companyFacts(synthetic(), "1"), null);
  const result = companyFacts(synthetic(), 1);
  assert.equal(result.current.revenue, 2);
  assert.equal(result.prior.revenue, 1);
  assert.equal(result.period, "2025-12-31");
  assert.equal(result.asOf, "2026-02-10");
  for (const patch of [{ val: 3 }, { filed: "2026-02-30" }, { accn: "../" }, { val: "2000000" }]) {
    const source = synthetic(), rows = source.facts["us-gaap"].Revenues.units.USD;
    rows.push({ ...rows[1], ...patch });
    assert.equal(companyFacts(source, 1), null);
  }
  const source = synthetic();
  source.facts["us-gaap"].Revenues.units.USD[0].accn = "0000000001-25-000001";
  assert.equal(companyFacts(source, 1), null);
});

function testDocument() {
  const nodes = [];
  function createElement(tag) {
    const node = {
      tag, isConnected: true, children: [], focus() {}, append(...items) { this.children.push(...items); },
      replaceChildren() { this.children = []; }, createTHead() { return this; }, createTBody() { return this; },
      insertRow() { return this; }, setAttribute() {}, addEventListener(event, callback) { this[event] = callback; }
    };
    nodes.push(node);
    return node;
  }
  return { createElement, nodes };
}
test("the standalone library exposes all referenced records and leaves identities untouched", () => {
  const { nodes, createElement } = testDocument();
  globalThis.document = { createElement };
  try {
    globalThis.PortfolioResearch.library(createElement("section"));
    const select = nodes.find(item => item.tag === "select");
    assert.equal(select.children.length, equities.length + funds.length + tokens.length + 1);
    for (let i = 1; i < select.children.length; i++) {
      select.selectedIndex = i;
      const count = nodes.length;
      select.change();
      const content = nodes.slice(count);
      assert.ok(content.some(node => node.textContent === "Sources and dates"));
      assert.ok(content.some(node => node.textContent === "Counterargument"));
      const links = content.filter(node => node.tag === "a");
      assert.ok(links.length > 0);
      for (const link of links) {
        assert.equal(new URL(link.href).protocol, "https:");
        assert.equal(link.rel, "noopener noreferrer");
        assert.ok(content.some(node => node.tag === "code" && node.textContent === link.href));
      }
    }
    assert.equal(describe({ symbol: "MSFT" }).confirmed, false);
  } finally {
    delete globalThis.document;
  }
});

test("a local US issuer can be attached with a known venue after review, never across a profile reset", async () => {
  const { nodes, createElement } = testDocument();
  globalThis.document = { createElement };
  try {
    const row = { symbol: "SYN", displayName: "Synthetic", exchangeName: "NYSE", assetClass: "Equity", assetCurrency: "USD" };
    render({ append() {}, focus() {} }, { row, refresh() {} });
    const cik = nodes.find(n => n.type === "text"), file = nodes.find(n => n.type === "file");
    const review = nodes.find(n => n.textContent === "Review file");
    cik.value = "1";
    file.files = [{ size: 500, text: async () => JSON.stringify(synthetic()) }];
    const pending = review.click();
    reset();
    await pending;
    assert.equal(nodes.some(n => n.textContent === "Confirm issuer for SYN"), false);
    await review.click();
    assert.equal(describe(row).confirmed, false);
    nodes.find(n => n.textContent === "Confirm issuer for SYN").click();
    assert.equal(describe(row).confirmed, true);
    assert.ok(describe(row).summary.includes("authenticity unverified"));
    reset();
    assert.equal(describe(row).confirmed, false);
  } finally {
    delete globalThis.document;
  }
});

test("Research opens without a holding and does not enable account analysis", async () => {
  const { createElement } = testDocument();
  const controls = ["overview", "research", "history", "simulator"].map(piPage => ({
    ...createElement("button"), dataset: { piPage }, scrollIntoView() {}
  }));
  const ids = new Map();
  const getElementById = id => {
    if (!ids.has(id)) ids.set(id, { ...createElement("section"), dataset: {}, open: true });
    return ids.get(id);
  };
  globalThis.document = { createElement, querySelectorAll: () => controls, getElementById };
  try {
    await import("../src/intelligence.js");
    globalThis.PortfolioIntelligence.sync({ view: null, state: "unavailable" });
    assert.deepEqual(controls.map(item => item.disabled), [true, false, false, true]);
    controls[1].click();
    assert.match(getElementById("intelligence-content").children[0].className, /research-library/);
  } finally {
    delete globalThis.document;
  }
});

test("native tokens cannot be confirmed for exchange-listed lookalikes or unknown populated venues", () => {
  try {
    for (const { symbol } of tokens) {
      for (const venue of ["NYSE Arca", "ARCX", "XNYS", "Nasdaq", "XNAS", "LSE", "XLON", "Synthetic venue"]) {
        for (const assetClass of [null, "Crypto", "ETF"]) {
          const { nodes, createElement } = testDocument();
          globalThis.document = { createElement };
          const row = { symbol, displayName: "Synthetic", exchangeName: venue, assetClass };
          render(createElement("section"), { row, refresh() {} });
          assert.equal(nodes.some(item => item.tag === "button" && item.textContent.includes("native token")), false);
          assert.equal(describe(row).summary, "Listing conflict");
          assert.equal(describe(row).confirmed, false);
          assert.ok(nodes.some(item => item.tag === "summary" && item.textContent.startsWith("Browse public research")));
        }
      }
      const { nodes, createElement } = testDocument();
      globalThis.document = { createElement };
      const row = { symbol, displayName: "Synthetic", exchangeName: "Crypto", assetClass: "Crypto" };
      render(createElement("section"), { row, refresh() {} });
      assert.equal(describe(row).confirmed, false);
      nodes.find(item => item.tag === "button" && item.textContent.includes("native token")).click();
      assert.equal(describe(row).confirmed, true);
      row.exchangeName = "ARCX";
      assert.equal(describe(row).confirmed, false);
    }
  } finally {
    reset();
    delete globalThis.document;
  }
});
