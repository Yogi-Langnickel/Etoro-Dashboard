// CLI only. Keep the credential and the provider response inside this module.
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import https from "node:https";
import { userInfo } from "node:os";
import { join } from "node:path";

async function readToken(home = userInfo().homedir) {
  const config = join(home, ".config");
  const folder = join(config, "finance-brief");
  if (await realpath(home) !== home) throw new Error();
  for (const path of [home, config, folder]) {
    const dir = await lstat(path);
    if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o022)) throw new Error();
  }
  const file = await open(join(folder, "eodhd-token"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() ||
        (stat.mode & 0o7777) !== 0o600 || !stat.size || stat.size > 300) throw new Error();
    const bytes = Buffer.alloc(stat.size + 1);
    if ((await file.read(bytes)).bytesRead !== stat.size) throw new Error();
    const match = /^API_TOKEN=([A-Za-z0-9._-]{8,256})\r?\n?$/.exec(bytes.toString("utf8", 0, stat.size));
    if (!match) throw new Error();
    return match[1];
  } finally { await file.close(); }
}

function counter(value) {
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error();
  return value;
}

function summarize(text, today) {
  const data = JSON.parse(text);
  // The account may contain private metadata. Only read unambiguous plan and
  // quota fields. JSON.parse alone silently accepts duplicate properties.
  const fields = new Set(["subscriptionMode", "subscriptionType", "apiRequestsDate", "apiRequests", "dailyRateLimit"]);
  const seen = new Set();
  for (const match of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?/g)) {
    if (!match[2]) continue;
    const key = JSON.parse(match[1]);
    if (!fields.has(key)) continue;
    if (!Object.hasOwn(data, key) || seen.has(key)) throw new Error();
    seen.add(key);
  }
  if (seen.size !== fields.size) throw new Error();
  if (data.subscriptionMode !== "free" || data.subscriptionType !== "free" || counter(data.dailyRateLimit) !== 20) {
    return { status: "plan-unverified" };
  }
  const day = data.apiRequestsDate;
  const used = counter(data.apiRequests);
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      new Date(day).toISOString().slice(0, 10) !== day || day > today || used > 20) throw new Error();
  // EODHD retains the last active day's counter until the next metered call.
  return { status: "authenticated-free", dayUTC: today, used: day === today ? used : 0,
    dailyLimit: 20, dashboardMeteredBudget: 0 };
}

const utcDay = () => new Date().toISOString().slice(0, 10);

async function usage(token) {
  const today = utcDay();
  // The documented User API requires a query parameter. No redirects, shared
  // agents, diagnostic output, retries, metered endpoints or caller URLs.
  const response = await new Promise((resolve, reject) => {
    https.get({
      hostname: "eodhd.com", path: "/api/user?fmt=json&api_token=" + encodeURIComponent(token),
      agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(15_000)
    }, resolve).on("error", reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    const status = new Map([[401, "authentication-failed"], [402, "quota-limited"],
      [403, "access-denied"], [429, "rate-limited"]]).get(response.statusCode);
    return { status: status ?? "provider-unavailable" };
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 65_536) return { status: "invalid-response" };
    chunks.push(chunk);
  }
  try {
    if (utcDay() !== today) throw new Error();
    return summarize(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)), today);
  } catch { return { status: "invalid-response" }; }
}

export async function marketConfigStatus(action, home) {
  if (action !== "--check" && action !== "--usage") return { status: "invalid-action" };
  if (process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE ||
      /--(?:trace[-_](?:tls|events?[-_](?:enabled|categories))|tls[-_]keylog)/.test(
        [process.env.NODE_OPTIONS, ...process.execArgv].join(" "))) {
    return { status: "diagnostics-enabled" };
  }
  let token;
  try { token = await readToken(home); }
  catch (error) { return { status: error.code === "ENOENT" ? "missing" : "invalid" }; }
  if (action === "--check") return { status: "configured-unverified" };
  try { return await usage(token); }
  catch { return { status: "provider-unavailable" }; }
}
