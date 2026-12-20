// Fixed eToro GET catalogs. Only server-side numeric keys join these records.
const classes = new Map([
  ["stock", "Equity"], ["stocks", "Equity"], ["equity", "Equity"], ["equities", "Equity"],
  ["etf", "ETF"], ["etfs", "ETF"], ["exchange traded funds", "ETF"],
  ["crypto", "Crypto"], ["cryptocurrency", "Crypto"], ["cryptocurrencies", "Crypto"],
  ["currencies", "Currency"], ["forex", "Currency"], ["indices", "Index"],
  ["commodities", "Commodity"], ["bonds", "Bond"], ["funds", "Fund"],
  ["futures", "Futures"], ["options", "Options"],
]);

export const catalogKey = n => Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
const validLabel = value => typeof value === "string" && value === value.trim() &&
  /^[A-Za-z][A-Za-z0-9 .,&'()\/-]{0,79}$/.test(value);

function catalog(path, collection, id, label, isClass = false) {
  return Object.freeze({
    method: "GET", path,
    normalize(payload) {
      const items = payload?.[collection];
      if (!Array.isArray(items) || items.length > 2000) {
        throw Object.assign(new Error("Catalog response is invalid"), { code: "ETORO_INVALID_CATALOG_RESPONSE" });
      }
      const names = new Map();
      for (const item of items) {
        const key = catalogKey(item?.[id]);
        if (key === null) continue;
        const name = item[label];
        if (names.has(key) || !validLabel(name)) names.set(key, null);
        else names.set(key, isClass ? classes.get(name.toLowerCase()) ?? null : name);
      }
      return names;
    },
  });
}

export const portfolioCatalogs = Object.freeze({
  portfolioTypes: catalog("/api/v1/market-data/instrument-types", "instrumentTypes", "instrumentTypeID", "instrumentTypeDescription", true),
  portfolioExchanges: catalog("/api/v1/market-data/exchanges", "exchangeInfo", "exchangeID", "exchangeDescription"),
  portfolioIndustries: catalog("/api/v1/market-data/stocks-industries", "stocksIndustries", "industryID", "industryName"),
});

// Spend only the remainder of the five shared market-data reads. Instrument
// identity always takes priority. A 429 stops the entire shared pool.
export async function enrichCatalogs(metadata, read, budget, limited, defer) {
  for (const [route, id, field] of [
    ["portfolioTypes", "typeKey", "assetClass"],
    ["portfolioExchanges", "exchangeKey", "exchangeName"],
    ["portfolioIndustries", "industryKey", "industryName"],
  ]) {
    const matching = metadata.filter(item => !item.ambiguous && catalogKey(item[id]) !== null);
    if (!matching.length) continue;
    let reason = null;
    if (limited) reason = "Shared market-data quota is rate-limited.";
    else if (budget <= 0) reason = "Instrument lookup used the available market-data read budget.";
    else {
      budget--;
      try {
        const { data } = await read(route);
        for (const item of matching) item[field] = data.get(item[id]) ?? null;
      } catch (error) {
        if (error?.status === 429) {
          limited = true;
          defer(error.retryAfterMs);
          reason = "Shared market-data quota is rate-limited.";
        } else reason = [401, 403].includes(error?.status)
          ? "Catalog authorization rejected." : "Catalog unavailable or invalid.";
      }
    }
    if (reason) for (const item of matching) (item.catalogReasons ??= {})[field] = reason;
  }
}
