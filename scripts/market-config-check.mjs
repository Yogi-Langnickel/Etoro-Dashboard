// Explicit local preflight only. Do not pass a key on the command line.
import { marketConfigStatus } from "../src/market-store.mjs";
if (process.argv.length !== 3 || process.argv[2] !== "--check") {
  console.error("Use --check without any other arguments.");
  process.exitCode = 2;
} else {
  const state = await marketConfigStatus();
  console.log("EODHD local configuration:", state, "· paid access disabled · no provider request");
  if (state !== "configured-unverified") process.exitCode = 1;
}
