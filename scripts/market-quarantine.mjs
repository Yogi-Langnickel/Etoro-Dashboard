// Stop every session using the market store before invoking this command.
import { quarantineSample } from "../src/market-store.mjs";
try {
  if (process.argv.length !== 4 || process.argv[2] !== "--quarantine") throw new Error();
  await quarantineSample(process.argv[3]);
  console.log("Saved sample moved to private quarantine. Resume to acquire the missing series.");
} catch {
  console.error("Unable to quarantine. Use --quarantine with one fixed sample symbol. Check permissions and existing slots.");
  process.exitCode = 1;
}
