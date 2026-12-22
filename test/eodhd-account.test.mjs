import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmod, link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { marketConfigStatus } from "../src/eodhd-account.mjs";

const synthetic = "API_TOKEN=synthetic-test-only";
const today = new Date().toISOString().slice(0, 10);
const account = { subscriptionType: "free", subscriptionMode: "free", apiRequestsDate: today,
  apiRequests: "8", dailyRateLimit: "20", extraLimit: 999, private: "synthetic-test-only" };

async function sandbox(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "synthetic-eodhd-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const folder = join(home, ".config", "finance-brief");
  const file = join(folder, "eodhd-token");
  await mkdir(folder, { recursive: true, mode: 0o755 });
  await writeFile(file, synthetic + "\n", { mode: 0o600 });
  return { home, folder, file };
}

test("offline check uses only the existing owner-only Finance Brief file", async t => {
  const { home, folder, file } = await sandbox(t);
  const get = t.mock.method(https, "get", () => { throw new Error(); });
  const check = () => marketConfigStatus("--check", home);
  for (const text of [synthetic, synthetic + "\r\n", synthetic + "\n"]) {
    await writeFile(file, text);
    assert.deepEqual(await check(), { status: "configured-unverified" });
  }
  for (const text of ["", "synthetic-test-only", "API_TOKEN=short", synthetic + "\n\n", synthetic + "\n" + synthetic,
    synthetic + "!", synthetic + "x".repeat(250), synthetic + "x".repeat(350)]) {
    await writeFile(file, text);
    assert.deepEqual(await check(), { status: "invalid" });
  }
  await writeFile(file, synthetic);
  await chmod(folder, 0o775);
  assert.equal((await check()).status, "invalid");
  await chmod(folder, 0o755);
  await chmod(file, 0o644);
  assert.equal((await check()).status, "invalid");
  await chmod(file, 0o600);
  await rename(folder, folder + "-moved");
  await symlink(folder + "-moved", folder);
  assert.equal((await check()).status, "invalid");
  await rm(folder);
  await rename(folder + "-moved", folder);
  const other = join(home, "other");
  await link(file, other);
  assert.equal((await check()).status, "invalid");
  await rm(file);
  await symlink(other, file);
  assert.equal((await check()).status, "invalid");
  await rm(file);
  await mkdir(join(home, ".etoro-dashboard-market"), { mode: 0o700 });
  await writeFile(join(home, ".etoro-dashboard-market", "eodhd.key"), "synthetic-test-only", { mode: 0o600 });
  assert.equal((await marketConfigStatus("--usage", home)).status, "missing");
  assert.equal(get.mock.callCount(), 0);
});

function reply(t) {
  let body, code;
  const get = t.mock.method(https, "get", (options, done) => {
    const response = Readable.from([Buffer.from(body)]);
    response.statusCode = code;
    done(response);
    return new EventEmitter();
  });
  return async (home, value, status = 200) => {
    code = status;
    body = typeof value === "string" ? value : JSON.stringify(value);
    const before = get.mock.callCount();
    const result = await marketConfigStatus("--usage", home);
    assert.equal(get.mock.callCount(), before + 1);
    const [options] = get.mock.calls[before].arguments;
    assert.equal(options.hostname, "eodhd.com");
    assert.equal(options.path, "/api/user?fmt=json&api_token=synthetic-test-only");
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.ok(options.signal instanceof AbortSignal);
    return result;
  };
}

test("one User API read, no private data, no metered quota even with extras or UTC rollover", async t => {
  const { home } = await sandbox(t);
  const request = reply(t);
  const expected = { status: "authenticated-free", dayUTC: today, used: 8, dailyLimit: 20, dashboardMeteredBudget: 0 };
  assert.deepEqual(await request(home, account), expected);
  assert.deepEqual(await request(home, { ...account, apiRequestsDate: "2020-01-01", apiRequests: 20 }),
    { ...expected, used: 0 });
  for (const change of [{ subscriptionMode: "trial" }, { subscriptionType: "paid" }, { dailyRateLimit: 100000 }]) {
    assert.deepEqual(await request(home, { ...account, ...change }), { status: "plan-unverified" });
  }
});

test("ambiguous counters, errors, redirects and oversized bodies fail closed without leaking", async t => {
  const { home } = await sandbox(t);
  const request = reply(t);
  for (const change of [{ apiRequestsDate: "2026-02-29" }, { apiRequestsDate: "2999-01-01" },
    { apiRequests: null }, { apiRequests: true }, { apiRequests: -1 }, { apiRequests: " 7" },
    { apiRequests: 21 }, { apiRequests: 0.5 }, { dailyRateLimit: [] }, { subscriptionMode: undefined }]) {
    assert.deepEqual(await request(home, { ...account, ...change }), { status: "invalid-response" });
  }
  for (const text of ["synthetic-test-only", JSON.stringify({ ...account, extra: "x".repeat(65_536) }),
    '{"api\\u0052equests":1,' + JSON.stringify(account).slice(1)]) {
    assert.deepEqual(await request(home, text), { status: "invalid-response" });
  }
  for (const [code, status] of [[302, "provider-unavailable"], [401, "authentication-failed"], [402, "quota-limited"],
    [403, "access-denied"], [429, "rate-limited"], [503, "provider-unavailable"]]) {
    assert.deepEqual(await request(home, "synthetic-test-only", code), { status });
  }
});

test("transport failure is redacted and diagnostics prevent the request", async t => {
  const { home } = await sandbox(t);
  const get = t.mock.method(https, "get", options => { throw new Error(options.path); });
  assert.deepEqual(await marketConfigStatus("--usage", home), { status: "provider-unavailable" });
  const prior = process.env.NODE_DEBUG;
  try {
    process.env.NODE_DEBUG = "http";
    assert.deepEqual(await marketConfigStatus("--usage", home), { status: "diagnostics-enabled" });
  } finally {
    if (prior === undefined) delete process.env.NODE_DEBUG;
    else process.env.NODE_DEBUG = prior;
  }
  assert.equal(get.mock.callCount(), 1);
});
