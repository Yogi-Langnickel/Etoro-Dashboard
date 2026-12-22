// Offline browser exercise. All prices and responses are synthetic.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { isAbsolute } from "node:path";
import { createServer } from "../src/server.mjs";
import { sessions } from "../src/market-calendar.mjs";
import { denyOfflineProviderFetch, loadOfflineEtoroConfig } from "../src/offline-config.mjs";

const [, , modulePath, executablePath] = process.argv;
assert.ok(isAbsolute(modulePath) && (!executablePath || isAbsolute(executablePath)));
const { chromium } = await import(pathToFileURL(modulePath).href);
const dashboard = createServer({ loadConfig: loadOfflineEtoroConfig, fetchEndpoint: denyOfflineProviderFetch,
  fetchFxReference: denyOfflineProviderFetch, fetchCryptoHistory: denyOfflineProviderFetch });
const browser = await chromium.launch({ executablePath });
try {
  await new Promise((resolve, reject) => dashboard.once("error", reject).listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + dashboard.address().port;
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let errors = 0, calls = 0, resume, receiptCalls = 0;
  page.on("pageerror", () => errors++);
  await page.clock.setFixedTime(new Date("2026-12-22T00:00:00.000Z"));
  const rows = sessions.map((date, i) => {
    const close = (10 + i % 3) * (date < "2022-06-06" ? 20 : 1);
    return { date, close, adjusted: 10 + i % 3, splitClose: close / (date < "2022-06-06" ? 20 : 1) };
  });
  const series = [{ symbol: "AMZN", rows, currency: "USD", receivedAt: "2026-12-20T12:00:00.000Z",
    revision: false, splits: [{ date: "2022-06-06", ratio: 20 }], dividends: [], identity: {
      Code: "AMZN", Name: "Amazon.com Inc", Type: "Common Stock", CIK: "0001018724", IPODate: "1997-05-15",
      Exchange: "NASDAQ", CurrencyCode: "USD", PrimaryTicker: "AMZN.US", IsDelisted: false, UpdatedAt: "2026-12-18"
    } }];
  const splits = [{ date: "2020-08-31", ratio: 5 }, { date: "2022-08-25", ratio: 3 }];
  series.push({ ...series[0], symbol: "TSLA", splits, rows: sessions.map((date, i) => {
    const factor = date < splits[0].date ? 15 : date < splits[1].date ? 3 : 1;
    const splitClose = 100 - (i % 3);
    return { date, close: splitClose * factor, adjusted: splitClose, splitClose };
  }), identity: { ...series[0].identity, Code: "TSLA", Name: "Tesla Inc", CIK: "0001318605",
    IPODate: "2010-06-29", PrimaryTicker: "TSLA.US" } });
  const payload = { ok: true, data: { series, calls: 8, bytes: 700000, status: "partial",
    issues: [{ symbol: "MCD", reason: "Rate limited" }], retryAt: null } };
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { errors++; return route.abort(); }
    if (url.pathname === "/api/research/eodhd-evidence") {
      receiptCalls++;
      assert.equal(request.method(), "POST");
      assert.equal(request.headers()["x-market-request"], "1");
      assert.equal(request.headers().origin, origin);
      assert.equal(request.postData(), null);
      assert.equal(url.search, "");
      const data = { status: "partial", from: "2026-12-09", to: "2026-12-22", latestAt: "2026-12-21T12:00:00.000Z",
        listings: 10, identities: 7, prices: 4, bars: 11, splits: 5, splitEvents: 0, dividends: 0,
        dividendEvents: 0, rejected: 1, conflicts: 2 };
      if (receiptCalls === 2) data.prices = 8;
      if (receiptCalls === 3) Object.assign(data, { status: "unavailable", latestAt: null, identities: 0,
        prices: 0, bars: 0, splits: 0 });
      return route.fulfill({ json: { ok: true, data } });
    }
    if (!url.pathname.startsWith("/api/research/market-history")) return route.continue();
    calls++;
    assert.equal(request.postData(), null);
    assert.equal(request.headers()["x-market-request"], "1");
    if (calls === 7) return route.fulfill({ status: 503, json: { ok: false } });
    if (calls === 4) return route.fulfill({ json: { ok: true, data: { series: [], bytes: 0, calls: 1, status: "unavailable",
      issues: [{ symbol: "AMZN", reason: "Evidence conflict. Recheck all six" }], retryAt: null } } });
    if (calls === 2 || calls === 3) await new Promise(resolve => { resume = resolve; });
    await route.fulfill({ json: payload });
  });
  await page.goto(origin);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const root = document.createElement("section");
    root.className = "pi";
    document.body.replaceChildren(root);
    PortfolioMarket.detach();
    const row = { symbol: "AMZN", displayName: "Amazon", assetClass: "Equity", assetCurrency: "USD", exchangeName: "Nasdaq" };
    PortfolioMarket.mount(root, "history", null, row);
  });
  const panel = page.locator(".pi-market");
  await panel.locator("summary").first().press("Enter");
  await panel.getByText("Archive controls").press("Enter");
  const acquire = panel.getByRole("button", { name: "Download missing" });
  await acquire.press("Enter");
  await panel.getByText(/Missing historical FX/).waitFor();
  assert.ok(await acquire.evaluate(e => document.activeElement === e));
  assert.match(await panel.innerText(), /Selected holding matches AMZN/);
  await panel.getByLabel("Currency").selectOption("USD");
  await panel.getByRole("combobox", { name: "Benchmark" }).selectOption("TSLA");
  await panel.getByLabel("Period").selectOption("10 years");
  assert.equal(await panel.getByLabel("From", { exact: true }).inputValue(), "2016-12-16");
  await panel.getByLabel("Investment").fill("20000");
  await panel.getByRole("combobox", { name: "Chart" }).selectOption("Drawdown");
  await panel.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await panel.locator("output").filter({ hasText: "2016-12-16" }).waitFor();
  assert.match(await panel.locator("output").innerText(), /2016-12-16/);
  await panel.getByText(/Drawdowns, recovery and benchmark/).press("Enter");
  await panel.getByText("Daily return correlations").press("Enter");
  const colors = await panel.getByRole("table", { name: "Daily correlations" }).locator("td span")
    .evaluateAll(cells => cells.map(cell => getComputedStyle(cell).backgroundColor));
  assert.equal(colors.length, 4);
  assert.equal(new Set(colors).size, 2);
  assert.ok(colors.every(c => c !== "rgba(0, 0, 0, 0)"));
  await panel.getByText(/daily observations and corporate actions/).press("Enter");
  await panel.getByRole("table", { name: /daily prices/ }).waitFor();
  const next = panel.getByRole("button", { name: "Next" });
  await next.press("Enter");
  await page.evaluate(() => PortfolioMarket.refresh());
  assert.ok(await next.evaluate(e => e === document.activeElement));
  await panel.getByText(/51–100 of/).waitFor();
  await panel.getByRole("slider").focus();
  await page.evaluate(() => PortfolioMarket.refresh());
  assert.ok(await panel.getByRole("slider").evaluate(e => e === document.activeElement));
  assert.match(await panel.locator("output").innerText(), /2016-12-16 · %/);
  assert.ok(await panel.getByRole("table", { name: "Daily correlations" }).isVisible());
  await panel.getByRole("combobox", { name: "Chart" }).selectOption("Raw USD");
  assert.match(await panel.locator("output").innerText(), /2016-12-16 · USD/);
  await panel.getByText(/Unadjusted USD closes can jump/).waitFor();
  for (const width of [1440, 1366, 1280, 1024, 768, 375, 320, 286]) {
    await page.setViewportSize({ width, height: 800 });
    const defects = await panel.evaluate(node => [...node.querySelectorAll("input, button, td, th, svg")].filter(el =>
      el.getClientRects().length && el.closest("thead")?.clientHeight !== 1 &&
      (el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2)).map(el => el.tagName));
    assert.deepEqual(defects, [], "Cell or control overflow at " + width);
  }
  assert.equal(calls, 1);
  const completed = page.waitForRequest(r => r.url().endsWith("/refresh"));
  await panel.getByRole("button", { name: "Recheck all six" }).press("Enter");
  await completed;
  await panel.getByRole("slider").press("ArrowRight");
  const observation = await panel.locator("output").innerText();
  resume();
  await panel.locator("progress").waitFor({ state: "hidden" });
  assert.ok(await panel.getByRole("slider").evaluate(e => e === document.activeElement));
  assert.equal(await panel.locator("output").innerText(), observation);
  assert.ok(await panel.getByRole("table", { name: "Daily correlations" }).isVisible());
  const dispatched = page.waitForRequest(r => r.url().endsWith("/refresh"));
  await panel.getByRole("button", { name: "Recheck all six" }).press("Enter");
  await dispatched;
  await panel.getByRole("button", { name: "Clear market view" }).press("Enter");
  resume();
  await page.waitForTimeout(100);
  assert.equal(await panel.locator("svg").count(), 0);
  assert.equal(calls, 3);
  await acquire.press("Enter");
  await panel.getByText(/Evidence conflict/).waitFor();
  assert.equal(await panel.locator("svg").count(), 0);
  assert.doesNotMatch(await panel.innerText(), /Selected holding matches AMZN/);
  assert.match(await panel.innerText(), /1 request\b/);
  // Drive snapshots explicitly below. The app's periodic freshness tick
  // would otherwise replace the synthetic portfolio with the offline one.
  await page.addInitScript(() => { window.setInterval = () => 0; });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const row = { symbol: "AMZN", displayName: "Amazon", assetClass: "Equity", assetCurrency: "USD", exchangeName: "Nasdaq",
      positions: [], orders: [], completeness: "partial" };
    PortfolioIntelligence.sync({ view: { environment: "demo", accountCurrency: "USD", currency: "USD", instruments: [row],
      cache: { expiresAt: "2026-12-22T01:00:00.000Z" }, omittedRowCount: 0 }, preferred: "USD", fx: null, state: "current" });
    PortfolioIntelligence.open("coverage");
  });
  const list = page.locator(".pi-audit tbody");
  const evidence = page.locator(".pi-audit-controls").getByLabel("Evidence");
  const check = panel.getByRole("button", { name: "Check local archive" });
  const receipts = page.getByRole("region", { name: "EODHD receipt coverage" });
  const read = receipts.getByRole("button", { name: "Check local receipts" });
  assert.equal(receiptCalls, 0);
  await read.press("Enter");
  await receipts.getByText(/latest usable receipt 2026-12-21 12:00 UTC/).waitFor();
  assert.match(await receipts.innerText(), /7 \/ 10/);
  assert.match(await receipts.innerText(), /Splits — empty responses · Dividends — unverified/);
  assert.match(await receipts.innerText(), /receipt dates checked 2026-12-09 to 2026-12-22 \(14 UTC days\)/);
  assert.match(await receipts.innerText(), /180 days from its session.*distinct event once/);
  assert.equal(await receipts.evaluate(el => el.scrollWidth > el.clientWidth + 2), false);
  assert.ok(await read.evaluate(e => document.activeElement === e));
  await read.press("Enter");
  await receipts.getByText(/Local receipts unavailable or invalid/).waitFor();
  assert.doesNotMatch(await receipts.innerText(), /7 \/ 10/);
  await read.press("Enter");
  await receipts.getByText(/No verified listings/).waitFor();
  assert.doesNotMatch(await receipts.innerText(), /daily observations|empty responses/);
  assert.doesNotMatch(await list.innerText(), /EODHD/);
  assert.equal(calls, 4);
  for (const clear of [true, false]) {
    await check.press("Enter");
    await list.getByText(/EODHD/).waitFor();
    await page.evaluate(() => {
      PortfolioIntelligence.open("overview");
      PortfolioIntelligence.open("coverage");
    });
    assert.match(await list.innerText(), /EODHD/);
    await evidence.selectOption({ label: "No risk history" });
    assert.equal(await list.locator("tr").count(), 0);
    if (clear) await panel.getByRole("button", { name: "Clear market view" }).press("Enter");
    else {
      await check.press("Enter");
      await panel.getByText(/Market data offline/).waitFor();
    }
    assert.match(await list.innerText(), /No linked series/);
    await evidence.selectOption({ label: "All holdings" });
    assert.doesNotMatch(await list.innerText(), /EODHD/);
  }
  // Hold a decoded response until after reset, when abort alone cannot
  // prevent the old panel from receiving a late result.
  const oldPanel = await receipts.elementHandle();
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      if (args[0] !== "/api/research/eodhd-evidence") return original(...args);
      window.fetch = original;
      const response = await original(...args);
      return { ok: response.ok, json: async () => {
        const value = await response.json();
        await new Promise(resolve => { window.releaseReceipt = resolve; });
        return value;
      } };
    };
  });
  await read.press("Enter");
  await page.waitForFunction(() => !!window.releaseReceipt);
  await page.evaluate(() => {
    PortfolioIntelligence.sync({ view: null, preferred: "AUD", fx: null, state: "unavailable" });
    PortfolioIntelligence.open("history");
    window.releaseReceipt();
  });
  await read.waitFor();
  await page.waitForFunction(panel => panel.querySelector("button").getAttribute("aria-disabled") === "false", oldPanel);
  assert.equal(await oldPanel.evaluate(el => el.isConnected), false);
  assert.doesNotMatch(await oldPanel.textContent(), /latest usable receipt/);
  assert.doesNotMatch(await receipts.innerText(), /latest usable receipt/);
  assert.equal(receiptCalls, 4);
  await read.press("Enter");
  await receipts.getByText(/latest usable receipt 2026-12-21 12:00 UTC/).waitFor();
  assert.equal(receiptCalls, 5);
  assert.equal(calls, 7);
  assert.equal(errors, 0);
  console.log("Synthetic market browser checks passed.");
} finally {
  await browser.close();
  dashboard.close();
}
