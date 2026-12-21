import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filingCache } from "../src/filing-cache.mjs";

const range = bytes => [0, bytes.byteLength - 1, createHash("sha256").update(bytes).digest("hex")];
const file = Uint8Array.of(17, 18, 19), metadata = Uint8Array.of(33, 34);
const pin = { revision: "synthetic-v1", source: "https://example.invalid/public", annual: range(file), footer: range(metadata) };
const now = Date.UTC(2026, 11, 21);
const bytes = { file: file.buffer, metadata: metadata.buffer, downloadedAt: new Date(now).toISOString() };
const signal = new AbortController().signal;

async function setup(t) {
  const home = await mkdtemp(join(await realpath(tmpdir()), "filing-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, ".etoro-dashboard-public");
  return { home, root, path: join(root, "annual.bin"), cache: filingCache(pin, home) };
}

test("public filing storage verifies the exact header, source, edition, retrieval date and both ranges before reuse", async t => {
  const { home, root, path, cache } = await setup(t);
  assert.equal(await cache.read(now), null);
  assert.equal(await cache.write({ ...bytes, unrelated: "discarded" }, signal), true);
  assert.equal((await stat(root)).mode & 0o777, 0o700);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await filingCache(pin, home).read(now + 1000), bytes);
  assert.equal(await cache.read(now - 1), null);
  for (const update of [{ source: "https://example.invalid/new" }, { revision: "synthetic-v2" }]) {
    assert.equal(await filingCache({ ...pin, ...update }, home).read(now), null);
  }
  const original = await readFile(path);
  assert.ok(!original.includes("discarded"));
  for (const offset of [9, 31, original.length - 4, original.length - 1]) {
    const corrupt = Buffer.from(original);
    corrupt[offset] ^= 1;
    await writeFile(path, corrupt);
    assert.equal(await cache.read(now), null);
  }
  await writeFile(path, original.subarray(1));
  assert.equal(await cache.read(now), null);
  assert.equal(await cache.write(bytes, signal), true);
  assert.deepEqual(await cache.read(now), bytes);
});

test("failed and interrupted writes preserve the old edition and use at most one staging slot", async t => {
  const { home, root, path, cache } = await setup(t);
  const next = filingCache({ ...pin, revision: "synthetic-v2" }, home);
  assert.equal(await cache.write(bytes, signal), true);
  assert.equal(await next.write({ ...bytes, file: new ArrayBuffer(3) }, signal), false);
  assert.equal(await next.write(bytes, AbortSignal.abort()), false);
  assert.deepEqual(await readdir(root), ["annual.bin"]);
  await writeFile(path + ".part", "interrupted", { mode: 0o600 });
  assert.equal(await next.write(bytes, signal), false);
  assert.deepEqual(await cache.read(now), bytes);
  await utimes(path + ".part", 0, 0);
  assert.equal(await next.write(bytes, signal), true);
  assert.deepEqual(await readdir(root), ["annual.bin"]);
  assert.equal(await cache.read(now), null);
  assert.deepEqual(await next.read(now), bytes);
});

test("unsafe permissions, hard links and symlinks cannot redirect a read or replacement", async t => {
  const { home, root, path, cache } = await setup(t);
  const refuse = async () => {
    assert.equal(await cache.read(now), null);
    assert.equal(await cache.write(bytes, signal), false);
  };
  const other = join(home, "other");
  await mkdir(other, { mode: 0o700 });
  await symlink(other, root);
  await refuse();
  assert.deepEqual(await readdir(other), []);
  await unlink(root);
  assert.equal(await cache.write(bytes, signal), true);
  await chmod(root, 0o755);
  await refuse();
  await chmod(root, 0o700);
  await chmod(path, 0o644);
  await refuse();
  await chmod(path, 0o600);
  const target = join(other, "original");
  await link(path, target);
  await refuse();
  await unlink(path);
  await symlink(target, path);
  await refuse();
  assert.equal((await stat(target)).nlink, 1);
});
