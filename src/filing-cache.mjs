// A single, immutable public edition. Never store the signed redirect, parsed
// results, requests or account data. Only the server supplies the fixed pins.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const length = ([start, end]) => end - start + 1;
const valid = (bytes, range) => bytes.byteLength === length(range) && hash(bytes) === range[2];
const privateFile = stat => stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 &&
  (stat.mode & 0o7777) === 0o600;

async function inspect(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function location(home = userInfo().homedir) {
  const parent = await lstat(home);
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o022) ||
      await realpath(home) !== home) throw new Error();
  const root = join(home, ".etoro-dashboard-public");
  try { await mkdir(root, { mode: 0o700 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const dir = await lstat(root);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o7777) !== 0o700) throw new Error();
  const path = join(root, "annual.bin");
  const stat = await inspect(path);
  if (stat && !privateFile(stat)) throw new Error();
  return path;
}

// Rebuild the entire header from the compiled edition and original retrieval
// timestamp. Only the date is extracted from disk. Its checksum detects damage,
// while the two independent compiled digests establish which bytes can be used.
export function filingCache({ source, revision, annual, footer }, home) {
  function header(downloadedAt) {
    const text = downloadedAt + "\n" + JSON.stringify({
      schema: 1, source, revision, annual, footer,
      terms: "https://huggingface.co/terms-of-service", use: "Public repository, private local research"
    });
    return Buffer.from(text + "\n" + hash(text) + "\n");
  }
  const prefix = header(new Date(0).toISOString()).length;
  const size = prefix + length(annual) + length(footer);
  async function read(now) {
    let handle;
    try {
      const path = await location(home);
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await handle.stat();
      if (!privateFile(stat) || stat.size !== size) return null;
      const head = Buffer.alloc(prefix);
      const file = new Uint8Array(length(annual)), metadata = new Uint8Array(length(footer));
      if ((await handle.readv([head, file, metadata])).bytesRead !== size) return null;
      const downloadedAt = head.toString("utf8", 0, 24);
      if (!(Date.parse(downloadedAt) <= now) || new Date(downloadedAt).toISOString() !== downloadedAt ||
          !head.equals(header(downloadedAt)) || !valid(file, annual) || !valid(metadata, footer)) return null;
      return { file: file.buffer, metadata: metadata.buffer, downloadedAt };
    } catch { return null; }
    finally { await handle?.close().catch(() => {}); }
  }

  async function write({ file, metadata, downloadedAt }, signal) {
    let handle, temp;
    try {
      if (!valid(new Uint8Array(file), annual) || !valid(new Uint8Array(metadata), footer) ||
          new Date(downloadedAt).toISOString() !== downloadedAt) return false;
      const path = await location(home);
      temp = path + ".part";
      // One staging slot bounds storage even after a crash. Leave a concurrent
      // writer alone well beyond the 90-second reader deadline.
      const part = await inspect(temp);
      if (part) {
        if (!privateFile(part) || Date.now() - part.mtimeMs < 300000) return false;
        await unlink(temp);
      }
      handle = await open(temp, "wx", 0o600);
      await handle.writeFile(header(downloadedAt), { signal });
      await handle.writeFile(new Uint8Array(file), { signal });
      await handle.writeFile(new Uint8Array(metadata), { signal });
      await handle.sync();
      const stat = await handle.stat();
      if (!privateFile(stat) || stat.size !== size) return false;
      signal.throwIfAborted();
      await rename(temp, path);
      temp = null;
      return true;
    } catch { return false; }
    finally {
      await handle?.close().catch(() => {});
      if (handle && temp) await unlink(temp).catch(() => {});
    }
  }
  return { read, write };
}
