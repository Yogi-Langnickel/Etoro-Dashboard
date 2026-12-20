// Public cross-listing evidence checked 21 Dec 2026. Compare the linked exchange
// or issuer with https://www.etoro.com/markets/<lowercase symbol> and the pinned
// annual archive. These are issuer associations only. Do not use these records
// for price history, per-share calculations, ADR ratios or fund look-through.
(() => {
  "use strict";
  const listings = new Map();
  function market(exchange, quote) {
    return (local, names, symbol, cik, name, currency, url, taxonomy = "ifrs-full") => {
      if (listings.has(local)) throw new Error("Duplicate issuer listing");
      listings.set(local, { exchange, quote, names, issuer: Object.freeze({ symbol, cik, name, currency, taxonomy, url }) });
    };
  }
  const sydney = market("Sydney", "AUD");
  sydney("BHP.ASX", ["BHP Group Limited"], "BHP", 811809, "BHP GROUP LIMITED", "USD",
    "https://www.bhp.com/investor-centre/shareholder-information/frequently-asked-questions");
  sydney("WDS.ASX", ["Woodside Energy Group Ltd"], "WDS", 844551, "Woodside Energy Group Ltd", "USD",
    "https://www.woodside.com/investors/shareholder-information");

  const frankfurt = market("FRA", "EUR");
  frankfurt("SAP.DE", ["SAP SE"], "SAP", 1000184, "SAP SE", "EUR",
    "https://www.sap.com/investors/en/stock/basic-data.html");
  frankfurt("FME.DE", ["Fresenius Medical Care AG"], "FMS", 1333141, "FRESENIUS MEDICAL CARE AG", "EUR",
    "https://freseniusmedicalcare.com/en/investors/shares/share-data/");
  const amsterdam = market("Euronext Amsterdam", "EUR");
  amsterdam("ASML.NV", ["ASML Holding NV"], "ASML", 937966, "ASML HOLDING NV", "EUR",
    "https://investor.asml.com/share-information", "us-gaap");
  amsterdam("PHIA.NV", ["Koninklijke Philips N.V."], "PHG", 313216, "KONINKLIJKE PHILIPS NV", "EUR",
    "https://live.euronext.com/en/product/equities/NL0000009538-XAMS");
  amsterdam("INGA.NV", ["ING Groep NV", "ING Groep N.V."], "ING", 1039765, "ING GROEP NV", "EUR",
    "https://ing.com/investors/share-information/shares");
  const paris = market("Euronext Paris", "EUR");
  paris("TTE.PA", ["TotalEnergies SE"], "TTE", 879764, "TotalEnergies SE", "USD",
    "https://live.euronext.com/en/product/equities/FR0000120271-XPAR");
  paris("SAN.PA", ["Sanofi"], "SNY", 1121404, "Sanofi", "EUR",
    "https://www.sanofi.com/en/investors/sanofi-share-and-adrs");
  const stellantis = "https://www.stellantis.com/en/investors/stock-and-shareholder-info/stock-info";
  paris("STLAP.PA", ["Stellantis NV"], "STLA", 1605484, "Stellantis N.V.", "EUR", stellantis);
  market("Borsa Italiana", "EUR")("STLAM.MI", ["Stellantis NV"], "STLA", 1605484, "Stellantis N.V.", "EUR", stellantis);
  const swiss = market("SIX", "CHF");
  swiss("UBSG.ZU", ["UBS Group AG"], "UBS", 1610520, "UBS Group AG", "USD",
    "https://www.ubs.com/global/en/investor-relations/investors/shareholder-information/security-numbers.html");
  swiss("NOVN.ZU", ["Novartis AG"], "NVS", 1114448, "Novartis AG", "USD",
    "https://www.novartis.com/investors/share-data-and-analysis/share-overview");
  const hongKong = market("Hong Kong Exchanges", "HKD");
  hongKong("9988.HK", ["Alibaba Group Holding Ltd (Hong Kong)"], "BABA", 1577552, "Alibaba Group Holding Ltd", "CNY",
    "https://www.alibabagroup.com/en-US/faqs-investor-information", "us-gaap");
  hongKong("9868.HK", ["XPeng Inc"], "XPEV", 1810997, "XPENG INC.", "CNY",
    "https://ir.xiaopeng.com/resources/investor-faqs", "us-gaap");

  const astra = "https://www.astrazeneca.com/investor-relations/faqs.html";
  market("Stockholm Stock Exchange", "SEK")("AZN.ST", ["AstraZeneca PLC"], "AZN", 901832, "ASTRAZENECA PLC", "USD", astra);
  const london = market("LSE", "GBX");
  const lse = "https://www.londonstockexchange.com/en/quote/equity/";
  london("AZN.L", ["AstraZeneca", "AstraZeneca PLC"], "AZN", 901832, "ASTRAZENECA PLC", "USD", astra);
  london("SHEL.L", ["Shell PLC"], "SHEL", 1306965, "Shell plc", "USD", lse + "SHEL/shell-plc");
  london("HSBA.L", ["HSBC Holdings", "HSBC Holdings PLC"], "HSBC", 1089113, "HSBC HOLDINGS PLC", "USD", lse + "HSBA/hsbc-holdings-plc");
  // Same issuer after name change on 15 May 2022. No old ticker substitution.
  // https://www.gsk.com/media/ryjnw2s3/annual-report-2022.pdf#page=319
  london("GSK.L", ["GlaxoSmithKline", "GSK PLC"], "GSK", 1131399, "GSK plc", "GBP", lse + "GSK/gsk-plc");
  london("BATS.L", ["British American Tobacco", "British American Tobacco PLC"], "BTI", 1303523, "British American Tobacco p.l.c.", "GBP", lse + "BATS/british-american-tobacco-p-l-c");
  london("BP.L", ["BP", "BP PLC"], "BP", 313807, "BP PLC", "USD", lse + "BP./bp-plc");
  london("DGE.L", ["Diageo", "Diageo PLC"], "DEO", 835403, "DIAGEO plc", "USD", lse + "DGE/diageo-plc");
  london("ULVR.L", ["Unilever", "Unilever PLC"], "UL", 217410, "UNILEVER PLC", "EUR", lse + "ULVR/unilever-plc");
  london("VOD.L", ["Vodafone Group PLC"], "VOD", 839923, "VODAFONE GROUP PUBLIC LTD CO", "EUR", lse + "VOD/vodafone-group-plc");
  london("RIO.L", ["Rio Tinto", "Rio Tinto PLC"], "RIO", 863064, "RIO TINTO PLC", "USD", lse + "RIO/rio-tinto-plc");
  london("REL.L", ["RELX", "RELX PLC"], "RELX", 929869, "RELX PLC", "GBP", lse + "REL/relx-plc");
  london("BARC.L", ["Barclays", "Barclays PLC"], "BCS", 312069, "BARCLAYS PLC", "GBP", lse + "BARC/barclays-plc");
  london("LLOY.L", ["Lloyd's Banking Group PLC", "Lloyds Banking Group PLC"], "LYG", 1160106, "Lloyds Banking Group plc", "GBP", lse + "LLOY/lloyds-banking-group-plc");
  london("NG.L", ["National Grid", "National Grid PLC"], "NGG", 1004315, "NATIONAL GRID PLC", "GBP", lse + "NG./national-grid-plc");
  london("NWG.L", ["NatWest Group PLC"], "NWG", 844150, "NatWest Group plc", "GBP", lse + "NWG/natwest-group-plc");
  london("IHG.L", ["InterContinental Hotels Group PLC"], "IHG", 858446, "InterContinental Hotels Group PLC", "USD", lse + "IHG/intercontinental-hotels-group-plc");

  function match(row) {
    const listing = listings.get(row?.symbol);
    if (!listing || row.assetClass !== "Equity" || row.assetCurrency !== listing.quote ||
        typeof row.exchangeName !== "string" || row.exchangeName.replace(/ +/g, " ") !== listing.exchange ||
        typeof row.displayName !== "string" || !listing.names.some(name => name.toLowerCase() === row.displayName.toLowerCase()) ||
        (row.cik != null && row.cik !== listing.issuer.cik) ||
        ["symbol", "displayName", "exchangeName", "assetClass", "assetCurrency"].some(key => row.fieldReasons?.[key])) return null;
    return listing.issuer;
  }
  // Fixed Dow universe, checked 21 Dec 2026 against JANalytics SEC Company
  // Name, CIK and exchange, the issuer and www.etoro.com/markets/<ticker>.
  // The display labels are literal. No prefix matching or suffix removal.
  const nyseAliases = new Map([
    // https://www.ibm.com/investor/help/general-faqs
    ["IBM", [51143, "INTERNATIONAL BUSINESS MACHINES CORP", "International Business Machines Corporation (IBM)"]],
    // https://corporate.mcdonalds.com/corpmcd/investors/shareholder-resources.html
    ["MCD", [63908, "MCDONALDS CORP", "McDonald's"]],
    // https://www.merck.com/media/company-fact-sheet/
    ["MRK", [310158, "Merck & Co., Inc.", "Merck & Co."]],
    // https://investor.travelers.com/home/
    ["TRV", [86312, "TRAVELERS COMPANIES, INC.", "Travelers"]],
    // https://www.unitedhealthgroup.com/investors/shareholder-materials.html
    ["UNH", [731766, "UNITEDHEALTH GROUP INC", "UnitedHealth"]],
    // https://www.verizon.com/about/sites/default/files/Verizon_Fact_Sheet.pdf
    ["VZ", [732712, "VERIZON COMMUNICATIONS INC", "Verizon"]]
  ]);
  function secondaryAlias(row, record) {
    const entry = nyseAliases.get(row?.symbol);
    if (!entry || record?.secondary !== true || record.assetClass !== "Equity" || record.symbol !== row.symbol ||
        record.exchange !== "NYSE" || row.exchangeName !== "NYSE" || row.assetCurrency !== "USD" || row.assetClass !== "Equity" ||
        (row.cik != null && row.cik !== record.cik) ||
        ["symbol", "displayName", "exchangeName", "assetClass", "assetCurrency"].some(key => row.fieldReasons?.[key])) return false;
    const [cik, name, label] = entry;
    return record.cik === cik && record.name === name && row.displayName === label;
  }
  globalThis.PortfolioIssuerLinks = Object.freeze({ match, secondaryAlias });
})();
