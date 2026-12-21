// Public SEC-derived archive. No eToro configuration, account inputs or caller-selected sources.
// https://huggingface.co/datasets/ZanderL1337/financial-fundamentals
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { filingCache } from "./filing-cache.mjs";

const revision = "52ffbbfad9272e6c35fd0e93053b8854033a2384";
const source = "https://huggingface.co/datasets/ZanderL1337/financial-fundamentals/resolve/" + revision + "/facts.parquet";
// Measured from the complete 2026-12-20 release (SHA256
// d09e7a790d7ef68a4283e1fa0f1c9d79195dbc4634d150ffcedb53a843bc3137).
// Only the first two row groups contain annual facts. Recheck groups, tags,
// units, filings and checksums together before changing this immutable pin.
const footer = [147079229, 147099548, "ffe2c7714f2ad343b9d5e9f9697d057f48958659d3e920bed7567b65e3d945ba"];
const annual = [0, 58896916, "89c260478de6b665b08eee92da0ce4534ee91c8b81ceec2b810dca356bd54528"];
const unavailable = (status = 503) => Object.assign(new Error("Filing archive unavailable"), { status });

function refuse(res, now) {
  void res.body?.cancel().catch(() => {});
  const error = unavailable(res.status === 429 ? 429 : 503);
  const retry = res.headers.get("retry-after");
  error.retryAt = /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : Date.parse(retry);
  throw error;
}

async function download(fetchImpl, now, signal) {
  const options = { method: "GET", credentials: "omit", signal };
  const response = await fetchImpl(source, { ...options, redirect: "manual" });
  if (response.status !== 302) refuse(response, now);
  void response.body?.cancel().catch(() => {});
  const url = new URL(response.headers.get("location"));
  if (url.origin !== "https://us.aws.cdn.hf.co" || url.username || url.password ||
      !url.pathname.startsWith("/xet-bridge-us/")) throw unavailable();
  async function range([start, end, digest]) {
    signal.throwIfAborted();
    const res = await fetchImpl(url.href, {
      ...options, redirect: "error", headers: { Range: "bytes=" + start + "-" + end }
    });
    const length = end - start + 1;
    if (res.status !== 206 || !res.body || res.headers.get("content-range") !== "bytes " + start + "-" + end + "/147099549" ||
        Number(res.headers.get("content-length")) !== length) refuse(res, now);
    const bytes = new Uint8Array(length);
    let offset = 0;
    for await (const chunk of res.body) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== length || createHash("sha256").update(bytes).digest("hex") !== digest) throw unavailable();
    return bytes.buffer;
  }
  const metadata = await range(footer);
  const file = await range(annual);
  return { file, metadata, downloadedAt: new Date(now()).toISOString() };
}

async function load(fetchImpl, now, signal, disk) {
  const stored = await disk?.read(now());
  signal.throwIfAborted();
  const bytes = stored ?? await download(fetchImpl, now, signal);
  signal.throwIfAborted();
  const storage = stored ? "reused" : await disk?.write(bytes, signal) ? "saved" : "memory";
  const { file, metadata, downloadedAt } = bytes;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./filing-history-worker.mjs", import.meta.url), {
      workerData: { file, metadata }, transferList: [file, metadata], env: {}, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 }
    });
    signal.addEventListener("abort", () => void worker.terminate(), { once: true });
    worker.once("message", rows => {
      if (!rows?.length) return reject(unavailable());
      resolve({ source: "ZanderL1337", revision, storage, downloadedAt, receivedAt: new Date(now()).toISOString(), rows });
    });
    worker.once("error", () => reject(unavailable()));
    worker.once("exit", () => reject(unavailable()));
  });
}

export function createFilingHistoryReader({ fetchImpl = fetch, now = Date.now, timeoutMs = 90000, persist = false } = {}) {
  const disk = persist ? filingCache({ source, revision, annual, footer }) : null;
  let cached, pending, next = 0, status;
  return async () => {
    if (cached) return cached; // immutable revision for this server process
    if (pending) return pending;
    if (now() < next) throw unavailable(status);
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(unavailable()); }, timeoutMs);
    });
    pending = Promise.race([load(fetchImpl, now, controller.signal, disk), timeout]).then(result => {
      cached = result;
      return result;
    }).catch(error => {
      status = error?.status === 429 ? 429 : 503;
      next = Math.max(now() + 600000, Number.isFinite(error?.retryAt) ? error.retryAt : 0);
      throw unavailable(status);
    }).finally(() => { clearTimeout(timer); pending = null; });
    return pending;
  };
}
