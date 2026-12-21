import { setTimeout as delay } from "node:timers/promises";
import { MarketIssue, normalizeSample, samples, verifyListing, verifyPrices, verifySplits } from "./market-actions.mjs";
import { sessions } from "./market-calendar.mjs";
import { marketStore } from "./market-store.mjs";

async function download(response, now) {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      const value = response.headers.get("retry-after");
      const retry = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
      const error = new MarketIssue("Rate limited");
      error.retry = Number.isFinite(retry) && retry > now && retry <= 8.64e15 ? retry : now + 600_000;
      throw error;
    }
    if ([401, 402, 403].includes(response.status)) {
      throw new MarketIssue(response.status === 401 ? "Authentication failed" : "Access denied");
    }
    throw new MarketIssue("Provider unavailable");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 2_000_000) throw new MarketIssue("Response too large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new MarketIssue("Invalid response"); }
}

export function createMarketHistory({
  store = marketStore(), fetchImpl = globalThis.fetch, now = Date.now, intervalMs = 1000
} = {}) {
  let pending, retry = 0, lastFailure;
  async function run(action) {
    const series = [], issues = [];
    let calls = 0, bytes = 0, stopped = false;
    const signal = AbortSignal.timeout(150_000);
    async function request(symbol, source) {
      signal.throwIfAborted();
      if (calls) await delay(intervalMs, undefined, { signal });
      const url = new URL("https://eodhd.com/api/" + source + "/" + symbol + ".US");
      url.search = new URLSearchParams({
        api_token: "demo", fmt: "json",
        ...(source === "fundamentals" ? { filter: "General" } : { from: sessions[0], to: sessions.at(-1) }),
        ...(source === "eod" ? { period: "d", order: "a" } : {})
      });
      calls++;
      return download(await fetchImpl(url, {
        credentials: "omit", redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      }), now());
    }

    for (const symbol of samples) {
      let saved;
      try { saved = await store.read(symbol, now()); }
      catch {
        issues.push({ symbol, reason: "Check saved file or permissions" });
        continue;
      }
      let blocked = saved?.blocked;
      const acquire = action === "refresh" || (action === "resume" && !saved);
      if (acquire && (stopped || retry > now())) {
        issues.push({ symbol, reason: stopped ? "Download deferred" : lastFailure });
      } else if (acquire) {
        let finish, outcome = "transient";
        if (saved) {
          try { finish = await store.beginCheck(symbol, saved, now()); }
          catch {
            issues.push({ symbol, reason: "Cannot reserve saved series" });
            bytes += saved.bytes;
            continue;
          }
        }
        try {
          const identity = verifyListing(symbol, await request(symbol, "fundamentals"), now());
          const prices = verifyPrices(symbol, await request(symbol, "eod"), now());
          const splits = await request(symbol, "splits");
          verifySplits(symbol, splits);
          const sample = normalizeSample(symbol, prices, splits, await request(symbol, "div"), identity, now());
          const receivedAt = new Date(now()).toISOString();
          try {
            saved = await store.save(sample, receivedAt, saved, signal);
            outcome = "verified";
          } catch {
            // A verified previous edition stays authoritative when replacement
            // fails. Without one the user may still inspect the in-memory data.
            if (!saved) saved = { current: { sample, receivedAt }, bytes: 0 };
            issues.push({ symbol, reason: "Storage unavailable" });
            stopped = true;
          }
        } catch (e) {
          const reason = e instanceof MarketIssue ? e.message : "Download interrupted";
          issues.push({ symbol, reason });
          if (["Rate limited", "Authentication failed", "Access denied", "Provider unavailable",
            "Download interrupted", "Response too large", "Invalid response"].includes(reason)) {
            stopped = true;
            lastFailure = reason;
            retry = Math.max(now() + 60_000, e.retry ?? 0);
          } else outcome = "conflict";
        } finally {
          if (finish) {
            try { blocked = await finish(outcome); }
            catch { blocked = true; }
          }
        }
      }
      if (saved) {
        bytes += saved.bytes;
        if (blocked) {
          issues.push({ symbol, reason: "Evidence conflict. Recheck all six" });
          continue;
        }
        series.push({ ...saved.current.sample, receivedAt: saved.current.receivedAt, revision: !!saved.previous });
      }
    }
    if (calls && !stopped) {
      // Debounce repeated deliberate full refreshes. Resume skips good slots.
      lastFailure = "Refresh cooldown";
      retry = now() + 60_000;
    }
    return {
      status: !series.length ? (issues.length ? "unavailable" : "empty") :
        series.length === samples.length && !issues.length ? "ready" : "partial",
      bytes, calls, issues, series, retryAt: retry > now() ? new Date(retry).toISOString() : null
    };
  }
  return function read(action) {
    if (!action) return run();
    if (action !== "resume" && action !== "refresh") throw new Error("Unsupported market operation");
    if (!pending) pending = run(action).finally(() => { pending = undefined; });
    return pending;
  };
}
