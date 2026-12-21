// Independently selected public records. No provider snapshot or account input.
// Update as a unit after rechecking the filings, periods and issuer publications.
(() => {
  "use strict";
  const checked = "2026-12-20";
  const edgar = "https://www.sec.gov/Archives/edgar/data/";
  const iShares = "https://www.ishares.com/us/literature/fact-sheet/";
  const jpmReport = "https://www.jpmorganchase.com/content/dam/jpmc/jpmorgan-chase-and-co/investor-relations/documents/annualreport-2025.pdf";
  const equity = { assetClass: "Equity", exchange: "Nasdaq", geography: "United States", sector: "Technology" };
  // USD millions except diluted EPS (USD) and weighted diluted shares (millions).
  // Cash outflows are represented as positive magnitudes.
  const equities = [
    {
      ...equity, symbol: "MSFT", name: "Microsoft", cik: 789019,
      performance: performance(["2021-06-30", "2022-06-30", "2023-06-30", "2024-06-30", "2025-06-30", "2026-06-30"],
        [100, 95.59, 127.97, 169.27, 189.82, 143.49], [100, 89.38, 106.90, 133.15, 153.34, 187.57],
        "https://www.microsoft.com/investor/reports/ar26/index.html", "June 30 fiscal endpoints, including weekends."),
      signed: "2026-07-29",
      filing: edgar + "789019/000119312526323660/msft-20260630.htm",
      valuation: [
        ["2025-06-30", 497.41, 13.64, edgar + "789019/000119312525245150/d908201ddef14a.htm"],
        ["2026-06-30", 373.02, 17.95, edgar + "789019/000119312526427849/d61756ddef14a.htm"]
      ],
      insider: "The chief accounting officer reported a code F disposition of 442.395 shares on 30 Nov 2026. This is distinct from a code S sale.",
      form4: edgar + "789019/000078901926000240/xslF345X05/form4.xml", signed4: "2026-12-01",
      earlier: { filing: edgar + "789019/000095017024087843/msft-20240630.htm", signed: "2024-07-30" },
      start: "2021-07-01", years: [
        ["2022-06-30", { revenue: 198270, operating: 83383, net: 72738, cashFlow: 89035, capex: 23886 }],
        ["2023-06-30", { revenue: 211915, operating: 88523, net: 72361, cashFlow: 87582, capex: 28107 }],
        ["2024-06-30", { revenue: 245122, operating: 109433, net: 88136, cashFlow: 118548, capex: 44477 }],
        ["2025-06-30", { revenue: 281724, operating: 128528, net: 101832, eps: 13.64, shares: 7465, assets: 619003, currentAssets: 191131, currentLiabilities: 141218, debt: 2999 + 40152, cashFlow: 136162, capex: 64551, dividends: 24082, buybacks: 18420 }],
        ["2026-06-30", { revenue: 331839, operating: 155237, net: 133749, eps: 17.95, shares: 7453, assets: 758376, currentAssets: 207710, currentLiabilities: 168825, debt: 9227 + 31067, cashFlow: 182935, capex: 115948, dividends: 26445, buybacks: 22271 }]
      ],
      asOf: "2026-10-28", release: "https://www.microsoft.com/en-us/investor/earnings/fy-2027-q1/press-release-webcast/",
      summary: "Cloud and software drove growth. Cash investment in equipment rose faster than operating cash flow.",
      result: "Quarter to 30 Sep 2026 • USD 92.3bn revenue (+19% year on year), diluted EPS USD 4.92. Azure revenue grew 48%.",
      thesis: "Hybrid cloud and workplace software could reinforce demand from the same enterprise customers.",
      risk: "Rival clouds and open source tools compete for those workloads. OpenAI investment gains also boosted annual earnings.",
      test: "Compare cloud growth with cash left after equipment purchases. Sustained pressure on both would weaken the scale argument."
    },
    {
      ...equity, symbol: "AAPL", name: "Apple", cik: 320193,
      performance: performance(["2021-09", "2022-09", "2023-09", "2024-09", "2025-09", "2026-09"],
        [100, 103, 118, 158, 178, 238], [100, 84, 99, 135, 158, 187]),
      signed: "2026-11-03",
      filing: edgar + "320193/000032019326000026/aapl-20260926.htm",
      valuation: [
        ["2024-09-27", 227.79, 6.08, edgar + "320193/000130817925000008/aapl4359751-def14a.htm"],
        ["2025-09-26", 255.46, 7.46, edgar + "320193/000130817926000008/aapl014016-def14a.htm"]
      ],
      insider: "The chief operating officer reported two code S sales of 55,000 shares each on 25 and 27 Nov 2026.",
      form4: edgar + "320193/000114036126046128/xslF345X06/form4.xml", signed4: "2026-11-30",
      earlier: { filing: edgar + "320193/000032019324000123/aapl-20240928.htm", signed: "2024-11-01" },
      start: "2021-09-26", years: [
        ["2022-09-24", { revenue: 394328, operating: 119437, net: 99803, cashFlow: 122151, capex: 10708 }],
        ["2023-09-30", { revenue: 383285, operating: 114301, net: 96995, cashFlow: 110543, capex: 10959 }],
        ["2024-09-28", { revenue: 391035, operating: 123216, net: 93736, cashFlow: 118254, capex: 9447 }],
        ["2025-09-27", { revenue: 416161, operating: 133050, net: 112010, eps: 7.46, shares: 15004.697, assets: 359241, currentAssets: 147957, currentLiabilities: 165631, debt: 7979 + 12350 + 78328, cashFlow: 111482, capex: 12715, dividends: 15421, buybacks: 90711 }],
        ["2026-09-26", { revenue: 478834, operating: 158063, net: 132175, eps: 8.98, shares: 14720.306, assets: 404548, currentAssets: 173857, currentLiabilities: 169915, debt: 1997 + 9906 + 68208, cashFlow: 145097, capex: 9041, dividends: 15721, buybacks: 86390 }]
      ],
      asOf: "2026-11-02", release: "https://images.apple.com/newsroom/2026/11/apple-reports-fourth-quarter-results/",
      summary: "Apple reported record September-quarter iPhone sales and record Services revenue. Tariff refunds lifted margins.",
      result: "Quarter to 26 Sep 2026 • USD 114.5bn revenue (+12% year on year), diluted EPS USD 2.10 including USD 0.05 from tariff refunds.",
      thesis: "Combining devices, software and services could help retain users across replacement cycles.",
      risk: "Lower-priced competitors can copy features. The tariff benefit makes a sustained margin gain less certain.",
      test: "Check the next product cycle for declining device sales alongside slower Services growth and weakening operating margin."
    },
    {
      ...equity, symbol: "NVDA", name: "NVIDIA", cik: 1045810,
      performance: performance(["2021-01-31", "2022-01-30", "2023-01-29", "2024-01-28", "2025-01-26", "2026-01-25"],
        [100, 175.98, 157.05, 470.88, 1100.68, 1448.75], [100, 121, 112.98, 137.98, 174.50, 200.33]),
      signed: "2026-02-25",
      filing: edgar + "1045810/000104581026000021/nvda-20260125.htm",
      valuation: [
        ["2025-01-24", 142.62, 2.94, edgar + "1045810/000104581025000095/nvda-20250512.htm"],
        ["2026-01-23", 187.67, 4.90, edgar + "1045810/000104581026000036/nvda-20260512.htm"]
      ],
      insider: "The chief financial officer reported three code S sales totalling 7,451 shares on 10 Dec 2026 under a Rule 10b5-1 plan.",
      form4: edgar + "1045810/000158867026000018/xslF345X03/wk-form4_1797026684.xml", signed4: "2026-12-11",
      earlier: { filing: edgar + "1045810/000104581024000029/nvda-20240128.htm", signed: "2024-02-21" },
      start: "2021-02-01", years: [
        ["2022-01-30", { revenue: 26914, operating: 10041, net: 9752, cashFlow: 9108, capex: 976 }],
        ["2023-01-29", { revenue: 26974, operating: 4224, net: 4368, cashFlow: 5641, capex: 1833 }],
        ["2024-01-28", { revenue: 60922, operating: 32972, net: 29760, cashFlow: 28090, capex: 1069 }],
        ["2025-01-26", { revenue: 130497, operating: 81453, net: 72880, eps: 2.94, shares: 24804, assets: 111601, currentAssets: 80126, currentLiabilities: 18047, debt: 8463, cashFlow: 64089, capex: 3236, dividends: 834, buybacks: 33706 }],
        ["2026-01-25", { revenue: 215938, operating: 130387, net: 120067, eps: 4.90, shares: 24514, assets: 206803, currentAssets: 125605, currentLiabilities: 32163, debt: 999 + 7469, cashFlow: 102718, capex: 6042, dividends: 974, buybacks: 40086 }]
      ],
      asOf: "2026-11-17", release: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/default.aspx",
      summary: "Data Center supplied USD 107.6bn of the quarter’s USD 115.8bn revenue. Annual operating margin fell even as operating profit grew.",
      result: "Quarter to 25 Oct 2026 • Revenue grew 103% year on year, diluted EPS USD 2.70.",
      guidance: "Management estimate at release • Extra-week Q4 FY27 revenue USD 130bn ±3%, excluding China Data Center compute revenue. No later revision check.",
      event: { date: "2026-12-23", label: "Dividend payment", detail: "USD 0.25 per share, record date 2 Dec 2026. Payment timing and account eligibility unverified." },
      thesis: "CUDA libraries and integrated hardware could make moving workloads to competing chips costly.",
      risk: "Data centre dependence makes the business sensitive to competing accelerators, customer spending and export rules.",
      test: "Compare subsequent data centre sales and gross margin with management’s outlook. Falling demand and margin together would challenge pricing power."
    }
  ].map(report);

  // Annual report or Item 5 of the linked 10-K. Selected annual total-return
  // observations, rounded as published. Labels denote reporting periods,
  // not exchange sessions or quoted prices. Each pair starts at USD 100.
  function performance(periods, stock, index, filing, basis, benchmark = "S&P 500") {
    return { benchmark, filing, basis, rows: periods.map((period, i) => [period, stock[i], index[i]]) };
  }
  const dec25 = ["2020-12", "2021-12", "2022-12", "2023-12", "2024-12", "2025-12"];
  const dec25Index = [100, 128.71, 105.40, 133.10, 166.40, 196.16];

  // Item 402(v)(2)(iv), columns (f) and (g). Each table starts at the
  // last close before FY2021 and ends at the corresponding fiscal year end.
  // https://www.law.cornell.edu/cfr/text/17/229.402
  const proxy = {
    ANET: edgar + "1596532/000119312526158942/d66465ddef14a.htm",
    GOOG: edgar + "1652044/000130817926000342/goog-20260424.htm",
    META: edgar + "1326801/000162828026025532/meta-20260416.htm",
    NFLX: edgar + "1065280/000119312526159286/d20613ddef14a.htm",
    PLTR: edgar + "1321655/000132165526000019/pltr-20260423.htm",
    TSLA: edgar + "1318605/000110465926116700/tm267596-1_def14a.htm"
  };
  function proxyReturn(symbol, stock, index, benchmark, detail) {
    return performance(dec25.map(month => month + "-31"), stock, index, proxy[symbol],
      "2026 proxy · Pay versus performance. December 31 fiscal dates, including weekends. " + detail, benchmark);
  }

  // Use the later 10-K for all three of its comparative years. The two
  // preceding columns are from the earlier 10-K after checking its overlap
  // year against the later filing. Do not carry EPS across vintages.
  // Amounts are USD millions, EPS is diluted USD and shares are millions.
  function report({ filing, signed, filed, start, earlier, years, ...issuer }) {
    const history = years.map(([end, amounts], i) => ({
      start: i ? new Date(Date.parse(years[i - 1][0]) + 86400000).toISOString().slice(0, 10) : start,
      end, amounts, ...(i < 2 ? earlier : { filing, signed, filed })
    }));
    return {
      assetClass: "Equity", geography: "United States", checked: "2026-12-21",
      asOf: signed ?? filed, ...issuer, filing, signed, filed, history,
      current: history.at(-1).amounts, prior: history.at(-2).amounts,
      period: history.at(-1).end, previous: history.at(-2).end
    };
  }
  const reports = [
    report({
      symbol: "AMZN", name: "Amazon.com", sector: "Consumer discretionary", exchange: "Nasdaq", cik: 1018724,
      performance: performance(["2020-12-31", "2021-12-31", "2022-12-30", "2023-12-29", "2024-12-31", "2025-12-31"],
        [100, 102, 52, 93, 135, 142], [100, 129, 105, 133, 166, 196],
        "https://s2.q4cdn.com/299287126/files/doc_financials/2026/ar/Amazon-2025-Annual-Report.pdf#page=91",
        "Last US trading day of each December as specified by Amazon. Values rounded to whole dollars."),
      filing: edgar + "1018724/000101872426000004/amzn-20251231.htm", signed: "2026-02-05",
      earlier: { filing: edgar + "1018724/000101872424000008/amzn-20231231.htm", signed: "2024-02-01" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 469822, operating: 24879, net: 33364, cashFlow: 46327, capex: 61053 }],
        ["2022-12-31", { revenue: 513983, operating: 12248, net: -2722, cashFlow: 46752, capex: 63645 }],
        ["2023-12-31", { revenue: 574785, operating: 36852, net: 30425, eps: 2.90, shares: 10492, cashFlow: 84946, capex: 52729 }],
        ["2024-12-31", { revenue: 637959, operating: 68593, net: 59248, eps: 5.53, shares: 10721, cashFlow: 115877, capex: 82999 }],
        ["2025-12-31", { revenue: 716924, operating: 79975, net: 77670, eps: 7.17, shares: 10827, cashFlow: 139514, capex: 131819 }]
      ],
      summary: "Amazon earns revenue from retail, third-party sellers, advertising, subscriptions and cloud services. AWS sales grew 20% to USD 128.7bn in 2025.",
      result: "Equipment and property purchases absorbed most operating cash flow. This proxy excludes proceeds from asset sales and incentives.",
      thesis: "Growing AWS usage and sales through third-party sellers could spread the cost of infrastructure across more transactions.",
      risk: "Computing capacity may need repeated investment even if pricing pressure slows sales growth.",
      test: "Check AWS sales against cash left after capital spending. Repeated declines in cash despite rising sales would weaken the scale argument."
    }),
    report({
      symbol: "META", name: "Meta Platforms · Class A", sector: "Communication services", exchange: "Nasdaq", cik: 1326801,
      checked: "2026-12-22",
      performance: proxyReturn("META", [100, 123.13, 44.05, 129.58, 215.16, 243.32],
        [100, 131.33, 92.25, 151.42, 263.18, 445.33], "Meta compensation peers",
        "Listed Class A, formerly FB. Meta uses its compensation peers, a company-selected comparison."),
      symbolSource: "https://investor.atmeta.com/investor-news/press-release-details/2022/Meta-Platforms-Inc.-to-Change-Ticker-Symbol-to-META-on-June-9/default.aspx",
      valuation: [["2024-12-31", 585.51, 23.86, edgar + "1326801/000132680125000017/meta-20241231.htm"],
        ["2025-12-31", 660.09, 23.49, proxy.META]],
      filing: edgar + "1326801/000162828026003942/meta-20251231.htm", signed: "2026-01-28",
      earlier: { filing: edgar + "1326801/000132680124000012/meta-20231231.htm", signed: "2024-02-01" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 117929, operating: 46753, net: 39370, cashFlow: 57683 }],
        ["2022-12-31", { revenue: 116609, operating: 28944, net: 23200, cashFlow: 50475 }],
        ["2023-12-31", { revenue: 134902, operating: 46751, net: 39098, eps: 14.87, shares: 2629, cashFlow: 71113, capex: 27045 }],
        ["2024-12-31", { revenue: 164501, operating: 69380, net: 62360, eps: 23.86, shares: 2614, cashFlow: 91328, capex: 37256 }],
        ["2025-12-31", { revenue: 200966, operating: 83276, net: 60458, eps: 23.49, shares: 2574, cashFlow: 115800, capex: 69691 }]
      ],
      summary: "Meta sells advertising mainly on Facebook and Instagram. In 2025 it delivered 12% more ads and the average price per ad rose 9%.",
      result: "The tax provision rose from USD 8.3bn to USD 25.5bn. Older capital spending is omitted because the filings differ on whether property proceeds are included.",
      thesis: "Better ad targeting could help advertisers reach customers more efficiently and support prices as ad volume expands.",
      risk: "Restrictions on data from other services could impair measurement while spending on equipment remains high.",
      test: "Watch ad prices, impressions and capital spending. Lower prices alongside rising investment would put the value of additional reach in doubt."
    }),
    report({
      symbol: "AVGO", name: "Broadcom", sector: "Technology", exchange: "Nasdaq", cik: 1730168,
      filing: edgar + "1730168/000173016826000094/avgo-20261101.htm", signed: "2026-12-16",
      earlier: { filing: edgar + "1730168/000173016824000139/avgo-20241103.htm", signed: "2024-12-20" },
      start: "2021-11-01", years: [
        ["2022-10-30", { revenue: 33203, operating: 14225, net: 11495, cashFlow: 16736, capex: 424 }],
        ["2023-10-29", { revenue: 35819, operating: 16207, net: 14082, cashFlow: 18085, capex: 452 }],
        ["2024-11-03", { revenue: 51574, gross: 32509, operating: 13463, net: 5895, eps: 1.23, shares: 4778, cashFlow: 19962, capex: 548 }],
        ["2025-11-02", { revenue: 63887, gross: 43294, operating: 25484, net: 23126, eps: 4.77, shares: 4853, cashFlow: 27537, capex: 623 }],
        ["2026-11-01", { revenue: 106531, gross: 73013, operating: 54742, net: 45466, eps: 9.31, shares: 4883, cashFlow: 47239, capex: 1958 }]
      ],
      performance: performance(["2021-10-31", "2022-10-30", "2023-10-29", "2024-11-03", "2025-11-02", "2026-11-01"],
        [100, 91.63, 166.79, 341.20, 753.91, 670], [100, 86.03, 92.32, 130.34, 157.65, 176.74]),
      summary: "Broadcom sells semiconductors and infrastructure software. It attributed higher semiconductor operating income to custom AI accelerators and networking demand.",
      result: "Products contributed USD 85.5bn in FY2026. Subscriptions and services contributed USD 21.0bn. FY2024 included 53 weeks and a loss from discontinued operations.",
      thesis: "Demand for computing clusters could support both accelerator and network sales, alongside subscription revenue.",
      risk: "Fewer large infrastructure projects could leave slower subscription growth unable to offset a decline in product sales.",
      test: "Track product and subscription growth separately. Declining gross margins despite new accelerator orders would challenge the scale argument."
    }),
    report({
      symbol: "TSLA", name: "Tesla", sector: "Consumer discretionary", exchange: "Nasdaq", cik: 1318605,
      checked: "2026-12-22",
      performance: proxyReturn("TSLA", [100, 150, 52, 106, 172, 191], [100, 146, 94, 140, 201, 233],
        "SIC 3711 motor vehicles", "Whole dollars. Industry peers weighted by initial market value. Tesla reports no cash dividends."),
      valuation: [["2024-12-31", 403.84, 2.04, edgar + "1318605/000110465925090866/tm252289-12_def14a.htm"],
        ["2025-12-31", 449.72, 1.08, proxy.TSLA]],
      filing: edgar + "1318605/000162828026003952/tsla-20251231.htm", signed: "2026-01-28",
      earlier: { filing: edgar + "1318605/000162828024002390/tsla-20231231.htm", signed: "2024-01-26" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 53823, operating: 6523, net: 5644, cashFlow: 11497, gross: 13606 }],
        ["2022-12-31", { revenue: 81462, operating: 13656, net: 12587, cashFlow: 14724, gross: 20853 }],
        ["2023-12-31", { revenue: 96773, gross: 17660, operating: 8891, net: 14974, eps: 4.30, shares: 3485, cashFlow: 13256 }],
        ["2024-12-31", { revenue: 97690, gross: 17450, operating: 7076, net: 7153, eps: 2.04, shares: 3498, cashFlow: 14923 }],
        ["2025-12-31", { revenue: 94827, gross: 17094, operating: 4355, net: 3855, eps: 1.08, shares: 3528, cashFlow: 14747 }]
      ],
      summary: "Tesla earns revenue from vehicles, energy generation and storage, and services. Energy revenue rose to USD 12.8bn as automotive revenue fell to USD 69.5bn in 2025.",
      result: "Net income includes noncontrolling interests, while EPS refers to common shares. The 2023 tax benefit lifted the comparison base. Equipment spending was reported net of sales.",
      thesis: "A larger energy business could reduce dependence on vehicle sales.",
      risk: "Energy growth may be too small to offset lower vehicle sales and declining regulatory credits.",
      test: "Compare gross profit in energy with the change in automotive gross profit. Persistent declines in the combined figure would weaken the diversification case."
    }),
    report({
      symbol: "NFLX", name: "Netflix", sector: "Communication services", exchange: "Nasdaq", cik: 1065280,
      checked: "2026-12-22",
      performance: proxyReturn("NFLX", [100, 111.41, 54.53, 90.04, 164.84, 173.40],
        [100, 97.88, 59.35, 86.60, 115.41, 138.27], "RDG Internet Composite",
        "Proxy note 3 identifies the internet peer index. The ten-for-one split is already reflected."),
      valuation: [["2024-12-31", 891.32 / 10, 1.98, edgar + "1065280/000119312525084425/d867701ddef14a1.pdf#page=75"],
        ["2025-12-31", 93.76, 2.53, proxy.NFLX]],
      valuationBasis: "2024 close USD 891.32 divided by ten to match the split-adjusted EPS in the 2025 filing.",
      filing: edgar + "1065280/000106528026000034/nflx-20251231.htm", signed: "2026-01-23",
      earlier: { filing: edgar + "1065280/000106528024000030/nflx-20231231.htm", signed: "2024-01-26" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 29697.844, operating: 6194.509, net: 5116.228, cashFlow: 392.61, capex: 524.585 }],
        ["2022-12-31", { revenue: 31615.55, operating: 5632.831, net: 4491.924, cashFlow: 2026.257, capex: 407.729 }],
        ["2023-12-31", { revenue: 33723.297, operating: 6954.003, net: 5407.990, eps: 1.20, shares: 4494.966, cashFlow: 7274.301, capex: 348.552 }],
        ["2024-12-31", { revenue: 39000.966, operating: 10417.614, net: 8711.631, eps: 1.98, shares: 4392.608, cashFlow: 7361.364, capex: 439.538 }],
        ["2025-12-31", { revenue: 45183.036, operating: 13326.603, net: 10981.201, eps: 2.53, shares: 4343.863, cashFlow: 10149.273, capex: 688.220 }]
      ],
      summary: "Netflix earns most of its revenue from streaming memberships and also sells advertising. Operating income grew faster than revenue in 2025.",
      result: "The company restated all share and per-share data for its November 2025 ten-for-one split.",
      thesis: "Spreading content costs across more paying viewers could expand operating margins.",
      risk: "New content may become more expensive without attracting enough additional viewers or advertising.",
      test: "Compare operating margins with cash from operations. A sustained cash decline during reported margin gains would warrant checking content payments."
    }),
    report({
      symbol: "PLTR", name: "Palantir Technologies · Class A", sector: "Technology", exchange: "Nasdaq", cik: 1321655,
      checked: "2026-12-22",
      performance: proxyReturn("PLTR", [100, 77.32, 27.26, 72.91, 321.15, 754.78],
        [100, 134.53, 96.60, 152.48, 208.30, 258.38], "S&P 500 Information Technology",
        "Class A moved from NYSE to Nasdaq on 26 November 2024. The issuer reports no dividends during this period."),
      venueSource: edgar + "1321655/000132165525000022/pltr-20241231.htm",
      valuation: [["2024-12-31", 75.63, 0.19, edgar + "1321655/000132165525000057/pltr-20250424.htm"],
        ["2025-12-31", 177.75, 0.63, proxy.PLTR]],
      filing: edgar + "1321655/000132165526000011/pltr-20251231.htm", signed: "2026-02-17",
      earlier: { filing: edgar + "1321655/000132165524000022/pltr-20231231.htm", signed: "2024-02-20" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 1541.889, operating: -411.046, net: -520.379, cashFlow: 333.851, capex: 12.627, gross: 1202.485 }],
        ["2022-12-31", { revenue: 1905.871, operating: -161.201, net: -371.094, cashFlow: 223.737, capex: 40.027, gross: 1497.322 }],
        ["2023-12-31", { revenue: 2225.012, gross: 1793.907, operating: 119.966, net: 217.375, eps: 0.09, shares: 2297.927, cashFlow: 712.183, capex: 15.114 }],
        ["2024-12-31", { revenue: 2865.507, gross: 2299.517, operating: 310.403, net: 467.918, eps: 0.19, shares: 2450.818, cashFlow: 1153.865, capex: 12.634 }],
        ["2025-12-31", { revenue: 4475.446, gross: 3686.269, operating: 1414.015, net: 1634.644, eps: 0.63, shares: 2565.197, cashFlow: 2134.473, capex: 33.882 }]
      ],
      summary: "Palantir supplies software for data analysis and operations. Government revenue grew 53% and commercial revenue grew 60% in 2025.",
      result: "Existing government customers accounted for USD 774m of the USD 833m increase in that segment. Net income includes noncontrolling interests. EPS is attributable to common shares.",
      thesis: "Adoption of more software tools within existing organisations could support sales without proportional increases in marketing expense.",
      risk: "A slowdown in procurement by existing government customers could reduce the benefit of expansion within accounts.",
      test: "Compare government renewals, commercial growth and diluted share count. Revenue growth that fails to translate into higher earnings per share would challenge the case."
    }),
    report({
      symbol: "MU", name: "Micron Technology", sector: "Technology", exchange: "Nasdaq", cik: 723125,
      filing: edgar + "723125/000072312526000023/mu-20260903.htm", signed: "2026-10-09",
      earlier: { filing: edgar + "723125/000072312524000027/mu-20240829.htm", signed: "2024-10-04" },
      start: "2021-09-03", years: [
        ["2022-09-01", { revenue: 30758, operating: 9702, net: 8687, cashFlow: 15181, capex: 12067, gross: 13898 }],
        ["2023-08-31", { revenue: 15540, operating: -5745, net: -5833, cashFlow: 1559, capex: 7676, gross: -1416 }],
        ["2024-08-29", { revenue: 25111, gross: 5613, operating: 1304, net: 778, eps: 0.70, shares: 1118, cashFlow: 8507, capex: 8386 }],
        ["2025-08-28", { revenue: 37378, gross: 14873, operating: 9770, net: 8539, eps: 7.59, shares: 1125, cashFlow: 17525, capex: 15857 }],
        ["2026-09-03", { revenue: 133188, gross: 107504, operating: 99340, net: 84969, eps: 74.33, shares: 1143, cashFlow: 89675, capex: 30712 }]
      ],
      performance: performance(["2021-08-31", "2022-08-31", "2023-08-31", "2024-08-31", "2025-08-31", "2026-08-31"],
        [100, 77, 96, 133, 165, 1298], [100, 89, 103, 131, 152, 183]),
      summary: "Micron makes memory and storage chips. Its FY2026 DRAM and NAND revenue surges were driven mainly by higher average selling prices.",
      result: "FY2026 had 53 weeks versus 52 in each prior year. The stock comparison uses 31 August each year. Capital spending is before government incentives.",
      thesis: "Growth in memory demand could allow new production capacity to earn attractive margins.",
      risk: "A reversal of unusually strong pricing could erode earnings while fabrication investments still consume cash.",
      test: "Track memory prices, bit shipments and cash after capital spending. Falling prices despite higher shipments would weaken the case for sustained margins."
    }),
    report({
      symbol: "COST", name: "Costco Wholesale", sector: "Consumer staples", exchange: "Nasdaq", cik: 909832,
      filing: edgar + "909832/000090983226000093/cost-20260830.htm", signed: "2026-10-06",
      earlier: { filing: edgar + "909832/000090983224000049/cost-20240901.htm", signed: "2024-10-08" },
      start: "2021-08-30", years: [
        ["2022-08-28", { revenue: 226954, operating: 7793, net: 5915, cashFlow: 7392, capex: 3891 }],
        ["2023-09-03", { revenue: 242290, operating: 8114, net: 6292, cashFlow: 11068, capex: 4323 }],
        ["2024-09-01", { revenue: 254453, operating: 9285, net: 7367, eps: 16.56, shares: 444.759, cashFlow: 11339, capex: 4710 }],
        ["2025-08-31", { revenue: 275235, operating: 10383, net: 8099, eps: 18.21, shares: 444.803, cashFlow: 13335, capex: 5498 }],
        ["2026-08-30", { revenue: 303154, operating: 11685, net: 9226, eps: 20.76, shares: 444.427, cashFlow: 15817, capex: 6435 }]
      ],
      summary: "Costco earns merchandise sales and warehouse membership fees. Annual fee revenue rose from USD 5.3bn to USD 5.9bn in FY2026.",
      result: "Revenue includes both sources. FY2023 spanned 53 weeks, the other years 52. Net income includes noncontrolling interests in FY2022.",
      thesis: "Recurring membership fees could help Costco maintain competitive merchandise prices as its warehouse network grows.",
      risk: "Small changes in merchandise costs can consume a large share of operating income in a low-margin business.",
      test: "Compare membership fees and sales per warehouse with operating margin. Stalling fees and lower sales per site would undermine the expansion case."
    }),
    report({
      symbol: "V", name: "Visa · Class A", sector: "Financials", exchange: "NYSE", cik: 1403161,
      filing: edgar + "1403161/000140316126000134/v-20260930.htm", signed: "2026-11-05",
      earlier: { filing: edgar + "1403161/000140316124000058/v-20240930.htm", signed: "2024-11-13" },
      start: "2021-10-01", years: [
        ["2022-09-30", { revenue: 29310, operating: 18813, net: 14957, cashFlow: 18849 }],
        ["2023-09-30", { revenue: 32653, operating: 21000, net: 17273, cashFlow: 20755 }],
        ["2024-09-30", { revenue: 35926, operating: 23595, net: 19743, eps: 9.73, cashFlow: 19950 }],
        ["2025-09-30", { revenue: 40000, operating: 23994, net: 20058, eps: 10.20, cashFlow: 23059 }],
        ["2026-09-30", { revenue: 45903, operating: 28110, net: 23504, eps: 12.32, cashFlow: 23728 }]
      ],
      summary: "Visa earns network revenue tied to payment volume and processed transactions. It processed 281.3bn transactions in FY2026, up 9%.",
      result: "Revenue is net revenue and EPS is Class A. Litigation provisions fell from USD 2.6bn to USD 1.8bn. Purchases combine technology with property and equipment.",
      thesis: "More transactions through the same network could lift profit faster than processing costs.",
      risk: "Client incentives and litigation expenses could absorb the benefit of volume growth.",
      test: "Compare processed transactions with net revenue and operating margin. More transactions alongside shrinking net revenue would challenge pricing power."
    }),
    report({
      symbol: "MA", name: "Mastercard · Class A", sector: "Financials", exchange: "NYSE", cik: 1141391,
      filing: edgar + "1141391/000114139126000013/ma-20251231.htm", signed: "2026-02-11",
      earlier: { filing: edgar + "1141391/000114139124000022/ma-20231231.htm", signed: "2024-02-13" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 18884, operating: 10082, net: 8687, cashFlow: 9463, capex: 407 }],
        ["2022-12-31", { revenue: 22237, operating: 12264, net: 9930, cashFlow: 11195, capex: 442 }],
        ["2023-12-31", { revenue: 25098, operating: 14008, net: 11195, eps: 11.83, shares: 946, cashFlow: 11980, capex: 371 }],
        ["2024-12-31", { revenue: 28167, operating: 15582, net: 12874, eps: 13.89, shares: 927, cashFlow: 14780, capex: 474 }],
        ["2025-12-31", { revenue: 32791, operating: 18897, net: 14968, eps: 16.52, shares: 906, cashFlow: 17648, capex: 489 }]
      ],
      performance: performance(dec25.map(month => month + "-31"), [100, 101.16, 98.47, 121.51, 150.88, 164.50],
        dec25Index, undefined, "December 31 reporting dates in the Class A indexed returns table."),
      summary: "Mastercard operates a payments network and sells related services. Both businesses contributed to the 16% increase in 2025 net revenue.",
      result: "The property and equipment cash flow proxy excludes USD 726m of separately capitalised software in 2025.",
      thesis: "Selling more services to network customers could expand revenue beyond payment processing.",
      risk: "The cost of developing those services and litigation provisions may reduce the cash available to shareholders.",
      test: "Track service growth and cash flow after including capitalised software. Growth without higher cash generation would weaken the expansion case."
    }),
    report({
      symbol: "ORCL", name: "Oracle", sector: "Technology", exchange: "NYSE", cik: 1341439,
      filing: edgar + "1341439/000119312526277521/orcl-20260531.htm", signed: "2026-06-22",
      earlier: { filing: edgar + "1341439/000095017024075605/orcl-20240531.htm", signed: "2024-06-20" },
      start: "2021-06-01", years: [
        ["2022-05-31", { revenue: 42440, operating: 10926, net: 6717, cashFlow: 9539, capex: 4511 }],
        ["2023-05-31", { revenue: 49954, operating: 13093, net: 8503, cashFlow: 17165, capex: 8695 }],
        ["2024-05-31", { revenue: 52961, operating: 15353, net: 10467, eps: 3.71, shares: 2823, cashFlow: 18673, capex: 6866 }],
        ["2025-05-31", { revenue: 57399, operating: 17678, net: 12443, eps: 4.34, shares: 2866, cashFlow: 20821, capex: 21215 }],
        ["2026-05-31", { revenue: 67357, operating: 20606, net: 17087, eps: 5.83, shares: 2914, cashFlow: 31977, capex: 55663 }]
      ],
      performance: performance(["2021-05-31", "2022-05-31", "2023-05-31", "2024-05-31", "2025-05-31", "2026-05-31"],
        [100, 92.7, 138.9, 155.9, 222.7, 306.8], [100, 99.7, 102.6, 131.5, 149.3, 193.8], undefined,
        "May 31 fiscal dates. The graph specifies May 31, 2021 and the five fiscal years ended May 31, 2026."),
      summary: "Oracle sells cloud capacity, software, hardware and services. Cloud sales reached USD 34.0bn in FY2026 and overtook software sales.",
      result: "Capital spending exceeded operating cash flow, even with USD 4.6bn of customer prepayments carrying a significant financing component. EPS reflects preferred dividends.",
      thesis: "As customers use more cloud capacity, the resulting cash receipts could eventually cover investment in additional infrastructure.",
      risk: "Heavy capital spending and rising interest expense could outlast the initial demand surge.",
      test: "Compare cloud sales with capital spending and operating cash excluding unusual prepayments. A persistent funding gap would weaken the self-financing case."
    }),
    report({
      symbol: "CRM", name: "Salesforce", sector: "Technology", exchange: "NYSE", cik: 1108524,
      checked: "2026-12-22",
      performance: performance(["2021-01-31", "2022-01-31", "2023-01-31", "2024-01-31", "2025-01-31", "2026-01-31"],
        [100, 103, 74, 125, 151, 94], [100, 122, 110, 130, 163, 187], undefined,
        "January 31 fiscal dates, including weekends. Rounded to whole dollars in the issuer’s cumulative total return table."),
      filing: edgar + "1108524/000110852426000060/crm-20260131.htm", signed: "2026-03-02",
      earlier: { filing: edgar + "1108524/000110852424000005/crm-20240131.htm", signed: "2024-03-06" },
      start: "2021-02-01", years: [
        ["2022-01-31", { revenue: 26492, operating: 548, net: 1444, cashFlow: 6000, capex: 717 }],
        ["2023-01-31", { revenue: 31352, operating: 1030, net: 208, cashFlow: 7111, capex: 798 }],
        ["2024-01-31", { revenue: 34857, gross: 26316, operating: 5011, net: 4136, eps: 4.20, cashFlow: 10234, capex: 736 }],
        ["2025-01-31", { revenue: 37895, gross: 29252, operating: 7205, net: 6197, eps: 6.36, cashFlow: 13092, capex: 658 }],
        ["2026-01-31", { revenue: 41525, gross: 32255, operating: 8331, net: 7457, eps: 7.80, cashFlow: 14996, capex: 594 }]
      ],
      summary: "Salesforce provides customer relationship software. Subscriptions and support brought in USD 39.4bn of FY2026 revenue.",
      result: "Strategic investment gains added USD 1.0bn before tax. Cash spent on business combinations reached USD 9.3bn and falls outside the cash flow proxy.",
      thesis: "Customers using a shared data platform could adopt additional sales and service tools at relatively low distribution cost.",
      risk: "Growth through acquisitions could require much more cash than the equipment budget suggests.",
      test: "Compare subscription growth with acquisition spending and operating margins. More deals without sustained margin gains would weaken the integration case."
    }),
    report({
      symbol: "WMT", name: "Walmart", sector: "Consumer staples", exchange: "Nasdaq", cik: 104169,
      filing: edgar + "104169/000010416926000055/wmt-20260131.htm", signed: "2026-03-13",
      earlier: { filing: edgar + "104169/000010416924000056/wmt-20240131.htm", signed: "2024-03-15" },
      start: "2021-02-01", years: [
        ["2022-01-31", { revenue: 572754, operating: 25942, net: 13940, cashFlow: 24181, capex: 13106 }],
        ["2023-01-31", { revenue: 611289, operating: 20428, net: 11292, cashFlow: 28841, capex: 16857 }],
        ["2024-01-31", { revenue: 648125, operating: 27012, net: 16270, eps: 1.91, shares: 8108, cashFlow: 35726, capex: 20606 }],
        ["2025-01-31", { revenue: 680985, operating: 29348, net: 20157, eps: 2.41, shares: 8081, cashFlow: 36443, capex: 23783 }],
        ["2026-01-31", { revenue: 713163, operating: 29825, net: 22270, eps: 2.73, shares: 8022, cashFlow: 41565, capex: 26642 }]
      ],
      performance: performance(["2021-02-01", "2022-01-31", "2023-01-31", "2024-01-31", "2025-01-31", "2026-01-31"],
        [100, 101.10, 105.67, 123.22, 222.20, 272.28], [100, 123.29, 113.16, 136.72, 172.78, 201.03]),
      summary: "Walmart earns retail sales plus membership and other income. Total revenue rose faster than operating income in FY2026.",
      result: "Revenue includes membership and other income, so margins use a different base from Walmart’s net-sales percentages. Consolidated net income includes noncontrolling interests, while EPS is attributable to Walmart.",
      thesis: "A larger sales base could spread investment in stores and distribution over more purchases.",
      risk: "Rising selling and administrative costs can erode thin operating margins even as sales increase.",
      test: "Compare selling and administrative expense growth with sales and cash after capital spending. Sustained pressure on both would challenge operating leverage."
    }),
    report({
      symbol: "JPM", name: "JPMorgan Chase", sector: "Financials", exchange: "NYSE", cik: 19617,
      valuation: [["2024-12-31", 239.71, 19.75, jpmReport + "#page=2"], ["2025-12-31", 322.22, 20.02, jpmReport + "#page=2"]],
      performance: performance(dec25.map(month => month + "-31"), [100, 127.73, 111.64, 145.96, 210.58, 289.18],
        [100, 128.68, 105.37, 133.07, 166.37, 196.12], jpmReport + "#page=77", "December 31 fiscal endpoints, including weekends."),
      filing: edgar + "19617/000162828026008131/jpm-20251231.htm", signed: "2026-02-13",
      earlier: { filing: edgar + "19617/000001961724000225/jpm-20231231.htm", signed: "2024-02-16" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 121649, net: 48334 }],
        ["2022-12-31", { revenue: 128695, net: 37676 }],
        ["2023-12-31", { revenue: 158104, net: 49552, eps: 16.23 }],
        ["2024-12-31", { revenue: 177556, net: 58471, eps: 19.75 }],
        ["2025-12-31", { revenue: 182447, net: 57048, eps: 20.02 }]
      ],
      summary: "JPMorgan Chase earns net interest and fees from banking, trading and asset management. Net interest income reached USD 95.4bn in 2025.",
      result: "Revenue is after interest expense. Credit loss provisions rose from USD 10.7bn to USD 14.2bn. EPS uses earnings available to common shareholders. Bank capital adequacy requires separate regulatory evidence.",
      thesis: "Asset management and other fees could diversify income when lending margins narrow.",
      risk: "Credit losses and volatile trading results could more than offset stronger fees.",
      test: "Compare credit loss provisions with net interest income and fee growth. Rising provisions alongside weaker fees would challenge diversification."
    })
  ];

  // FY25 issuer releases supplement the linked annual reports.
  const annual = { issuerRelease: true };
  const releases = [
    {
      ...annual, symbol: "AMD", sector: "Technology", sic: "3674", name: "Advanced Micro Devices", exchange: "Nasdaq", cik: 2488,
      performance: performance(["2020-12-26", "2021-12-25", "2022-12-31", "2023-12-30", "2024-12-28", "2025-12-27"],
        [100, 159, 71, 161, 136, 234], [100, 129, 107, 135, 171, 201]),
      asOf: "2026-02-03", filed: "2026-02-04",
      filing: edgar + "2488/000000248826000018/amd-20251227.htm",
      release: "https://ir.amd.com/news-events/press-releases/detail/1276/amd-reports-fourth-quarter-and-full-year-2025-financial-results",
      earlier: { filing: edgar + "2488/000000248824000012/amd-20231230.htm", signed: "2024-01-31" },
      start: "2020-12-27", years: [
        ["2021-12-25", { revenue: 16434, operating: 3648, net: 3162, cashFlow: 3521, capex: 301 }],
        ["2022-12-31", { revenue: 23601, operating: 1264, net: 1320, cashFlow: 3565, capex: 450 }],
        ["2023-12-30", { revenue: 22680, operating: 401, net: 854, cashFlow: 1667, capex: 546 }],
        ["2024-12-28", { revenue: 25785, operating: 1900, net: 1641, eps: 1, cashFlow: 3041, capex: 636 }],
        ["2025-12-27", { revenue: 34639, operating: 3694, net: 4335, eps: 2.65, cashFlow: 6493, capex: 974 }]
      ],
      summary: "AMD sells processors and accelerators. Its data centre segment generated USD 16.6bn in 2025, up 32%.",
      result: "US export controls led to about USD 440m in net inventory and related charges for the year. Cash flow and investment use continuing operations, excluding USD 1.2bn of FY2025 operating cash from discontinued operations.",
      thesis: "Demand for server processors and accelerators could spread development costs across more units.",
      risk: "Export restrictions can narrow the addressable market and strand inventory.",
      test: "Check data centre sales and operating margin after the next product launches. Growth without improving margins weakens the scale hypothesis."
    },
    {
      ...annual, symbol: "ANET", sector: "Technology", sic: "3576", name: "Arista Networks", exchange: "NYSE", cik: 1596532,
      checked: "2026-12-22",
      performance: proxyReturn("ANET", [100, 198, 167, 324, 608, 721], [100, 121, 109, 124, 141, 163],
        "NYSE Composite", "Whole dollars. The peer index includes reinvested dividends."),
      valuation: [["2024-12-31", 110.53, 2.23, edgar + "1596532/000119312525082860/d916017ddef14a.htm"],
        ["2025-12-31", 131.03, 2.75, proxy.ANET]],
      valuationBasis: "Both closes follow the December 2024 four-for-one split.",
      asOf: "2026-02-12", filed: "2026-02-17", filing: edgar + "1596532/000159653226000013/anet-20251231.htm",
      release: "https://investors.arista.com/Communications/Press-Releases-and-Events/Press-Release-Detail/2026/Arista-Networks-Inc--Reports-Fourth-Quarter-and-Year-End-2025-Financial-Results/default.aspx",
      earlier: { filing: edgar + "1596532/000159653224000043/anet-20231231.htm", signed: "2024-02-12" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 2948.037, net: 840.854, cashFlow: 1015.856 }],
        ["2022-12-31", { revenue: 4381.31, net: 1352.446, cashFlow: 492.813 }],
        ["2023-12-31", { revenue: 5860.2, operating: 2257.3, net: 2087.3, cashFlow: 2034 }],
        ["2024-12-31", { revenue: 7003.1, operating: 2944.6, net: 2852.1, eps: 2.23, assets: 14043.9, liabilities: 4049.1, equity: 9994.8, currentAssets: 11910.9, currentLiabilities: 2732.2, cashFlow: 3708.2 }],
        ["2025-12-31", { revenue: 9005.7, operating: 3856.1, net: 3511.4, eps: 2.75, assets: 19448.6, liabilities: 7078.1, equity: 12370.5, currentAssets: 16387, currentLiabilities: 5376.5, cashFlow: 4371.9 }]
      ],
      summary: "Arista supplies networking products and services for data centres and enterprise networks. Service revenue reached USD 1.43bn in 2025.",
      result: "Reported gross margin held at 64.1% in 2024 and 2025. The 2023 operating profit shown here follows the 2025 filing. Earlier filings differ. Equipment purchases include intangibles and are excluded.",
      priorComparative: edgar + "1596532/000159653225000028/anet-20241231.htm",
      thesis: "Larger networks could support recurring service demand alongside equipment sales.",
      risk: "A limited number of large buyers can change their spending plans abruptly.",
      test: "Watch service revenue after the next equipment cycle. A sustained decline despite product growth would weaken the recurring demand case."
    },
    {
      ...annual, symbol: "LLY", sector: "Health care", sic: "2834", name: "Eli Lilly and Company", exchange: "NYSE", cik: 59478,
      performance: performance(dec25, [100, 166.08, 222.94, 358.72, 478.17, 670.56], dec25Index),
      asOf: "2026-02-04", filed: "2026-02-12", filing: edgar + "59478/000005947826000013/lly-20251231.htm",
      release: "https://investor.lilly.com/news-releases/news-release-details/lilly-reports-fourth-quarter-2025-financial-results-and-provides",
      earlier: { filing: edgar + "59478/000005947824000065/lly-20231231.htm", signed: "2024-02-21" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 28318.4, net: 5581.7, cashFlow: 7365.9, capex: 1309.8 }],
        ["2022-12-31", { revenue: 28541.4, net: 6244.8, cashFlow: 7585.7, capex: 1854.3 }],
        ["2023-12-31", { revenue: 34124, net: 5240, cashFlow: 4240, capex: 3448 }],
        ["2024-12-31", { revenue: 45043, net: 10590, cashFlow: 8818, capex: 5058 }],
        ["2025-12-31", { revenue: 65179, net: 20640, cashFlow: 16813, capex: 7841 }]
      ],
      summary: "Lilly develops and sells medicines. Mounjaro and Zepbound drove higher sales volumes in the December 2025 quarter.",
      result: "Lilly attributed 46 percentage points of quarterly revenue growth to volume and a 5-point drag to lower realised prices.",
      thesis: "More manufacturing capacity could help serve additional patients.",
      risk: "Lower realised prices could absorb the benefit of selling more doses.",
      test: "At the next product and capacity updates, compare volume and price effects. Slowing volumes alongside falling net margin would weaken the case."
    },
    ...["GOOG", "GOOGL"].map(symbol => ({
      ...annual, symbol, sector: "Communication services", sic: "7370", name: "Alphabet", exchange: "Nasdaq", cik: 1652044,
      ...(symbol === "GOOG" ? {
        checked: "2026-12-22",
        performance: proxyReturn("GOOG", [100, 165.17, 101.30, 160.89, 218.20, 360.95],
          [100, 97.88, 59.35, 86.60, 115.41, 138.27], "RDG Internet Composite",
          "Proxy note 2 specifies Class C only. Class A has its own share price and return."),
        valuation: [["2024-12-31", 190.44, 8.03, edgar + "1652044/000130817925000511/goog_courtesy-pdf.pdf#page=52"],
          ["2025-12-31", 313.80, 10.80, proxy.GOOG]],
        valuationBasis: "Class C diluted earnings in note 12 differ from the consolidated EPS in the annual table."
      } : {}),
      asOf: "2026-02-04", filed: "2026-02-05", filing: edgar + "1652044/000165204426000018/goog-20251231.htm",
      release: "https://s206.q4cdn.com/479360582/files/doc_financials/2025/q4/2025q4-alphabet-earnings-release.pdf",
      earlier: { filing: edgar + "1652044/000165204424000022/goog-20231231.htm", signed: "2024-01-30" },
      start: "2021-01-01", years: [
        ["2021-12-31", { revenue: 257637, operating: 78714, net: 76033, cashFlow: 91652, capex: 24640 }],
        ["2022-12-31", { revenue: 282836, operating: 74842, net: 59972, cashFlow: 91495, capex: 31485 }],
        ["2023-12-31", { revenue: 307394, operating: 84293, net: 73795, cashFlow: 101746, capex: 32251 }],
        ["2024-12-31", { revenue: 350018, operating: 112390, net: 100118, eps: 8.04, shares: 12447, cashFlow: 125299, capex: 52535 }],
        ["2025-12-31", { revenue: 402836, operating: 129039, net: 132170, eps: 10.81, shares: 12230, cashFlow: 164713, capex: 91447 }]
      ],
      summary: "Alphabet earns advertising and cloud revenue. Google advertising supplied USD 82.3bn in the December 2025 quarter.",
      result: "Quarterly Google Cloud operating income rose from USD 2.09bn to USD 5.31bn year on year. Both listed share classes refer to the same issuer.",
      thesis: "Profitable cloud expansion could diversify the sources of operating earnings.",
      risk: "Advertising weakness or rising infrastructure costs could outweigh that contribution.",
      test: "Review cloud profit and advertising revenue together. Sustained advertising declines larger than cloud gains would challenge diversification."
    }))
  ].map(report).concat(reports);

  // Matched common stocks only. These named positions are a subset of each disclosure.
  const base = { assetClass: "ETF", exchange: "NYSE Arca", asOf: "2026-09-30", geography: "United States", benchmark: "S&P 500", distributions: "Quarterly", segment: "US large companies" };
  // Selected issuer fact sheet returns in percent, NAV then the fund's own
  // benchmark. Keep calendar years separate from overlapping trailing periods.
  // Market value total returns follow the issuer's convention at each date.
  const vanguard = "https://workplace.vanguard.com/assets/corp/fund_communications/pdf_publish/us-products/fact-sheet/";
  const prospectus = "https://personal1.vanguard.com/pub/Pdf/";
  const closeBasis = "Closing price from 10 August 2020, bid/ask midpoint earlier.";
  const vanguardBasis = "Primary exchange close from 15 July 2024, bid/ask midpoint earlier.";
  const spdrBasis = "Bid/ask midpoint at NAV calculation time.";
  function market(basis, one, three, five, ten) {
    return { checked: "2026-12-21", marketBasis: basis, marketAnnualized: { 1: one, 3: three, 5: five, 10: ten } };
  }
  // Financial Highlights. Fiscal year-end NAV per share, distributions paid
  // per share and reinvested NAV total returns, in ascending year order.
  const funds = [
    { ...base, symbol: "IVV", name: "iShares Core S&P 500 ETF", fee: 0.03, tech: 39.65, pe: 30.28, count: 504, nav: 15.71, index: 15.74,
      calendar: [[2021, 28.66, 28.71], [2022, -18.13, -18.11], [2023, 26.27, 26.29], [2024, 24.98, 25.02], [2025, 17.85, 17.88]],
      annualized: [[3, 22.85, 22.87], [5, 13.76, 13.78], [10, 15.30, 15.32]],
      ...market(closeBasis, 15.78, 22.84, 13.77, 15.30),
      weights: { NVDA: 8.37, AAPL: 7.36, MSFT: 5.77, AMZN: 3.70, GOOGL: 3.06, AVGO: 2.53, GOOG: 2.45, META: 2.42, MU: 1.82, TSLA: 1.51 },
      url: iShares + "ivv-ishares-core-s-p-500-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IVW", name: "iShares S&P 500 Growth ETF", benchmark: "S&P 500 Growth", segment: "US large growth companies", fee: 0.18, tech: 54.06, pe: 36.80, count: 151, nav: 18.21, index: 18.42,
      calendar: [[2021, 31.76, 32.01], [2022, -29.51, -29.41], [2023, 29.80, 30.03], [2024, 35.81, 36.07], [2025, 21.95, 22.18]],
      annualized: [[3, 28.24, 28.45], [5, 14.72, 14.91], [10, 17.78, 17.98]],
      ...market(closeBasis, 18.29, 28.26, 14.73, 17.79),
      weights: { NVDA: 15, MSFT: 10.33, AAPL: 6.59, GOOGL: 5.48, AVGO: 4.53, GOOG: 4.39, META: 4.34, AMZN: 3.52, MU: 3.26, AMD: 2.71 },
      url: iShares + "ivw-ishares-s-p-500-growth-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IWB", name: "iShares Russell 1000 ETF", benchmark: "Russell 1000", segment: "US large and mid-size companies", fee: 0.15, tech: 37.86, pe: 29.48, count: 1023, nav: 14.84, index: 15.01,
      calendar: [[2021, 26.27, 26.45], [2022, -19.24, -19.13], [2023, 26.40, 26.53], [2024, 24.33, 24.51], [2025, 17.19, 17.37]],
      annualized: [[3, 22.31, 22.46], [5, 12.86, 13.01], [10, 14.89, 15.04]],
      ...market(closeBasis, 14.98, 22.35, 12.87, 14.90),
      weights: { NVDA: 7.57, AAPL: 6.84, MSFT: 5.41, AMZN: 3.43, GOOGL: 2.85, AVGO: 2.32, GOOG: 2.30, META: 2.26, MU: 1.71, TSLA: 1.47 },
      url: iShares + "iwb-ishares-russell-1000-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "SPY", name: "State Street SPDR S&P 500 ETF Trust", fee: 0.0945, tech: 39.71, count: 504, nav: 15.60, index: 15.74,
      annualized: [[3, 22.73, 22.89], [5, 13.65, 13.79], [10, 15.18, 15.33]],
      ...market(spdrBasis, 15.66, 22.73, 13.66, 15.18),
      weights: { NVDA: 8.38, AAPL: 7.37, MSFT: 5.77, AMZN: 3.71, GOOGL: 3.06, AVGO: 2.53, GOOG: 2.46, META: 2.42, MU: 1.82, TSLA: 1.52 },
      url: "https://www.ssga.com/library-content/products/factsheets/etfs/us/factsheet-us-en-spy.pdf", profile: "https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-500-etf-trust-spy" },
    { ...base, symbol: "VOO", name: "Vanguard S&P 500 ETF", fee: 0.03, tech: 39.7, count: 505, nav: 15.70, index: 15.74,
      annualized: [[3, 22.85, 22.89], [5, 13.75, 13.79], [10, 15.29, 15.33]],
      ...market(vanguardBasis, 15.78, 22.88, 13.76, 15.30), assetsMillion: 1032260,
      highlights: { url: prospectus + "p968.pdf#page=32", end: "2025-12-31",
        nav: [343.93, 436.47, 351.41, 436.63, 538.61, 627.02], paid: [5.437, 5.947, 6.357, 6.704, 7.068],
        returns: [28.66, -18.15, 26.25, 24.98, 17.84] },
      weights: { NVDA: 8.4, AAPL: 7.4, MSFT: 5.8, Alphabet: 5.5, AMZN: 3.7, AVGO: 2.5, META: 2.4, MU: 1.8, TSLA: 1.5, AMD: 1.5 },
      url: vanguard + "F0968.pdf" },
    { ...base, symbol: "VTI", name: "Vanguard Morningstar Total Stock Market ETF", benchmark: "Morningstar US Total Market Index",
      checked: "2026-12-22",
      nameChange: "https://corporate.vanguard.com/content/corporatesite/us/en/corp/who-we-are/pressroom/press-release-vanguard-to-update-names-of-us-equity-index-funds-tracking-morningstar-indexes-042926.html",
      segment: "US companies across market sizes", fee: 0.03, count: 3519, nav: 15.33, index: 15.33, assetsMillion: 689219,
      annualized: [[3, 22.32, 22.33], [5, 12.56, 12.56], [10, 14.70, 14.70]],
      ...market(vanguardBasis, 15.35, 22.34, 12.56, 14.70),
      highlights: { url: prospectus + "p961.pdf#page=107", end: "2025-12-31",
        nav: [194.61, 241.49, 191.25, 237.25, 289.70, 335.26], paid: [2.930, 3.183, 3.413, 3.674, 3.757],
        returns: [25.72, -19.50, 26.03, 23.75, 17.14] },
      weights: { NVDA: 7.1, AAPL: 6.6, MSFT: 5.2, Alphabet: 4.9, AMZN: 3.3, AVGO: 2.3, META: 2.2, MU: 1.6, TSLA: 1.4, AMD: 1.4 },
      url: vanguard + "F0970.pdf" },
    { ...base, symbol: "VGT", name: "Vanguard Information Technology ETF", benchmark: "MSCI US Investable Market Information Technology 25/50",
      segment: "US technology companies", fee: 0.09, count: 318, nav: 35.19, index: 35.31, assetsMillion: 154542,
      returnIndex: "Information Technology Spliced Index (includes a transition index in 2018)",
      annualized: [[3, 35.04, 35.11], [5, 20.92, 21.02], [10, 24.72, 24.83]],
      ...market(vanguardBasis, 35.25, 35.06, 20.93, 24.72),
      highlights: { url: prospectus + "p954.pdf#page=104", end: "2026-08-31", adjustment: "Issuer adjusted for an eight-for-one split.",
        nav: [53.31, 43.65, 55.60, 71.73, 87.08, 120.49], paid: [0.373, 0.385, 0.462, 0.391, 0.433],
        returns: [-17.50, 28.47, 29.98, 22.02, 38.99] },
      weights: { NVDA: 17.6, AAPL: 15.9, MSFT: 11.2, MU: 4.5, AVGO: 4.1, AMD: 3.7, INTC: 2, CSCO: 1.6, LRCX: 1.6, PLTR: 1.6 },
      url: vanguard + "F0958.pdf" },
    { ...base, symbol: "XLK", name: "State Street Technology Select Sector SPDR ETF", benchmark: "Technology Select Sector Index",
      segment: "S&P 500 technology companies", fee: 0.08, count: 74, nav: 39.47, index: 39.57,
      annualized: [[3, 34.49, 34.61], [5, 22.14, 22.25], [10, 24.66, 24.83]],
      ...market(spdrBasis, 39.53, 34.51, 22.16, 24.67),
      weights: { NVDA: 15.47, AAPL: 13.61, MSFT: 10.66, AMD: 5.06, AVGO: 4.68, MU: 4.47, INTC: 3.39, PLTR: 2.44, CSCO: 2.4, LRCX: 2.33 },
      url: "https://www.ssga.com/library-content/products/factsheets/etfs/us/factsheet-us-en-xlk.pdf",
      profile: "https://www.ssga.com/us/en/intermediary/etfs/state-street-technology-select-sector-spdr-etf-xlk" },
    { ...base, symbol: "SOXX", name: "iShares Semiconductor ETF", exchange: "Nasdaq", benchmark: "NYSE Semiconductor Index",
      segment: "US-listed semiconductor companies", geography: null, fee: 0.33, count: 30, nav: 110.14, index: 111, assetsMillion: 48434.55,
      calendar: [[2021, 44, 44.70], [2022, -35.03, -34.77], [2023, 66.90, 67.61], [2024, 12.97, 13.41], [2025, 40.71, 41.22]],
      annualized: [[3, 54.08, 54.61], [5, 31.76, 32.27], [10, 32.41, 32.99]],
      ...market(closeBasis, 110.41, 54.16, 31.78, 32.43),
      weights: { INTC: 9.59, AMD: 9.28, MU: 7.93, NVDA: 7.39, AVGO: 6.77, MRVL: 4.46, AMAT: 3.98, KLAC: 3.97, ADI: 3.91, LRCX: 3.89 },
      url: iShares + "soxx-ishares-semiconductor-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IWF", name: "iShares Russell 1000 Growth ETF", benchmark: "Russell 1000 Growth Index",
      segment: "US large and mid-size growth companies", fee: 0.18, tech: 56.37, count: 371, nav: 7.29, index: 7.5, assetsMillion: 127738.01,
      calendar: [[2021, 27.37, 27.60], [2022, -29.26, -29.14], [2023, 42.49, 42.68], [2024, 33.11, 33.36], [2025, 18.34, 18.56]],
      annualized: [[3, 24.05, 24.24], [5, 13.47, 13.65], [10, 17.94, 18.15]],
      ...market(closeBasis, 7.36, 24.06, 13.48, 17.95),
      weights: { NVDA: 15.66, AAPL: 7.67, GOOGL: 5.89, MSFT: 5.6, AVGO: 4.8, GOOG: 4.76, META: 3.83, MU: 3.53, TSLA: 3.05, AMD: 2.93 },
      url: iShares + "iwf-ishares-russell-1000-growth-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IYW", name: "iShares U.S. Technology ETF", benchmark: "Russell 1000 Technology RIC 22.5/45 Capped Index",
      segment: "US technology companies", fee: 0.37, count: 149, nav: 35.35, index: 35.84, assetsMillion: 26532.59,
      calendar: [[2021, 35.19, 35.73], [2022, -34.80, -34.55], [2023, 65.50, 65.96], [2024, 30.21, 30.74], [2025, 25.44, 25.91]],
      annualized: [[3, 36.45, 36.88], [5, 21.55, 21.97], [10, 25.10, 25.58]],
      ...market(closeBasis, 35.40, 36.47, 21.57, 25.11),
      weights: { NVDA: 17.05, AAPL: 15.41, MSFT: 12.21, META: 3.42, AMD: 3.21, AVGO: 3.12, MU: 3.03, INTC: 2.63, GOOGL: 2.47, GOOG: 2 },
      url: iShares + "iyw-ishares-u-s-technology-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "QQQ", name: "Invesco QQQ ETF", exchange: "Nasdaq", geography: null, distributions: null, benchmark: "Nasdaq-100", segment: "large Nasdaq-listed non-financial companies", fee: 0.18, tech: 68, nav: 23.74, index: 24,
      annualized: [[3, 28.05, 28.31], [5, 16.33, 16.56], [10, 20.91, 21.16]],
      weights: { NVDA: 8.33, AAPL: 7.35, MSFT: 5.76, MU: 5.02, AMD: 4.17, AMZN: 4.07, META: 3.26, GOOGL: 3.05, GOOG: 2.85, TSLA: 2.82 },
      url: "https://www.invesco.com/us-rest/contentdetail?contentId=841e411c-a1eb-4541-8cb8-0fa603abea81&dnsName=us", profile: "https://www.invesco.com/qqq-etf/en/about.html" },
    { ...base, symbol: "IWM", name: "iShares Russell 2000 ETF", benchmark: "Russell 2000 Index",
      segment: "small US companies", fee: 0.19, tech: 13.74, pe: 17.89, count: 1986, assetsMillion: 78041.73,
      nav: 16.06, index: 16.20, calendar: [[2021, 14.62, 14.82], [2022, -20.48, -20.44], [2023, 16.80, 16.93], [2024, 11.35, 11.54], [2025, 12.69, 12.81]],
      annualized: [[3, 17.59, 17.70], [5, 6.22, 6.33], [10, 9.75, 9.83]],
      ...market(closeBasis, 16.02, 17.59, 6.21, 9.76), checked: "2026-12-22",
      // Preserve issuer labels. No inferred ticker for a direct holding.
      weights: { "Twist Bioscience": 0.43, "Moog Class A": 0.37, JFrog: 0.36, "10x Genomics Class A": 0.36,
        "UMB Financial": 0.32, "Brightspring Health Services": 0.32, Glaukos: 0.32, Viasat: 0.30 },
      holdingsNote: "Eight reported companies by name. The cash fund and HUT Corp line are excluded. No ticker mapping to direct positions.",
      url: iShares + "iwm-ishares-russell-2000-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "QQQM", name: "Invesco NASDAQ 100 ETF", exchange: "Nasdaq", geography: null, distributions: null,
      checked: "2026-12-22", benchmark: "Nasdaq-100", segment: "large Nasdaq-listed non-financial companies",
      fee: 0.15, nav: 23.79, index: 24, annualized: [[3, 28.11, 28.31], [5, 16.40, 16.56]],
      marketBasis: "Bid/ask midpoint at 4 pm Eastern. Inception 13 October 2020. No ten-year fund return. Nasdaq-100 weighting and maintenance changed on 1 May 2026.",
      marketAnnualized: { 1: 23.85, 3: 28.11, 5: 16.36 },
      url: "https://www.invesco.com/us-rest/contentdetail?contentId=3bb2c37291215710VgnVCM1000006e36b50aRCRD&dnsName=us",
      profile: "https://www.sec.gov/Archives/edgar/data/1378872/000119312526502851/d883237d497k.htm" }
  ];
  const bullion = {
    symbol: "GLD", name: "SPDR Gold Shares", exchange: "NYSE Arca", assetClass: "ETF", asOf: "2026-09-30",
    bullion: true, fee: 0.40, nav: 8.74, index: 9.18,
    url: "https://www.ssga.com/library-content/products/factsheets/etfs/us/factsheet-us-en-gld.pdf",
    summary: "The trust seeks to reflect gold bullion prices after expenses. It does not track a basket of companies.",
    thesis: "Exposure to bullion could diversify company-specific earnings risks.",
    risk: "Gold prices can fall and ongoing fees reduce the value tracked by each share.",
    test: "Compare NAV returns with the LBMA Gold Price PM. A persistent gap beyond costs would weaken the tracking premise."
  };
  const tokens = [
    {
      symbol: "BTC", name: "Bitcoin", trust: "iShares Bitcoin Trust ETF (IBIT)",
      annual: edgar + "1980994/000143774926006058/bit20251231_10k.htm",
      filing: edgar + "1980994/000143774926035539/ibit20260930_10q.htm",
      flows: [8552249825, -2950586623, 5125375731], prices: [87463.03, 59101.49, 83697.25],
      supply: "The 2025 trust filing describes a 21 million BTC limit under existing rules. Mining subsidy drops by half every 210,000 blocks, from 3.125 BTC to 1.5625 BTC at the next halving.",
      thesis: "A predictable issuance schedule could support scarcity if demand for settlement or holding persists.",
      risk: "A reduced subsidy can pressure mining economics. Forks, competing networks and regulatory restrictions could weaken demand or security.",
      test: "At the next halving, compare fee income and network security. A persistent loss of mining participation would challenge the security premise."
    },
    {
      symbol: "ETH", name: "Ether on Ethereum", trust: "iShares Ethereum Trust ETF (ETHA)",
      annual: edgar + "2000638/000143774926006054/etha20251231_10k.htm",
      filing: edgar + "2000638/000143774926035533/etha20260930_10q.htm",
      protocol: "https://ethereum.org/en/roadmap/merge/issuance/",
      flows: [7918186742, -583373799, 2231990307], prices: [2971.55, 1593.01, 2693.88],
      supply: "Ethereum uses proof of stake. Validator issuance increases supply and transaction fee burning reduces it. Net supply can move in either direction.",
      thesis: "Network use could support demand for ETH and raise the amount burned through fees.",
      risk: "Applications can shift to rival networks. Lower fees, protocol faults and changing regulation could reduce demand or fee burning.",
      test: "After protocol changes, compare usage, fee burn and issuance. Sustained activity without ETH demand would weaken the value capture thesis."
    }
  ].map(token => ({ ...token, assetClass: "Crypto", asOf: "2026-09-30" }));
  globalThis.PortfolioSources = Object.freeze({ checked, equities, releases, funds, bullion, tokens });
})();
