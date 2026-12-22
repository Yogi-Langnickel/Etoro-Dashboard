// Optional, read-only reuse of locally acquired public-market evidence.
// No provider requests, account data, credentials or write access.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { acceptReceipt, reconcile, roster } from "./eodhd-receipts.mjs";

const archive = fileURLToPath(new URL("../../.finance-brief-private", import.meta.url));
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);

function check(ok) {
  if (!ok) throw new Error("Evidence unavailable");
}

async function directory(path) {
  const stat = await lstat(path);
  check(stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o700 &&
    await realpath(path) === path);
  return path;
}

async function read(path, limit) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 &&
      (stat.mode & 0o7777) === 0o600 && stat.size > 0 && stat.size <= limit);
    const bytes = Buffer.alloc(stat.size + 1);
    check((await file.read(bytes)).bytesRead === stat.size);
    return bytes.subarray(0, stat.size);
  } finally { await file.close(); }
}

// Both receipt envelopes and provider rows are flat. Reject duplicate keys
// (including escaped equivalents) before any fields can be used.
function parse(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  let keys;
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    const token = match[0];
    if (token === "{") {
      check(!keys);
      keys = new Set();
    } else if (token === "}") keys = null;
    else if (/^\s*:/.test(text.slice(match.index + token.length))) {
      const name = JSON.parse(token);
      check(!keys.has(name));
      keys.add(name);
    }
  }
  return value;
}

async function collect(root, now, stocks) {
  await directory(root);
  const recurring = await directory(join(root, ".recurring"));
  const receipts = await directory(join(recurring, "receipts"));
  let rejected = 0;
  for (let i = 0; i < 14; i++) {
    const day = utcDay(now - i * 86400000);
    const dir = join(receipts, day);
    try { await directory(dir); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    let entries = 0, count = 0;
    for await (const { name } of await opendir(dir)) {
      check(++entries <= 1000);
      if (!/^eodhd-[0-9a-f]{32}\.json$/.test(name)) continue;
      check(++count <= 20);
      try {
        const record = parse(await read(join(dir, name), 4096));
        const body = await read(join(dir, name.replace(/\.json$/, ".body")), 65536);
        check(createHash("sha256").update(body).digest("hex") === record.body_sha256);
        acceptReceipt(stocks, record, parse(body), day, now);
      } catch { rejected++; }
    }
  }
  return rejected;
}

export async function evidenceReport(root = archive, now = Date.now()) {
  const summary = {
    status: "unavailable", from: utcDay(now - 13 * 86400000), to: utcDay(now), latestAt: null,
    listings: 10, identities: 0, prices: 0, bars: 0, splits: 0, splitEvents: 0,
    dividends: 0, dividendEvents: 0, rejected: 0, conflicts: 0
  };
  const stocks = roster();
  try { summary.rejected = await collect(root, now, stocks); }
  catch { return { summary, coverage: [] }; }
  const coverage = stocks.map(s => {
    const diagnostic = reconcile(s);
    if (s.conflict) summary.conflicts++;
    if (s.conflict || !s.identity) return { listing: s.id, status: s.conflict ? "conflict" : "unverified" };
    summary.status = "partial";
    summary.identities++;
    const iso = new Date(s.latest).toISOString();
    if (!summary.latestAt || iso > summary.latestAt) summary.latestAt = iso;
    if (s.eod.size) summary.prices++;
    if (s.windows.splits.length) summary.splits++;
    if (s.windows.dividends.length) summary.dividends++;
    summary.bars += s.eod.size;
    summary.splitEvents += s.splits.size;
    summary.dividendEvents += s.dividends.size;
    const dates = [...s.eod.keys()].sort();
    return {
      listing: s.id, status: "partial", bars: dates.length, first: dates[0] ?? null, last: dates.at(-1) ?? null,
      splitRows: s.windows.splits.length ? s.splits.size : null,
      dividendRows: s.windows.dividends.length ? s.dividends.size : null, ...diagnostic
    };
  });
  return { summary, coverage };
}

// Browser boundary. Never export listing-level records, values or paths.
export async function readEodhdEvidence() {
  return (await evidenceReport()).summary;
}
