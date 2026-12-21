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

  sydney("WBC.ASX", ["Westpac Banking Corporation"], "WEBNF", 719245, "WESTPAC BANKING CORP", "AUD",
    "https://www.westpac.com.au/about-westpac/investor-centre/westpac-share-information/");
  frankfurt("EVT.DE", ["EVOTEC", "Evotec SE"], "EVO", 1412558, "Evotec SE", "EUR",
    "https://www.evotec.com/ir-news/investor-relations/stock-information");
  london("WPP.L", ["WPP", "WPP PLC"], "WPP", 806968, "WPP plc", "GBP",
    "https://www.wpp.com/en/investors/shareholder-centre/share-ownership");
  london("PSON.L", ["Pearson", "Pearson PLC"], "PSO", 938323, "PEARSON PLC", "GBP", lse + "PSON/pearson-plc");
  market("Borsa Italiana", "EUR")("ENI.MI", ["Eni Energy Company", "Eni SpA"], "E", 1002242, "Eni SpA", "EUR",
    "https://www.eni.com/en-IT/investors/remuneration-policy/share.html");
  hongKong("9888.HK", ["Baidu Inc"], "BAIDF", 1329099, "Baidu, Inc.", "CNY",
    "https://ir.baidu.com/static-files/0f7e63b6-30d1-45e3-a6a2-08bf49782332#page=6", "us-gaap");
  hongKong("9961.HK", ["Trip.com Group Limited"], "TRPCF", 1269238, "Trip.com Group Ltd", "CNY",
    "https://investors.trip.com/shareholder-services/investor-faqs/", "us-gaap");

  // One consolidated overview per issuer, in fiscal order. Keep presentation
  // currency separate from listing units. No year stitching across vintages.
  const reports = [];
  function overview(symbol, name, currency, ends, columns, source, scope, labels = {}, published = null) {
    const [exchange, quote, geography, standard] = {
      ASX: ["Sydney", "AUD", "Australia", "Australian reporting"],
      DE: ["FRA", "EUR", "Germany", "IFRS"],
      ZU: ["SIX", "CHF", "Switzerland", "IFRS"],
      L: ["LSE", "GBX", "United Kingdom", "UK reporting"]
    }[symbol.split(".")[1]];
    const count = Object.values(columns)[0].length;
    const boundaries = typeof ends === "string" ?
      Array.from({ length: count + 1 }, (_, i) => (2025 - count + i) + "-" + ends) : ends;
    if (boundaries.length !== count + 1 || Object.values(columns).some(values => values.length !== count)) {
      throw new Error("Inconsistent overview periods");
    }
    const history = boundaries.slice(1).map((end, i) => {
      const start = new Date(Date.parse(boundaries[i]) + 86400000).toISOString().slice(0, 10);
      const amounts = Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, values[i]]));
      return Object.freeze({ start, end, amounts: Object.freeze(amounts) });
    });
    reports.push(Object.freeze({ symbol, name, exchange, quote, geography, standard, currency, source, scope,
      published, labels: Object.freeze(labels), history: Object.freeze(history), period: history.at(-1).end }));
  }
  overview("WBC.ASX", "Westpac Banking Corporation", "AUD", "09-30", {
    net: [5458, 5694, 7195, 6990, 6916]
  }, "https://www.westpac.com.au/content/dam/public/wbc/documents/pdf/aw/ic/wbc-annual-report-2025.pdf#page=244",
  "Banking. Profit attributable to owners before the adjustments in the restricted-share dividend reconciliation. No revenue or interest margin inferred.",
  { net: "Profit to owners" });
  overview("FMG.ASX", "Fortescue Metals Group Limited", "USD",
    ["2018-06-30", "2019-06-30", "2020-06-30", "2021-06-30", "2022-06-30", "2023-06-30"], {
      revenue: [9965, 12820, 22284, 17390, 16871], net: [3187, 4735, 10295, 6197, 4796]
    }, "https://cdn.fortescue.com/docs/default-source/announcements-and-reports/2597718.pdf?sfvrsn=edccad94_6#page=87",
    "Iron ore. Historical Fortescue Metals Group figures only, through FY2023. Uses reported profit after tax rather than underlying profit.");
  overview("ANZ.ASX", "ANZ Group Holdings Limited", "AUD", "09-30", {
    interest: [14161, 14874, 16574, 16069, 17961], net: [6162, 7119, 7106, 6535, 5891],
    assets: [978857, 1085729, 1105643, 1229115, 1297108]
  }, "https://www.anz.com/content/dam/anzcom/shareholder/2025-annual-report/anz-2025-annual-report.pdf#page=38",
  "Banking. Cash-basis interest, statutory owner profit. FY2023 was recast for AASB 17, earlier years were not. Group history spans a holding-company restructure.",
  { interest: "Net interest income", net: "Statutory profit to owners" });
  overview("NAB.ASX", "National Australia Bank Limited", "AUD", "09-30", {
    interest: [13793, 14840, 16807, 16757, 17403], net: [6367, 6891, 7419, 6978, 6798]
  }, "https://www.nab.com.au/content/dam/nab/documents/reports/corporate/2025-annual-report.pdf#page=92",
  "Banking. Group profit includes discontinued operations and noncontrolling interests. The issuer revised FY2024 after updating expense presentation.",
  { interest: "Net interest income" });
  overview("TLS.ASX", "Telstra Group Ltd", "AUD", "06-30", {
    income: [23132, 22045, 23245, 23482, 23610], net: [1857, 1688, 1928, 1622, 2172]
  }, "https://www.telstra.com.au/content/dam/tcom/about-us/investors/pdf-g/telstra-annual-report-2025.pdf#page=77",
  "Telecommunications. The group changed parent in FY2023. FY2021–22 cover Telstra Corporation and FY2023 spans both structures. Total income can include other gains.",
  { income: "Total income", net: "Profit to owners" });
  overview("RIO.ASX", "Rio Tinto Group", "USD", "12-31", {
    revenue: [63495, 55554, 54041, 53658, 57638], operating: [29817, 19933, 14823, 15653, 14936],
    net: [22597, 13048, 9953, 11574, 10249], cashFlow: [25345, 16134, 15160, 15599, 16832],
    assets: [102896, 96744, 103549, 102786, 128102]
  }, "https://www.riotinto.com/en/can/-/media/content/documents/invest/reports/annual-reports/2025-annual-report.pdf#page=103",
  "Mining. Combined dual-listed Rio Tinto Group under IFRS. These are neither standalone Australian results nor a link to the London security. FY2025 includes Arcadium from acquisition.");
  overview("BXB.ASX", "Brambles Limited", "USD",
    ["2019-06-30", "2020-06-30", "2021-06-30", "2022-06-30", "2023-06-30", "2024-06-30"], {
      revenue: [4717.9, 5209.8, 5519.8, 6076.8, 6545.4], operating: [799.4, 874.6, 930, 1067, 1262.2],
      net: [448, 522.6, 593.3, 713.2, 779.9]
    }, "https://brambles.com/Content/cms/FY24-Results/pdf/Brambles_2024_Annual_Report.pdf#page=93",
    "Pallet pooling. Revenue and operating profit cover continuing operations. Net profit also includes discontinued businesses. Earlier accounting for software services differs.");
  overview("WES.ASX", "Wesfarmers Limited", "AUD", "06-30", {
    revenue: [33941, 36838, 43550, 44189, 45700], net: [2380, 2352, 2465, 2557, 2926],
    cashFlow: [3383, 2301, 4179, 4594, 4568], assets: [26214, 27286, 26546, 27309, 27981],
    liabilities: [16499, 19305, 18265, 18724, 18792]
  }, "https://www.wesfarmers.com.au/docs/default-source/asx-announcements/2025-full-year-results-20250827220058.pdf#page=25",
  "Retail and industrial businesses. Includes discontinued activities as last reported. Statutory profit includes significant items.", {}, "2025-08-28");
  overview("CBA.ASX", "Commonwealth Bank of Australia", "AUD", "06-30", {
    interest: [19302, 19473, 23056, 22824, 24023], net: [10181, 10690, 9998, 9394, 10116],
    assets: [1091975, 1215082, 1252423, 1254076, 1353799], liabilities: [1013287, 1142397, 1180790, 1180988, 1275023]
  }, "https://www.commbank.com.au/content/dam/commbank-assets/investors/docs/results/fy25/2025-annual-report-print-friendly.pdf#page=387",
  "Banking. The interest line comes from the cash basis breakdown. Statutory shareholder profit also reflects hedging and business disposals. No industrial margins.",
  { interest: "Net interest income", net: "Statutory profit to owners" });
  overview("CSL.ASX", "CSL Limited", "USD", "06-30", {
    cashFlow: [3622, 2629, 2601, 2764, 3561], net: [2375, 2255, 2194, 2642, 3002]
  }, "https://investors.csl.com/annualreport/2025/75/",
  "Biotechnology. Table 2 reports profit after tax, distinct from adjusted NPATA. Attribution to shareholders is explicit for 2023–25 only.");
  overview("WOW.ASX", "Woolworths Group Limited", "AUD",
    ["2019-06-30", "2020-06-28", "2021-06-27", "2022-06-26", "2023-06-25", "2024-06-30"], {
      revenue: [53080, 55733, 60849, 64294, 67922], gross: [15330, 14919, 15971, 17204, 18552],
      net: [1165, 2074, 7934, 1618, 108]
    }, "https://www.woolworthsgroup.com.au/content/dam/wwg/investors/five-year-summary/f24/Woolworths%20Group%20Five%20Year%20Summary%20F24.pdf#page=2",
    "Retail. Sales and gross profit cover continuing operations. Owner profit includes significant and discontinued items. Earlier figures were re-presented. FY2024 spans 53 weeks.",
    { net: "Profit to owners" });
  overview("NESN.ZU", "Nestle SA", "CHF", "12-31", {
    revenue: [87088, 94424, 92998, 91354, 89490], net: [16905, 9270, 11209, 10884, 9033],
    assets: [139142, 135182, 126550, 139264, 127151], cashFlow: [13864, 11907, 15941, 16675, 15904]
  }, "https://www.nestle.com/sites/default/files/2026-02/financial-statements-2025-en.pdf#page=118",
  "Food and beverages. Profit belongs to shareholders of the parent. The five-year review reports sales and operating cash flow separately from adjusted trading measures.",
  { net: "Profit to owners" });
  overview("LHA.DE", "Deutsche Lufthansa Aktiengesellschaft", "EUR", "12-31", {
    revenue: [31660, 35579, 35542, 36424, 13589, 16811, 30895, 35442, 37581, 39597],
    cashFlow: [3246, 5368, 4109, 4030, -2328, 399, 5168, 4905, 3892, 4037],
    assets: [34697, 35778, 38213, 42659, 39484, 42538, 43335, 45321, 47052, 48394]
  }, "https://investor-relations.lufthansagroup.com/fileadmin/downloads/en/charts-speeches/LH-QR-2026-3-charts.pdf#page=29",
  "Air transport. As-reported history spans the pandemic and changes of accounting basis. The issuer shows adjusted EBIT, so net profit is unavailable here.");
  overview("DTE.DE", "Deutsche Telekom AG", "EUR", "12-31", {
    revenue: [107800, 114400, 112000, 115800, 119100], operating: [13100, 16200, 33800, 26300, 24800]
  }, "https://report.telekom.com/annual-report-2025/management-report/management-of-the-group/performance-management-system.html",
  "Telecommunications. Source rounded to EUR 0.1 billion, converted to millions. The adjusted EPS series does not establish statutory earnings.",
  { operating: "EBIT" });
  overview("BAYN.DE", "Bayer AG", "EUR", "12-31", {
    revenue: [44081, 50739, 47637, 46606, 45575], operating: [3353, 7012, 612, -71, -1077],
    net: [1000, 4150, -2941, -2552, -3620]
  }, "https://reports.bayer.com/annual-report-2025/en/_assets/downloads/entire-bayer-ar25.pdf?h=CvSp0Z_Z#page=2",
  "Health and agriculture. EBIT includes special items. Net income includes discontinued operations. Loss years cannot support an earnings multiple.",
  { operating: "EBIT" });
  overview("IFX.DE", "Infineon Technologies AG", "EUR",
    ["2021-09-30", "2022-09-30", "2023-09-30", "2024-09-30", "2025-09-30", "2026-09-30"], {
      revenue: [14218, 16309, 14955, 14662, 16353], net: [2179, 3137, 1301, 1015, 1512],
      gross: [6131, 7413, 6245, 5753, 6609], operating: [2845, 3948, 2190, 1515, 2214],
      assets: [26912, 28439, 28639, 30470, 33453], cashFlow: [3986, 3962, 3541, 3178, 4137]
    }, "https://www.infineon.com/assets/row/public/documents/corporate/investors/annual-reports/2026/2026-infineon-mehrjahresuebersicht-2022-2026-v01-00-de.pdf",
    "Semiconductors. Operating cash flow covers continuing operations. Net profit includes discontinued operations, including a loss in FY2024.");
  overview("RHM.DE", "Rheinmetall AG", "EUR", "12-31", {
    revenue: [5658, 6410, 7176, 7715, 9935], operating: [608, 738, 897, 1270, 1684],
    net: [332, 540, 586, 808, 835]
  }, "https://ir.rheinmetall.com/media/document/214a8f96-a9e5-4296-9a89-e2b65122d258/assets/DE0007030009-JA-2025-EQ-E-01.pdf#page=3",
  "Defence. FY2024 was revised following the classification of civilian activities as discontinued. Profit after tax includes discontinued operations.",
  { operating: "EBIT" });
  overview("SIE.DE", "Siemens Aktiengesellschaft", "EUR",
    ["2021-09-30", "2022-09-30", "2023-09-30", "2024-09-30", "2025-09-30", "2026-09-30"], {
      revenue: [69519, 74882, 75930, 78914, 83372], net: [4392, 8529, 8992, 10387, 9474],
      assets: [151502, 145071, 147812, 166202, 169866], cashFlow: [10325, 12293, 11814, 13448, 14703]
    }, "https://assets.new.siemens.com/siemens/assets/api/uuid:d1612b6e-ad6f-4d5c-b047-0799da13cd05/siemens-annual-report-2026.pdf#page=141",
    "Industrial technology. Cash flow covers continuing operations, while net income includes discontinued businesses. IFRS 17 affects the balance sheet from September 2023.");
  overview("ADS.DE", "Adidas AG", "EUR", "12-31", {
    revenue: [18483, 21218, 21915, 23640, 18435, 21234, 22511, 21427, 23683, 24811],
    gross: [9100, 10703, 11363, 12293, 9222, 10765, 10644, 10184, 12026, 12804],
    operating: [1582, 2070, 2368, 2660, 746, 1986, 669, 268, 1337, 2056],
    net: [1082, 1354, 1709, 1918, 461, 1492, 254, -58, 824, 1377],
    assets: [15176, 14019, 15612, 20680, 21053, 22137, 20296, 18020, 20655, 20262]
  }, "https://report.adidas-group.com/2025/en/additional-information/ten-year-overview.html",
  "Sportswear. Continuing operations change as businesses are sold. FY2020–22 reflect the Reebok divestment. Earlier years do not all share that scope.",
  { net: "Continuing profit" });
  overview("BAS.DE", "BASF SE", "EUR", "12-31", {
    revenue: [57550, 61223, 60220, 59316, 59149, 78598, 87327, 68902, 61444, 59657],
    net: [4056, 6078, 4707, 8421, -1060, 5523, -627, 225, 1298, 1619],
    cashFlow: [7717, 8785, 7939, 7474, 5413, 7245, 7709, 8111, 6946, 5610],
    assets: [76496, 78768, 86556, 86950, 80292, 87383, 84472, 77395, 80415, 76174]
  }, "https://report.basf.com/2025/en/overviews/ten-year-summary.html",
  "Chemicals. Discontinued operations affect earnings. Earlier sales reflect changes in scope, including restatements for oil and gas in 2017 and construction chemicals in 2018.");
  overview("BMW.DE", "Bayerische Motoren Werke Aktiengesellschaft", "EUR", "12-31", {
    revenue: [111239, 142610, 155498, 142380, 133453], operating: [13400, 13999, 18482, 11509, 10186],
    net: [12463, 18582, 12165, 7678, 7451]
  }, "https://www.bmwgroup.com/en/report/2025/downloads/BMW-Group-Report-2025-en.pdf#page=11",
  "Group results include motorcycles and financial services alongside cars. Net profit includes minority interests. Operating profit is group EBIT.");
  overview("DHL.DE", "DHL AG", "EUR", "12-31", {
    revenue: [81747, 94436, 81758, 84186, 82855], operating: [7978, 8436, 6343, 5886, 6103],
    net: [5053, 5359, 3675, 3332, 3501], cashFlow: [9993, 10965, 9258, 8722, 9119]
  }, "https://reporting-hub.group.dhl.com/ecomaXL/files/DHL-Group-2025-Annual-Report.pdf#page=3",
  "Logistics. DHL Group marks the 2021–24 columns adjusted. Consolidated net profit excludes noncontrolling interests.",
  { net: "Profit to owners" });
  overview("ALV.DE", "Allianz SE", "EUR", "12-31", {
    net: [7105, 6856, 9032, 10540, 11430]
  }, "https://www.allianz.com/en/investor_relations/results-reports/key-figures.html",
  "Insurance. 2021 uses IAS 39 and IFRS 4. From 2022 the table uses IFRS 9 and 17, including the revised 2022 profit. Business volume cannot substitute for revenue.");
  overview("BA.L", "BAE Systems plc", "GBP", "12-31", {
    operating: [2389, 2371, 2573, 2685, 2925], net: [1912, 1661, 1940, 2041, 2151],
    cashFlow: [2447, 2839, 3760, 3925, 3432]
  }, "https://www.baesystems.com/investors/five-year-summary",
  "Defence. Sales include a share of equity-accounted businesses and are omitted here. The issuer re-presented its 2021 segment breakdown.");
  overview("TSCO.L", "Tesco", "GBP",
    ["2020-02-29", "2021-02-27", "2022-02-26", "2023-02-25", "2024-02-24", "2025-02-22"], {
      revenue: [57887, 61344, 65322, 68187, 69916], operating: [1547, 2560, 1410, 2821, 2711],
      net: [532, 1523, 658, 1764, 1604], cashFlow: [321, 3614, 3752, 3712, 3482]
    }, "https://www.tescoplc.com/media/ky0bfwpo/tesco_ar25_interactive.pdf",
    "Retail. Five-year record, continuing profit and operating cash flow. IFRS 17 and the banking disposal changed the basis in 2023. Figures before 2023 were not recast.",
    { net: "Continuing profit" });

  function annual(row) {
    if (row?.assetClass !== "Equity" || row.cik != null ||
        ["symbol", "displayName", "exchangeName", "assetClass", "assetCurrency", "cik"].some(key => row.fieldReasons?.[key])) return null;
    return reports.find(item => row.symbol === item.symbol && row.assetCurrency === item.quote &&
      row.exchangeName === item.exchange && typeof row.displayName === "string" &&
      row.displayName.toLowerCase() === item.name.toLowerCase()) ?? null;
  }

  function match(row) {
    const listing = listings.get(row?.symbol);
    if (!listing || row.assetClass !== "Equity" || row.assetCurrency !== listing.quote ||
        typeof row.exchangeName !== "string" || row.exchangeName.replace(/ +/g, " ") !== listing.exchange ||
        typeof row.displayName !== "string" || !listing.names.some(name => name.toLowerCase() === row.displayName.toLowerCase()) ||
        (row.cik != null && row.cik !== listing.issuer.cik) ||
        ["symbol", "displayName", "exchangeName", "assetClass", "assetCurrency"].some(key => row.fieldReasons?.[key])) return null;
    return listing.issuer;
  }
  // Dow and S&P 500 examples, checked 21 Dec 2026 against JANalytics SEC Company
  // Name, CIK and exchange, the issuer and www.etoro.com/markets/<ticker>.
  // The display labels are literal. No prefix matching or suffix removal.
  const aliases = new Map([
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
    ["VZ", [732712, "VERIZON COMMUNICATIONS INC", "Verizon"]],
    // https://www.sec.gov/Archives/edgar/data/101829/000119312523187728/d708798d8k.htm
    ["RTX", [101829, "RTX Corp", "Raytheon-Technologies"]],
    // Conversion preceded the start of regular trading under GEV.
    // https://www.sec.gov/Archives/edgar/data/1996810/000119312524084048/d807682d8k.htm
    ["GEV", [1996810, "GE Vernova Inc.", "GE Vernova LLC"]],
    // The 2026 filing lists common stock on Nasdaq. Do not accept the old NYSE venue.
    // https://www.sec.gov/Archives/edgar/data/1286681/000128668126000040/dpz-20260906.htm
    ["DPZ", [1286681, "DOMINOS PIZZA INC", "Domino's Pizza Inc", "Nasdaq"]]
  ]);
  function secondaryAlias(row, record) {
    const entry = aliases.get(row?.symbol);
    if (!entry) return false;
    const [cik, name, label, venue = "NYSE"] = entry;
    if (record?.secondary !== true || record.assetClass !== "Equity" || record.symbol !== row.symbol ||
        record.exchange !== venue || row.exchangeName !== venue || row.assetCurrency !== "USD" || row.assetClass !== "Equity" ||
        (row.cik != null && row.cik !== record.cik) ||
        ["symbol", "displayName", "exchangeName", "assetClass", "assetCurrency", "cik"].some(key => row.fieldReasons?.[key])) return false;
    return record.cik === cik && record.name === name && row.displayName === label;
  }
  globalThis.PortfolioIssuerLinks = Object.freeze({ match, secondaryAlias, annual, reports: Object.freeze(reports) });
})();
