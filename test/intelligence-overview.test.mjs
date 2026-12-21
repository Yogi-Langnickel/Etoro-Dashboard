// Synthetic, deterministic coverage only. No account, provider or disk-backed session.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import "../src/intelligence.js";

const { display, breakdown, share, stress, lookThrough, compare } = globalThis.PortfolioIntelligence;

test("combined depth uses one source, consecutive years and both metrics through the latest period", () => {
  const { annualDepth } = globalThis.PortfolioIntelligence;
  const history = Array.from({ length: 10 }, (_, i) => ({ start: (2016 + i) + "-01-01", end: (2016 + i) + "-12-31",
    amounts: { revenue: 30, net: i - 3 } }));
  assert.equal(annualDepth({ info: { history } }, 10), true);
  assert.equal(annualDepth({ rec: { history } }, 20), false);
  assert.equal(annualDepth({ rec: { history, local: true } }, 5), false);
  assert.equal(annualDepth({ archive: { history: history.slice(5) }, rec: { history: history.slice(0, 5) } }, 10), false);
  history[1].end = "2017-12-30";
  assert.equal(annualDepth({ archive: { history } }, 10), false);
  assert.equal(annualDepth({ archive: { history } }, 5), true);
  history.at(-1).amounts.net = null;
  assert.equal(annualDepth({ archive: { history } }, 5), false);
});

test("largest holdings keep the full group value denominator and skip unpriced rows", () => {
  const { priorityCoverage } = globalThis.PortfolioIntelligence;
  const report = { asOf: "2025-02-01", thesis: "Hypothesis", risk: "Risk", test: "Check" };
  const rows = Array.from({ length: 21 }, (_, i) => ({ value: i + 1, rec: i % 2 === 0 && report }));
  rows.push({ value: null, rec: report });
  const result = priorityCoverage(rows);
  assert.equal(result.rows.length, 20);
  assert.equal(result.qualifying.length, 10);
  assert.equal(result.total, 230);
  assert.equal(result.covered, 120);
  assert.equal(result.share, 12000 / 230);
  assert.equal(priorityCoverage([{ value: null, rec: report }]).share, null);
  assert.equal(rows[0].value, 1);
});

test("AUD conversion uses units per EUR and never drops the denomination when FX is unknown", () => {
  const view = { accountCurrency: "USD" };
  const fx = { freshness: "current", rates: { EUR: 1, USD: 1.1, AUD: 1.65 }, rateDate: "2026-02-19" };
  const shown = display(view, null, fx);
  assert.equal(shown.currency, "AUD");
  assert.match(shown.money(10), /AUD\s+15\.00/);
  assert.match(shown.money(-10), /-AUD\s+15\.00/);
  assert.match(shown.money(0), /AUD\s+0\.00/);
  for (const invalid of [null, "10", Number.NaN, Infinity, 1e15]) assert.equal(shown.money(invalid), "—");
  assert.equal(display(view, "USD", fx).rate, 1);
  assert.equal(display(view, "EUR", fx).rate, 1 / 1.1);
  assert.match(display(view, null, null).basis, /AUD FX unavailable.*USD/);
  assert.equal(display(view, "JPY", fx).currency, "JPY");
  assert.equal(display(view, "JPY", fx).money(10), "—");
  assert.equal(display(view, "AUD", null).rate, null);
  assert.equal(display(view, null, null).currency, "USD");
  assert.equal(display({ currency: "AUD" }, null, null).currency, "AUD");
});

test("only explicit GBX assets derive pence from validated current ECB pounds without mutating FX", () => {
  const view = { accountCurrency: "USD", instruments: [{ assetCurrency: "GBX" }] };
  const fx = { freshness: "current", source: "ECB", basis: "units-per-EUR", rates: { GBP: .8, AUD: 1.6, USD: 1.2 } };
  const shown = display(view, "AUD", fx);
  assert.equal(250 * shown.rates.AUD / shown.rates.GBX, 5);
  assert.equal(fx.rates.GBX, undefined);
  assert.equal(display({ ...view, instruments: [{ symbol: "SYN.L", assetCurrency: "GBP" }] }, "AUD", fx).rates.GBX, undefined);
  for (const invalid of [null, { ...fx, freshness: "stale" }, { ...fx, basis: "inverse" },
    ...[null, "1", 0, -1, Infinity].map(GBP => ({ ...fx, rates: { ...fx.rates, GBP } })),
    { ...fx, rates: { ...fx.rates, GBX: .8 } }]) {
    assert.equal(display(view, "AUD", invalid).rates?.GBX, undefined);
  }
});

const listing = { displayName: "Synthetic", assetClass: "Equity", exchangeName: "Nasdaq", assetCurrency: "USD" };

test("market share uses positive account equity only and never renormalises partial holdings", () => {
  assert.equal(share(100, 500), 20);
  assert.equal(share(100.25, 1000), 10.025);
  assert.equal(share(null, 1), null);
  for (const unknown of [null, -1, 0, "2", NaN, Number.MIN_VALUE]) assert.equal(share(200, unknown), null);
  const rows = [
    { ...listing, symbol: "SYN", name: "SYN direct", value: 25.5 },
    { ...listing, symbol: "SYN", name: "SYN copy", value: 4.5 },
    { symbol: null, name: "UNKNOWN.1", value: null },
    { symbol: null, name: "UNKNOWN.2", value: 0 },
  ];
  assert.deepEqual(breakdown(rows, "symbol"), [
    { name: "SYN", value: 30, known: 2, count: 2 },
    { name: "UNKNOWN.2", value: 0, known: 1, count: 1 },
    { name: "UNKNOWN.1", value: null, known: 0, count: 1 },
  ]);
  for (const descending of [false, true]) {
    assert.deepEqual([0, null, 20, -1].sort((a, b) => compare(a, b, descending)),
      descending ? [20, 0, -1, null] : [-1, 0, 20, null]);
  }
});

test("class stress aggregates partial long exposure, retains unknown coverage and rejects malformed changes", () => {
  const groups = breakdown([
    { group: "Equity", value: 120 }, { group: "ETF", value: 100 },
    { group: "Equity", value: null }, { group: "Unclassified", value: null },
  ], "group");
  assert.deepEqual(groups[0], { name: "Equity", value: 120, known: 1, count: 2 });
  const shocks = new Map([["Equity", 10], ["ETF", 50], ["Unclassified", 100]]);
  const result = stress(groups, shocks);
  assert.equal(result.loss, 62);
  assert.equal(result.effects[2].loss, null);
  assert.equal(stress(groups.slice(2), shocks).loss, null);
  for (const shock of [0, 10, 20, 30, 50, 75, 80, 100]) {
    shocks.set("Equity", shock);
    assert.equal(stress(groups, shocks).loss, shock * 1.2 + 50);
  }
  for (const bad of ["0", null, -1, 101, NaN, Infinity]) {
    shocks.set("ETF", bad);
    assert.equal(stress(groups, shocks), null);
  }
});

const position = (symbol, weight) => ({ companyKey: symbol, weight });
function fund(symbol, value, constituents, date = "2026-01-31", confirmed = true) {
  return { symbol, group: "ETF", value, evidence: { constituents, confirmed, constituentsDate: date } };
}
test("look-through joins confirmed issuer identities, combines copies once and bounds overlap by common disclosure dates", () => {
  const first = fund("SYNF", 200, [position("A", .2), position("B", .4)]);
  const second = fund("SYNG", 100, [position("A", .4), position("B", .1)]);
  const result = lookThrough([
    { symbol: "A", group: "Equity", value: 11, evidence: { companyKey: "A", confirmed: true } },
    { symbol: "B", group: "Equity", value: 99, evidence: { companyKey: "B", confirmed: false } },
    first, { ...first, value: 50 }, second, fund("SYNH", 20, [position("A", .5)], "2026-02-28"),
  ]);
  assert.equal(result.direct.get("A"), 11);
  assert.equal(result.direct.has("B"), false);
  assert.equal(result.dates.get("2026-01-31").indirect.get("A"), 90);
  assert.equal(result.dates.get("2026-02-28").indirect.get("A"), 10);
  assert.equal(result.overlaps.length, 1);
  assert.ok(Math.abs(result.overlaps[0].shared - .3) < 1e-12);
});

test("contradictions, duplicate issuers and invalid or unconfirmed disclosures cannot produce exposure", () => {
  const good = [position("A", .5)];
  const bad = [
    fund("A", 100, good, "2026-02-30"), fund("B", 100, good, undefined, false),
    fund("C", 100, [position("A", .1), position("A", .2)]),
    fund("D", 100, [position("A", .8), position("B", .7)]),
    fund("E", 100, [position("C", -.1)]), fund("F", 100, [position("D", "0.1")]),
    fund("G", 100, good), fund("G", 100, [position("A", .6)]),
  ];
  assert.equal(lookThrough(bad).dates.size, 0);
  assert.equal(lookThrough([fund("H", null, good)]).dates.get("2026-01-31").indirect.size, 0);
});

test("account views clear in place and age without destroying an edited simulation", async () => {
  const script = await readFile(new URL("../src/intelligence.js", import.meta.url), "utf8");
  function node(tag) {
    return { dataset: {}, selectedIndex: 0, children: [], get options() { return this.children; },
      append(...items) {
        this.children.push(...items);
        if (tag === "select") {
          for (const item of items) item.value = item.textContent;
          this.value = this.children[0].value;
        }
      },
      replaceChildren(...items) { this.children = items; }, addEventListener() {}, setAttribute() {} };
  }
  const nodes = new Map();
  const document = { createElement: node, querySelectorAll: () => [], getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  } };
  let resets = 0, asOf = null, historyRechecks = 0;
  const env = {
    PortfolioResearch: { describe: row => ({ summary: row.symbol === "SYN" ? "Listing conflict" : "Confirm identity in Research" }), reset() { resets += 1; } },
    PortfolioHistory: { describe: () => ({ asOf }), reset() {}, render(root, ctx) { root.append(ctx); return () => { historyRechecks++; }; } },
    PortfolioSimulator: { marketValue: () => null, equity: () => 100,
      quote: () => ({ price: null, label: "Future quote · 2090-01-01T00:00:00.000Z" }),
      render(root, ctx) { root.append(ctx); } },
  };
  const api = Function("globalThis", "document", script + "\nreturn globalThis.PortfolioIntelligence;")(env, document);
  const row = { scope: "direct", symbol: "SYN", displayName: "Synthetic" };
  const second = { ...row, symbol: "SECOND", currentPrice: 110, assetCurrency: "USD", averageOpenPrice: 12.3456789, investedValue: 1200 };
  const snap = { state: "current", fx: null, preferred: null, view: {
    instruments: [row, second], environment: "real", currency: "USD", cache: { expiresAt: "2099-01-01T00:00:00Z" },
  } };
  api.sync(snap);
  const content = nodes.get("intelligence-content");
  assert.equal(content.children[3].children[0].children[1].children.length, 2);
  assert.equal(content.children[3].children[0].children[1].children[0].children[4].children[0].textContent, "Listing conflict");
  assert.equal(nodes.get("intelligence-picker").hidden, true);
  api.open("history", row);
  const pendingHistory = content.children[0];
  api.open("history", second);
  const loading = content.children[0];
  pendingHistory.refresh("filings");
  assert.equal(historyRechecks, 1);
  assert.equal(content.children[0], loading);
  pendingHistory.refresh();
  assert.notEqual(content.children[0], loading);
  assert.equal(content.children[0].row, second);
  api.open("overview", second);
  const controls = content.children[1];
  const input = controls.children[0].children[0];
  input.value = "SECOND";
  asOf = "2026-01-01";
  pendingHistory.refresh();
  assert.equal(content.children[1], controls);
  assert.equal(input.value, "SECOND");
  const body = content.children[3].children[0].children[1];
  assert.equal(body.children.length, 1);
  assert.equal(body.children[0].children.length, 6);
  const evidence = body.children[0].children[4].children[0];
  assert.equal(evidence.textContent, "Confirm identity in Research");
  assert.equal(evidence.children[0].textContent, "History to " + asOf);
  const metrics = evidence.children[1].children[1].children;
  assert.deepEqual(metrics[0].children.map(item => item.textContent), ["Opening rate", "USD 12.3456789"]);
  assert.deepEqual(metrics[1].children.map(item => item.textContent), ["Margin", "USD 1,200.00"]);
  const quote = body.children[0].children[2].children[0];
  assert.equal(quote.textContent, "—");
  assert.match(quote.children[0].title, /Future quote.*2090/);
  api.open("simulator", row);
  const previous = content.children[0];
  assert.equal(previous.isStale(), false);
  pendingHistory.refresh("filings");
  assert.equal(content.children[0], previous);
  assert.equal(historyRechecks, 1);
  pendingHistory.refresh();
  assert.equal(content.children[0], previous);
  api.sync({ ...snap, state: "expired" });
  assert.equal(content.children[0], previous);
  assert.equal(previous.isStale(), true);
  assert.match(nodes.get("intelligence-source").textContent, /expired/);
  api.sync({ ...snap, fx: { freshness: "current", rates: { USD: 1, AUD: 1.55 } } });
  assert.notEqual(content.children[0], previous);
  assert.equal(content.children[0].currency, "AUD");
  api.reset();
  assert.equal(content.children.length, 0);
  assert.equal(nodes.get("intelligence-holding").children.length, 0);
  previous.refresh();
  api.open("simulator", row);
  assert.equal(content.children.length, 0);
  api.sync({ ...snap, view: null, state: "failed" });
  api.open("history");
  assert.equal(content.children[0].view, null);
  assert.equal(content.children[0].row, null);
  const publicHistory = content.children[0];
  api.open("simulator");
  const standalone = content.children[0];
  assert.deepEqual(standalone, { row: null, view: null });
  publicHistory.refresh();
  assert.equal(content.children[0], standalone);
  api.reset();
  assert.equal(content.children.length, 0);
  assert.ok(resets >= 2);
});

test("coverage keeps the portfolio denominator, including unclassified rows with known value", () => {
  const { coverageStats } = globalThis.PortfolioIntelligence;
  const rows = [{ value: 30, research: true }, { value: null, research: true }, { value: 70 }, { value: 0 }];
  assert.deepEqual(coverageStats(rows, item => item.research), { count: 2, valued: 1, share: 30 });
  assert.deepEqual(coverageStats(rows, () => false), { count: 0, valued: 0, share: 0 });
  assert.deepEqual(coverageStats([{ value: null }, { value: 0 }], () => true), { count: 2, valued: 1, share: null });
});

test("concentration combines matching listings and limits ranks to covered values", () => {
  const { concentration } = globalThis.PortfolioIntelligence;
  const rows = Array.from({ length: 11 }, (_, i) => ({ ...listing, symbol: "TEST" + i, value: 10 }));
  rows.push({ ...listing, symbol: "TEST0", value: 10 }, { symbol: "MISSING", value: null });
  const metrics = concentration(rows);
  assert.equal(metrics.top5, 50);
  assert.equal(metrics.top10, 11000 / 120);
  assert.equal(metrics.count, 11);
  assert.ok(Math.abs(metrics.index - 14 / 144) < 1e-12);
  assert.equal(concentration([{ value: 0 }, { value: null }]), null);
});

test("unresolved or incompatible instruments with equal labels remain separate in ranks and HHI", () => {
  const { concentration } = globalThis.PortfolioIntelligence;
  const known = { symbol: "SYN", name: "SYN · direct", value: 100, row: listing };
  const unresolved = { ...known, symbol: null, name: "Unresolved · direct" };
  const pairs = [[unresolved, unresolved], [known, { ...known, evidence: { summary: "Listing conflict" } }]];
  for (const patch of [{ assetClass: "ETF" }, { exchangeName: "NYSE" }, { exchangeName: null }, { assetCurrency: "GBP" },
    { displayName: "Different name" }, { fieldReasons: { symbol: "Unavailable" } }]) {
    pairs.push([known, { ...known, row: { ...listing, ...patch } }]);
  }
  for (const rows of pairs) {
    assert.equal(new Set(breakdown(rows, "symbol").map(x => x.name)).size, 2);
    assert.equal(concentration(rows).count, 2);
    assert.equal(concentration(rows).index, .5);
  }
});
