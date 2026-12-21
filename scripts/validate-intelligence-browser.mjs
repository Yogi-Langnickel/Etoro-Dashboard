// Synthetic browser acceptance only. Pass the installed Playwright module and
// optionally an installed Chromium executable. No package download or live mode.
import assert from "node:assert/strict";
import { createServer as http } from "node:http";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "../src/server.mjs";
import { denyOfflineProviderFetch, loadOfflineEtoroConfig } from "../src/offline-config.mjs";
import { composePortfolioSnapshot, normalizeAggregatePortfolio, normalizeInstrumentBreakdown } from "../src/portfolio-contract.mjs";
import { syntheticAggregate, syntheticBreakdown } from "../test/portfolio-fixture.mjs";

const [, , modulePath, executablePath] = process.argv;
assert.ok(modulePath && isAbsolute(modulePath) && (!executablePath || isAbsolute(executablePath)), "Provide absolute Playwright and optional Chromium paths.");
const { chromium } = await import(pathToFileURL(modulePath).href);

function syntheticPortfolio(environment, empty = false) {
  const symbols = empty ? [] : environment === "real" ? ["MSFT", "IVV", "SPY", "UNSUPPORTED"] : ["DEMOONLY", "LTC", "SYN"];
  const aggregate = syntheticAggregate(), breakdown = syntheticBreakdown(), n = symbols.length;
  const timestamp = new Date().toISOString();
  const cash = environment === "demo" ? 123456.78 : 900;
  const data = composePortfolioSnapshot(environment, normalizeAggregatePortfolio({
    ...aggregate, timestamp,
    accountTotals: { ...aggregate.accountTotals, accountCurrentPnl: 10 * n, accountBalance: cash, accountAvailableCash: cash, accountTotalValue: cash + 110 * n, accountTotalUsedMargin: 100 * n },
    instrumentAggregates: symbols.map((_, i) => ({ ...aggregate.instrumentAggregates[0], instrumentId: i + 1 })),
  }), normalizeInstrumentBreakdown({
    ...breakdown, timestamp,
    instruments: symbols.map((symbol, i) => ({
      instrumentId: i + 1, symbol, orders: [],
      positions: [{ ...breakdown.instruments[0].positions[0], positionId: i + 1, instrumentId: i + 1,
        rateTimestamp: environment === "demo" ? undefined : timestamp, leverage: symbol === "UNSUPPORTED" ? 2 : 1 }],
    })),
  }), symbols.map((symbol, i) => ({
    symbol, instrumentId: i + 1, displayName: ({ LTC: "Litecoin", MSFT: "Microsoft", IVV: "iShares Core S&P 500 ETF", SPY: "SPDR S&P 500 ETF Trust" })[symbol] ?? "Synthetic " + symbol,
    assetClass: symbol === "LTC" ? "Crypto" : ["IVV", "SPY"].includes(symbol) ? "ETF" : "Equity",
    exchangeName: symbol === "LTC" ? "Digital Currency" : symbol === "SYN" ? "NYSE" : i ? "NYSE Arca" : "Nasdaq",
  })));
  return { ok: true, mode: "read-only", data, cache: {
    state: "hit", cachedAt: timestamp, ttlMs: 300000, expiresAt: new Date(Date.parse(timestamp) + 300000).toISOString(),
  } };
}

async function listen(server) {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return "http://127.0.0.1:" + server.address().port;
}

async function exercise(browser, base, parent, embedded) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  let errors = 0, history = 0, pending, completed, failure = false, empty = false;
  const requests = [];
  let releaseFx, releaseFxFailure;
  const delayedFx = new Promise(resolve => { releaseFx = resolve; });
  const delayedFxFailure = new Promise(resolve => { releaseFxFailure = resolve; });
  let releaseFund;
  const delayedFund = new Promise(resolve => { releaseFund = resolve; });
  let archives = 0, fxReads = 0, secondary = 0, releaseCrypto, pendingClear;
  const delayedCrypto = new Promise(resolve => { releaseCrypto = resolve; });
  let releaseFilings, releaseConflict, filingRequests = 0;
  const conflict = new Promise(resolve => { releaseConflict = resolve; });
  const filings = new Promise(resolve => { releaseFilings = resolve; });
  const settled = new Promise(resolve => { completed = resolve; });
  page.on("pageerror", () => errors++);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (![base, parent].includes(url.origin) || route.request().method() !== "GET") {
      errors++;
      return route.abort();
    }
    if (url.pathname.startsWith("/api/etoro/")) requests.push(url.pathname + url.search);
    if (url.pathname === "/api/etoro/profile-status") return route.fulfill({ json: {
      ok: true, credentialStatus: { defaultEnvironment: "real", profiles: { real: { state: "ready" }, demo: { state: "ready" } } },
      profileReadiness: { real: "ready", demo: "ready" }, cachePolicy: { readOnlyTtlMs: 300000 },
    } });
    if (url.pathname === "/api/etoro/portfolio") {
      const environment = url.searchParams.get("environment");
      if (failure) return route.fulfill({ status: 503, json: { ok: false } });
      if (pending && environment === "real") {
        await pending;
        try { await route.fulfill({ json: syntheticPortfolio(environment) }); }
        finally { completed(); }
        return;
      }
      return route.fulfill({ json: syntheticPortfolio(environment, empty) });
    }
    if (url.pathname === "/api/etoro/market/chart" && url.searchParams.get("symbol") === "LTC") {
      if (url.searchParams.get("environment") !== "demo" || url.searchParams.get("period") !== "1y") errors++;
      if (pendingClear) await pendingClear;
      const points = [{ at: "2025-01-01T00:00:00.000Z", close: 10 }, { at: "2025-01-02T00:00:00.000Z", close: 11 }];
      return route.fulfill({ json: { ok: true, environment: "demo", cache: syntheticPortfolio("demo").cache,
        data: { symbol: "LTC", displayName: "Litecoin", period: "1y", resolution: "exact", interval: "OneDay",
          pointCount: points.length, points, providerUpdatedAt: points.at(-1).at, changePercent: 10 } } });
    }
    if (url.pathname === "/api/fx/reference") {
      const now = new Date().toISOString();
      return route.fulfill({ json: { ok: true, data: { source: "ECB", basis: "units-per-EUR", rateDate: now.slice(0, 10),
        receivedAt: now, freshness: "current", rates: { EUR: 1, USD: 1, AUD: 1.5 } } } });
    }
    if (url.pathname === "/api/research/filing-history" || url.pathname === "/api/research/fx-history") {
      if (url.search) errors++;
      if (url.pathname.endsWith("fx-history")) {
        if ([2, 5].includes(++fxReads)) {
          await delayedFx;
          return route.fulfill({ json: { ok: true, data: {
            source: "ECB", basis: "units-per-EUR", receivedAt: new Date().toISOString(), expected: "2025-12-24",
            rows: ["2025-12-24", "2024-12-27", "2021-12-24", "2020-12-24"].map((date, i) => ({ date, rates: { USD: 1, AUD: 1.6 - i * .1 } }))
          } } });
        }
        if (fxReads === 3) await delayedFxFailure;
        if (fxReads === 4) await delayedFund;
      } else if (++archives === 2) {
        return route.fulfill({ json: { ok: true, data: {
          source: "ZanderL1337", revision: "52ffbbfad9272e6c35fd0e93053b8854033a2384",
          receivedAt: new Date().toISOString(), rows: [{ symbol: "SYN", name: "Synthetic SYN", cik: 1,
            history: Array.from({ length: 10 }, (_, i) => ({
              start: (2016 + i) + "-01-01", end: (2016 + i) + "-12-31", filed: (2017 + i) + "-02-01",
              accession: "0000000123-" + (17 + i) + "-000001", form: "10-K", taxonomy: "us-gaap",
              currency: "USD", amounts: { net: (i - 5) * 1000000 }
            })) }, { symbol: "DEMOONLY", name: "Synthetic DEMOONLY", cik: 2, history: [{
              start: "2025-01-01", end: "2025-12-31", filed: "2026-03-02",
              accession: "0000000002-26-000003", form: "20-F", taxonomy: "ifrs-full",
              currency: "EUR", amounts: { net: 1200000 }
            }] }]
        } } });
      }
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    if (url.pathname === "/api/research/public-universe") {
      if (url.search) errors++;
      if (++secondary === 1) {
        await filings;
        return route.fulfill({ status: 503, json: { ok: false } });
      }
      return route.fulfill({ json: { ok: true, data: {
        source: "JANalytics", receivedAt: new Date().toISOString(),
        foreign: [{ symbol: "DEMOONLY", name: "Synthetic DEMOONLY", cik: 2, exchange: "Nasdaq",
          profileDate: "2026-03-02", form: "20-F" }], rows: [{
          symbol: "SYN", exchange: "NYSE", name: "Synthetic SYN", cik: 1, profileDate: "2026-01-31", omitRevenue: false, facts: { revenue: { value: 10000, end: "2025-12-31" } }
        }]
      } } });
    }
    if (url.pathname === "/api/research/annual-facts") {
      if (url.search) errors++;
      if (++filingRequests === 1) {
        await filings;
        return route.fulfill({ status: 429, json: { ok: false } });
      }
      // Simulate a new, incompatible listing while a stress assumption is being edited.
      await conflict;
      const year = new Date().getUTCFullYear() - 1;
      return route.fulfill({ json: { ok: true, data: {
        source: "SEC XBRL frames", receivedAt: new Date().toISOString(), year, missing: 0, rows: [{
          symbol: "IVV", name: "Synthetic conflict", exchange: "NYSE", cik: 123, earlier: null,
          latest: { start: year + "-01-01", end: year + "-12-31", accession: "0000000123-25-000001", amounts: { net: 20 } },
        }],
      } } });
    }
    if (url.pathname === "/api/research/crypto-history") {
      if (url.search) errors++;
      if (pendingClear) await pendingClear;
      if (++history === 3) {
        await delayedCrypto;
        const dates = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
        const symbols = ["BTC", "ETH", "LTC", "XRP", "DOGE", "ADA", "SOL", "BCH", "DOT", "LINK", "AVAX", "XLM"];
        const assets = Object.fromEntries(symbols.map((key, n) => [key, dates.map((date, i) => ({
          date, price: 100 + i + n * (i % 2), supply: null, cap: null, transactions: null, active: null
        }))]));
        return route.fulfill({ json: { ok: true, data: {
          start: dates[0], end: dates.at(-1), receivedAt: new Date().toISOString(), failed: 0, limited: false, assets
        } } });
      }
      return route.fulfill({ status: 429, json: { ok: false, error: { code: "HISTORY_RATE_LIMITED" } } });
    }
    return route.continue();
  });
  await page.goto(embedded ? parent : base);
  const view = embedded ? page.frameLocator("iframe") : page;
  const section = view.locator("#portfolio-intelligence");
  const content = view.locator("#intelligence-content");
  const open = key => section.locator('[data-pi-page="' + key + '"]').click();
  const environment = view.getByRole("combobox", { name: "Workspace environment" });
  await content.getByRole("button", { name: /Research DEMOONLY/ }).waitFor();
  assert.deepEqual(requests, ["/api/etoro/profile-status?environment=demo", "/api/etoro/portfolio?environment=demo"]);
  assert.equal(await environment.inputValue(), "demo");
  await view.locator("#intelligence-source").filter({ hasText: /AUD from USD/ }).waitFor({ state: "attached" });
  assert.equal(await view.locator("#portfolio-display-currency").inputValue(), "AUD");
  for (const width of [286, 320, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const lines = await view.locator("#mock-equity").evaluate(el => {
      const text = el.firstChild, match = text.data.match(/[0-9][0-9,.]+/);
      const range = el.ownerDocument.createRange();
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
    });
    assert.equal(lines, 1, "Equity amount splits mid-number at " + width);
  }
  await open("simulator");
  assert.equal(await content.locator(".pi-sim-card").count(), 0, "A missing quote time requires a deliberate price assumption");
  const guide = content.locator(".pi-sim-guide");
  const priceA = content.getByLabel("Scenario A · Purchase price · USD");
  const priceB = content.getByLabel("Scenario B · Purchase price · USD");
  await guide.getByRole("button", { name: "Enter price for A" }).click();
  assert.ok(await priceA.evaluate(el => el.ownerDocument.activeElement === el));
  await content.getByRole("button", { name: /Use observed price/ }).click();
  assert.match(await content.locator(".pi-sim-headline").innerText(), /Extra units/);
  assert.equal(await guide.isVisible(), false);
  await priceA.fill("");
  assert.match(await content.innerText(), /A · enter a positive USD purchase price/i);
  assert.equal(await content.locator(".pi-sim-card").count(), 1);
  assert.match(await content.locator(".pi-sim-card").innerText(), /\bB\b/);
  await priceB.fill("");
  assert.equal(await guide.isVisible(), true);
  assert.equal(await content.locator(".pi-sim-card").count(), 0);
  failure = true;
  await view.locator("#refresh-etoro").click();
  await view.locator("#intelligence-source[data-state=stale]").waitFor();
  failure = false;
  await environment.selectOption("real");
  await content.getByRole("button", { name: /Research MSFT/ }).waitFor();
  await view.locator("#intelligence-source").filter({ hasText: /AUD from USD/ }).waitFor({ state: "attached" });
  assert.match(await content.innerText(), /3\/4 rows/);
  await content.getByRole("searchbox").fill("IVV");
  assert.equal(await content.locator("tbody tr").count(), 1);
  await content.getByRole("searchbox").fill("");
  await content.getByRole("button", { name: "Refresh US filings" }).click();
  await content.getByRole("button", { name: /Research MSFT/ }).click();
  const definitions = content.locator("summary").filter({ hasText: "Metric definitions and gaps" }).first();
  await definitions.press("Enter");
  const cik = content.getByLabel(/Verified issuer CIK/);
  await content.locator("summary").filter({ hasText: "Attach public US company facts locally" }).click();
  await cik.fill("123");
  releaseFilings();
  await content.getByText(/SEC access limited.*JANalytics unavailable/).waitFor();
  assert.ok(await definitions.evaluate(el => el.parentElement.open));
  assert.equal(await cik.inputValue(), "123");
  assert.ok(await cik.evaluate(el => el.ownerDocument.activeElement === el));
  assert.equal(await content.getByRole("button", { name: "Refresh US filings" }).isEnabled(), true);
  assert.match(await content.innerText(), /Historical valuation/);
  await content.getByRole("button", { name: "Refresh US filings" }).click();
  await open("risk");
  assert.match(await content.innerText(), /IVV \+ SPY|SPY \+ IVV/);
  await content.getByRole("button", { name: "Set all declines to 50%" }).click();
  assert.match(await content.innerText(), /Illustrative loss AUD\s+247\.50/);
  assert.equal(await view.locator("#intelligence-holding").isVisible(), false);
  const decline = content.getByLabel("Equity decline %", { exact: true });
  await decline.focus();
  releaseConflict();
  await content.getByText(/Two confirmed funds/).waitFor();
  assert.equal(await decline.inputValue(), "50");
  assert.ok(await decline.evaluate(el => el.ownerDocument.activeElement === el));
  await open("overview");
  assert.match(await content.innerText(), /Listing conflict/);
  const row = content.getByRole("button", { name: /Inspect MSFT/ });
  await row.press("Enter");
  await view.locator("#portfolio-inspector").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await row.evaluate(el => el.ownerDocument.activeElement === el));
  // A queued native close event from a previous opening must not dismiss
  // a newly opened inspector. Reopen it in the same task to force the race.
  await row.evaluate(async el => {
    el.click();
    el.ownerDocument.getElementById("portfolio-inspector-close").click();
    el.click();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await view.locator("#portfolio-inspector").isVisible(), true, "Stale close dismissed reopened inspector");
  await view.locator("#intelligence-simulator-open").press("Enter");
  assert.equal(await view.locator("#portfolio-inspector").isVisible(), false);
  await content.getByLabel("Scenario A · New funding").fill("300");
  await content.getByLabel("Scenario A · Purchase before fee").fill("165");
  assert.match(await content.innerText(), /AUD\s+2,310\.00/);
  await content.getByRole("button", { name: "Copy A to B" }).click();
  assert.equal(await content.getByLabel("Scenario B · Purchase before fee").inputValue(), "165");
  await content.getByLabel("Inspect projection year").press("Home");
  assert.match(await content.innerText(), /Year 0/);

  await open("compare");
  const picker = content.getByLabel("Add a holding or public instrument");
  const evidence = content.getByRole("table", { name: "Evidence and scope" });
  const metric = content.getByRole("combobox", { name: "Trend", exact: true });
  await evidence.waitFor();
  assert.equal(await evidence.locator("thead th").count(), 3);
  await picker.selectOption("1");
  assert.match(await evidence.innerText(), /Listing conflict/);
  for (const symbol of ["NVDA", "ORCL"]) {
    const value = await picker.locator("option").filter({ hasText: symbol + " · public" }).evaluate(e => e.value);
    await picker.selectOption(value);
  }
  assert.ok(await picker.isDisabled());
  assert.equal(await evidence.locator("thead th").count(), 6);
  await metric.selectOption("free");
  await content.locator(".pi-trends details summary").first().press("Enter");
  assert.match(await content.locator(".pi-trends").innerText(), /-23,686/);
  await content.getByRole("button", { name: /Remove ORCL/ }).press("Enter");
  assert.ok(await picker.isEnabled());
  await picker.selectOption({ label: "ORCL · public · Oracle" });
  assert.equal(archives + fxReads, 0);
  for (const [width, height] of [[286, 593], [320, 700], [375, 810], [768, 900], [1024, 768], [1280, 800], [1366, 768], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const key of ["simulator", "research", "compare", "risk", "overview", "coverage", "history"]) {
      await open(key);
      assert.doesNotMatch(await content.innerText(), /could not (load|be displayed)/);
      if (key === "overview") {
        if (width <= 375) {
          const offsets = await section.locator("[data-pi-page]").evaluateAll(buttons => buttons.map(button => button.offsetTop));
          assert.deepEqual(offsets.map(offset => offset === offsets[0]), [true, true, true, true, false, false, false]);
          assert.equal(offsets[4], offsets[5]);
          assert.equal(offsets[4], offsets[6]);
          const toggle = content.locator(".pi-filter-toggle");
          assert.equal(await toggle.getAttribute("aria-expanded"), "false");
          await toggle.press("Enter");
          assert.equal(await content.getByLabel("Asset class").isVisible(), true);
          await toggle.press("Enter");
        }
        await content.locator(".pi-context summary").first().click();
        await content.locator(".pi-context dd").first().waitFor();
      }
      if (key === "compare") {
        assert.equal(await evidence.locator("thead th").count(), 6);
        assert.equal(await metric.inputValue(), "free");
        assert.equal(await content.locator(".pi-trends svg").count(), 4);
        await content.locator("summary").filter({ hasText: "Business, risks and sources" }).press("Enter");
      }
      if (key === "risk") {
        assert.match(await content.innerText(), /Top 5 · covered value/);
        assert.match(await content.innerText(), /Top 10 · covered value/);
      }
      if (key === "coverage") {
        assert.equal(await view.locator("#intelligence-holding").isVisible(), false);
        assert.equal(await content.locator(".pi-caps strong").count(), 4);
        assert.match(await content.innerText(), /(?:0|unknown number) omitted from snapshot/);
        await content.locator("summary").filter({ hasText: /Coverage by market/ }).press("Enter");
        await content.getByRole("table", { name: "Latest metrics including secondary" }).waitFor();
        assert.match(await content.innerText(), /Annual revenue \+ net · excl. archive/);
        assert.match(await content.innerText(), /Raw tags · may be partial/);
      }
      const defects = await section.evaluate(el => {
        const bad = [];
        for (const cell of el.querySelectorAll("td, th, caption, select, button, input, .pi-scroll, .pi-coverage, .pi-context dl")) {
          if (!cell.getClientRects().length || cell.closest("thead")?.clientHeight === 1) continue;
          const box = cell.getBoundingClientRect();
          const selector = cell.tagName + "." + cell.className;
          if (cell.scrollWidth > cell.clientWidth + 2 && cell.tagName !== "SELECT") bad.push(selector + " content too wide");
          if (cell.closest(".pi-scroll") && box.width < 46) bad.push(selector + " squeezed");
          if (box.left < -1 || box.right > el.ownerDocument.defaultView.innerWidth + 1) bad.push(selector + " clipped");
          if (cell.matches("input:not([type=file]),select") && box.width < 65) bad.push(selector + " control too narrow");
        }
        return bad.slice(0, 5);
      });
      assert.deepEqual(defects, [], key + " unusable cells at " + width);
      assert.equal(await section.evaluate(el => el.ownerDocument.documentElement.scrollWidth - el.ownerDocument.defaultView.innerWidth),
        0, "Document overflow in " + key + " at " + width);
    }
  }
  assert.equal(history, 0);
  const crypto = content.getByRole("button", { name: /Load crypto/ });
  if (!await crypto.isVisible()) await content.locator("summary").filter({ hasText: /BTC/ }).first().click();
  await crypto.click();
  await content.getByText(/Rate limited/).waitFor();
  assert.equal(history, 1);
  await open("coverage");
  const caps = await content.locator(".pi-caps").innerText();
  await content.getByRole("combobox", { name: "Evidence" }).selectOption("Identity issue");
  assert.equal(await content.locator(".pi-audit tbody tr").count(), 1);
  assert.equal(await content.locator(".pi-caps").innerText(), caps);
  const refreshResearch = content.getByRole("button", { name: "Refresh public research" });
  await refreshResearch.press("Enter");
  await refreshResearch.waitFor();
  assert.equal(filingRequests, 3);
  assert.equal(secondary, 3);
  assert.equal(archives, 1);
  assert.equal(fxReads, 1);
  await content.getByText(/JANalytics · 1 listing\b/).waitFor();
  assert.equal(history, 2);
  assert.ok(await refreshResearch.evaluate(el => el.ownerDocument.activeElement === el));
  await content.getByRole("button", { name: /Research IVV/ }).press("Enter");
  assert.equal(await section.locator("[data-pi-page=research]").getAttribute("aria-pressed"), "true");
  await open("simulator");
  await view.locator("#intelligence-holding").selectOption({ index: 3 });
  assert.match(await content.innerText(), /leveraged/);
  assert.match(await content.innerText(), /Standalone accumulation · AUD/);
  assert.doesNotMatch(await content.innerText(), /Revised quantity|Revised equity/);
  await content.getByLabel("Scenario A · Purchase before fee").fill("267");
  assert.match(await content.innerText(), /AUD\s+267\.00/);

  // Hold a real-profile refresh until Demo renders, then release the late response.
  let release;
  pending = new Promise(resolve => { release = resolve; });
  const refresh = page.waitForRequest(r => r.url().includes("/api/etoro/portfolio?environment=real"));
  await view.locator("#refresh-etoro").click();
  await refresh;
  try {
    await environment.selectOption("demo");
    await content.getByRole("button", { name: /Research DEMOONLY/ }).waitFor();
  } finally { release(); }
  const timeout = AbortSignal.timeout(8000);
  await Promise.race([settled, new Promise((_, reject) => timeout.addEventListener("abort", () => reject(timeout.reason)))]);
  await section.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.doesNotMatch(await section.textContent(), /Microsoft|iShares Core S&P 500 ETF|SPDR S&P 500 ETF Trust|Synthetic UNSUPPORTED/);
  await open("simulator");
  assert.equal(await content.getByLabel("Scenario A · Purchase before fee").inputValue(), "1000");
  await open("coverage");
  await content.locator(".pi-audit").getByText(/JANalytics · 2025-12-31/).waitFor();
  const archive = content.getByRole("button", { name: "Refresh annual archive" });
  await archive.press("Enter");
  await content.locator(".pi-audit").getByText(/10 FY · archive tags/).waitFor();
  assert.match(await content.locator(".pi-audit").innerText(), /1 metric\b/);
  assert.match(await content.locator(".pi-caps").innerText(), /2 rows/);
  await content.getByRole("combobox", { name: "Evidence" }).selectOption("Archive only");
  assert.match(await content.locator(".pi-audit").innerText(), /Archive tags · 2025-12-31 · issuer only/);
  await open("overview");
  await content.getByRole("combobox", { name: "Coverage" }).selectOption("Archive only");
  assert.equal(await content.locator(".pi-holdings tr").count(), 1);
  assert.match(await content.locator(".pi-holdings").innerText(), /issuer only/);
  await open("coverage");
  await content.getByRole("button", { name: /priority gap/ }).press("Enter");
  await content.getByRole("combobox", { name: "Evidence" }).selectOption("10+ FY tags");
  assert.equal(await content.locator(".pi-audit tbody tr").count(), 1);
  await open("compare");
  await picker.selectOption("2");
  await metric.selectOption("archiveNet");
  assert.match(await content.innerText(), /Different archive currencies or accounting conventions/);
  await content.getByRole("button", { name: /Remove DEMOONLY/ }).press("Enter");
  await content.locator(".pi-trends details summary").press("Enter");
  assert.equal(await content.locator(".pi-trends rect").count(), 10);
  assert.match(await content.locator(".pi-trends").innerText(), /2016-12-31 · -5/);
  await open("coverage");
  await archive.press("Enter");
  await content.locator(".pi-audit").getByText(/archive tags · retained/).waitFor();
  assert.equal(archives, 3, "Comparison controls never dispatch requests");
  // The public and archive libraries must retain independent selections,
  // while an in-flight historical FX request updates their visible evidence.
  const loadFx = content.getByRole("button", { name: "Load historical FX" });
  await loadFx.press("Enter");
  await open("research");
  const reports = content.locator(".research-library");
  const catalog = content.locator(".research-library-archive");
  await reports.locator(":scope > summary").press("Enter");
  await reports.locator("select").selectOption({ label: "AMD · Advanced Micro Devices" });
  await reports.locator("summary").filter({ hasText: /years · issuer total return/ }).press("Enter");
  await reports.getByText(/Loading historical ECB/).waitFor();
  await catalog.locator(":scope > summary").press("Enter");
  const query = catalog.getByRole("searchbox");
  await query.fill("SYN");
  await catalog.locator("select").selectOption({ index: 1 });
  await query.focus();
  await query.evaluate(el => el.setSelectionRange(1, 2));
  releaseFx();
  await reports.locator("summary").filter({ hasText: /Full span 2020-12-26 to 2025-12-27 · Issuer return in AUD/ }).waitFor();
  assert.equal(await query.inputValue(), "SYN");
  assert.equal(await catalog.locator("select").inputValue(), "SYN · Synthetic SYN · 10 FY");
  assert.ok(await query.evaluate(el => el.ownerDocument.activeElement === el && el.selectionStart === 1 && el.selectionEnd === 2));
  assert.equal(await reports.locator("select").inputValue(), "AMD · Advanced Micro Devices");
  await page.setViewportSize({ width: 820, height: 702 });
  const years = catalog.getByRole("region", { name: /USD millions · reported tags/ });
  await years.focus();
  assert.equal(await years.locator("thead th").nth(1).innerText(), "2025-12-31");
  assert.ok(await years.evaluate(el => el.tabIndex === 0 && el.scrollWidth > el.clientWidth));
  await years.press("ArrowRight");
  await years.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await years.evaluate(el => el.scrollLeft > 0));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open("coverage");
  await loadFx.press("Enter");
  await open("compare");
  await picker.selectOption({ label: "AMD · public · Advanced Micro Devices" });
  await metric.focus();
  releaseFxFailure();
  await content.getByText(/Stale ECB evidence retained/).waitFor();
  assert.ok(await metric.evaluate(el => el.ownerDocument.activeElement === el));
  assert.match(await content.getByRole("table", { name: /Issuer total return/ }).innerText(), /2020-12-24/);
  await open("coverage");
  assert.equal(fxReads, 3);
  // Keep a newer broker observation focused while the Coverage request finishes.
  await crypto.click();
  await content.getByRole("button", { name: /History SYN/ }).click();
  await view.locator("#intelligence-holding").selectOption({ index: 1 });
  await content.getByRole("button", { name: "1 year", exact: true }).press("Enter");
  const broker = content.getByRole("slider", { name: /LTC · eToro close/ });
  await broker.press("Home");
  releaseCrypto();
  await content.getByRole("button", { name: "Confirm native Litecoin · LTC" }).waitFor();
  assert.equal(await broker.inputValue(), "0");
  assert.ok(await broker.evaluate(el => el.ownerDocument.activeElement === el));
  assert.match(await content.innerText(), /2 daily candles/);
  await open("coverage");
  await content.getByRole("button", { name: /Review 1 token/ }).press("Enter");
  assert.equal(await content.locator(".pi-audit tbody tr").count(), 1);
  await content.getByRole("button", { name: /History LTC/ }).press("Enter");
  await content.getByRole("button", { name: "Confirm native Litecoin · LTC" }).press("Enter");
  await content.getByRole("button", { name: "Rolling 60" }).press("Enter");
  const slider = content.getByRole("slider", { name: /rolling 60 intervals/ });
  await slider.press("Home");
  assert.match(await slider.getAttribute("aria-valuetext"), /2025-01-01 · —/);
  const heatmap = content.getByRole("table", { name: "Correlation heatmap" });
  assert.equal(await heatmap.locator("tbody tr").count(), 12);
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await section.evaluate(el => el.ownerDocument.documentElement.scrollWidth - el.ownerDocument.defaultView.innerWidth), 0);
    assert.equal(await heatmap.evaluate(el => getComputedStyle(el).display), "table");
    if (width === 1440) assert.ok(await heatmap.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth));
    assert.equal(await heatmap.locator("td").evaluateAll(cells => cells.filter(cell => cell.clientWidth < 48 ||
      cell.scrollWidth > cell.clientWidth + 2).length), 0);
  }
  await open("coverage");
  await content.getByRole("combobox", { name: "Evidence" }).selectOption("All holdings");
  await content.getByText(/Coin Metrics · 2025-03-31/).waitFor();
  await content.getByRole("button", { name: "Load crypto history" }).click();
  await content.getByText(/Prior prices retained/).waitFor();
  assert.doesNotMatch(await content.innerText(), /Coin Metrics · 2025-03-31/);
  // Clear invalidates both histories. Nothing pending may leave stale status
  // behind, repopulate the chart or hide the next deliberate read.
  await content.getByRole("button", { name: /History LTC/ }).click();
  const year = content.getByRole("button", { name: "1 year", exact: true });
  const clear = content.getByRole("button", { name: "Clear histories" });
  async function clearPending(startBroker) {
    let release;
    pendingClear = new Promise(resolve => { release = resolve; });
    const chartResponse = startBroker && page.waitForResponse(r => r.url().includes("/api/etoro/market/chart"));
    if (startBroker) {
      await year.click();
      await content.getByText(/Loading LTC/).waitFor();
    }
    const request = page.waitForRequest(r => r.url().includes("/api/research/crypto-history"));
    await crypto.click();
    await request;
    await clear.click();
    release();
    pendingClear = null;
    if (chartResponse) await chartResponse;
    await section.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.doesNotMatch(await content.innerText(), /Loading LTC|Loading public history|Prior prices retained|daily candles|Rate limited/);
    assert.equal(await clear.count(), 0);
    assert.equal(await broker.count(), 0);
    assert.equal(await crypto.getAttribute("aria-disabled"), "false");
  }
  await clearPending(true);
  await year.click();
  await broker.waitFor();
  await crypto.click();
  await content.getByText(/Rate limited/).waitFor();
  assert.equal(await broker.count(), 1, "ordinary public failure must preserve the chart");
  await clearPending(false);
  await content.getByText(/Choose a window to request/).waitFor();
  // Use the dashboard's real refresh path so its periodic freshness check
  // sees the same empty snapshot throughout this no-holdings exercise.
  empty = true;
  await view.locator("#refresh-etoro").click();
  await content.getByText(/No holdings returned for this profile/).waitFor();
  await open("compare");
  assert.equal(await evidence.locator("thead th").count(), 3, "New snapshot clears selected companies");
  assert.equal(await picker.locator("optgroup").count(), 1, "Public library only");
  for (const symbol of ["MSFT", "AAPL"]) await content.getByRole("button", { name: new RegExp("Remove " + symbol) }).click();
  for (const symbol of ["JPM", "MA"]) {
    await picker.selectOption(await picker.locator("option").filter({ hasText: symbol + " · public" }).evaluate(el => el.value));
  }
  await metric.selectOption("commonUSD");
  const commonStart = content.getByLabel("Common start");
  await commonStart.selectOption("2024-12-31");
  assert.equal(await content.locator(".pi-trends rect").count(), 4);
  await content.locator(".pi-trends summary").first().press("Enter");
  assert.match(await content.locator(".pi-trends").innerText(), /2024-12-31 · 100 · S&P 500 100/);
  await metric.selectOption("commonAUD");
  assert.match(await content.innerText(), /Missing FX dates affect 1 interval from the base/);
  assert.equal(await content.locator(".pi-trends rect").count(), 0);
  await metric.selectOption("performance");
  assert.equal(await content.locator(".pi-trends rect").count(), 12);
  await picker.selectOption(await picker.locator("option").filter({ hasText: "WES.ASX · issuer" }).evaluate(el => el.value));
  await content.locator("summary").filter({ hasText: /WES.ASX · issuer/ }).press("Enter");
  assert.match(await content.innerText(), /Issuer only · Australian reporting · AUD millions/);
  await open("history");
  await loadFx.press("Enter");
  await open("research");
  await reports.locator(":scope > summary").press("Enter");
  await reports.locator("select").first().selectOption({ label: "VGT · Vanguard Information Technology ETF" });
  await reports.locator("summary").filter({ hasText: /Fund returns/ }).press("Enter");
  await reports.locator("summary").filter({ hasText: /Fund growth/ }).press("Enter");
  const basis = reports.getByLabel("Fund return period and basis");
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok((await basis.boundingBox()).height >= 40);
  await basis.selectOption("market-10");
  await basis.focus();
  releaseFund();
  await reports.getByText(/Historical FX unavailable/).first().waitFor();
  assert.equal(await basis.inputValue(), "market-10");
  assert.ok(await basis.evaluate(el => el.ownerDocument.activeElement === el));
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.match(await reports.innerText(), /2016-09-30 to 2026-09-30/);
  assert.match(await reports.innerText(), /eight-for-one split/);
  await open("history");
  await content.getByText("Public instrument histories").waitFor();
  await loadFx.press("Enter");
  await content.getByText(/ECB · 4 dates through/).waitFor();
  // Give History a matched synthetic row and revoke its identity on the
  // next evidence update, after FX refresh has preserved the user's dates.
  assert.deepEqual(await section.evaluate(async el => {
    const { PortfolioHistory } = el.ownerDocument.defaultView;
    const root = el.ownerDocument.createElement("div");
    el.append(root);
    const row = { symbol: "AMD", exchangeName: "Nasdaq", assetClass: "Equity", assetCurrency: "USD" };
    let refresh;
    refresh = PortfolioHistory.render(root, { row, refresh: reason => refresh(reason) });
    const [start, end] = root.querySelectorAll("select");
    start.value = "1";
    end.value = "4";
    end.dispatchEvent(new Event("change"));
    end.focus();
    const output = end.closest(".pi-controls").nextElementSibling;
    const states = [];
    await new Promise(resolve => {
      const trigger = PortfolioHistory.fxControl(root, { refresh: reason => {
        refresh(reason);
        states.push(output.innerText);
        if (states.length === 2) resolve();
      } });
      trigger.run.click();
    });
    const stable = el.ownerDocument.activeElement === end && states.every(text =>
      text.includes("2021-12-25 to 2024-12-28") && text.includes("AUD 10,000")) &&
      states[0].includes("Loading historical ECB") && states[1].includes("Stale ECB evidence retained");
    row.fieldReasons = { symbol: "Conflict" };
    refresh("filings");
    const revoked = !root.contains(end) && !root.innerText.includes("Issuer total return");
    root.remove();
    return [stable, revoked];
  }), [true, true]);
  // Exercise a complete one-second freshness interval with the panel open.
  await section.evaluate(() => new Promise(resolve => setTimeout(resolve, 1100)));
  assert.ok(await content.getByText("Public instrument histories").isVisible());
  await clearPending(false);
  assert.equal(await year.count(), 0);
  assert.equal(await section.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.equal(errors, 0, "Unexpected page error, external request, query or mutation");
  await page.close();
}

const browser = await chromium.launch({ executablePath });
let base;
const shell = http((_, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end('<body style="margin:0"><iframe title="eToro Dashboard" sandbox="allow-scripts allow-same-origin allow-forms" referrerpolicy="no-referrer" style="width:100%;height:100vh;border:0" src="' + base + '/"></iframe>');
});
const parent = await listen(shell);
const dashboard = createServer({
  yogiOsOrigin: parent, loadConfig: loadOfflineEtoroConfig, fetchEndpoint: denyOfflineProviderFetch,
  fetchFxReference: denyOfflineProviderFetch, fetchCryptoHistory: denyOfflineProviderFetch,
});
try {
  base = await listen(dashboard);
  for (const embedded of [false, true]) await exercise(browser, base, parent, embedded);
  console.log("Portfolio Intelligence synthetic browser checks passed (standalone and sandboxed iframe).");
} finally {
  await browser.close();
  dashboard.close();
  shell.close();
}
