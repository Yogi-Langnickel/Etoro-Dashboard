// Public issuer references and artificial holding shapes only. No account imports.
import test from "node:test";
import { chmod, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createAnnualFactsReader } from "../src/annual-facts.mjs";
import "../src/intelligence-sources.js";
import "../src/intelligence-research.js";

const { describe, companyFacts, metrics, render, reset } = globalThis.PortfolioResearch;
const { equities, releases, funds, bullion, tokens } = globalThis.PortfolioSources;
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
    if (fund.symbol === "QQQM") {
      assert.equal(info.confirmed, true);
      assert.equal(info.constituents, null);
      assert.equal(info.constituentsDate, null);
      continue;
    }
    assert.equal(info.constituentsDate, "2026-09-30");
    const count = fund.symbol === "IWM" ? 8 : 10;
    assert.equal(info.constituents.length, fund.weights.GOOG && fund.weights.GOOGL ? 9 : count);
    assert.ok(info.constituents.reduce((sum, x) => sum + x.weight, 0) < 1);
    assert.equal(Object.keys(fund.weights).length, count);
    assert.equal(info.constituents.filter(x => x.companyKey === "Alphabet").length,
      fund.weights.Alphabet || fund.weights.GOOG || fund.weights.GOOGL ? 1 : 0);
    assert.equal(new Set(info.constituents.map(x => x.companyKey)).size, info.constituents.length);
    assert.ok(info.constituents.every(x => x.weight > 0 && x.weight < 1));
  }
  const fundInfo = describe({ ...equity, symbol: "IVV", exchangeName: "NYSE Arca", assetClass: "ETF" });
  assert.ok(Math.abs(fundInfo.constituents.find(x => x.companyKey === "Alphabet").weight - 0.0551) < 1e-12);
  for (const symbol of ["GOOG", "GOOGL", "TSLA", "AMD", "AVGO", "AMZN", "META", "MU"]) {
    const match = describe({ ...equity, symbol });
    assert.equal(match.confirmed, true);
    assert.equal(match.companyKey, symbol.startsWith("GOOG") ? "Alphabet" : symbol);
    assert.equal(match.sector, releases.find(item => item.symbol === symbol)?.sector ?? null);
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
      const row = { symbol: record.symbol, assetClass: "Crypto", displayName: record.name };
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
    assert.equal(select.children.length, equities.length + releases.length + funds.length + tokens.length + 2);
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
    assert.equal(globalThis.PortfolioResearch.coverage(row).rawTags, true);
    assert.match(describe(row).metric, /Revenue tag · scope unverified/);
    render(createElement("div"), { row, refresh() {} });
    assert.ok(nodes.some(n => n.textContent?.includes("US GAAP revenue tag · Revenues")));
    assert.ok(nodes.some(n => n.textContent?.includes("Local 10-K · raw XBRL tags")));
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
      const row = { symbol, displayName: tokens.find(record => record.symbol === symbol).name, exchangeName: "Crypto", assetClass: "Crypto" };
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

test("issuer results match only the exact share class, currency and venue", () => {
  for (const item of releases) {
    const row = { ...equity, symbol: item.symbol, exchangeName: item.exchange };
    const result = describe(row);
    assert.equal(result.asOf, item.asOf);
    assert.equal(result.companyKey, ["GOOG", "GOOGL"].includes(item.symbol) ? "Alphabet" : item.symbol);
    assert.equal(describe({ ...row, assetCurrency: "EUR" }).asOf, null);
    assert.equal(describe({ ...row, exchangeName: "NYSE Arca" }).asOf, null);
    assert.equal(describe({ ...row, fieldReasons: { symbol: "unconfirmed" } }).asOf, null);
  }
});

test("listed returns and exposure cannot be unlocked by confirming missing or disputed listing fields", () => {
  const { resolve, coverage } = globalThis.PortfolioResearch;
  try {
    for (const row of [equity, { symbol: "VGT", displayName: "Vanguard Information Technology ETF",
      assetClass: "ETF", exchangeName: "NYSE Arca", assetCurrency: "USD" }]) {
      const holding = { ...row };
      assert.ok(resolve(holding));
      for (const key of ["exchangeName", "assetCurrency", "assetClass"]) {
        for (const missing of [true, false]) {
          const { nodes, createElement } = testDocument();
          globalThis.document = { createElement };
          if (missing) delete holding[key];
          else holding.fieldReasons = { [key]: "Unresolved" };
          render(createElement("section"), { row: holding, refresh() {} });
          assert.equal(nodes.some(n => n.tag === "button" && n.textContent.startsWith("Confirm ")), false);
          assert.equal(resolve(holding), null);
          assert.equal(coverage(holding).date, null);
          assert.equal(describe(holding).constituents, null);
          assert.equal(describe(holding).summary, "Identity unavailable");
          holding[key] = row[key];
          delete holding.fieldReasons;
          assert.ok(resolve(holding));
        }
      }
    }
  } finally {
    reset();
    delete globalThis.document;
  }
});

test("Digital Currency supports deliberate native identity confirmation only", () => {
  const { nodes, createElement } = testDocument();
  globalThis.document = { createElement };
  try {
    const row = { symbol: "BTC", assetClass: "Crypto", exchangeName: "Digital Currency", assetCurrency: "USD" };
    assert.equal(describe(row).confirmed, false);
    render(createElement("section"), { row, refresh() {} });
    nodes.find(item => item.tag === "button" && item.textContent.includes("native token")).click();
    assert.equal(describe(row).confirmed, true);
    assert.equal(describe({ ...row }).confirmed, false);
  } finally {
    reset();
    delete globalThis.document;
  }
});

const clock = () => Date.parse("2026-07-01T01:00:00.000Z");
const wait = async () => {};
const directory = { fields: ["cik", "name", "ticker", "exchange"], data: [
  [1, "Synthetic Corp", "SYN", "NYSE"], [2, "Other", "OTHER", "OTC"],
  [3, "One", "AAA", "NYSE"], [4, "Two", "AAA", "Nasdaq"]
] };

function mockFrame(url) {
  const [, tag, , path] = url.split("/us-gaap")[1].split("/");
  const ccp = path.split(".")[0], year = ccp.slice(2, 6);
  const row = { cik: 1, accn: "0000000001-26-000001", end: year + "-12-31", val: 1000000, unneeded: true };
  if (!ccp.endsWith("I")) row.start = year + "-01-01";
  if (tag === "NetIncomeLoss") row.val = -500000;
  return { taxonomy: "us-gaap", tag, ccp, uom: "USD", pts: 1, data: [row] };
}
const publicJson = url => Response.json(url.endsWith("exchange.json") ? directory : mockFrame(url));

test("fixed SEC universe coalesces, filters conflicting symbols and keeps dates, numbers and accessions distinct", async () => {
  const calls = [];
  const read = createAnnualFactsReader({ now: clock, wait, fetchImpl: async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.method, "GET");
    assert.deepEqual(Object.keys(options.headers), ["User-Agent", "Accept"]);
    if (url.endsWith("exchange.json")) return Response.json(directory);
    const frame = mockFrame(url);
    if (frame.tag === "Assets") frame.data[0].end = "2024-02-30";
    if (frame.tag === "OperatingIncomeLoss") frame.data[0].accn = "0000000001-26-000002";
    if (frame.tag === "Liabilities") frame.data[0].val = "50000";
    if (frame.tag.startsWith("NetCash")) { frame.data.push({ ...frame.data[0] }); frame.pts++; }
    return Response.json(frame);
  } });
  const [data, other] = await Promise.all([read(), read()]);
  assert.equal(other, data);
  assert.equal(await read(), data);
  assert.equal(calls.length, 47);
  assert.equal(calls[0], "https://www.sec.gov/files/company_tickers_exchange.json");
  assert.ok(calls.slice(1).every(url => /^https:\/\/data\.sec\.gov\/api\/xbrl\/frames\/us-gaap\/[A-Za-z]+\/USD\/CY202[1-5](Q4I)?\.json$/.test(url)));
  assert.equal(data.rows.length, 1);
  assert.deepEqual(data.rows[0].latest.amounts, {
    net: -500000, revenue: 1000000, capex: 1000000, gross: 1000000, dividends: 1000000, buybacks: 1000000,
    cash: 1000000, equity: 1000000, currentAssets: 1000000, currentLiabilities: 1000000
  });
  assert.deepEqual(data.rows[0].older.map(r => r.end), ["2023-12-31", "2022-12-31", "2021-12-31"]);
  assert.deepEqual(data.rows[0].older[2].amounts, { net: -500000, revenue: 1000000, capex: 1000000, gross: 1000000 });
  assert.equal(data.rows[0].earlier.end, "2024-12-31");
  assert.ok(!JSON.stringify(data).includes("unneeded"));
});

test("SEC stops on rate or access denial, backs off, and rejects oversized, malformed or missing documents", async () => {
  for (const status of [403, 429]) {
    let calls = 0;
    const read = createAnnualFactsReader({ now: clock, wait, fetchImpl: async () => {
      calls++;
      return new Response("sensitive diagnostic", { status });
    } });
    for (let i = 0; i < 2; ++i) await assert.rejects(read(), { status, message: "Public annual facts unavailable" });
    assert.equal(calls, 1);
  }
  for (const fetchImpl of [
    () => Response.json({}, { headers: { "content-length": "6000001" } }),
    () => Response.json({ ...directory, fields: [] }),
    () => new Promise(() => {}),
    url => url.endsWith("exchange.json") ? publicJson(url) : Response.json({ ...mockFrame(url), uom: "EUR" })
  ]) await assert.rejects(createAnnualFactsReader({ wait, fetchImpl, timeoutMs: 30 })(), { status: 503 });
});

test("public annual records match locally only, reject malformed inputs and ignore late results after reset", async () => {
  const { nodes, createElement } = testDocument(), original = globalThis.fetch;
  globalThis.document = { createElement };
  const row = { ...equity, symbol: "SYN", exchangeName: "NYSE" };
  const data = await createAnnualFactsReader({ now: clock, wait, fetchImpl: publicJson })();
  let payload = structuredClone(data), release;
  const click = () => nodes.findLast(item => item.textContent === "Refresh US filings").click();
  const refresh = () => globalThis.PortfolioResearch.refreshControl(createElement("div"), () => {});
  const seen = [];
  try {
    globalThis.fetch = async (url, options) => {
      if (url === "/api/research/public-universe") return new Response(null, { status: 503 });
      seen.push([url, options.credentials, options.redirect]);
      return Response.json({ ok: true, data: payload });
    };
    payload.rows[0].latest.amounts.net = "42";
    refresh();
    await click();
    assert.equal(describe(row).asOf, null);
    payload = data;
    const ready = globalThis.fetch;
    globalThis.fetch = url => url === "/api/research/public-universe" ? new Response(null, { status: 503 }) : new Promise(resolve => { release = resolve; });
    const late = click();
    reset();
    release(Response.json({ ok: true, data }));
    await late;
    assert.equal(describe(row).asOf, null);
    globalThis.fetch = ready;
    refresh();
    await click();
    assert.equal(describe(row).asOf, "2025-12-31");
    const report = globalThis.PortfolioResearch.coverage(row);
    assert.equal(report.years, 5);
    assert.equal(report.provider, "SEC frames");
    assert.equal(report.rawTags, true);
    assert.equal(globalThis.PortfolioResearch.coverage(equity).rawTags, false);
    assert.match(describe(row).metric, /Net income tag/);
    assert.ok(!report.metrics.includes("free"));
    assert.ok(report.metrics.includes("cashFlow"));
    assert.ok(!report.manual && !report.retained);
    for (const patch of [{ displayName: "Unrelated issuer" }, { cik: 42 }, { assetCurrency: "GBX" }]) {
      assert.equal(globalThis.PortfolioResearch.coverage({ ...row, ...patch }).years, 0);
    }
    assert.equal(globalThis.PortfolioResearch.coverage({ ...row, displayName: "Synthetic Corporation" }).years, 5);
    assert.equal(describe({ ...row, exchangeName: "Nasdaq" }).asOf, null);
    assert.equal(describe({ ...row, assetCurrency: "GBP" }).asOf, null);
    assert.equal(describe({ ...row, assetClass: "ETF" }).asOf, null);
    assert.deepEqual(seen, Array(2).fill(["/api/research/annual-facts", "omit", "error"]));
    render(createElement("section"), { row, refresh() {} });
    assert.ok(nodes.some(item => item.textContent?.includes("filing date unverified")));
    assert.ok(nodes.some(item => item.textContent === "Total liabilities"));
    assert.ok(nodes.some(item => item.textContent === "-0.5"));
    assert.ok(!nodes.some(item => /CAGR|Latest YoY|Net margin|Free cash flow proxy/.test(item.textContent)));
    const caveat = nodes.findIndex(item => item.textContent?.includes("may cover only part of company revenue"));
    assert.ok(caveat >= 0 && nodes.findIndex(item => item.textContent === "Reported revenue tag") > caveat);
    assert.doesNotMatch(describe(row).metric, /YoY/);
    assert.ok(nodes.some(item => item.textContent === "2021-12-31"));
    for (const bad of [{ end: "2023-12-30" }, { start: "2023-01-02" }, { amounts: { net: "0" } }]) {
      payload = structuredClone(data);
      Object.assign(payload.rows[0].older[0], bad);
      await click();
      assert.equal(globalThis.PortfolioResearch.coverage(row).retained, true);
      assert.equal(globalThis.PortfolioResearch.coverage(row).years, 5);
    }
  } finally {
    reset();
    globalThis.fetch = original;
    delete globalThis.document;
  }
});

test("gold shares require the issuer venue and cannot become equity constituents", () => {
  const row = { symbol: bullion.symbol, assetClass: "ETF", exchangeName: "NYSE", assetCurrency: "USD" };
  assert.equal(describe(row).asOf, null);
  const matched = describe({ ...row, exchangeName: "NYSE Arca" });
  assert.equal(matched.asOf, bullion.asOf);
  assert.equal(matched.constituents, null);
});

test("pending public refresh updates the newly mounted overview or research view without a stuck status", async () => {
  const { nodes, createElement } = testDocument(), original = globalThis.fetch;
  globalThis.document = { createElement };
  const { refreshControl } = globalThis.PortfolioResearch;
  const data = await createAnnualFactsReader({ now: clock, wait, fetchImpl: publicJson })();
  const refreshed = [];
  const row = { ...equity, symbol: "SYN", exchangeName: "NYSE" };
  const mount = page => {
    const root = createElement("section"), refresh = () => refreshed.push(page);
    if (page === "overview") refreshControl(root, refresh);
    else render(root, { row, refresh });
    return nodes.findLast(node => node.textContent === "Refresh US filings");
  };
  try {
    for (const [start, end] of [["overview", "research"], ["research", "overview"]]) {
      let release;
      globalThis.fetch = url => url === "/api/research/public-universe" ? new Response(null, { status: 503 }) : new Promise(resolve => { release = resolve; });
      const pending = mount(start).click();
      mount(end);
      const message = nodes.findLast(node => node.textContent === "Loading SEC frames and JANalytics…");
      assert.ok(message);
      release(Response.json({ ok: true, data }));
      await pending;
      assert.match(message.textContent, /SEC 2025/);
      assert.equal(refreshed.at(-1), end);
    }
    assert.deepEqual(refreshed, ["research", "overview"]);
    let complete, reason;
    globalThis.fetch = url => url === "/api/research/public-universe" ? new Response(null, { status: 503 }) : new Promise(resolve => { complete = resolve; });
    refreshControl(createElement("section"), event => { reason = event; });
    const pending = nodes.findLast(node => node.textContent === "Refresh US filings").click();
    nodes.findLast(node => node.className === "research-refresh").isConnected = false;
    complete(Response.json({ ok: true, data }));
    await pending;
    assert.equal(reason, "filings");
    globalThis.fetch = () => new Response(null, { status: 429 });
    await mount("overview").click();
    assert.ok(nodes.some(node => node.textContent?.includes("Earlier filings retained.")));
  } finally {
    reset();
    globalThis.fetch = original;
    delete globalThis.document;
  }
});

test("SEC conflicts block included reports, overlap, local selections and identity confirmation", async () => {
  const { nodes, createElement } = testDocument(), original = globalThis.fetch;
  globalThis.document = { createElement };
  const { refreshControl, listing } = globalThis.PortfolioResearch;
  const data = await createAnnualFactsReader({ now: clock, wait, fetchImpl: publicJson })();
  const amd = { ...equity, symbol: "AMD" };
  const prior = { ...equity, symbol: "SYN", exchangeName: "NYSE" };
  const refresh = async rows => {
    globalThis.fetch = () => Response.json({ ok: true, data: { ...data, rows } });
    refreshControl(createElement("div"), () => {});
    await nodes.findLast(item => item.textContent === "Refresh US filings").click();
  };
  try {
    assert.ok(describe(amd).asOf);
    render(createElement("section"), { row: prior, refresh() {} });
    nodes.find(node => node.type === "text").value = "1";
    nodes.find(node => node.type === "file").files = [{ size: 50, text: async () => JSON.stringify(synthetic()) }];
    await nodes.find(item => item.textContent === "Review file").click();
    nodes.find(item => item.textContent === "Confirm issuer for SYN").click();
    assert.match(describe(prior).summary, /Local/);
    const sample = data.rows[0];
    const frame = { ...sample, symbol: "AMD", exchange: "Nasdaq", cik: 888888 };
    await refresh([frame, { ...sample, cik: 234 }, { ...sample, symbol: "QQQ", exchange: "Nasdaq" }]);
    for (const row of [amd, prior, { ...amd, symbol: "QQQ", assetClass: "ETF" }]) {
      const info = describe(row);
      assert.equal(info.asOf, null);
      assert.equal(info.confirmed, false);
      assert.equal(info.companyKey, null);
      assert.equal(info.constituents, null);
      assert.equal(info.summary, "Listing conflict");
      assert.deepEqual(listing(row), { conflict: true });
      const i = nodes.length;
      render(createElement("section"), { row, refresh() {} });
      assert.ok(nodes.slice(i).some(item => item.textContent?.startsWith("Browse public research")));
      assert.ok(!nodes.slice(i).some(item => item.textContent?.startsWith("Confirm ")));
    }
    await refresh([{ ...frame, cik: 2488, exchange: "NYSE" }]);
    assert.equal(describe(amd).asOf, null);
    assert.deepEqual(listing(amd), { conflict: true });
    await refresh([{ ...frame, cik: 2488 }]);
    assert.deepEqual(listing(amd), { exchange: "Nasdaq", assetClass: "Equity" });
    assert.ok(describe(amd).asOf);
    assert.equal(listing({ ...equity, symbol: "UNKNOWN" }), null);
    assert.deepEqual(listing({ ...amd, assetClass: "ETF" }), { conflict: true });
  } finally {
    await refresh(data.rows);
    reset();
    globalThis.fetch = original;
    delete globalThis.document;
  }
});

test("missing and unresolved symbols block research without implying conflicting evidence", () => {
  const { nodes, createElement } = testDocument();
  globalThis.document = { createElement };
  try {
    for (const patch of [{ symbol: null }, { fieldReasons: { symbol: "Unresolved" } }]) {
      const row = { ...equity, ...patch };
      assert.deepEqual(globalThis.PortfolioResearch.listing(row), { conflict: true });
      const info = describe(row);
      assert.equal(info.summary, "Identity unavailable");
      assert.equal(info.confirmed, false);
      assert.equal(info.companyKey, null);
      assert.equal(info.asOf, null);
      const start = nodes.length;
      render(createElement("section"), { row, refresh() {} });
      const text = nodes.slice(start).map(node => node.textContent).join("\n");
      assert.match(text, /Identity unavailable/);
      assert.match(text, /Browse public research/);
      assert.doesNotMatch(text, /Listing conflict|details disagree|Confirm /);
    }
  } finally {
    reset();
    delete globalThis.document;
  }
});

test("SEC refuses a partial fiscal year or a broken chain, omits mixed filing facts, and preserves signed results", async () => {
  const read = createAnnualFactsReader({ now: clock, wait, fetchImpl: url => {
    if (url.endsWith("exchange.json")) return publicJson(url);
    const frame = mockFrame(url);
    if (frame.ccp === "CY2023") frame.data[0].start = "2023-03-01";
    if (frame.ccp === "CY2024" && frame.tag === "GrossProfit") frame.data[0].accn = "0000000001-25-000002";
    if (frame.ccp === "CY2025" && frame.tag === "GrossProfit") return Response.json({ ...frame, uom: "EUR" });
    return Response.json(frame);
  } });
  const result = await read();
  assert.equal(result.missing, 1);
  assert.deepEqual(result.rows[0].older, []);
  assert.equal(result.rows[0].earlier.amounts.gross, undefined);
  assert.equal(result.rows[0].latest.amounts.gross, undefined);
  assert.equal(result.rows[0].latest.amounts.net, -500000);
});

test("403 threshold pages stop immediately and provider Retry-After survives repeated refreshes", async () => {
  let at = clock(), requests = 0;
  const read = createAnnualFactsReader({ now: () => at, wait, fetchImpl: url => {
    requests++;
    if (url.endsWith("exchange.json")) return publicJson(url);
    return new Response("<title>SEC.gov | Request Rate Threshold Exceeded</title>", { status: 403, headers: { "Retry-After": "1200" } });
  } });
  await assert.rejects(read(), { status: 429 });
  at += 1199000;
  await assert.rejects(read(), { status: 429 });
  assert.equal(requests, 2);
  at += 1000;
  await assert.rejects(read(), { status: 429 });
  assert.equal(requests, 4);
});

test("SEC contact is optional, private, bounded, never included in responses and never read through links", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "synthetic-sec-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const contactPath = join(dir, "agent.txt");
  const contact = "reader@example.invalid";
  const seen = [];
  const read = () => createAnnualFactsReader({ now: clock, wait, contactPath, fetchImpl: (url, options) => {
    seen.push(options.headers["User-Agent"]);
    return publicJson(url);
  } })();
  await read();
  assert.ok(seen.every(header => !header.includes(contact)));
  seen.length = 0;
  await writeFile(contactPath, contact + "\n", { mode: 0o600 });
  assert.equal(JSON.stringify(await read()).includes(contact), false);
  assert.equal(seen.length, 47);
  assert.ok(seen.every(header => header.endsWith(" " + contact)));
  seen.length = 0;
  await chmod(contactPath, 0o644);
  await assert.rejects(read(), { status: 503 });
  await chmod(contactPath, 0o600);
  for (const invalid of ["", "🚫", "x".repeat(256) + contact, contact + "\nextra"]) {
    await writeFile(contactPath, invalid);
    await assert.rejects(read(), { status: 503 });
  }
  await rm(contactPath);
  await writeFile(join(dir, "other"), contact, { mode: 0o600 });
  await symlink("other", contactPath);
  await assert.rejects(read(), { status: 503 });
  assert.equal(seen.length, 0);
});

test("growth and cash diagnostics use explicit positive denominators and preserve losses", () => {
  const { compound } = globalThis.PortfolioResearch;
  assert.ok(Math.abs(compound([100, 110, 121]) - 10) < 1e-12);
  for (const input of [[], [10], [5, 0, 10], [2, null, 4], [-5, 10], [1, Infinity]]) assert.equal(compound(input), null);
  const result = metrics({ gross: 40, revenue: 80, cashFlow: 10, capex: 12, liabilities: 5, assets: 20, cash: 7, debt: 2 });
  assert.equal(result.grossMargin, 50);
  assert.equal(result.freeMargin, -2.5);
  assert.equal(result.netDebt, -5);
  assert.equal(result.liabilitiesToAssets, 25);
  assert.equal(metrics({ gross: 0, revenue: -2, capex: -1, cashFlow: 100 }).free, null);
  assert.equal(metrics({ liabilities: 5, assets: "10" }).liabilitiesToAssets, null);
});

test("a secondary snapshot stays separate from signed reports, current-period metrics and ratios", async () => {
  const { createElement, nodes } = testDocument(), original = globalThis.fetch;
  const { coverage, refreshControl } = globalThis.PortfolioResearch;
  const row = { ...equity, symbol: "SYNY", displayName: "Synthetic Corp" };
  const item = { symbol: row.symbol, exchange: "Nasdaq", name: "Synthetic Corporation", cik: 319,
    omitRevenue: false, profileDate: "2026-04-01", facts: {
      net: { value: -3010000, end: "2025-12-31" }, revenue: { value: 5000000, end: "2024-12-31" },
      assets: { value: 7000000, end: "2026-03-31" }
    } };
  const payload = { source: "JANalytics", receivedAt: new Date(clock()).toISOString(), rows: [item] };
  const refresh = async data => {
    globalThis.fetch = url => url === "/api/research/public-universe" ? Response.json({ ok: true, data }) :
      new Response(null, { status: 429 });
    await refreshControl(createElement("div"), () => {}).click();
  };
  globalThis.document = { createElement };
  try {
    await refresh(payload);
    assert.deepEqual(coverage(row), { date: "2025-12-31", years: 0, metrics: ["net"], provider: "JANalytics",
      secondary: true, performanceYears: 0, retained: false, manual: false });
    for (const patch of [{ exchangeName: "NYSE" }, { displayName: "Synthetic B Corp" }, { assetCurrency: "GBX" },
      { assetClass: null }, { symbol: "SYNY.A" }, { cik: 130 }]) {
      assert.equal(coverage({ ...row, ...patch }).provider, null);
    }
    render(createElement("section"), { row, refresh() {} });
    assert.ok(nodes.some(n => n.textContent === "-3.01"));
    assert.ok(!nodes.some(n => n.textContent === "Net margin"));
    await refresh({ ...payload, rows: [item, item] });
    assert.equal(coverage(row).retained, true);
    await refresh({ ...payload, rows: [{ ...item, symbol: "MSFT", cik: 789019, name: "Microsoft Corp",
      facts: { net: { end: "2026-06-30", value: 7000000 } } }] });
    render(createElement("section"), { row: { ...equity, displayName: "Microsoft" }, refresh() {} });
    assert.equal(coverage(equity).provider, "Issuer");
    assert.ok(nodes.some(n => n.textContent?.includes("Withheld due to differences")));
    await refresh({ ...payload, rows: [{ ...item, symbol: "MSFT" }] });
    assert.equal(describe(equity).summary, "Listing conflict");
  } finally {
    await refresh(payload);
    reset();
    globalThis.fetch = original;
    delete globalThis.document;
  }
});

test("an included issuer cannot override a contradictory name, wrapper, CIK or share class", () => {
  assert.ok(describe({ ...equity, displayName: "Microsoft Corp." }).asOf);
  for (const patch of [
    { displayName: "Synthetic issuer" }, { displayName: "Microsoft leveraged" }, { cik: 101 },
    { symbol: "GOOGL", displayName: "Alphabet Inc Class C" },
    { symbol: "GOOG", displayName: "Alphabet Inc Class A" },
    { symbol: "META", displayName: "Meta Platforms Inc Class B" },
    { symbol: "QQQ", displayName: "Invesco QQQ leveraged", assetClass: "ETF" }
  ]) {
    const info = describe({ ...equity, ...patch });
    assert.equal(info.asOf, null);
    assert.equal(info.summary, "Listing conflict");
  }
  assert.ok(describe({ ...equity, symbol: "GOOGL", displayName: "Alphabet Inc Class A" }).asOf);
  assert.ok(describe({ ...equity, symbol: "META", displayName: "Meta Platforms Inc" }).asOf);
});

test("a dated corporate rename cannot override issuer, venue, share-class or wrapper conflicts", () => {
  const renamed = { ...equity, symbol: "TSLA", displayName: "Tesla Motors", cik: 1318605 };
  assert.ok(describe(renamed).asOf);
  const { nodes, createElement } = testDocument();
  globalThis.document = { createElement };
  try {
    render(createElement("section"), { row: renamed, refresh() {} });
    assert.ok(nodes.some(n => n.href?.endsWith("tsla-8k_20170201.htm")));
  } finally {
    delete globalThis.document;
  }
  for (const patch of [{ cik: 7 }, { exchangeName: "NYSE" }, { symbol: "MSFT" },
    { displayName: "Tesla Motors Class B" }, { displayName: "Tesla Motors leveraged" }]) {
    const result = describe({ ...renamed, ...patch });
    assert.ok(!result.confirmed);
    assert.equal(result.companyKey, null);
  }
  for (const fund of funds) {
    for (const symbol of Object.keys(fund.weights ?? {})) {
      const result = describe({ ...equity, symbol, displayName: "Unrelated leveraged Class B", cik: 7 });
      assert.ok(!result.confirmed);
      assert.equal(result.companyKey, null);
    }
  }
});

test("a supplemental frame needs matching issuer, share class and same-period figures before display", async () => {
  const original = globalThis.fetch;
  const data = await createAnnualFactsReader({ now: clock, wait, fetchImpl: publicJson })();
  const amd = releases.find(r => r.symbol === "AMD");
  const row = { ...equity, symbol: amd.symbol, displayName: amd.name };
  const frame = { symbol: amd.symbol, cik: amd.cik, name: amd.name, exchange: amd.exchange,
    earlier: null, latest: { ...data.rows[0].latest, start: "2024-12-29", end: amd.period,
      amounts: { net: amd.current.net * 1e6, revenue: amd.current.revenue * 1e6 } } };
  const refresh = async rows => {
    globalThis.fetch = url => url.endsWith("universe") ? new Response(null, { status: 503 }) : Response.json({ ok: true, data: { ...data, rows } });
    const { createElement, nodes } = testDocument();
    globalThis.document = { createElement };
    await globalThis.PortfolioResearch.refreshControl(createElement("div"), () => {}).click();
    render(createElement("section"), { row, refresh() {} });
    return nodes.map(n => n.textContent).join("\n");
  };
  try {
    assert.match(await refresh([frame]), /Separate SEC annual facts/);
    for (const patch of [{ name: "Unrelated Class B" },
      { latest: { ...frame.latest, amounts: { revenue: 1000000, net: 3000000000 } } }]) {
      const text = await refresh([{ ...frame, ...patch }]);
      assert.match(text, /Additional SEC frames withheld/);
      assert.doesNotMatch(text, /Separate SEC annual facts|300,000%/);
    }
  } finally {
    await refresh(data.rows);
    reset();
    globalThis.fetch = original;
    delete globalThis.document;
  }
});
