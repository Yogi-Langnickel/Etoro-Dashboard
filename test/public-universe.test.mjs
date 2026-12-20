import test from "node:test";
import assert from "node:assert/strict";
import { createPublicUniverseReader } from "../src/public-universe.mjs";

const now = () => Date.parse("2026-07-01T01:00:00.000Z");
const base = {
  Ticker: "SYN", "Security Name": "Domestic", "SEC Name": "Synthetic, Inc.", "SEC Company Name": "Synthetic, Inc.",
  CIK: "123", Exchange: "NYSE", "SEC Exchange": "NYSE", "SEC Exchanges": "Nasdaq, NYSE",
  "SEC Tickers": "SYNB, SYN", "Security Type": "Common Stock", "SIC Code": "3663.0", "Latest Annual Form": "10-K",
  "Profile Fetched": "2026-06-01", "Entity Type": "operating", Unknown: 'ignore "unsupported"\ncolumns',
  "Revenue FY-1": "500", "Gross Margin %": "42"
};
const flows = ["Revenue", "NetIncome", "GrossProfit", "OperatingIncome", "OCF", "CapEx", "Dividends", "Buybacks"];
const balances = ["Cash", "Assets", "Liabilities", "Equity", "AssetsCurrent", "LiabilitiesCurrent"];
for (const key of [...flows, ...balances]) {
  base[key] = key === "NetIncome" ? "-24000000.0" : key === "Buybacks" ? "0.0" : "4010000000.00";
  base[key + (flows.includes(key) ? " Period End" : " As Of")] = flows.includes(key) ? "2025-12-31" : "2026-03-31";
}
const escape = text => '"' + text.replaceAll('"', '""') + '"';
const csv = (...patches) => [Object.keys(base).join(","), ...patches.map(patch =>
  Object.values({ ...base, ...patch }).map(escape).join(","))].join("\r\n") + "\r\n";
const read = text => createPublicUniverseReader({ now, fetchImpl: () => new Response(text) })();

test("independent market CSV matches exact ticker and venue pairs and preserves each source date", async () => {
  const data = await read(csv({}));
  const [row] = data.rows;
  assert.equal(row.cik, 123);
  assert.equal(row.name, "Synthetic, Inc.");
  assert.deepEqual(row.facts.net, { value: -24000000, end: "2025-12-31" });
  assert.equal(row.facts.buybacks.value, 0);
  assert.equal(row.facts.assets.end, "2026-03-31");
  assert.equal(Object.keys(row.facts).length, 14);
  assert.doesNotMatch(JSON.stringify(row), /FY-1|Margin|Unknown|unsupported/);
});

test("secondary issuer, security type, ambiguity and CSV structure gates fail closed", async () => {
  for (const patch of [
    { "SEC Name": "Conflict" }, { "SEC Exchanges": "NYSE, Nasdaq" }, { "SEC Tickers": "SYN, SYN" },
    { "Security Type": "ADR" }, { "Entity Type": "investment" }, { "Latest Annual Form": "20-F" },
    { CIK: "123.5" }, { "Profile Fetched": "2026-02-30" }, { Exchange: "NYSE American" }, { "SEC Exchange": "Nasdaq" }
  ]) await assert.rejects(read(csv(patch)), { status: 503 });
  for (const raw of [csv({}, { CIK: "11" }), csv({}) + '"broken', csv({}) + "missing,fields\n",
    csv({}).replace("Ticker", "CIK"), csv({}).replace('"SYN"', '"SYN"oops')]) {
    await assert.rejects(read(raw), { status: 503 });
  }
});

test("independent gaps and scope limitations do not silently become zero or a repaired scale", async () => {
  const [row] = (await read(csv({
    NetIncome: "3511.0", "Assets As Of": "2026-02-30", Equity: "1e7", "Cash As Of": "2026-08-01", Dividends: "1.9"
  }))).rows;
  assert.deepEqual(row.scaleFlags, ["net"]);
  for (const key of ["net", "assets", "cash", "equity", "dividends"]) assert.ok(!Object.hasOwn(row.facts, key));
  assert.equal(row.facts.revenue.value, 4010000000);
  for (const code of ["", "6021.0", "6700"]) {
    const [bank] = (await read(csv({ "SIC Code": code }))).rows;
    assert.equal(bank.omitRevenue, true);
    assert.equal(bank.facts.revenue, undefined);
    assert.equal(bank.facts.net.value, -24000000);
  }
});

test("one bounded request coalesces, respects Retry-After, omits credentials and refuses redirects", async () => {
  let calls = 0, time = now();
  const load = createPublicUniverseReader({ now: () => time, fetchImpl: async (url, options) => {
    assert.equal(url, "https://raw.githubusercontent.com/JANalytics/us-stock-universe/main/us_listed_companies.csv");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    assert.equal(options.method, "GET");
    if (++calls === 1) return new Response("private", { status: 429, headers: { "retry-after": "1800" } });
    return new Response(csv({}));
  } });
  await assert.rejects(load(), { status: 429, message: "Public company data unavailable" });
  time += 1799000;
  await assert.rejects(load(), { status: 429 });
  time += 1000;
  const [a, b] = await Promise.all([load(), load()]);
  assert.equal(a, b);
  assert.equal(await load(), a);
  assert.equal(calls, 2);
  for (const fetchImpl of [() => new Promise(() => {}), () => new Response(csv({}), { headers: { "content-length": "10000001" } })]) {
    await assert.rejects(createPublicUniverseReader({ now, fetchImpl, timeoutMs: 30 })(), { status: 503 });
  }
});

test("foreign profiles supply separate listing evidence only, never assumed USD facts or depositary conversions", async () => {
  const foreign = { Ticker: "OTH", "SEC Tickers": "OTH", "SEC Exchanges": "NYSE", CIK: "456",
    "Latest Annual Form": "20-F", "Security Type": "Ordinary Shares", "Security Name": "Synthetic Ordinary Shares" };
  const input = patch => csv({}, { ...foreign, ...patch });
  const response = await read(input({}));
  assert.equal(response.rows.length, 1);
  assert.deepEqual(response.foreign, [{ symbol: "OTH", exchange: "NYSE", name: "Synthetic, Inc.",
    cik: 456, profileDate: "2026-06-01", form: "20-F" }]);
  for (const patch of [{ "Security Name": "Synthetic ADR" }, { "Security Name": "Ordinary Shares Class A" },
    { "Security Type": "ADR" }, { "SEC Exchange": "Nasdaq" }]) assert.deepEqual((await read(input(patch))).foreign, []);
});
