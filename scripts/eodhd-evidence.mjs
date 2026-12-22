import { evidenceReport } from "../src/eodhd-evidence.mjs";

if (process.argv.length !== 3 || process.argv[2] !== "--check") {
  console.error("Use --check without any other arguments.");
  process.exitCode = 2;
} else {
  const { summary, coverage } = await evidenceReport();
  console.log("Private EODHD receipt coverage by UTC retrieval day", summary);
  console.table(coverage);
  console.log("Action counts show distinct rows returned. Null means unavailable. Empty responses cannot establish absence.");
  console.log("Checks compare adjacent calendar-day adjusted ratios with reported actions. Event checks require an event on that boundary.");
  console.log("Sparse observations are excluded from performance and risk. No provider requests made.");
  if (summary.status === "unavailable") process.exitCode = 1;
}
