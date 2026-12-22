import { syntheticSnapshotEndpoint } from "./portfolio-fixture.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { verifyProducerContract } from "../scripts/check-money-maker-contract.mjs";
import {
  ALLOWED_BOT_CADENCES,
  ALLOWED_BOT_INSTRUMENT_CLASSES,
  ALLOWED_BOT_MARKETS,
  ALLOWED_BOT_RUN_MODES,
  ALLOWED_BOT_STRATEGY_IDS,
  BOT_CONFIG_CONTRACT_VERSION,
  BOT_CONFIG_MIRROR_SOURCE,
  BOT_RUN_MODE_POLICY,
  BOT_MARKET_INSTRUMENT_CLASS_RULES,
  BOT_STRATEGY_CONFIG_RULES,
  DISABLED_BOT_RUN_MODES,
  MIN_BOT_EVALUATION_INTERVAL_MINUTES,
  saveBotConfig,
} from "../src/bot-config-store.mjs";
import {
  MONEY_MAKER_CONTRACT,
  MONEY_MAKER_CONTRACT_PROVENANCE,
} from "../src/money-maker-contract.mjs";
import {
  DEFAULT_PROVIDER_FAILURE_BACKOFF_MS,
  INTERNAL_API_ROUTES,
  createReadOnlyProviderCache,
  createRequestHandler,
  resolveDashboardHost,
} from "../src/server.mjs";
import {
  denyOfflineProviderFetch,
  loadOfflineEtoroConfig,
  offlineEtoroConfig,
} from "../src/offline-config.mjs";

const COMPLETE_DRAFT_CONFIG = { runMode: "backtest", strategyId: "dca-cash-reserve", budgetUsd: 1000, allowedMarkets: ["US_EQUITIES"], allowedInstrumentClasses: ["ETF"], cadence: "daily", minimumEvaluationIntervalMinutes: 240 };
const BOT_CONFIG_CSRF_RESPONSE_HEADER = "x-etoro-dashboard-config-token";
const originalFetch = globalThis.fetch;
before(() => { globalThis.fetch = async () => { throw new Error("Provider network access is denied in server unit tests"); }; });
after(() => { globalThis.fetch = originalFetch; });

async function callHandler(handler, { method = "GET", url = "/api/health", body = "", headers = {} } = {}) {
  const response = {
    body: "",
    headers: {},
    status: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body = "") {
      this.body = body ? String(body) : "";
    },
  };

  await handler({ method, url, body, headers: { host: "localhost:4173", ...headers } }, response);

  return {
    status: response.status,
    headers: response.headers,
    text: response.body,
    json: parseJsonBody(response.body),
  };
}

function parseJsonBody(body) {
  if (!body) {
    return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

async function readMoneyMakerContractSnapshot() {
  return JSON.parse(
    await readFile(new URL("../contracts/generated/money-maker-dashboard-contract.json", import.meta.url), "utf8"),
  );
}

async function readBrowserChartContracts() {
  const fixtureJs = await readFile(new URL("../src/browser-fixtures.js", import.meta.url), "utf8");
  const contractJs = await readFile(new URL("../src/browser-contracts.js", import.meta.url), "utf8");
  const appJs = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const setupSource = appJs.slice(0, appJs.indexOf("function text("));

  return Function(`
    ${fixtureJs}
    ${contractJs}
    ${setupSource}
    return {
      portfolioChartFor,
      portfolioPeriodChanges,
      portfolioPeriodValue,
      portfolioTotalsFor,
      normalizePortfolioViewPayload,
      watchlistChartFor,
      watchlistPeriodChanges
    };
  `)();
}

async function readBotConfigMutationProtection(handler) {
  const response = await callHandler(handler, {
    url: "/api/etoro/bot/config",
  });

  assert.equal(response.status, 200);
  return {
    ...response.json.mutationProtection,
    csrfToken: response.headers[BOT_CONFIG_CSRF_RESPONSE_HEADER],
  };
}

function localBotConfigMutationHeaders(mutationProtection, overrides = {}) {
  return {
    host: "localhost:4173",
    origin: "http://localhost:4173",
    "content-type": "application/json",
    [mutationProtection.csrfHeader]: mutationProtection.csrfToken,
    ...overrides,
  };
}

function localDemoPreviewHeaders(overrides = {}) {
  return {
    host: "localhost:4173",
    origin: "http://localhost:4173",
    "content-type": "application/json",
    ...overrides,
  };
}

async function configuredConfig() {
  return {
    baseUrl: "https://public-api.etoro.com",
    defaultEnvironment: "demo",
    profiles: {
      real: { apiKey: "server-api-secret", userKey: "server-user-secret-real", configured: true, missing: [] },
      demo: { apiKey: "server-api-secret", userKey: "server-user-secret", configured: true, missing: [] },
    },
    configured: true,
    credentialFileLoaded: true,
    credentialSource: "file",
    missing: [],
  };
}

function configuredHandler() {
  return createRequestHandler({
    loadConfig: configuredConfig,
  });
}

function providerError(message, options = {}) {
  const error = new Error(message);
  Object.assign(error, options);
  return error;
}

test("server exposes only internal API routes and no execution routes", () => {
  const serialized = JSON.stringify(INTERNAL_API_ROUTES).toLowerCase();

  assert.deepEqual(INTERNAL_API_ROUTES, [
    "/api/health",
    "/api/fx/reference",
    "/api/research/market-history",
    "/api/research/market-history/resume",
    "/api/research/market-history/refresh",
    "/api/research/eodhd-evidence",
    "/api/research/fx-history",
    "/api/research/filing-history",
    "/api/research/crypto-history",
    "/api/research/annual-facts",
    "/api/research/public-universe",
    "/api/etoro/status",
    "/api/etoro/profile-status",
    "/api/etoro/identity",
    "/api/etoro/demo/pnl",
    "/api/etoro/demo/portfolio",
    "/api/etoro/portfolio",
    "/api/etoro/watchlist/default",
    "/api/etoro/market/resolve",
    "/api/etoro/market/rates",
    "/api/etoro/market/chart",
    "/api/etoro/demo/trading/status",
    "/api/etoro/demo/trading/preview",
    "/api/etoro/bot/operations",
    "/api/etoro/bot/capabilities",
    "/api/etoro/bot/status",
    "/api/etoro/bot/strategies",
    "/api/etoro/bot/runs",
    "/api/etoro/bot/audit",
    "/api/etoro/bot/events",
    "/api/etoro/bot/trade-log",
    "/api/etoro/bot/config",
    "/api/etoro/bot/snapshot",
    "/api/etoro/risk/status",
    "/api/etoro/research/status",
  ]);
  assert.equal(serialized.includes("execution"), false);
  assert.equal(serialized.includes("market-open"), false);
  assert.equal(serialized.includes("market-close"), false);
});

test("unified portfolio route is environment-allowlisted and omits provider metadata", async () => {
  const config = { baseUrl: "https://public-api.etoro.com", defaultEnvironment: "real", readCacheTtlMs: 15000, profiles: { real: { apiKey: "server-api-secret", userKey: "server-user-secret", configured: true, missing: [] }, demo: null } };
  const handler = createRequestHandler({
    loadConfig: async () => config,
    fetchEndpoint: async (endpoint) => {
      const snapshotResult = syntheticSnapshotEndpoint(endpoint);
      if (snapshotResult) return snapshotResult;
      if (endpoint === "identity") return { data: { authenticated: true }, provider: {} };
      if (endpoint.endsWith("Pnl")) return { data: { equity: 120, availableCash: 20, totalInvested: 100, unrealizedPnL: 5, realizedPnL: null, mirrorCount: 0, pendingOrderCount: 0, providerUpdatedAt: null }, provider: {} };
      return { data: { positionCount: 1, instrumentCount: 1, omittedPositionCount: 0, incompleteValuePositionCount: 0, providerUpdatedAt: null, instruments: [{ symbol: "AAPL", displayName: "Apple", positionCount: 1, units: 1, averageOpenPrice: 100, currentPrice: 120, investedUsd: 100, unrealizedPnlUsd: 5, valueStatus: "complete" }] }, provider: {} };
    },
  });
  const response = await callHandler(handler, { url: "/api/etoro/portfolio?environment=real" });
  assert.equal(response.status, 200);
  assert.equal(response.json.data.environment, "real");
  assert.equal(Object.hasOwn(response.json, "provider"), false);
  assert.equal(response.text.includes("server-api-secret"), false);
  const invalid = await callHandler(handler, { url: "/api/etoro/portfolio?environment=bad" });
  assert.equal(invalid.status, 400);
});

test("status readiness shares a Real snapshot with portfolio and reports Demo not-configured", async () => {
  const config = {
    baseUrl: "https://public-api.etoro.com", defaultEnvironment: "real", readCacheTtlMs: 15_000,
    credentialFileLoaded: true, configured: true,
    profiles: { real: { apiKey: "server-api-secret", userKey: "server-user-secret", configured: true, missing: [] }, demo: null },
  };
  const endpointCalls = [];
  const handler = createRequestHandler({
    loadConfig: async () => config,
    fetchEndpoint: async (endpoint) => {
      endpointCalls.push(endpoint);
      const snapshotResult = syntheticSnapshotEndpoint(endpoint);
      if (snapshotResult) return snapshotResult;
      if (endpoint === "identity") return { data: { authenticated: true }, provider: {} };
      if (endpoint === "realPnl") return { data: { equity: 120, availableCash: 20, totalInvested: 100, unrealizedPnL: 5, realizedPnL: null, mirrorCount: 0, pendingOrderCount: 0, providerUpdatedAt: null }, provider: {} };
      return { data: { positionCount: 0, instrumentCount: 0, omittedPositionCount: 0, incompleteValuePositionCount: 0, providerUpdatedAt: null, instruments: [] }, provider: {} };
    },
  });
  const status = await callHandler(handler, { url: "/api/etoro/profile-status?environment=real" });
  const portfolio = await callHandler(handler, { url: "/api/etoro/portfolio?environment=real" });
  assert.equal(status.json.profileReadiness.real, "ready");
  assert.equal(status.json.profileReadiness.demo, "not-configured");
  assert.equal(portfolio.status, 200);
  assert.equal(portfolio.json.cache.state, "hit");
  assert.deepEqual(endpointCalls.sort(), ["portfolioMetadata", "privateIdentity", "realAggregatePortfolio", "realInstrumentBreakdown"]);
  assert.equal(portfolio.text.includes("requestId"), false);
});

test("unified portfolio route reports safe malformed, timeout, rate-limit/backoff, and 5xx states", async () => {
  const config = { baseUrl: "https://public-api.etoro.com", defaultEnvironment: "real", readCacheTtlMs: 15_000, credentialFileLoaded: true, configured: true, profiles: { real: { apiKey: "server-api-secret", userKey: "server-user-secret", configured: true, missing: [] }, demo: null } };
  for (const failure of [
    providerError("malformed", { code: "ETORO_INVALID_DEMO_PNL_RESPONSE", status: 502 }),
    providerError("timeout", { code: "ETORO_TIMEOUT", status: 504 }),
    providerError("rate limited", { code: "ETORO_PROVIDER_ERROR", status: 429 }),
    providerError("unavailable", { code: "ETORO_PROVIDER_ERROR", status: 503 }),
  ]) {
    const handler = createRequestHandler({ loadConfig: async () => config, providerCache: createReadOnlyProviderCache({ failureBackoffMs: 1000 }), fetchEndpoint: async () => { throw failure; } });
    const first = await callHandler(handler, { url: "/api/etoro/portfolio?environment=real" });
    assert.equal(first.status, failure.status);
    assert.equal(first.json.error.code, failure.code);
    assert.equal(first.text.includes("requestId"), false);
    if (failure.status === 429) {
      const second = await callHandler(handler, { url: "/api/etoro/portfolio?environment=real" });
      assert.equal(second.json.cache.state, "backoff");
    }
  }
});

test("dashboard host remains loopback-only until authentication exists", () => {
  assert.equal(resolveDashboardHost(undefined), "127.0.0.1");
  assert.equal(resolveDashboardHost(" localhost "), "localhost");
  assert.equal(resolveDashboardHost("[::1]"), "::1");
  assert.throws(() => resolveDashboardHost("0.0.0.0"), /loopback-only/);
  assert.throws(() => resolveDashboardHost("192.168.1.20"), /loopback-only/);
});

test("bot monitoring status is read-only, disabled, and redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/status",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-monitoring-planning");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.botEnabled, false);
  assert.equal(response.json.simulatedTelemetryOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.fixtureWatermark.kind, "synthetic-fixture");
  assert.equal(response.json.fixtureWatermark.surface, "bot-monitor");
  assert.equal(response.json.fixtureWatermark.liveProviderConnected, false);
  assert.equal(response.json.fixtureWatermark.containsPrivateAccountData, false);
  assert.equal(response.json.fixtureWatermark.containsRawProviderPayloads, false);
  assert.equal(response.json.fixtureWatermark.safeForPublicDemo, true);
  assert.deepEqual(response.json.fixtureWatermark.sourceLineage, {
    providerResponses: "absent",
    accountLinkedData: "absent",
    persistence: "not-persisted",
    generatedFrom: "repo-local synthetic status DTO",
  });
  assert.equal(response.json.telemetry.source, "synthetic-disabled");
  assert.equal(response.json.telemetry.pendingExecutionCount, 0);
  assert.equal(response.json.safeguards.executionRoutes, "absent");
  assert.equal(response.json.safeguards.accountIdentifiers, "redacted");
  assert.deepEqual(response.json.providerInputPolicy, {
    nextInput: "historical-market-data",
    owner: "Money-maker-3000",
    backtestMode: "enabled-offline-fixture-only",
    executeMode: "disabled-pending-separate-review",
    dashboardDurableAccountStorage: "blocked",
    demoExecution: "blocked",
    liveExecution: "blocked",
    portfolioState: "deferred-after-backtest-review",
    reconciliationRecords: "deferred-after-portfolio-boundary",
  });
  assert.equal(response.json.controlPolicy.highFrequencyTrading, "blocked");
  assert.equal(response.json.controlPolicy.runModeSelection, "backtest-only");
  assert.equal(response.json.controlPolicy.runModePolicy.backtest.enabled, true);
  assert.equal(response.json.controlPolicy.runModePolicy.execute.enabled, false);
  assert.equal(response.json.controlPolicy.strategySelection, "predefined-server-persisted");
  assert.equal(response.json.controlPolicy.configuredStrategyId, "dca-cash-reserve");
  assert.equal(response.json.budgetPolicy.baseBudgetUsd, 1000);
  assert.deepEqual(response.json.budgetPolicy.selectableBudgetsUsd, [500, 1000, 1500, 2500]);
  assert.equal(response.json.budgetPolicy.hardStops.dailyLossUsd, 50);
  assert.equal(response.json.budgetPolicy.profitReuse, "allowed-after-realized-profit-ledger");
  assert.equal(response.json.schedulePolicy.highFrequencyTrading, "blocked");
  assert.equal(response.json.schedulePolicy.minimumEvaluationIntervalMinutes >= 240, true);
  assert.equal(response.json.instrumentUniverse.defaultAllowed.includes("US_EQUITIES"), true);
  assert.equal(response.json.auditExport.googleSheets, "planned");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
});

test("bot strategy registry is simulation-only and redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/strategies",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-simulation-monitor");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.botEnabled, false);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.strategies.length, 5);
  assert.equal(response.json.strategies[0].strategyId, "dca-cash-reserve");
  assert.equal(response.json.strategies[0].allowedModes.includes("simulation"), true);
  assert.deepEqual(response.json.strategies[0].allowedMarkets, ["US_EQUITIES", "AU_EQUITIES"]);
  assert.deepEqual(response.json.strategies[0].allowedInstrumentClasses, ["EQUITY", "ETF"]);
  assert.equal(response.json.strategies[0].cadence, "daily");
  assert.equal(
    response.json.strategies.some((strategy) => strategy.strategyId === "volatility-band-accumulator"),
    true,
  );
  assert.equal(
    response.json.strategies.some((strategy) => strategy.strategyId === "slow-trend-allocation"),
    true,
  );
  assert.equal(response.json.strategies.some((strategy) => strategy.strategyId === "news-aware-watchlist"), true);
  assert.equal(response.json.budgetPolicy.maxConfigurableBudgetUsd, 2500);
  assert.equal(response.json.schedulePolicy.highFrequencyTrading, "blocked");
  assert.equal(response.json.safeguards.executionRoutes, "absent");
  assert.equal(response.json.safeguards.highFrequencyTrading, "blocked");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
});

test("bot simulation runs expose why-no-trade decisions without execution data", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/runs",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-simulation-monitor");
  assert.equal(response.json.runs.length, 2);
  assert.equal(response.json.runs[0].decision, "skip");
  assert.equal(response.json.runs[0].runMode, "backtest");
  assert.equal(response.json.runs[0].reasonCode, "historical-market-data-unavailable");
  assert.equal(response.json.runs[0].historicalInput, "offline-fixture-required");
  assert.equal(response.json.runs[1].reasonCode, "deterministic-backtest-not-reviewed");
  assert.equal(response.json.runs[1].historicalInput, "offline-fixture-parsed");
  assert.equal(response.json.runs[0].hypotheticalOrderCount, 0);
  assert.equal(response.json.runs[0].budgetRemainingUsd, 1000);
  assert.equal(response.json.schedulePolicy.highFrequencyTrading, "blocked");
  assert.equal(response.json.safeguards.orderSubmission, "blocked");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"positionId"'), false);
  assert.equal(response.text.includes("portfolio-snapshot"), false);
});

test("bot trade log is synthetic, budget-scoped, and redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/trade-log",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-simulation-trade-log");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.summary.source, "synthetic-ledger-preview");
  assert.equal(response.json.summary.budgetRemainingUsd, 1000);
  assert.equal(response.json.reportContract.source, "Money-maker-3000/src/money_maker_3000/contracts.py");
  assert.equal(response.json.reportContract.version, "0.1.0-sim");
  assert.equal(response.json.reportContract.ledgerType, "simulation-report-preview");
  assert.equal(response.json.reportContract.executionCapability, "absent");
  assert.deepEqual(response.json.reportContract.allowedSinks, ["dashboard-status", "planned-redacted-google-sheets"]);
  assert.equal(response.json.reportContract.redaction.accountIdentifiers, "excluded");
  assert.equal(response.json.reportContract.redaction.providerOrderIds, "excluded");
  assert.equal(response.json.reportContract.redaction.positionIds, "excluded");
  assert.equal(response.json.reportContract.redaction.rawProviderPayloads, "excluded");
  assert.equal(response.json.entries.length, 2);
  assert.equal(response.json.entries[0].action, "simulated-skip");
  assert.equal(response.json.entries[0].reasonCode, "historical-market-data-unavailable");
  assert.equal(response.json.entries[1].reasonCode, "deterministic-backtest-not-reviewed");
  assert.equal(response.json.entries[0].riskChecks.includes("historical-market-data-required"), true);
  assert.equal(response.json.entries[1].riskChecks.includes("deterministic-backtest-review-required"), true);
  assert.equal(response.json.entries[0].instrument.identifierState, "redacted");
  assert.equal(response.json.safeguards.highFrequencyTrading, "blocked");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
  assert.equal(response.text.includes('"positionId"'), false);
  assert.equal(response.text.includes("portfolio-snapshot"), false);
});

test("bot snapshot batches monitor routes without execution data", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/snapshot",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-snapshot");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.status.mode, "bot-monitoring-planning");
  assert.equal(response.json.strategies.strategies.length, 5);
  assert.equal(response.json.config.mode, "bot-config");
  assert.equal(response.json.config.mutationProtection.csrfHeader, "x-etoro-dashboard-csrf");
  assert.equal(response.json.config.mutationProtection.csrfToken, undefined);
  assert.equal(response.json.config.mutationProtection.csrfTokenDelivery, "config-read-response-header");
  assert.equal(typeof response.headers[BOT_CONFIG_CSRF_RESPONSE_HEADER], "string");
  assert.equal(response.text.includes(response.headers[BOT_CONFIG_CSRF_RESPONSE_HEADER]), false);
  assert.equal(response.json.runs.runs.length, 2);
  assert.equal(response.json.audit.auditEvents.length, 0);
  assert.equal(response.json.events.events.length, 0);
  assert.equal(response.json.tradeLog.entries.length, 2);
  assert.equal(response.json.safeguards.executionRoutes, "absent");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
  assert.equal(response.text.includes('"positionId"'), false);
});

test("dashboard shell exposes the active three-tab workspace", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/",
  });

  assert.equal(response.status, 200);
  assert.match(response.text, /Portfolio View/);
  assert.match(response.text, /Watchlist Items/);
  assert.match(response.text, /Bot Control/);
  assert.equal(response.text.includes(">Overview<"), false);
  assert.equal(response.text.includes(">Demo Trading<"), false);
  assert.equal(response.text.includes(">Bot Monitor<"), false);
  assert.equal(response.text.includes(">Risk Radar<"), false);
  assert.equal(response.text.includes(">Research Desk<"), false);
  assert.match(response.text, /data-tab-target="portfolio-view"/);
  assert.match(response.text, /data-tab-target="watchlist-view"/);
  assert.match(response.text, /data-tab-target="bot-view"/);
  assert.match(response.text, /data-tab-panel="portfolio-view"/);
  assert.match(response.text, /data-tab-panel="watchlist-view"/);
  assert.match(response.text, /data-tab-panel="bot-view"/);
  assert.match(response.text, /rel="icon" href="data:image\/svg\+xml/);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
});

test("portfolio view starts without fixture rows and has period controls", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/",
  });
  const symbols = [...response.text.matchAll(/data-instrument-row[^>]*data-symbol="([^"]+)"/g)].map(
    ([, symbol]) => symbol,
  );
  const periods = [...response.text.matchAll(/data-period="([^"]+)"/g)].map(([, period]) => period);

  assert.equal(response.status, 200);
  assert.deepEqual(symbols, []);
  assert.deepEqual(periods, ["24h", "1w", "1m", "1y", "5y", "max"]);
  assert.match(response.text, /Holdings/);
  assert.match(response.text, /Instrument inspector/);
  assert.match(response.text, /<dialog[^>]+id="portfolio-inspector"/);
  assert.match(response.text, /Open selected holding/);
  assert.match(response.text, /Direction-aware net opening rate/);
  assert.match(response.text, /P\/L %/);
  assert.match(response.text, /Margin \/ invested/);
  assert.match(response.text, /Liquidation value/);
  assert.match(response.text, /Selected instrument/);
  assert.match(response.text, /No provider data loaded/);
});

test("portfolio view keeps capability limits in details and financial status redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/",
  });

  assert.equal(response.status, 200);
  assert.match(response.text, /Historical account performance, news, dividends and expected income are not supplied/);
  assert.match(response.text, /Account statistics · cash and margin/);
  assert.match(response.text, /Cash \/ equity/);
  assert.match(response.text, /Largest displayed holding by margin/);
  assert.match(response.text, /<dialog[^>]+id="system-health"/);
  assert.match(response.text, /Technical field reasons and sources/);
  assert.match(response.text, /No write actions|No writes|No orders|Read only/);
  assert.match(response.text, /Submit disabled/);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
  assert.equal(response.text.includes("private portfolio export"), false);
});

test("watchlist tab exposes compact read-only rows and selected context", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/",
  });
  const symbols = [...response.text.matchAll(/data-watchlist-row[^>]*data-watchlist-symbol="([^"]+)"/g)].map(
    ([, symbol]) => symbol,
  );
  const periods = [...response.text.matchAll(/data-watchlist-period="([^"]+)"/g)].map(([, period]) => period);

  assert.equal(response.status, 200);
  assert.deepEqual(symbols, []);
  assert.match(response.text, /Open this tab to load the selected profile/);
  assert.match(response.text, /id="watchlist-performance-line" points=""/);
  assert.equal(new Set(symbols).size, symbols.length);
  assert.deepEqual(periods, ["24h", "1w", "1m", "1y", "5y", "max"]);
  assert.match(response.text, /Symbol/);
  assert.match(response.text, /Name/);
  assert.match(response.text, /Price/);
  assert.match(response.text, /Freshness/);
  assert.match(response.text, /Source state/);
  assert.match(response.text, /Selected watchlist item/);
  assert.match(response.text, /No browser credentials/);
  assert.match(response.text, /No account identifiers/);
  assert.match(response.text, /No writes, no orders, no recommendations/);
  assert.equal(response.text.includes('"accountId"'), false);
  assert.equal(response.text.includes('"positionId"'), false);
  assert.equal(response.text.includes('"orderId"'), false);
});

test("browser bundle requests only normalized read-only portfolio, watchlist, and market routes", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/app.js",
  });

  assert.equal(response.status, 200);
  assert.equal(response.text.includes("/api/etoro/identity"), false);
  assert.equal(response.text.includes("/api/etoro/demo/pnl"), false);
  assert.match(response.text, /getProfileJson\("\/api\/etoro\/portfolio", environment\)/);
  assert.match(response.text, /getProfileJson\("\/api\/etoro\/watchlist\/default", environment\)/);
  assert.match(response.text, /environment=\$\{environment\}/);
  assert.match(response.text, /\/api\/etoro\/market\/chart\?symbol=/);
  assert.equal(response.text.includes("/api/v1/market-data"), false);
  assert.equal(response.text.includes("instrumentIds="), false);
  assert.match(response.text, /No synthetic portfolio fallback/);
  assert.match(response.text, /existing rows are retained in memory only/);
});

test("browser data and contract bundles load before rendering without provider requests", async () => {
  const [shell, fixtures, contracts] = await Promise.all([
    callHandler(configuredHandler(), { url: "/index.html" }),
    callHandler(configuredHandler(), { url: "/browser-fixtures.js" }),
    callHandler(configuredHandler(), { url: "/browser-contracts.js" }),
  ]);

  assert.equal(shell.status, 200);
  assert.equal(shell.text.includes("browser-fixtures.js"), false);
  assert.ok(shell.text.indexOf("browser-contracts.js") < shell.text.indexOf("app.js"));
  assert.equal(fixtures.status, 200);
  assert.equal(contracts.status, 200);
  assert.equal(fixtures.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(contracts.headers["content-type"], "text/javascript; charset=utf-8");
  assert.match(fixtures.text, /EtoroBrowserFixtures/);
  assert.match(contracts.text, /EtoroBrowserContracts/);
  assert.equal(fixtures.text.includes("/api/"), false);
  assert.equal(contracts.text.includes("/api/"), false);
  assert.equal(fixtures.text.includes("instrumentIds="), false);
  assert.equal(contracts.text.includes("instrumentIds="), false);
});

test("offline browser launcher denies provider capability despite ambient credentials", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: loadOfflineEtoroConfig,
    fetchEndpoint: async () => {
      fetchCount += 1;
      return denyOfflineProviderFetch();
    },
  });

  assert.equal(Object.isFrozen(offlineEtoroConfig), true);
  assert.equal(offlineEtoroConfig.configured, false);
  assert.equal(offlineEtoroConfig.apiKey, null);
  assert.equal(offlineEtoroConfig.userKey, null);

  const status = await callHandler(handler, { url: "/api/etoro/status" });
  const portfolio = await callHandler(handler, { url: "/api/etoro/demo/portfolio" });
  assert.equal(status.status, 200);
  assert.equal(status.json.credentialStatus.configured, false);
  assert.equal(portfolio.status, 503);
  assert.equal(fetchCount, 0);
});

test("bot config returns default server-side simulation controls without secrets", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/config",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "bot-config");
  assert.equal(response.json.config.runMode, "backtest");
  assert.equal(response.json.config.strategyId, "dca-cash-reserve");
  assert.equal(response.json.config.budgetUsd, 1000);
  assert.deepEqual(response.json.config.allowedMarkets, ["US_EQUITIES", "AU_EQUITIES"]);
  assert.deepEqual(response.json.config.allowedInstrumentClasses, ["EQUITY", "ETF"]);
  assert.equal(response.json.config.minimumEvaluationIntervalMinutes, 240);
  assert.equal(response.json.mutationProtection.csrfHeader, "x-etoro-dashboard-csrf");
  assert.equal(response.json.mutationProtection.csrfToken, undefined);
  assert.equal(response.json.mutationProtection.csrfTokenDelivery, "config-read-response-header");
  assert.equal(typeof response.headers[BOT_CONFIG_CSRF_RESPONSE_HEADER], "string");
  assert.equal(response.text.includes(response.headers[BOT_CONFIG_CSRF_RESPONSE_HEADER]), false);
  assert.equal(response.json.mutationProtection.localOriginOnly, true);
  assert.equal(response.json.mutationProtection.contentType, "application/json");
  assert.equal(response.json.options.strategyRules["dca-cash-reserve"].status, "simulation-only");
  assert.deepEqual(response.json.options.runModes, ["backtest"]);
  assert.equal(response.json.options.runModePolicy.backtest.enabled, true);
  assert.equal(response.json.options.runModePolicy.execute.enabled, false);
  assert.equal(response.json.mirrorSource, "Money-maker-3000/src/money_maker_3000/contracts.py");
  assert.equal(response.json.contractVersion, "0.1.0-sim");
  assert.deepEqual(response.json.options.strategyRules["dca-cash-reserve"].allowedInstrumentClasses, [
    "EQUITY",
    "ETF",
  ]);
  assert.deepEqual(response.json.options.marketInstrumentClassRules.FOREX, ["FOREX"]);
  assert.equal(response.json.persistence.pathRedacted, true);
  assert.equal(response.json.persistence.persisted, false);
  assert.equal(response.json.safeguards.executionRoutes, "absent");
  assert.equal(response.json.safeguards.highFrequencyTrading, "blocked");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
});

test("bot config consumes the generated Money-maker simulation contract", async () => {
  const snapshot = await readMoneyMakerContractSnapshot();

  assert.equal(BOT_CONFIG_MIRROR_SOURCE, snapshot.source);
  assert.equal(BOT_CONFIG_CONTRACT_VERSION, snapshot.version);
  assert.deepEqual(ALLOWED_BOT_RUN_MODES, snapshot.runModes);
  assert.deepEqual(DISABLED_BOT_RUN_MODES, snapshot.disabledRunModes);
  assert.equal(ALLOWED_BOT_RUN_MODES.includes("execute"), false);
  assert.equal(ALLOWED_BOT_RUN_MODES.includes("trade"), false);
  assert.equal(ALLOWED_BOT_RUN_MODES.includes("trading"), false);
  assert.deepEqual(BOT_RUN_MODE_POLICY, snapshot.runModePolicy);
  assert.deepEqual(ALLOWED_BOT_MARKETS, snapshot.markets);
  assert.deepEqual(ALLOWED_BOT_INSTRUMENT_CLASSES, snapshot.instrumentClasses);
  assert.deepEqual(BOT_MARKET_INSTRUMENT_CLASS_RULES, snapshot.marketInstrumentClassRules);
  assert.deepEqual(ALLOWED_BOT_CADENCES, snapshot.cadences);
  assert.equal(MIN_BOT_EVALUATION_INTERVAL_MINUTES, snapshot.minimumEvaluationIntervalMinutes);
  assert.deepEqual(BOT_STRATEGY_CONFIG_RULES, snapshot.strategyRules);
  assert.deepEqual(ALLOWED_BOT_STRATEGY_IDS, snapshot.strategyIds);
  assert.deepEqual(new Set(ALLOWED_BOT_STRATEGY_IDS), new Set(Object.keys(BOT_STRATEGY_CONFIG_RULES)));
  assert.equal(MONEY_MAKER_CONTRACT_PROVENANCE.producerCommit, "93524a0a43f763f1d06cb5cbc4be62acbbe2e499");
  assert.equal(Object.isFrozen(MONEY_MAKER_CONTRACT), true);
  assert.equal(Object.isFrozen(BOT_STRATEGY_CONFIG_RULES["dca-cash-reserve"].parameterSchema), true);
});

test("bot config artifact matches its pinned producer revision when locally available", async (context) => {
  const result = await verifyProducerContract();
  if (result.status === "unavailable") {
    context.skip(`Optional producer verification unavailable: ${result.reason}; mandatory artifact checks remain active`);
    return;
  }
  assert.equal(result.status, "verified");
  assert.equal(result.producerCommit, MONEY_MAKER_CONTRACT_PROVENANCE.producerCommit);
});

test("bot config update persists validated server-side config and redacts storage path", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "etoro-bot-config-"));
  const botConfigFile = join(tempDir, "bot-config.json");
  const handler = createRequestHandler({
    botConfigFile,
    loadConfig: configuredConfig,
  });
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const body = {
    ...COMPLETE_DRAFT_CONFIG,
    runMode: "backtest",
    strategyId: "threshold-rebalance",
    budgetUsd: 1500,
    allowedMarkets: ["US_EQUITIES", "COMMODITIES"],
    allowedInstrumentClasses: ["ETF", "COMMODITY"],
    cadence: "weekly",
  };
  const update = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify(body),
  });
  const readBack = await callHandler(handler, {
    url: "/api/etoro/bot/config",
  });

  assert.equal(update.status, 200);
  assert.equal(update.json.config.runMode, "backtest");
  assert.equal(update.json.config.strategyId, "threshold-rebalance");
  assert.equal(update.json.config.budgetUsd, 1500);
  assert.equal(update.json.config.cadence, "weekly");
  assert.equal(update.json.config.minimumEvaluationIntervalMinutes, 240);
  assert.equal(update.json.persistence.persisted, true);
  assert.equal(update.json.persistence.pathRedacted, true);
  assert.equal(update.json.audit.action, "bot_config_updated");
  assert.equal(readBack.status, 200);
  assert.equal(readBack.json.config.strategyId, "threshold-rebalance");
  assert.equal(readBack.text.includes(botConfigFile), false);
  assert.equal(readBack.text.includes("server-api-secret"), false);
});

test("bot config update failures do not expose local storage paths", async () => {
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    saveBotConfig: async () => {
      throw new Error("/Users/yogi/.config/etoro-dashboard/.bot-config.json.tmp fsync failed");
    },
  });
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const response = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "threshold-rebalance",
      budgetUsd: 1500,
      allowedMarkets: ["US_EQUITIES"],
      allowedInstrumentClasses: ["STOCK"],
      cadence: "daily",
    }),
  });

  assert.equal(response.status, 500);
  assert.equal(response.json.error.code, "BOT_CONFIG_SAVE_FAILED");
  assert.equal(response.json.error.message, "Unable to save bot config.");
  assert.equal(response.text.includes("/Users/yogi"), false);
  assert.equal(response.text.includes(".bot-config.json"), false);
  assert.equal(response.text.includes("fsync failed"), false);
});

test("bot config saves through atomic temp file rename and fsync hooks", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "etoro-bot-config-atomic-"));
  const botConfigFile = join(tempDir, "bot-config.json");
  const operations = [];
  let tempFile = null;

  const saved = await saveBotConfig(
    {
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "dca-cash-reserve",
      budgetUsd: 1000,
      allowedMarkets: ["US_EQUITIES"],
      allowedInstrumentClasses: ["ETF"],
      cadence: "daily",
    },
    {
      configFile: botConfigFile,
      mkdirImpl: async (path, options) => {
        operations.push(["mkdir", path, options.mode]);
      },
      writeFileImpl: async (path, contents, options) => {
        tempFile = path;
        operations.push(["write", path, options.mode, contents.includes('"strategyId"')]);
      },
      openImpl: async (path) => {
        operations.push(["open", path]);
        return {
          sync: async () => operations.push(["sync", path]),
          close: async () => operations.push(["close", path]),
        };
      },
      renameImpl: async (from, to) => {
        operations.push(["rename", from, to]);
      },
      rmImpl: async (path) => {
        operations.push(["rm", path]);
      },
      now: () => new Date("2026-05-16T00:00:00.000Z"),
    },
  );

  assert.equal(saved.persisted, true);
  assert.equal(operations[0][0], "mkdir");
  assert.equal(operations[1][0], "write");
  assert.notEqual(tempFile, botConfigFile);
  assert.equal(operations.some((operation) => operation[0] === "rename" && operation[2] === botConfigFile), true);
  assert.equal(operations.filter((operation) => operation[0] === "sync").length, 2);
  assert.equal(operations.some((operation) => operation[0] === "rm"), false);
});

test("bot config rejects temp-file fsync failures and removes the temp file", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "etoro-bot-config-fsync-fail-"));
  const botConfigFile = join(tempDir, "bot-config.json");
  const operations = [];
  let tempFile = null;

  await assert.rejects(
    saveBotConfig(
      {
        ...COMPLETE_DRAFT_CONFIG,
        strategyId: "dca-cash-reserve",
        budgetUsd: 1000,
        allowedMarkets: ["US_EQUITIES"],
        allowedInstrumentClasses: ["ETF"],
        cadence: "daily",
      },
      {
        configFile: botConfigFile,
        mkdirImpl: async () => {},
        writeFileImpl: async (path) => {
          tempFile = path;
          operations.push(["write", path]);
        },
        openImpl: async (path) => ({
          sync: async () => {
            operations.push(["sync", path]);
            throw Object.assign(new Error("fsync failed"), { code: "EIO" });
          },
          close: async () => operations.push(["close", path]),
        }),
        renameImpl: async () => operations.push(["rename"]),
        rmImpl: async (path, options) => operations.push(["rm", path, options.force]),
      },
    ),
    /fsync failed/,
  );

  assert.notEqual(tempFile, null);
  assert.equal(operations.some((operation) => operation[0] === "rename"), false);
  assert.equal(operations.some((operation) => operation[0] === "rm" && operation[1] === tempFile && operation[2] === true), true);
});

test("bot config saves are serialized per config file", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "etoro-bot-config-serialized-"));
  const botConfigFile = join(tempDir, "bot-config.json");
  let activeRenames = 0;
  let maxActiveRenames = 0;
  let renameCount = 0;

  const options = {
    configFile: botConfigFile,
    mkdirImpl: async () => {},
    writeFileImpl: async () => {},
    openImpl: async () => ({
      sync: async () => {},
      close: async () => {},
    }),
    renameImpl: async () => {
      activeRenames += 1;
      maxActiveRenames = Math.max(maxActiveRenames, activeRenames);
      await new Promise((resolve) => setTimeout(resolve, 10));
      renameCount += 1;
      activeRenames -= 1;
    },
    rmImpl: async () => {},
  };

  await Promise.all([
    saveBotConfig(
      {
        ...COMPLETE_DRAFT_CONFIG,
        strategyId: "dca-cash-reserve",
        budgetUsd: 1000,
        allowedMarkets: ["US_EQUITIES"],
        allowedInstrumentClasses: ["ETF"],
        cadence: "daily",
      },
      options,
    ),
    saveBotConfig(
      {
        ...COMPLETE_DRAFT_CONFIG,
        strategyId: "threshold-rebalance",
        budgetUsd: 1500,
        allowedMarkets: ["COMMODITIES"],
        allowedInstrumentClasses: ["COMMODITY"],
        cadence: "weekly",
      },
      options,
    ),
  ]);

  assert.equal(renameCount, 2);
  assert.equal(maxActiveRenames, 1);
});

test("bot config update rejects missing token, cross-origin, and bad content type", async () => {
  const handler = configuredHandler();
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const body = JSON.stringify({
    strategyId: "dca-cash-reserve",
    budgetUsd: 1000,
    allowedMarkets: ["US_EQUITIES"],
    allowedInstrumentClasses: ["ETF"],
    cadence: "daily",
  });
  const missingToken = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: {
      host: "localhost:4173",
      origin: "http://localhost:4173",
      "content-type": "application/json",
    },
    body,
  });
  const crossOrigin = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection, {
      origin: "https://example.com",
    }),
    body,
  });
  const badContentType = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection, {
      "content-type": "text/plain",
    }),
    body,
  });

  assert.equal(missingToken.status, 403);
  assert.equal(missingToken.json.error.code, "BOT_CONFIG_MUTATION_FORBIDDEN");
  assert.match(missingToken.json.error.message, /token/);
  assert.equal(crossOrigin.status, 403);
  assert.match(crossOrigin.json.error.message, /local dashboard Host and same Origin/);
  assert.equal(badContentType.status, 415);
  assert.match(badContentType.json.error.message, /application\/json/);
  assert.equal(missingToken.text.includes("server-api-secret"), false);
  assert.equal(crossOrigin.text.includes("server-user-secret"), false);
});

test("bot config update rejects unsupported strategy, markets, and high-frequency cadence", async () => {
  const handler = configuredHandler();
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const response = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "uploaded-ai-scalper",
      budgetUsd: 10_000,
      allowedMarkets: ["CRYPTO"],
      allowedInstrumentClasses: ["CFD"],
      cadence: "minute",
      minimumEvaluationIntervalMinutes: 5,
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, "BOT_CONFIG_INVALID");
  assert.equal(response.json.executionBlocked, true);
  assert.equal(response.text.includes("uploaded-ai-scalper"), false);
  assert.equal(response.text.includes("server-api-secret"), false);
});

test("bot config rejects execute mode while retaining disabled policy metadata", async () => {
  const handler = configuredHandler();
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const response = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      runMode: "execute",
      strategyId: "dca-cash-reserve",
      budgetUsd: 1000,
      allowedMarkets: ["US_EQUITIES"],
      allowedInstrumentClasses: ["ETF"],
      cadence: "daily",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.error.code, "BOT_CONFIG_INVALID");
  assert.match(response.json.error.message, /runMode/);
  assert.equal(response.json.executionBlocked, true);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
});

test("bot config mirrors strategy registry rules for market, instrument, and cadence compatibility", async () => {
  const handler = configuredHandler();
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const dcaForex = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "dca-cash-reserve",
      budgetUsd: 1000,
      allowedMarkets: ["FOREX"],
      allowedInstrumentClasses: ["FOREX"],
      cadence: "daily",
    }),
  });
  const thresholdDaily = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "threshold-rebalance",
      budgetUsd: 1000,
      allowedMarkets: ["US_EQUITIES"],
      allowedInstrumentClasses: ["ETF"],
      cadence: "daily",
    }),
  });
  const mismatchedMarketClass = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({
      ...COMPLETE_DRAFT_CONFIG,
      strategyId: "news-aware-watchlist",
      budgetUsd: 1000,
      allowedMarkets: ["US_EQUITIES"],
      allowedInstrumentClasses: ["FOREX"],
      cadence: "daily",
    }),
  });

  assert.equal(dcaForex.status, 400);
  assert.match(dcaForex.json.error.message, /allowedMarkets/);
  assert.equal(thresholdDaily.status, 400);
  assert.match(thresholdDaily.json.error.message, /cadence/);
  assert.equal(mismatchedMarketClass.status, 400);
  assert.match(mismatchedMarketClass.json.error.message, /selected markets/);
});

test("bot config rejects unsupported methods and oversized request bodies", async () => {
  const handler = configuredHandler();
  const mutationProtection = await readBotConfigMutationProtection(handler);
  const methodResponse = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/bot/config",
    body: "{}",
  });
  const oversizedResponse = await callHandler(handler, {
    method: "PUT",
    url: "/api/etoro/bot/config",
    headers: localBotConfigMutationHeaders(mutationProtection),
    body: JSON.stringify({ note: "x".repeat(17_000) }),
  });

  assert.equal(methodResponse.status, 405);
  assert.equal(methodResponse.json.error.code, "METHOD_NOT_ALLOWED");
  assert.equal(oversizedResponse.status, 400);
  assert.equal(oversizedResponse.json.error.code, "BOT_CONFIG_INVALID");
  assert.match(oversizedResponse.json.error.message, /bytes or smaller/);
});

test("bot audit and events contain genuine session events only", async () => {
  const audit = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/audit",
  });
  const events = await callHandler(configuredHandler(), {
    url: "/api/etoro/bot/events",
  });

  assert.equal(audit.status, 200);
  assert.equal(events.status, 200);
  assert.deepEqual(audit.json.auditEvents, []);
  assert.deepEqual(events.json.events, []);
  assert.equal(audit.json.source, "session-memory");
  assert.equal(audit.json.pagination.hasMore, false);
  assert.equal(events.json.pagination.nextCursor, null);
  assert.equal(audit.json.mutationRoutesEnabled, false);
  assert.equal(events.json.mutationRoutesEnabled, false);
  assert.equal(audit.text.includes("server-api-secret"), false);
  assert.equal(events.text.includes("server-user-secret"), false);
  assert.equal(audit.text.includes('"accountId"'), false);
  assert.equal(events.text.includes('"accountId"'), false);
  assert.equal(events.text.includes("Portfolio snapshot"), false);
});

test("risk radar status is read-only, synthetic, and redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/risk/status",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "risk-radar-planning");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.demoOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.livePortfolioConnected, false);
  assert.equal(response.json.fixtureWatermark.kind, "synthetic-fixture");
  assert.equal(response.json.fixtureWatermark.surface, "risk-radar");
  assert.equal(response.json.fixtureWatermark.liveProviderConnected, false);
  assert.equal(response.json.fixtureWatermark.containsPrivateAccountData, false);
  assert.equal(response.json.fixtureWatermark.containsRawProviderPayloads, false);
  assert.equal(response.json.fixtureWatermark.safeForPublicDemo, true);
  assert.deepEqual(response.json.fixtureWatermark.sourceLineage, {
    providerResponses: "absent",
    accountLinkedData: "absent",
    persistence: "not-persisted",
    generatedFrom: "repo-local synthetic status DTO",
  });
  assert.equal(response.json.portfolioRisk.source, "synthetic-placeholder");
  assert.equal(response.json.safeguards.executionRoutes, "absent");
  assert.equal(response.json.safeguards.accountIdentifiers, "redacted");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes('"accountId"'), false);
});

test("research desk status is read-only, synthetic, and redacted", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/research/status",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "research-desk-planning");
  assert.equal(response.json.readOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.fixtureWatermark.kind, "synthetic-fixture");
  assert.equal(response.json.fixtureWatermark.surface, "research-desk");
  assert.equal(response.json.fixtureWatermark.liveProviderConnected, false);
  assert.equal(response.json.fixtureWatermark.containsPrivateAccountData, false);
  assert.equal(response.json.fixtureWatermark.containsRawProviderPayloads, false);
  assert.equal(response.json.fixtureWatermark.safeForPublicDemo, true);
  assert.deepEqual(response.json.fixtureWatermark.sourceLineage, {
    providerResponses: "absent",
    accountLinkedData: "absent",
    persistence: "not-persisted",
    generatedFrom: "repo-local synthetic status DTO",
  });
  assert.equal(response.json.dataSources.watchlists, "synthetic-placeholder");
  assert.equal(response.json.dataSources.marketNews, "api-first-planned");
  assert.equal(response.json.dataSources.financialRecords, "official-api-first-planned");
  assert.equal(response.json.dataSources.insiderTransactions, "sec-forms-3-4-5-planned");
  assert.equal(response.json.instrumentLookup.enabled, false);
  assert.equal(response.json.marketNews.enabled, false);
  assert.equal(response.json.marketNews.safeguards.includes("no-trade-trigger-from-news"), true);
  assert.equal(response.json.intelligence.sourcePriority[0].id, "sec-companyfacts");
  assert.equal(response.json.intelligence.freeApiOptions[0].id, "etoro-public-api");
  assert.equal(response.json.intelligence.freeApiOptions.some((source) => source.id === "alpha-vantage"), true);
  assert.equal(response.json.intelligence.freeApiOptions.some((source) => source.id === "twelve-data"), true);
  assert.equal(response.json.intelligence.providerFallbackPolicy.mode, "metadata-only");
  assert.deepEqual(response.json.intelligence.providerFallbackPolicy.enabledByDefault, [
    "etoro-public-api",
    "sec-companyfacts",
    "sec-ownership-rss",
  ]);
  assert.equal(response.json.intelligence.providerFallbackPolicy.disabledUntilConfigured.includes("alpha-vantage"), true);
  assert.equal(response.json.intelligence.providerFallbackPolicy.safety.includes("no-browser-keys"), true);
  assert.equal(response.json.intelligence.providerFallbackPolicy.safety.includes("no-trade-or-bot-signal-output"), true);
  assert.equal(response.json.intelligence.adapterContracts[0].id, "sec-companyfacts");
  assert.equal(response.json.intelligence.adapterContracts[0].liveFetchEnabled, false);
  assert.equal(response.json.intelligence.adapterContracts[0].rawPayloadPersistence, "blocked");
  assert.equal(response.json.intelligence.adapterContracts[1].id, "sec-ownership-filings");
  assert.equal(response.json.intelligence.adapterContracts[1].liveFetchEnabled, false);
  assert.equal(response.json.intelligence.adapterContracts[1].rawPayloadPersistence, "blocked");
  assert.equal(response.json.intelligence.providerReadiness[0].id, "etoro-public-api");
  assert.equal(response.json.intelligence.providerReadiness[0].credentialHandling, "server-side provider keys only");
  assert.equal(response.json.intelligence.providerReadiness[0].requestMetadata.includes("provider-auth-headers-redacted"), true);
  assert.equal(response.json.intelligence.providerReadiness.every((provider) => provider.liveNetworkConnected === false), true);
  assert.equal(
    response.json.intelligence.providerReadiness.find((provider) => provider.id === "alpha-vantage").defaultState,
    "disabled-optional-key",
  );
  assert.equal(response.json.intelligence.sourcePriority.some((source) => source.id === "sec-insider-transactions"), true);
  assert.equal(response.json.intelligence.scrapingPolicy.priority, "api-first-scraping-fallback");
  assert.equal(response.json.intelligence.scrapingPolicy.finviz.insiderTradingPage, "reference-only");
  assert.equal(response.json.intelligence.coverageStatePolicy.states.includes("sufficient-data"), true);
  assert.equal(response.json.intelligence.coverageStatePolicy.states.includes("mixed-records"), true);
  assert.equal(response.json.intelligence.coverageStatePolicy.blockedUses.includes("autonomous trading trigger"), true);
  assert.equal(response.json.intelligence.financialRecordsPreview[0].sourceState, "fixture-sec-companyfacts-normalized");
  assert.equal(response.json.intelligence.financialRecordsPreview[0].coverageState, "sufficient-data");
  assert.equal(response.json.intelligence.financialRecordsPreview[0].provider.rawPayloadIncluded, false);
  assert.equal(response.json.intelligence.financialRecordsPreview[0].safeguards.noExecutionUse, true);
  assert.equal(response.json.intelligence.insiderActivityPreview[0].sourceState, "fixture-sec-ownership-normalized");
  assert.equal(response.json.intelligence.insiderActivityPreview[0].provider.rawPayloadIncluded, false);
  assert.equal(response.json.intelligence.insiderActivityPreview[0].safeguards.noExecutionUse, true);
  assert.equal(response.json.positionContextPreview.length, 2);
  assert.equal(response.json.positionContextPreview[0].contextOnly, true);
  assert.match(response.json.positionContextPreview[0].news[0].summary, /cannot create a signal or order/);
  assert.equal(response.json.safeguards.watchlistMutation, "blocked");
  assert.equal(response.json.safeguards.feedPosting, "blocked");
  assert.equal(response.json.safeguards.newsTradingSignals, "blocked");
  assert.equal(response.json.safeguards.indicatorTradingSignals, "blocked");
  assert.equal(response.json.safeguards.financialAdvice, "blocked");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("x-api-key"), false);
  assert.equal(response.text.includes("x-user-key"), false);
  assert.equal(response.text.includes('"accountId"'), false);
  assert.equal(response.text.includes('"facts"'), false);
  assert.equal(response.text.includes('"units"'), false);
  assert.equal(response.text.includes("finviz.com"), false);
});

test("demo trading status is planning-only and does not expose secrets", async () => {
  const response = await callHandler(configuredHandler(), {
    url: "/api/etoro/demo/trading/status",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.demoOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.permissionMatrix.some((item) => item.id === "mutation-routes"), true);
  assert.equal(response.json.rateBudget.currentPressure, "not-connected");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("market-open-orders"), false);
  assert.equal(response.text.includes("market-close-orders"), false);
});

test("demo trading status returns planning metadata without credentials", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: false,
      credentialFileLoaded: false,
      credentialSource: "none",
      missing: ["apiKey", "userKey"],
    }),
  }), {
    url: "/api/etoro/demo/trading/status",
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.demoOnly, true);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.credentialStatus.configured, false);
  assert.equal(response.json.permissionMatrix.find((item) => item.id === "read-key").state, "missing");
  assert.equal(response.json.permissionMatrix.find((item) => item.id === "write-key").state, "absent");
});

test("demo trade preview is blocked unless explicitly enabled", async () => {
  const response = await callHandler(configuredHandler(), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
    }),
  });

  assert.equal(response.status, 403);
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.executionBlocked, true);
  assert.equal(response.json.error.code, "DEMO_TRADE_PREVIEW_DISABLED");
});

test("demo trade preview rejects non-local or non-json requests before ticket parsing", async () => {
  const handler = createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  });
  const missingOrigin = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: {
      host: "localhost:4173",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
    }),
  });
  const crossOrigin = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders({ origin: "https://example.test" }),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
    }),
  });
  const badContentType = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders({ "content-type": "text/plain" }),
    body: "instrumentId=100000",
  });

  assert.equal(missingOrigin.status, 403);
  assert.equal(crossOrigin.status, 403);
  assert.equal(badContentType.status, 415);
  assert.equal(missingOrigin.json.error.code, "DEMO_TRADE_PREVIEW_FORBIDDEN");
  assert.equal(crossOrigin.json.error.code, "DASHBOARD_REQUEST_FORBIDDEN");
  assert.equal(badContentType.json.error.code, "DEMO_TRADE_PREVIEW_FORBIDDEN");
  assert.equal(missingOrigin.text.includes("100000"), false);
  assert.equal(crossOrigin.text.includes("100000"), false);
});

test("enabled demo trade preview returns a redacted non-executing ticket", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      ...await configuredConfig(),
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
      leverage: "1",
      stopLoss: "120",
      takeProfit: "180",
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "demo-trade-preview");
  assert.equal(response.json.mutationRoutesEnabled, false);
  assert.equal(response.json.executionBlocked, true);
  assert.equal(response.json.ticket.hasInstrumentId, true);
  assert.equal(response.json.ticket.instrumentId, undefined);
  assert.equal(response.json.ticket.amount, 150);
  assert.equal(response.text.includes("100000"), false);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("market-open-orders"), false);
  assert.equal(response.json.providerEndpoint.category, "market-open-by-amount");
});

test("demo trade preview caps amount tickets to the simulation budget ceiling", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "2500.01",
      leverage: "1",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.executionBlocked, true);
  assert.match(response.json.error.message, /2500 USD or lower/);
  assert.equal(response.text.includes("100000"), false);
});

test("demo trade preview caps unit tickets to the simulation unit ceiling", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByUnits",
      instrumentId: "100000",
      side: "BUY",
      units: "1000.01",
      leverage: "1",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.executionBlocked, true);
  assert.match(response.json.error.message, /1000 or lower/);
  assert.equal(response.text.includes("100000"), false);
});

test("demo trade preview blocks close-position tickets until audited close flow exists", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketClosePosition",
      positionId: "position-123",
      side: "BUY",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.executionBlocked, true);
  assert.match(response.json.error.message, /audited close-flow review/);
  assert.equal(response.text.includes("position-123"), false);
  assert.equal(response.text.includes('"positionId"'), false);
});

test("demo trade preview blocks sell-side and leverage concepts", async () => {
  const handler = createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  });
  const sellResponse = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "SELL",
      amount: "150",
      leverage: "1",
    }),
  });
  const leverageResponse = await callHandler(handler, {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
      leverage: "2",
    }),
  });

  assert.equal(sellResponse.status, 400);
  assert.match(sellResponse.json.error.message, /shorts and sell-side concepts are blocked/);
  assert.equal(leverageResponse.status, 400);
  assert.match(leverageResponse.json.error.message, /leverage 1/);
});

test("demo trade preview rejects oversized request bodies", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByAmount",
      instrumentId: "100000",
      side: "BUY",
      amount: "150",
      note: "x".repeat(17_000),
    }),
  });

  assert.equal(response.status, 400);
  assert.match(response.json.error.message, /bytes or smaller/);
});

test("demo trade preview validates required ticket fields", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      baseUrl: "https://public-api.etoro.com",
      configured: true,
      credentialFileLoaded: false,
      credentialSource: "environment",
      demoTradePreviewEnabled: true,
      missing: [],
    }),
  }), {
    method: "POST",
    url: "/api/etoro/demo/trading/preview",
    headers: localDemoPreviewHeaders(),
    body: JSON.stringify({
      orderType: "marketOpenByUnits",
      instrumentId: "100000",
      side: "BUY",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(response.json.executionBlocked, true);
  assert.equal(response.json.error.code, "INVALID_DEMO_TRADE_PREVIEW");
  assert.match(response.json.error.message, /requires an instrument ID and units/);
});

function providerMeta(endpoint, requestId = `request-${endpoint}`) {
  return {
    endpoint,
    method: "GET",
    path: `/private/${endpoint}`,
    baseUrl: "https://public-api.etoro.com",
    status: 200,
    requestId,
    receivedAt: "2026-07-12T01:00:00.000Z",
    durationMs: 3,
  };
}

test("default watchlist route batches rates and strips provider identifiers", async () => {
  const calls = [];
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    fetchEndpoint: async (endpointName, options) => {
      calls.push([endpointName, options.params]);
      if (endpointName === "defaultWatchlist") {
        return {
          data: {
            omittedItemCount: 1,
            items: [
              { instrumentId: 101, symbol: "AAPL", displayName: "Apple Inc.", rank: 1 },
              { instrumentId: 202, symbol: "GLD", displayName: "SPDR Gold Shares", rank: 2 },
            ],
          },
          provider: providerMeta(endpointName),
        };
      }
      assert.equal(endpointName, "marketRates");
      assert.deepEqual(options.params.instrumentIds, [101, 202]);
      return {
        data: { rates: [{ instrumentId: 101, bid: 190, ask: 191, lastExecution: 190.5, updatedAt: "2026-07-12T01:00:00.000Z" }] },
        provider: providerMeta(endpointName),
      };
    },
  });
  const response = await callHandler(handler, { url: "/api/etoro/watchlist/default" });

  assert.equal(response.status, 200);
  assert.equal(response.json.data.providerState, "partial");
  assert.equal(response.json.data.omittedItemCount, 1);
  assert.equal(response.json.data.unavailableRateCount, 1);
  assert.equal(response.json.data.items[0].symbol, "AAPL");
  assert.equal(response.json.data.items[1].rateStatus, "unavailable");
  assert.equal(calls.filter(([name]) => name === "marketRates").length, 1);
  assert.equal(response.text.includes("instrumentId"), false);
  assert.equal(response.text.includes("101"), false);
  assert.equal(response.text.includes("/private/"), false);
  assert.equal(response.text.includes("public-api.etoro.com"), false);
});

test("default watchlist returns explicit partial state when the batched rate provider fails", async () => {
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    fetchEndpoint: async (endpointName) => {
      if (endpointName === "defaultWatchlist") {
        return {
          data: { omittedItemCount: 0, items: [{ instrumentId: 101, symbol: "AAPL", displayName: "Apple", rank: 1 }] },
          provider: providerMeta(endpointName),
        };
      }
      throw providerError("private rate failure", { code: "ETORO_PROVIDER_ERROR", status: 503 });
    },
  });
  const response = await callHandler(handler, { url: "/api/etoro/watchlist/default" });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.data.partialFailure, { component: "rates", state: "unavailable" });
  assert.equal(response.json.data.items[0].rateStatus, "unavailable");
  assert.equal(response.text.includes("private rate failure"), false);
});

test("market rate DTO resolves exact symbols then performs one batched rate read", async () => {
  const calls = [];
  const ids = { AAPL: 101, GLD: 202 };
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    fetchEndpoint: async (endpointName, options) => {
      calls.push([endpointName, options.params]);
      if (endpointName === "instrumentSearch") {
        const symbol = options.params.symbol;
        return { data: { instrumentId: ids[symbol], symbol, displayName: `${symbol} name` }, provider: providerMeta(endpointName, `resolve-${symbol}`) };
      }
      assert.deepEqual(options.params.instrumentIds, [101, 202]);
      return {
        data: { rates: [
          { instrumentId: 101, bid: 1, ask: 2, lastExecution: 1.5, updatedAt: "2026-07-12T01:00:00.000Z" },
          { instrumentId: 202, bid: 3, ask: 4, lastExecution: 3.5, updatedAt: "2026-07-12T01:00:00.000Z" },
        ] },
        provider: providerMeta(endpointName),
      };
    },
  });
  const response = await callHandler(handler, { url: "/api/etoro/market/rates?symbols=aapl,GLD" });
  assert.equal(response.status, 200);
  assert.equal(response.json.data.providerState, "complete");
  assert.deepEqual(response.json.data.items.map(({ symbol, resolution }) => [symbol, resolution]), [
    ["AAPL", "exact"], ["GLD", "exact"],
  ]);
  assert.equal(calls.filter(([name]) => name === "marketRates").length, 1);
  assert.equal(response.text.includes("instrumentId"), false);

  const invalid = await callHandler(handler, { url: "/api/etoro/market/rates?symbols=AAPL,AAPL" });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, "ETORO_INVALID_MARKET_QUERY");
});

test("market chart DTO exposes selected-period close points after exact resolution", async () => {
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    fetchEndpoint: async (endpointName, options) => {
      if (endpointName === "instrumentSearch") {
        assert.equal(options.params.symbol, "AAPL");
        return { data: { instrumentId: 101, symbol: "AAPL", displayName: "Apple" }, provider: providerMeta(endpointName) };
      }
      assert.equal(endpointName, "marketCandles");
      assert.deepEqual(options.params, { instrumentId: 101, direction: "asc", interval: "FourHours", candlesCount: 42 });
      return {
        data: { interval: "FourHours", points: [
          { at: "2026-07-11T00:00:00.000Z", close: 100 },
          { at: "2026-07-12T00:00:00.000Z", close: 105 },
        ] },
        provider: providerMeta(endpointName),
      };
    },
  });
  const response = await callHandler(handler, { url: "/api/etoro/market/chart?symbol=AAPL&period=1w" });
  assert.equal(response.status, 200);
  assert.equal(response.json.data.resolution, "exact");
  assert.equal(response.json.data.period, "1w");
  assert.equal(response.json.data.changePercent, 5);
  assert.deepEqual(response.json.data.points.map(({ close }) => close), [100, 105]);
  assert.equal(response.text.includes("instrumentId"), false);

  const invalid = await callHandler(handler, { url: "/api/etoro/market/chart?symbol=AAPL&period=2h" });
  assert.equal(invalid.status, 400);
});

test("status route never returns configured secret values", async () => {
  const response = await callHandler(configuredHandler(), { url: "/api/etoro/status" });

  assert.equal(response.status, 200);
  assert.equal(response.json.cachePolicy.readOnlyTtlMs, 15_000);
  assert.equal(response.json.cachePolicy.failureBackoffMs, DEFAULT_PROVIDER_FAILURE_BACKOFF_MS);
  assert.equal(response.json.cachePolicy.requestCoalescing, true);
  assert.equal(response.json.cachePolicy.storage, "server-memory");
  assert.equal(response.json.credentialStatus.providerEndpointDetails, "server-only");
  assert.equal(response.json.credentialStatus.baseUrl, undefined);
  assert.equal(response.json.provider.endpointDetails, "server-only");
  assert.equal(response.json.provider.baseUrlDetails, "server-only");
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("public-api.etoro.com"), false);
  assert.equal(response.text.includes("/api/v1/"), false);
});

test("status route reports configured read cache policy without secrets", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => ({
      ...await configuredConfig(),
      readCacheTtlMs: 30_000,
    }),
  }), { url: "/api/etoro/status" });

  assert.equal(response.status, 200);
  assert.equal(response.json.cachePolicy.readOnlyTtlMs, 30_000);
  assert.equal(response.json.credentialStatus.readCacheTtlMs, 30_000);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("public-api.etoro.com"), false);
  assert.equal(response.text.includes("/api/v1/"), false);
});

test("unexpected API errors return generic public messages without local paths or secrets", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => {
      throw new Error(
        "/Users/yogi/.config/etoro/credentials.json x-api-key=server-api-secret x-user-key=server-user-secret",
      );
    },
  }), { url: "/api/etoro/status" });

  assert.equal(response.status, 500);
  assert.equal(response.json.error.code, "UNEXPECTED_ERROR");
  assert.equal(response.json.error.message, "Unexpected server error");
  assert.equal(response.text.includes("/Users/yogi"), false);
  assert.equal(response.text.includes("credentials.json"), false);
  assert.equal(response.text.includes("server-api-secret"), false);
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("x-api-key"), false);
  assert.equal(response.text.includes("x-user-key"), false);
});

test("known config errors use fixed public messages", async () => {
  const response = await callHandler(createRequestHandler({
    loadConfig: async () => {
      const error = new Error("server-user-secret from /Users/yogi/.config/etoro/credentials.json");
      error.code = "ETORO_INVALID_CACHE_TTL";
      throw error;
    },
  }), { url: "/api/etoro/status" });

  assert.equal(response.status, 500);
  assert.equal(response.json.error.code, "ETORO_INVALID_CACHE_TTL");
  assert.equal(response.json.error.message, "Read cache TTL must be a positive integer.");
  assert.equal(response.text.includes("server-user-secret"), false);
  assert.equal(response.text.includes("/Users/yogi"), false);
});

test("read-only provider responses are cached without exposing secrets", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000 }),
    fetchEndpoint: async (endpointName) => {
      fetchCount += 1;
      return {
        data: {
          authenticated: true,
          accountRefs: {
            hasGcid: true,
            hasRealCid: true,
            hasDemoCid: true,
          },
        },
        provider: {
          endpoint: endpointName,
          method: "GET",
          path: "/api/v1/me",
          baseUrl: "https://public-api.etoro.com",
          status: 200,
          requestId: `request-${fetchCount}`,
          receivedAt: new Date().toISOString(),
          durationMs: 12,
        },
      };
    },
  });

  const first = await callHandler(handler, { url: "/api/etoro/identity" });
  const second = await callHandler(handler, { url: "/api/etoro/identity" });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(fetchCount, 1);
  assert.equal(first.json.cache.state, "miss");
  assert.equal(first.json.provider.durationMs, 12);
  assert.equal(first.json.provider.path, undefined);
  assert.equal(first.json.provider.baseUrl, undefined);
  assert.equal(first.json.provider.endpointDetails, "server-only");
  assert.equal(first.json.provider.baseUrlDetails, "server-only");
  assert.equal(second.json.cache.state, "hit");
  assert.equal(second.json.provider.durationMs, 12);
  assert.equal(second.text.includes("server-api-secret"), false);
  assert.equal(second.text.includes("server-user-secret"), false);
  assert.equal(second.text.includes("public-api.etoro.com"), false);
  assert.equal(second.text.includes("/api/v1/"), false);
});

test("read-only provider rate-limit failures use short backoff without exposing secrets", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 2_000 }),
    fetchEndpoint: async () => {
      fetchCount += 1;
      throw providerError("eToro request failed with HTTP 429", {
        code: "ETORO_PROVIDER_ERROR",
        status: 429,
        requestId: `request-${fetchCount}`,
      });
    },
  });

  const first = await callHandler(handler, { url: "/api/etoro/identity" });
  const second = await callHandler(handler, { url: "/api/etoro/identity" });

  assert.equal(first.status, 429);
  assert.equal(second.status, 429);
  assert.equal(fetchCount, 1);
  assert.equal(first.json.cache.state, "error");
  assert.equal(second.json.cache.state, "backoff");
  assert.equal(Date.parse(second.json.cache.retryAt) - Date.parse(second.json.cache.failureAt), 2_000);
  assert.equal(second.json.cache.cachedAt, null);
  assert.equal(second.json.cache.expiresAt, null);
  assert.equal(second.text.includes("server-api-secret"), false);
  assert.equal(second.text.includes("server-user-secret"), false);
});

test("read-only provider honors a longer bounded provider backoff", async () => {
  const config = await configuredConfig();
  let nowMs = Date.parse("2026-07-11T00:00:00.000Z");
  let fetchCount = 0;
  const cache = createReadOnlyProviderCache({
    ttlMs: 60_000,
    failureBackoffMs: 2_000,
    now: () => nowMs,
  });

  await assert.rejects(
    cache.fetch("identity", config, async () => {
      fetchCount += 1;
      throw providerError("rate limited", {
        code: "ETORO_PROVIDER_ERROR",
        status: 429,
        retryAfterMs: 12_000,
      });
    }),
    (error) => Date.parse(error.cache?.retryAt) - Date.parse(error.cache?.failureAt) === 12_000,
  );

  nowMs += 11_999;
  await assert.rejects(
    cache.fetch("identity", config, async () => {
      fetchCount += 1;
    }),
    (error) => error.cache?.state === "backoff",
  );
  assert.equal(fetchCount, 1);

  nowMs += 1;
  const recovered = await cache.fetch("identity", config, async () => {
    fetchCount += 1;
    return {
      data: { authenticated: true },
      provider: { endpoint: "identity" },
    };
  });
  assert.equal(fetchCount, 2);
  assert.equal(recovered.cache.state, "miss");

  const boundedCache = createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 2_000 });
  await assert.rejects(
    boundedCache.fetch("identity", config, async () => {
      throw providerError("rate limited", {
        code: "ETORO_PROVIDER_ERROR",
        status: 429,
        retryAfterMs: 120_000,
      });
    }),
    (error) => error.cache?.ttlMs === 60_000,
  );
});

test("demo portfolio route dispatches only the read-only portfolio endpoint", async () => {
  const requestedEndpoints = [];
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    fetchEndpoint: async (endpointName) => {
      requestedEndpoints.push(endpointName);
      return {
        data: {
          currency: "USD",
          positionCount: 0,
          instrumentCount: 0,
          omittedPositionCount: 0,
          incompleteValuePositionCount: 0,
          instruments: [],
          providerUpdatedAt: null,
        },
        provider: {
          endpoint: endpointName,
          method: "GET",
          path: "/api/v1/trading/info/demo/portfolio",
          baseUrl: "https://public-api.etoro.com",
          status: 200,
          requestId: "synthetic-request",
          receivedAt: new Date().toISOString(),
        },
      };
    },
  });

  const response = await callHandler(handler, { url: "/api/etoro/demo/portfolio" });

  assert.equal(response.status, 200);
  assert.deepEqual(requestedEndpoints, ["demoPortfolio"]);
  assert.equal(response.json.mode, "read-only");
  assert.equal(response.json.provider.path, undefined);
  assert.equal(response.text.includes("/api/v1/"), false);
});

test("read-only provider backoff errors never expose provider secrets or header names", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 2_000 }),
    fetchEndpoint: async () => {
      fetchCount += 1;
      throw providerError("upstream 503 x-api-key: server-api-secret x-user-key=server-user-secret", {
        code: "ETORO_PROVIDER_ERROR",
        status: 503,
        requestId: `secret-failure-${fetchCount}`,
      });
    },
  });

  const first = await callHandler(handler, { url: "/api/etoro/identity" });
  const second = await callHandler(handler, { url: "/api/etoro/identity" });

  assert.equal(first.status, 503);
  assert.equal(second.status, 503);
  assert.equal(fetchCount, 1);
  assert.equal(first.json.error.message, "eToro provider is temporarily unavailable.");
  assert.equal(second.json.error.message, "eToro provider is temporarily unavailable.");
  assert.equal(first.json.error.code, "ETORO_PROVIDER_ERROR");
  assert.equal(second.json.cache.state, "backoff");
  for (const response of [first, second]) {
    assert.equal(response.text.includes("server-api-secret"), false);
    assert.equal(response.text.includes("server-user-secret"), false);
    assert.equal(response.text.includes("x-api-key"), false);
    assert.equal(response.text.includes("x-user-key"), false);
  }
});

test("read-only provider non-backoff errors never expose provider secrets or header names", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 2_000 }),
    fetchEndpoint: async () => {
      fetchCount += 1;
      throw providerError("upstream 400 X-API-Key: server-api-secret X-User-Key=server-user-secret", {
        code: "ETORO_PROVIDER_ERROR",
        status: 400,
        requestId: `secret-client-failure-${fetchCount}`,
      });
    },
  });

  const first = await callHandler(handler, { url: "/api/etoro/identity" });
  const second = await callHandler(handler, { url: "/api/etoro/identity" });

  assert.equal(first.status, 400);
  assert.equal(second.status, 400);
  assert.equal(fetchCount, 2);
  assert.equal(first.json.error.message, "eToro provider request failed.");
  assert.equal(second.json.error.message, "eToro provider request failed.");
  assert.equal(first.json.cache, undefined);
  assert.equal(second.json.cache, undefined);
  for (const response of [first, second]) {
    assert.equal(response.text.includes("server-api-secret"), false);
    assert.equal(response.text.includes("server-user-secret"), false);
    assert.equal(response.text.includes("X-API-Key"), false);
    assert.equal(response.text.includes("X-User-Key"), false);
  }
});

test("read-only provider timeout and 5xx failures are backoff cached, but 4xx failures retry", async () => {
  const config = await configuredConfig();
  const timeoutCache = createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 1_000 });
  let timeoutFetchCount = 0;

  await assert.rejects(
    timeoutCache.fetch("identity", config, async () => {
      timeoutFetchCount += 1;
      throw providerError("eToro request timed out", {
        code: "ETORO_TIMEOUT",
        requestId: `timeout-${timeoutFetchCount}`,
      });
    }),
    (error) => error.code === "ETORO_TIMEOUT" && error.cache?.state === "error",
  );
  await assert.rejects(
    timeoutCache.fetch("identity", config, async () => {
      timeoutFetchCount += 1;
      throw providerError("unexpected second timeout fetch", { code: "ETORO_TIMEOUT" });
    }),
    (error) => error.code === "ETORO_TIMEOUT" && error.cache?.state === "backoff",
  );

  const serverErrorCache = createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 1_000 });
  let serverErrorFetchCount = 0;
  await assert.rejects(
    serverErrorCache.fetch("demoPnl", config, async () => {
      serverErrorFetchCount += 1;
      throw providerError("eToro request failed with HTTP 503", {
        code: "ETORO_PROVIDER_ERROR",
        status: 503,
      });
    }),
    (error) => error.status === 503 && error.cache?.state === "error",
  );
  await assert.rejects(
    serverErrorCache.fetch("demoPnl", config, async () => {
      serverErrorFetchCount += 1;
      throw providerError("unexpected second 5xx fetch", { code: "ETORO_PROVIDER_ERROR", status: 503 });
    }),
    (error) => error.status === 503 && error.cache?.state === "backoff",
  );

  const clientErrorCache = createReadOnlyProviderCache({ ttlMs: 60_000, failureBackoffMs: 1_000 });
  let clientErrorFetchCount = 0;
  await assert.rejects(
    clientErrorCache.fetch("identity", config, async () => {
      clientErrorFetchCount += 1;
      throw providerError("eToro request failed with HTTP 400", {
        code: "ETORO_PROVIDER_ERROR",
        status: 400,
      });
    }),
    (error) => error.status === 400 && !error.cache,
  );
  await assert.rejects(
    clientErrorCache.fetch("identity", config, async () => {
      clientErrorFetchCount += 1;
      throw providerError("eToro request failed with HTTP 400", {
        code: "ETORO_PROVIDER_ERROR",
        status: 400,
      });
    }),
    (error) => error.status === 400 && !error.cache,
  );

  assert.equal(timeoutFetchCount, 1);
  assert.equal(serverErrorFetchCount, 1);
  assert.equal(clientErrorFetchCount, 2);
});

test("cached portfolio snapshots serve stale last-good data during backoff then recover", async () => {
  let nowMs = Date.parse("2026-08-30T00:00:00.000Z");
  const config = { baseUrl: "https://public-api.etoro.com", apiKey: "server-api-secret", userKey: "server-user-secret", credentialSource: "profile:real", credentialFileLoaded: true };
  const cache = createReadOnlyProviderCache({ ttlMs: 10, failureBackoffMs: 100, now: () => nowMs });
  const first = await cache.fetch("portfolio:real", config, async () => ({ data: { environment: "real" } }));
  assert.equal(first.cache.state, "miss");
  nowMs += 11;
  let rejectFetch;
  const failure = new Promise((_, reject) => { rejectFetch = reject; });
  const leader = cache.fetch("portfolio:real", config, async () => failure);
  const follower = cache.fetch("portfolio:real", config, async () => ({ data: { shouldNotRun: true } }));
  rejectFetch(providerError("temporary upstream failure", { code: "ETORO_PROVIDER_ERROR", status: 503, requestId: "internal-only" }));
  const [stale, coalescedStale] = await Promise.all([leader, follower]);
  assert.equal(stale.cache.state, "stale");
  assert.equal(coalescedStale.cache.state, "stale");
  assert.equal(JSON.stringify(stale).includes("requestId"), false);
  nowMs += 100;
  const recovered = await cache.fetch("portfolio:real", config, async () => ({ data: { environment: "real", recovered: true } }));
  assert.equal(recovered.cache.state, "miss");
  assert.equal(recovered.data.recovered, true);
});

test("concurrent read-only provider requests are coalesced", async () => {
  let fetchCount = 0;
  const handler = createRequestHandler({
    loadConfig: configuredConfig,
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000 }),
    fetchEndpoint: async (endpointName) => {
      fetchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return {
        data: {
          currency: "USD",
          credit: 100,
          equity: 100,
          realizedPnL: 0,
          unrealizedPnL: 0,
          availableCash: 100,
          totalInvested: 0,
          calculatedUnrealizedPnL: 0,
          positionCount: 0,
          mirrorCount: 0,
          pendingOrderCount: 0,
          manualPendingOrderCount: 0,
          providerUpdatedAt: null,
        },
        provider: {
          endpoint: endpointName,
          method: "GET",
          path: "/api/v1/trading/info/demo/pnl",
          baseUrl: "https://public-api.etoro.com",
          status: 200,
          requestId: `request-${fetchCount}`,
          receivedAt: new Date().toISOString(),
        },
      };
    },
  });

  const [first, second] = await Promise.all([
    callHandler(handler, { url: "/api/etoro/demo/pnl" }),
    callHandler(handler, { url: "/api/etoro/demo/pnl" }),
  ]);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(fetchCount, 1);
  assert.equal(first.json.cache.state, "miss");
  assert.equal(second.json.cache.state, "coalesced");
  assert.equal(second.text.includes("server-api-secret"), false);
  assert.equal(second.text.includes("server-user-secret"), false);
});

test("read-only provider cache uses profile generation invalidation without credential hashing", async () => {
  let fetchCount = 0;
  let userKey = "server-user-secret-a";
  let credentialGeneration = "credential-file:1:1:1:1";
  const handler = createRequestHandler({
    loadConfig: async () => ({
      ...await configuredConfig(),
      profiles: { demo: { apiKey: "server-api-secret", userKey, configured: true, missing: [] } },
      credentialGeneration,
      missing: [],
    }),
    providerCache: createReadOnlyProviderCache({ ttlMs: 60_000 }),
    fetchEndpoint: async (endpointName) => {
      fetchCount += 1;
      return {
        data: {
          authenticated: true,
          accountRefs: {
            hasGcid: true,
            hasRealCid: true,
            hasDemoCid: true,
          },
        },
        provider: {
          endpoint: endpointName,
          method: "GET",
          path: "/api/v1/me",
          baseUrl: "https://public-api.etoro.com",
          status: 200,
          requestId: `request-${fetchCount}`,
          receivedAt: new Date().toISOString(),
        },
      };
    },
  });

  const first = await callHandler(handler, { url: "/api/etoro/identity" });
  userKey = "server-user-secret-b";
  const second = await callHandler(handler, { url: "/api/etoro/identity" });
  credentialGeneration = "credential-file:1:1:2:2";
  const third = await callHandler(handler, { url: "/api/etoro/identity" });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 200);
  assert.equal(fetchCount, 2);
  assert.equal(first.json.cache.state, "miss");
  assert.equal(second.json.cache.state, "hit");
  assert.equal(third.json.cache.state, "miss");
  assert.equal(second.text.includes("server-api-secret"), false);
  assert.equal(second.text.includes("server-user-secret-a"), false);
  assert.equal(second.text.includes("server-user-secret-b"), false);
});

test("non-GET API requests are rejected", async () => {
  const response = await callHandler(createRequestHandler(), {
    method: "POST",
    url: "/api/etoro/demo/pnl",
  });

  assert.equal(response.status, 405);
  assert.equal(response.json.error.code, "METHOD_NOT_ALLOWED");
});

test("json responses include financial-dashboard security headers", async () => {
  const response = await callHandler(createRequestHandler(), { url: "/api/health" });

  assert.equal(response.status, 200);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["referrer-policy"], "no-referrer");
  assert.equal(response.headers["cache-control"], "no-store");
});

test("static responses include restrictive browser security headers", async () => {
  const response = await callHandler(createRequestHandler(), { url: "/index.html" });

  assert.equal(response.status, 200);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["referrer-policy"], "no-referrer");
  assert.equal(response.headers["content-security-policy"].includes("frame-ancestors 'none'"), true);
  assert.equal(response.headers["content-security-policy"].includes("default-src 'self'"), true);
});

test("the configured Yogi OS origin can frame only the dashboard HTML", async () => {
  const yogiOsOrigin = "http://127.0.0.1:8766";
  const handler = createRequestHandler({ yogiOsOrigin });
  const standalone = await callHandler(createRequestHandler(), { method: "HEAD", url: "/" });
  const expectedPolicy = standalone.headers["content-security-policy"]
    .replace("frame-ancestors 'none'", `frame-ancestors ${yogiOsOrigin}`);

  for (const { method, url } of [{ method: "GET", url: "/index.html" }, { method: "HEAD", url: "/" }]) {
    const response = await callHandler(handler, { method, url });
    assert.equal(response.status, 200);
    assert.equal(response.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(response.headers["content-security-policy"], expectedPolicy);
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.text === "", method === "HEAD");
  }

  const asset = await callHandler(handler, { url: "/app.js" });
  assert.equal(asset.headers["content-security-policy"], standalone.headers["content-security-policy"]);
});

test("the Yogi OS frame opt-in rejects origins outside its canonical loopback format", () => {
  for (const yogiOsOrigin of [
    "", "http://127.0.0.1", "http://127.0.0.1:80", "http://127.0.0.1:08766",
    "http://127.0.0.1:65536", "http://127.0.0.1:8766/", "http://127.0.0.1:8766\n",
    "http://127.0.0.1:8766; frame-ancestors *", "http://localhost:8766",
    "https://127.0.0.1:8766", "http://example.test:8766",
  ]) {
    assert.throws(() => createRequestHandler({ yogiOsOrigin }), /ETORO_YOGI_OS_ORIGIN/);
  }
});

test("the Yogi OS frame opt-in does not authorize cross-origin dashboard requests", async () => {
  const yogiOsOrigin = "http://127.0.0.1:8766";
  const handler = createRequestHandler({ yogiOsOrigin });
  const response = await callHandler(handler, { headers: { origin: yogiOsOrigin } });
  assert.equal(response.status, 403);
  assert.equal(response.json.error.code, "DASHBOARD_REQUEST_FORBIDDEN");
  assert.equal(response.headers["access-control-allow-origin"], undefined);

  const remoteHost = await callHandler(handler, { url: "/", headers: { host: "example.test:4173" } });
  assert.equal(remoteHost.status, 403);
});

test("malformed URL paths return a controlled not-found response", async () => {
  const response = await callHandler(createRequestHandler(), { url: "/bad-%-path" });

  assert.equal(response.status, 404);
  assert.equal(response.json.error.code, "NOT_FOUND");
});

test("server-side modules are not served as static browser assets", async () => {
  for (const url of [
    "/server.mjs",
    "/provider-read-cache.mjs",
    "/market-views.mjs",
    "/planning-status.mjs",
    "/synthetic-fixture.mjs",
    "/trade-preview.mjs",
  ]) {
    const response = await callHandler(createRequestHandler(), { url });
    assert.equal(response.status, 404, url);
    assert.equal(response.json.error.code, "NOT_FOUND", url);
  }
});

test("fixed public research routes reject account inputs and stay offline with Yogi OS offline adapters", async () => {
  for (const route of ["/api/research/market-history", "/api/research/fx-history", "/api/research/filing-history", "/api/research/annual-facts", "/api/research/crypto-history", "/api/research/public-universe"]) {
    let reads = 0;
    const fetchPublic = async (...args) => { reads++; assert.equal(args.length, 0); return { synthetic: true }; };
    const options = { fetchMarketHistory: fetchPublic, fetchFxHistory: fetchPublic, fetchFilingHistory: fetchPublic, fetchPublicUniverse: fetchPublic, fetchAnnualFacts: fetchPublic, fetchCryptoHistory: fetchPublic, loadConfig: () => assert.fail("account config") };
    const handler = createRequestHandler(options);
    const offline = createRequestHandler({ ...options, loadConfig: loadOfflineEtoroConfig, fetchEndpoint: denyOfflineProviderFetch });
    assert.equal((await callHandler(offline, { url: route })).status, 503);
    assert.equal((await callHandler(handler, { url: route + "?symbol=AAA" })).status, 400);
    assert.equal((await callHandler(handler, { url: route, headers: { "content-length": "1" } })).status, 400);
    assert.equal((await callHandler(handler, { url: route, headers: { origin: "https://external.invalid" } })).status, 403);
    assert.equal((await callHandler(handler, { url: route, method: "POST" })).status, 405);
    assert.equal(reads, 0);
    assert.deepEqual((await callHandler(handler, { url: route })).json, { ok: true, data: { synthetic: true } });
    assert.equal(reads, 1);
  }
});

test("private receipt checks require an explicit local request and expose only summary fields", async () => {
  const url = "/api/research/eodhd-evidence", method = "POST";
  const origin = "http://localhost:4173", headers = { origin, "x-market-request": "1" };
  const summary = { status: "partial", from: "2026-12-09", to: "2026-12-22", latestAt: "2026-12-21T12:00:00.000Z",
    listings: 10, identities: 3, prices: 2, bars: 5, splits: 1, splitEvents: 0, dividends: 2, dividendEvents: 2, rejected: 1, conflicts: 0 };
  let reads = 0, accounts = 0;
  const options = {
    loadConfig: () => { accounts++; },
    readEodhdEvidence: async (...args) => {
      reads++;
      assert.equal(args.length, 0);
      return { ...summary, detail: "private" };
    }
  };
  const handler = createRequestHandler(options);
  for (const [overrides, status] of [
    [{ method: "GET" }, 405], [{ headers: { origin } }, 403], [{ headers: { "x-market-request": "1" } }, 403],
    [{ headers: { ...headers, host: "external.invalid" } }, 403],
    [{ headers: { ...headers, origin: "http://localhost:3000" } }, 403],
    [{ url: url + "?file=private" }, 400], [{ body: "private" }, 400],
    [{ headers: { ...headers, "transfer-encoding": "chunked" } }, 400]
  ]) assert.equal((await callHandler(handler, { method, url, headers, ...overrides })).status, status);
  for (const offline of [{ loadConfig: loadOfflineEtoroConfig }, { fetchEndpoint: denyOfflineProviderFetch }]) {
    assert.equal((await callHandler(createRequestHandler({ ...options, ...offline }), { method, url, headers })).status, 503);
  }
  assert.equal(reads, 0);
  assert.deepEqual((await callHandler(handler, { method, url, headers })).json, { ok: true, data: summary });
  assert.equal(reads, 1);
  assert.equal(accounts, 0);
  for (const readEodhdEvidence of [() => { throw new Error("private"); },
    () => ({ ...summary, latestAt: "private" }), () => ({ ...summary, bars: { detail: "private" } })]) {
    const failed = await callHandler(createRequestHandler({ readEodhdEvidence }), { method, url, headers });
    assert.equal(failed.status, 503);
    assert.deepEqual(failed.json, { ok: false, error: { code: "EVIDENCE_UNAVAILABLE" } });
  }
});

test("annual research distinguishes admission from throttling without exposing upstream details", async () => {
  for (const [status, code] of [[403, "FACTS_ACCESS_DENIED"], [429, "FACTS_RATE_LIMITED"], [503, "FACTS_UNAVAILABLE"]]) {
    const handler = createRequestHandler({ fetchAnnualFacts: () => { throw Object.assign(new Error("private"), { status }); } });
    const result = await callHandler(handler, { url: "/api/research/annual-facts" });
    assert.equal(result.status, status);
    assert.deepEqual(result.json, { ok: false, error: { code } });
  }
});
