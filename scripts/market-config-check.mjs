// Explicit local preflight only. Do not pass a key on the command line.
import { marketConfigStatus } from "../src/eodhd-account.mjs";
if (process.argv.length !== 3 || !["--check", "--usage"].includes(process.argv[2])) {
  console.error("Use --check (offline) or --usage (one User API read) without any other arguments.");
  process.exitCode = 2;
} else {
  const result = await marketConfigStatus(process.argv[2]);
  console.log(JSON.stringify(result));
  if (!["configured-unverified", "authenticated-free"].includes(result.status)) process.exitCode = 1;
}
