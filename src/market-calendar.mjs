// Fixed completed trading sessions with a common base close. Early closes are
// sessions. Include exchange closures for Bush and Carter. Recheck the
// exchange calendars, extraordinary closures and actions before extending.
// https://www.nyse.com/trade/hours-calendars
// https://ir.nasdaq.com/news-releases/news-release-details/nasdaq-announces-closure-its-us-markets-honor-national-day
// https://www.nyse.com/publicdocs/nyse/markets/american-options/rule-interpretations/2025/National_Day_of_Mourning_20250102.pdf
const closed = [
  "0101 0118 0215 0325 0530 0704 0905 1124 1226",
  "0102 0116 0220 0414 0529 0704 0904 1123 1225",
  "0101 0115 0219 0330 0528 0704 0903 1122 1205 1225",
  "0101 0121 0218 0419 0527 0704 0902 1128 1225",
  "0101 0120 0217 0410 0525 0703 0907 1126 1225",
  "0101 0118 0215 0402 0531 0705 0906 1125 1224",
  "0117 0221 0415 0530 0620 0704 0905 1124 1226",
  "0102 0116 0220 0407 0529 0619 0704 0904 1123 1225",
  "0101 0115 0219 0329 0527 0619 0704 0902 1128 1225",
  "0101 0109 0120 0217 0418 0526 0619 0704 0901 1127 1225",
  "0101 0119 0216 0403 0525 0619 0703 0907 1126",
].map(year => new Set(year.split(" ")));
export const sessions = ["2015-12-31"];
for (let at = Date.UTC(2016, 0, 1); at <= Date.UTC(2026, 11, 18); at += 86400000) {
  const date = new Date(at);
  if ([0, 6].includes(date.getUTCDay())) continue;
  const iso = date.toISOString().slice(0, 10);
  if (!closed[date.getUTCFullYear() - 2016].has(iso.slice(5).replace("-", ""))) sessions.push(iso);
}
Object.freeze(sessions);
