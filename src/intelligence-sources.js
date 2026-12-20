// Independently selected public records. No provider snapshot or account input.
// Update as a unit after rechecking the filings, periods and issuer publications.
(() => {
  "use strict";
  const checked = "2026-12-20";
  const edgar = "https://www.sec.gov/Archives/edgar/data/";
  const iShares = "https://www.ishares.com/us/literature/fact-sheet/";
  const equity = { assetClass: "Equity", exchange: "Nasdaq", geography: "United States", sector: "Technology" };
  // USD millions except diluted EPS (USD) and weighted diluted shares (millions).
  // Cash outflows are represented as positive magnitudes.
  const equities = [
    {
      ...equity, symbol: "MSFT", name: "Microsoft", cik: 789019,
      period: "2026-06-30", previous: "2025-06-30", signed: "2026-07-29",
      filing: edgar + "789019/000119312526323660/msft-20260630.htm",
      valuation: [
        ["2025-06-30", 497.41, 13.64, edgar + "789019/000119312525245150/d908201ddef14a.htm"],
        ["2026-06-30", 373.02, 17.95, edgar + "789019/000119312526427849/d61756ddef14a.htm"]
      ],
      insider: "The chief accounting officer reported a code F disposition of 442.395 shares on 30 Nov 2026. This is distinct from a code S sale.",
      form4: edgar + "789019/000078901926000240/xslF345X05/form4.xml", signed4: "2026-12-01",
      current: { revenue: 331839, operating: 155237, net: 133749, eps: 17.95, shares: 7453, assets: 758376, currentAssets: 207710, currentLiabilities: 168825, debt: 9227 + 31067, cashFlow: 182935, capex: 115948, dividends: 26445, buybacks: 22271 },
      prior: { revenue: 281724, operating: 128528, net: 101832, eps: 13.64, shares: 7465, assets: 619003, currentAssets: 191131, currentLiabilities: 141218, debt: 2999 + 40152, cashFlow: 136162, capex: 64551, dividends: 24082, buybacks: 18420 },
      asOf: "2026-10-28", release: "https://www.microsoft.com/en-us/investor/earnings/fy-2027-q1/press-release-webcast/",
      summary: "Cloud and software drove growth. Cash investment in equipment rose faster than operating cash flow.",
      result: "Quarter to 30 Sep 2026 • USD 92.3bn revenue (+19% year on year), diluted EPS USD 4.92. Azure revenue grew 48%.",
      thesis: "Hybrid cloud and workplace software could reinforce demand from the same enterprise customers.",
      risk: "Rival clouds and open source tools compete for those workloads. OpenAI investment gains also boosted annual earnings.",
      test: "Compare cloud growth with cash left after equipment purchases. Sustained pressure on both would weaken the scale argument."
    },
    {
      ...equity, symbol: "AAPL", name: "Apple", cik: 320193,
      period: "2026-09-26", previous: "2025-09-27", signed: "2026-11-03",
      filing: edgar + "320193/000032019326000026/aapl-20260926.htm",
      valuation: [
        ["2024-09-27", 227.79, 6.08, edgar + "320193/000130817925000008/aapl4359751-def14a.htm"],
        ["2025-09-26", 255.46, 7.46, edgar + "320193/000130817926000008/aapl014016-def14a.htm"]
      ],
      insider: "The chief operating officer reported two code S sales of 55,000 shares each on 25 and 27 Nov 2026.",
      form4: edgar + "320193/000114036126046128/xslF345X06/form4.xml", signed4: "2026-11-30",
      current: { revenue: 478834, operating: 158063, net: 132175, eps: 8.98, shares: 14720.306, assets: 404548, currentAssets: 173857, currentLiabilities: 169915, debt: 1997 + 9906 + 68208, cashFlow: 145097, capex: 9041, dividends: 15721, buybacks: 86390 },
      prior: { revenue: 416161, operating: 133050, net: 112010, eps: 7.46, shares: 15004.697, assets: 359241, currentAssets: 147957, currentLiabilities: 165631, debt: 7979 + 12350 + 78328, cashFlow: 111482, capex: 12715, dividends: 15421, buybacks: 90711 },
      asOf: "2026-11-02", release: "https://images.apple.com/newsroom/2026/11/apple-reports-fourth-quarter-results/",
      summary: "Apple reported record September-quarter iPhone sales and record Services revenue. Tariff refunds lifted margins.",
      result: "Quarter to 26 Sep 2026 • USD 114.5bn revenue (+12% year on year), diluted EPS USD 2.10 including USD 0.05 from tariff refunds.",
      thesis: "Combining devices, software and services could help retain users across replacement cycles.",
      risk: "Lower-priced competitors can copy features. The tariff benefit makes a sustained margin gain less certain.",
      test: "Check the next product cycle for declining device sales alongside slower Services growth and weakening operating margin."
    },
    {
      ...equity, symbol: "NVDA", name: "NVIDIA", cik: 1045810,
      period: "2026-01-25", previous: "2025-01-26", signed: "2026-02-25",
      filing: edgar + "1045810/000104581026000021/nvda-20260125.htm",
      valuation: [
        ["2025-01-24", 142.62, 2.94, edgar + "1045810/000104581025000095/nvda-20250512.htm"],
        ["2026-01-23", 187.67, 4.90, edgar + "1045810/000104581026000036/nvda-20260512.htm"]
      ],
      insider: "The chief financial officer reported three code S sales totalling 7,451 shares on 10 Dec 2026 under a Rule 10b5-1 plan.",
      form4: edgar + "1045810/000158867026000018/xslF345X03/wk-form4_1797026684.xml", signed4: "2026-12-11",
      current: { revenue: 215938, operating: 130387, net: 120067, eps: 4.90, shares: 24514, assets: 206803, currentAssets: 125605, currentLiabilities: 32163, debt: 999 + 7469, cashFlow: 102718, capex: 6042, dividends: 974, buybacks: 40086 },
      prior: { revenue: 130497, operating: 81453, net: 72880, eps: 2.94, shares: 24804, assets: 111601, currentAssets: 80126, currentLiabilities: 18047, debt: 8463, cashFlow: 64089, capex: 3236, dividends: 834, buybacks: 33706 },
      asOf: "2026-11-17", release: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/default.aspx",
      summary: "Data Center supplied USD 107.6bn of the quarter’s USD 115.8bn revenue. Annual operating margin fell even as operating profit grew.",
      result: "Quarter to 25 Oct 2026 • Revenue grew 103% year on year, diluted EPS USD 2.70.",
      guidance: "Management estimate at release • Extra-week Q4 FY27 revenue USD 130bn ±3%, excluding China Data Center compute revenue. No later revision check.",
      event: { date: "2026-12-23", label: "Dividend payment", detail: "USD 0.25 per share, record date 2 Dec 2026. Payment timing and account eligibility unverified." },
      thesis: "CUDA libraries and integrated hardware could make moving workloads to competing chips costly.",
      risk: "Data centre dependence makes the business sensitive to competing accelerators, customer spending and export rules.",
      test: "Compare subsequent data centre sales and gross margin with management’s outlook. Falling demand and margin together would challenge pricing power."
    }
  ];

  // Matched common stocks only. These named positions are a subset of each disclosure.
  const base = { assetClass: "ETF", exchange: "NYSE Arca", asOf: "2026-09-30", geography: "United States", benchmark: "S&P 500", distributions: "Quarterly", segment: "US large companies" };
  const funds = [
    { ...base, symbol: "IVV", name: "iShares Core S&P 500 ETF", fee: 0.03, tech: 39.65, pe: 30.28, count: 504, nav: 15.71, index: 15.74,
      weights: { NVDA: 8.37, AAPL: 7.36, MSFT: 5.77, AMZN: 3.70, GOOGL: 3.06, AVGO: 2.53, GOOG: 2.45, META: 2.42, MU: 1.82, TSLA: 1.51 },
      url: iShares + "ivv-ishares-core-s-p-500-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IVW", name: "iShares S&P 500 Growth ETF", benchmark: "S&P 500 Growth", segment: "US large growth companies", fee: 0.18, tech: 54.06, pe: 36.80, count: 151, nav: 18.21, index: 18.42,
      weights: { NVDA: 15, MSFT: 10.33, AAPL: 6.59, GOOGL: 5.48, AVGO: 4.53, GOOG: 4.39, META: 4.34, AMZN: 3.52, MU: 3.26, AMD: 2.71 },
      url: iShares + "ivw-ishares-s-p-500-growth-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "IWB", name: "iShares Russell 1000 ETF", benchmark: "Russell 1000", segment: "US large and mid-size companies", fee: 0.15, tech: 37.86, pe: 29.48, count: 1023, nav: 14.84, index: 15.01,
      weights: { NVDA: 7.57, AAPL: 6.84, MSFT: 5.41, AMZN: 3.43, GOOGL: 2.85, AVGO: 2.32, GOOG: 2.30, META: 2.26, MU: 1.71, TSLA: 1.47 },
      url: iShares + "iwb-ishares-russell-1000-etf-fund-fact-sheet-en-us.pdf" },
    { ...base, symbol: "SPY", name: "State Street SPDR S&P 500 ETF Trust", fee: 0.0945, tech: 39.71, count: 504, nav: 15.60, index: 15.74,
      weights: { NVDA: 8.38, AAPL: 7.37, MSFT: 5.77, AMZN: 3.71, GOOGL: 3.06, AVGO: 2.53, GOOG: 2.46, META: 2.42, MU: 1.82, TSLA: 1.52 },
      url: "https://www.ssga.com/library-content/products/factsheets/etfs/us/factsheet-us-en-spy.pdf", profile: "https://www.ssga.com/us/en/intermediary/etfs/state-street-spdr-sp-500-etf-trust-spy" },
    { ...base, symbol: "VOO", name: "Vanguard S&P 500 ETF", fee: 0.03, tech: 39.7, count: 505, nav: 15.70, index: 15.74,
      weights: { NVDA: 8.4, AAPL: 7.4, MSFT: 5.8, Alphabet: 5.5, AMZN: 3.7, AVGO: 2.5, META: 2.4, MU: 1.8, TSLA: 1.5, AMD: 1.5 },
      url: "https://workplace.vanguard.com/assets/corp/fund_communications/pdf_publish/us-products/fact-sheet/F0968.pdf" },
    { ...base, symbol: "QQQ", name: "Invesco QQQ ETF", exchange: "Nasdaq", geography: null, distributions: null, benchmark: "Nasdaq-100", segment: "large Nasdaq-listed non-financial companies", fee: 0.18, tech: 68, nav: 23.74, index: 24,
      weights: { NVDA: 8.33, AAPL: 7.35, MSFT: 5.76, MU: 5.02, AMD: 4.17, AMZN: 4.07, META: 3.26, GOOGL: 3.05, GOOG: 2.85, TSLA: 2.82 },
      url: "https://www.invesco.com/us-rest/contentdetail?contentId=841e411c-a1eb-4541-8cb8-0fa603abea81&dnsName=us", profile: "https://www.invesco.com/qqq-etf/en/about.html" }
  ];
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
  globalThis.PortfolioSources = Object.freeze({ checked, equities, funds, tokens });
})();
