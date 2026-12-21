// Bounded per-listing snapshots, separate from accounts and credentials.
// Checksums detect accidental corruption, not forgery by the computer owner.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { MarketIssue, recheckSample, samples } from "./market-actions.mjs";

const metadata = {
  schema: 1, source: "https://eodhd.com/api/", feeds: ["fundamentals?filter=General", "eod", "splits", "div"],
  from: "2015-12-31", to: "2026-12-18", period: "US regular daily",
  terms: "https://eodhd.com/financial-apis/terms-conditions",
  use: "Public demonstration, private individual analysis only",
  basis: "USD raw close, provider split and dividend adjusted close, split only to interval end, historical USD distributions",
  publishedAt: null
};
const limit = 750_000;
const digest = sample => createHash("sha256").update(JSON.stringify(sample)).digest("hex");
const safeFile = stat => stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o600;

async function inspect(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}

async function directory(home = userInfo().homedir, create = false) {
  const parent = await lstat(home);
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o022) ||
      await realpath(home) !== home) throw new Error();
  const root = join(home, ".etoro-dashboard-market");
  if (create) {
    try { await mkdir(root, { mode: 0o700 }); }
    catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  const dir = await inspect(root);
  if (!dir) return null;
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o7777) !== 0o700) throw new Error();
  return root;
}

async function readPrivate(path, maxSize) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!safeFile(stat) || !stat.size || stat.size > maxSize) throw new Error();
    const bytes = Buffer.alloc(stat.size);
    if ((await file.read(bytes)).bytesRead !== bytes.length) throw new Error();
    return bytes.toString("utf8");
  } finally { await file.close(); }
}

// Standalone, value-blind readiness check. No Dashboard route uses this.
// A valid file is not evidence of subscription, entitlement or consent.
export async function marketConfigStatus(home) {
  try {
    const root = await directory(home);
    if (!root) return "missing";
    const key = join(root, "eodhd.key");
    if (!await inspect(key)) return "missing";
    const text = await readPrivate(key, 256);
    return /^[A-Za-z0-9._-]{12,240}\n?$/.test(text) ? "configured-unverified" : "invalid";
  } catch { return "invalid"; }
}

function edition(sample, receivedAt) {
  const value = { metadata, listing: sample.symbol + ".US", receivedAt, sample };
  return { ...value, checksum: digest(value) };
}

function check(record, symbol, now) {
  const { receivedAt } = record;
  if (!(Date.parse(receivedAt) <= now) || new Date(receivedAt).toISOString() !== receivedAt ||
      receivedAt < "2026-01-01T00:00:00.000Z") throw new Error();
  const value = edition(recheckSample(symbol, record.sample, Date.parse(receivedAt)), receivedAt);
  if (JSON.stringify(value) !== JSON.stringify(record)) throw new Error();
  return value;
}

export function marketStore(home) {
  async function read(symbol, now) {
    if (!samples.includes(symbol)) throw new Error();
    const root = await directory(home);
    if (!root) return null;
    const path = join(root, symbol + "-v1.json");
    if (!await inspect(path)) return null;
    const raw = await readPrivate(path, limit);
    const { current, previous } = JSON.parse(raw);
    const verified = check(current, symbol, now);
    const prior = previous === null ? null : check(previous, symbol, now);
    if (prior && prior.receivedAt >= verified.receivedAt) throw new Error();
    // An incomplete recheck is unsafe too. The evidence could have been
    // rejected just before a process crash or a disk failure.
    const blocked = !!(await inspect(path + ".checking") || await inspect(path + ".blocked"));
    return { current: verified, previous: prior, bytes: Buffer.byteLength(raw), blocked };
  }

  async function save(sample, receivedAt, old, signal) {
    let handle, temp;
    const { symbol } = sample;
    try {
      if (!samples.includes(symbol)) throw new Error();
      const root = await directory(home, true);
      const path = join(root, symbol + "-v1.json");
      temp = path + ".part";
      const part = await inspect(temp);
      if (part) {
        if (!safeFile(part) || Date.now() - part.mtimeMs < 300_000) throw new Error();
        await unlink(temp);
      }
      handle = await open(temp, "wx", 0o600);
      const stat = await inspect(path);
      if (stat && !safeFile(stat)) throw new Error();
      // Refuse to overwrite a concurrent replacement or a corrupt edition.
      const actual = await read(symbol, Date.parse(receivedAt));
      if (old?.current.checksum !== actual?.current.checksum ||
          (old && old.current.receivedAt >= receivedAt)) throw new Error();
      const changed = old && digest(sample) !== digest(old.current.sample);
      const value = { current: edition(sample, receivedAt), previous: changed ? old.current : old?.previous ?? null };
      const raw = JSON.stringify(value);
      if (Buffer.byteLength(raw) > limit) throw new Error();
      await handle.writeFile(raw, { signal });
      await handle.sync();
      if (!safeFile(await handle.stat()) || await readPrivate(temp, limit) !== raw) throw new Error();
      signal.throwIfAborted();
      await rename(temp, path);
      temp = null;
      return { ...value, bytes: Buffer.byteLength(raw) };
    } catch {
      throw new MarketIssue("Storage unavailable");
    } finally {
      await handle?.close().catch(() => {});
      if (handle && temp) await unlink(temp).catch(() => {});
    }
  }
  // Reserve the symbol before receiving new evidence. Failure to persist a
  // conflict afterwards cannot accidentally restore an earlier eligible link.
  async function beginCheck(symbol, prior, now) {
    if (!samples.includes(symbol)) throw new Error();
    const root = await directory(home);
    const path = join(root, symbol + "-v1.json");
    const checking = path + ".checking", blocked = path + ".blocked";
    const guard = await inspect(checking);
    if (guard) {
      // Longer than the entire download deadline. Convert abandoned checks
      // to conflicts before any further attempt, without an unguarded gap.
      if (!safeFile(guard) || Date.now() - guard.mtimeMs < 300_000) throw new Error();
      await rename(checking, blocked);
    }
    const file = await open(checking, "wx", 0o600);
    try { await file.sync(); }
    finally { await file.close(); }
    const conflict = await inspect(blocked);
    if (conflict && !safeFile(conflict)) throw new Error();
    if ((await read(symbol, now)).current.checksum !== prior.current.checksum) throw new Error();
    return async outcome => {
      if (outcome === "conflict") {
        await rename(checking, blocked);
        return true;
      }
      if (outcome === "verified" && conflict) await unlink(blocked);
      await unlink(checking);
      return outcome !== "verified" && !!conflict;
    };
  }
  return { read, save, beginCheck };
}

// Local CLI only, after stopping all owning sessions. Never replace previous
// quarantine evidence or accept a path from the caller. Keep one slot per
// fixed symbol until its owner has inspected and moved it out of this root.
export async function quarantineSample(symbol, home) {
  if (!samples.includes(symbol)) throw new Error();
  const root = await directory(home);
  if (!root) throw new Error();
  const path = join(root, symbol + "-v1.json");
  if (!safeFile(await lstat(path)) || await inspect(path + ".part") || await inspect(path + ".checking")) throw new Error();
  const conflict = await inspect(path + ".blocked");
  if (conflict && !safeFile(conflict)) throw new Error();
  const destination = join(root, symbol + "-quarantine");
  await mkdir(destination, { mode: 0o700 });
  await rename(path, join(destination, "saved-v1.json"));
  if (conflict) await rename(path + ".blocked", join(destination, "saved-v1.json.blocked"));
}
