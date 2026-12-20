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

function syntheticPortfolio(environment) {
  const symbols = environment === "real" ? ["MSFT", "IVV", "SPY", "UNSUPPORTED"] : ["DEMOONLY"];
  const aggregate = syntheticAggregate(), breakdown = syntheticBreakdown(), n = symbols.length;
  const timestamp = new Date().toISOString();
  const data = composePortfolioSnapshot(environment, normalizeAggregatePortfolio({
    ...aggregate, timestamp,
    accountTotals: { ...aggregate.accountTotals, accountCurrentPnl: 10 * n, accountTotalValue: 900 + 110 * n, accountTotalUsedMargin: 100 * n },
    instrumentAggregates: symbols.map((_, i) => ({ ...aggregate.instrumentAggregates[0], instrumentId: i + 1 })),
  }), normalizeInstrumentBreakdown({
    ...breakdown, timestamp,
    instruments: symbols.map((symbol, i) => ({
      instrumentId: i + 1, symbol, orders: [],
      positions: [{ ...breakdown.instruments[0].positions[0], positionId: i + 1, instrumentId: i + 1,
        rateTimestamp: timestamp, leverage: symbol === "UNSUPPORTED" ? 2 : 1 }],
    })),
  }), symbols.map((symbol, i) => ({
    symbol, instrumentId: i + 1, displayName: "Synthetic " + symbol,
    assetClass: ["IVV", "SPY"].includes(symbol) ? "ETF" : "Equity", exchangeName: i ? "NYSE Arca" : "Nasdaq",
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
  let errors = 0, history = 0, pending, completed;
  const settled = new Promise(resolve => { completed = resolve; });
  page.on("pageerror", () => errors++);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (![base, parent].includes(url.origin) || route.request().method() !== "GET") {
      errors++;
      return route.abort();
    }
    if (url.pathname === "/api/etoro/status") return route.fulfill({ json: {
      ok: true, credentialStatus: { defaultEnvironment: "real", profiles: { real: { state: "ready" }, demo: { state: "ready" } } },
      profileReadiness: { real: "ready", demo: "ready" }, cachePolicy: { readOnlyTtlMs: 300000 },
    } });
    if (url.pathname === "/api/etoro/portfolio") {
      const environment = url.searchParams.get("environment");
      if (pending && environment === "real") {
        await pending;
        try { await route.fulfill({ json: syntheticPortfolio(environment) }); }
        finally { completed(); }
        return;
      }
      return route.fulfill({ json: syntheticPortfolio(environment) });
    }
    if (url.pathname === "/api/fx/reference") {
      const now = new Date().toISOString();
      return route.fulfill({ json: { ok: true, data: { source: "ECB", basis: "units-per-EUR", rateDate: now.slice(0, 10),
        receivedAt: now, freshness: "current", rates: { EUR: 1, USD: 1, AUD: 1.5 } } } });
    }
    if (url.pathname === "/api/research/crypto-history") {
      if (url.search) errors++;
      history++;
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
  await section.locator("summary").first().press("Enter");
  await content.getByRole("button", { name: /Research MSFT/ }).waitFor();
  await view.locator("#intelligence-source").filter({ hasText: /AUD from USD/ }).waitFor();
  assert.match(await content.innerText(), /3\/4 rows/);
  await content.getByRole("searchbox").fill("IVV");
  assert.equal(await content.locator("tbody tr").count(), 1);
  await content.getByRole("searchbox").fill("");
  await content.getByRole("button", { name: /Research MSFT/ }).click();
  assert.match(await content.innerText(), /Historical valuation/);
  await open("risk");
  assert.match(await content.innerText(), /IVV \+ SPY|SPY \+ IVV/);
  await content.getByRole("button", { name: "Set all declines to 50%" }).click();
  assert.match(await content.innerText(), /Illustrative loss AUD\s+247\.50/);
  const row = view.locator("[data-instrument-row]").filter({ hasText: "MSFT" }).first();
  await row.press("Enter");
  await view.locator("#intelligence-simulator-open").press("Enter");
  assert.equal(await view.locator("#portfolio-inspector").isVisible(), false);
  await content.getByLabel("Scenario A · New funding").fill("300");
  await content.getByLabel("Scenario A · Purchase before fee").fill("165");
  assert.match(await content.innerText(), /AUD\s+2,310\.00/);
  await content.getByRole("button", { name: "Copy A to B" }).click();
  assert.equal(await content.getByLabel("Scenario B · Purchase before fee").inputValue(), "165");
  await content.getByLabel("Inspect projection year").press("Home");
  assert.match(await content.innerText(), /Year 0/);

  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const key of ["simulator", "research", "risk", "overview", "history"]) {
      await open(key);
      assert.doesNotMatch(await content.innerText(), /could not (load|be displayed)/);
      assert.equal(await section.evaluate(el => el.ownerDocument.documentElement.scrollWidth - el.ownerDocument.defaultView.innerWidth),
        0, "Document overflow in " + key + " at " + width);
    }
  }
  assert.equal(history, 0);
  await content.getByRole("button", { name: /Load BTC/ }).click();
  await content.getByText(/Rate limited/).waitFor();
  assert.equal(history, 1);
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
  assert.doesNotMatch(await section.textContent(), /Synthetic MSFT|Synthetic IVV|Synthetic SPY|Synthetic UNSUPPORTED/);
  await open("simulator");
  assert.equal(await content.getByLabel("Scenario A · Purchase before fee").inputValue(), "0");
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
