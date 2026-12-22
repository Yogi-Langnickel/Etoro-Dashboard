import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmod, link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evidenceReport } from "../src/eodhd-evidence.mjs";

const now = Date.parse("2026-12-22T12:00:00.000Z");
const day = "2026-12-22";
const prior = "2026-12-21";
const stock = { listing_id: "XASX:MND", vendor_symbol: "MND.AU" };
const directory = [
  { Code: "MND", Isin: "AU000000MND5", Currency: "AUD", Type: "Common Stock", Exchange: "AU", Country: "Australia" },
  { Code: "TNE", Isin: "AU000000TNE8", Currency: "AUD", Type: "Common Stock", Exchange: "AU", Country: "Australia" }
];
const cash = { date: day, currency: "AUD", unadjustedValue: 2, value: 1 };
const bar = (date, close, adjusted) => ({
  date, close, adjusted_close: adjusted, high: close + 1, low: close - 1, open: close, volume: 123
});

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "research-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, ".recurring", "receipts", day);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const report = () => evidenceReport(root, now);
  async function add(endpoint, rows, overrides = {}) {
    const stem = join(dir, "eodhd-" + randomUUID().replaceAll("-", ""));
    const catalog = endpoint === "exchange-symbol-list";
    const to = catalog ? null : endpoint === "eod" ? rows[0]?.date ?? day : day;
    const from = catalog ? null : endpoint === "eod" ? to : "2026-06-25";
    const path = catalog ? "exchange-symbol-list/AU?symbols=MND%2CTNE" :
      (endpoint === "dividends" ? "div" : endpoint) + "/MND.AU?from=" + from + "&to=" + to;
    const body = typeof rows === "string" ? rows : JSON.stringify(rows);
    const r = {
      endpoint, from, to, date_from: from, date_to: to, provider: "EODHD", edition_id: "recurring",
      source_tier: "Free-sized standard allowance", launch_agent: "local.financebrief.recurring",
      payload_valid: true, http_status: 200, error_code: null, provider_published_at_utc: null,
      requested_at_utc: day + "T07:00:00Z", retrieved_at_utc: day + "T07:00:01.234567Z", outcome: "usable",
      request_url: "https://eodhd.com/api/" + path + "&fmt=json",
      body_sha256: createHash("sha256").update(body).digest("hex"),
      ...(catalog ? { listing_id: "CATALOG:AU", vendor_symbol: "AU" } : stock), ...overrides
    };
    await writeFile(stem + ".json", JSON.stringify(r), { mode: 0o600 });
    await writeFile(stem + ".body", body, { mode: 0o600 });
    return stem;
  }
  const catalog = (rows = directory) => add("exchange-symbol-list", rows);
  return { root, dir, add, catalog, report };
}

test("only aggregate evidence crosses the summary boundary, cash uses then-share units", async t => {
  const { report, add, catalog } = await fixture(t);
  await catalog();
  await add("eod", [bar(prior, 100, 98)]);
  await add("eod", [bar(day, 101, 101)]);
  await add("eod", [bar(day, 101, 101)]);
  await add("splits", []);
  await add("dividends", [cash]);
  await add("dividends", [cash]);
  const { summary, coverage } = await report();
  assert.deepEqual(summary, {
    status: "partial", from: "2026-12-09", to: day, latestAt: day + "T07:00:01.234Z",
    listings: 10, identities: 2, prices: 1, bars: 2, splits: 1, splitEvents: 0,
    dividends: 1, dividendEvents: 1, rejected: 0, conflicts: 0
  });
  const mnd = coverage.find(s => s.listing === stock.listing_id);
  assert.equal(mnd.eventChecks, 1);
  assert.equal(mnd.splitRows, 0);
  assert.equal(coverage.find(s => s.listing === "XASX:TNE").splitRows, null);
});

test("missing catalogue or older receipts cannot establish coverage", async t => {
  const { report, add, dir, catalog } = await fixture(t);
  await add("splits", []);
  assert.equal((await report()).summary.splits, 0);
  await catalog();
  await rename(dir, join(dir, "..", "2026-12-08"));
  assert.equal((await report()).summary.status, "unavailable");
});

test("conflicting identities, daily revisions and missing events withhold disputed lines", async t => {
  for (const kind of ["currency", "exchange", "isin", "type", "duplicate", "revision", "missing", "simultaneous"]) {
    const { report, add, catalog } = await fixture(t);
    await catalog();
    await add("dividends", [cash]);
    if (kind === "revision") {
      await add("eod", [bar(day, 10, 10)]);
      await add("eod", [bar(day, 11, 11)]);
    } else if (kind === "missing") await add("dividends", []);
    else if (kind === "simultaneous") await add("splits", [{ date: day, split: "2/1" }]);
    else if (kind === "duplicate") await catalog([directory[0], directory[0]]);
    else {
      const field = { currency: "Currency", exchange: "Exchange", isin: "Isin", type: "Type" }[kind];
      await catalog([{ ...directory[0], [field]: "wrong" }, directory[1]]);
    }
    const { summary } = await report();
    assert.equal(summary.conflicts, kind === "duplicate" ? 2 : 1, kind);
    assert.equal(summary.dividends, 0);
    assert.equal(summary.prices, 0);
  }
});

test("split diagnostics need adjacent dates and both action windows; reject inconsistent factors", async t => {
  for (const [start, adjusted, checks, conflicts] of [[prior, 50, 1, 0], [prior, 51, 0, 1], ["2026-12-18", 51, 0, 0]]) {
    const { report, add, catalog } = await fixture(t);
    await catalog();
    await add("eod", [bar(start, 100, adjusted)]);
    await add("eod", [bar(day, 52, 52)]);
    await add("splits", [{ date: day, split: "2/1" }]);
    assert.equal((await report()).coverage.find(s => s.listing === stock.listing_id).checks, 0);
    await add("dividends", []);
    const { summary, coverage } = await report();
    assert.equal(summary.conflicts, conflicts);
    assert.equal(coverage.find(s => s.listing === stock.listing_id).eventChecks ?? 0, checks);
  }
});

test("reject malformed prices, actions, ambiguous JSON, invalid receipts and incorrect routes", async t => {
  const { report, add, catalog } = await fixture(t);
  await catalog();
  await add("eod", []);
  await add("eod", [{ ...bar(day, 3, 3), low: 6 }]);
  await add("eod", [bar(day, 3, "3")]);
  await add("dividends", [cash, cash]);
  await add("dividends", [{ ...cash, currency: "USD" }]);
  await add("dividends", [{ ...cash, date: "2026-09-31" }]);
  await add("dividends", [{ ...cash, date: "2026-06-24" }]);
  await add("splits", [{ date: day, split: "2/0" }]);
  await add("splits", '[{"date":"2026-12-22","split":"3/1","spl\\u0069t":"2/1"}]');
  await add("splits", [], { retrieved_at_utc: day + "T13:00:00Z" });
  await add("splits", [], { requested_at_utc: prior + "T23:00:00Z" });
  await add("splits", [], { body_sha256: "wrong" });
  await add("splits", [], { request_url: "https://invalid.example/" });
  await add("splits", [], { vendor_symbol: "TNE.AU" });
  await add("splits", [], { http_status: 403 });
  await add("splits", [], { payload_valid: false });
  await add("splits", [], { date_from: prior });
  const { summary } = await report();
  assert.equal(summary.rejected, 17);
  assert.equal(summary.splits + summary.dividends + summary.prices, 0);
});

test("reject symlinks, hardlinks, unsafe permissions, oversized bodies and excessive daily requests", async t => {
  const { report, root, dir, add, catalog } = await fixture(t);
  const stem = await catalog();
  await chmod(stem + ".json", 0o644);
  const body = (await add("splits", [])) + ".body";
  await link(body, join(dir, "alias"));
  const other = (await add("splits", [])) + ".body";
  await rename(other, join(dir, "target"));
  await symlink(join(dir, "target"), other);
  await add("splits", " ".repeat(65536) + "[]");
  assert.equal((await report()).summary.rejected, 4);
  await catalog();
  await chmod(dir, 0o755);
  assert.equal((await report()).summary.status, "unavailable");
  await chmod(dir, 0o700);
  assert.equal((await report()).summary.identities, 2);
  await rename(dir, join(root, "moved"));
  await symlink(join(root, "moved"), dir);
  assert.equal((await report()).summary.status, "unavailable");
  await rm(dir);
  await rename(join(root, "moved"), dir);
  for (let i = 0; i < 16; i++) await add("splits", []);
  assert.equal((await report()).summary.status, "unavailable");
});
