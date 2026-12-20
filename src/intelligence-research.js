// Public filings are fetched as a fixed market-wide set. Joins happen only in memory.
(() => {
  "use strict";
  const { equities, releases, funds, bullion, tokens, checked } = globalThis.PortfolioSources;
  const records = [...equities, ...releases, ...funds, bullion, ...tokens];
  const companyKey = symbol => ["GOOG", "GOOGL"].includes(symbol) ? "Alphabet" : symbol;
  function holdingKey(row) {
    if (row.fieldReasons?.symbol || row.assetClass !== "Equity" || row.assetCurrency !== "USD" ||
        !matchesExchange(row, { exchange: "Nasdaq" })) return null;
    return funds.some(fund => row.symbol !== "Alphabet" && Object.hasOwn(fund.weights, row.symbol)) ? companyKey(row.symbol) : null;
  }
  const number = (n, digits = 2) => Number.isFinite(n) ? n.toLocaleString("en-AU", { maximumFractionDigits: digits }) : "—";
  const pct = (n) => Number.isFinite(n) ? number(n) + "%" : "—";
  const ratio = (n, d) => Number.isFinite(n) && d > 0 && Number.isFinite(n / d) ? n / d : null;
  const change = (a, b) => ratio(a, b) === null ? null : (a / b - 1) * 100;
  const today = () => new Date().toISOString().slice(0, 10);
  let selections = new WeakMap();
  let filings = new Map(), request = null, refreshMessage = "", activeControl;
  const annualAmounts = ["net", "operating", "revenue", "cashFlow", "assets", "liabilities"];
  function filingReport(report, year) {
    const duration = day(report.end) - day(report.start);
    if (!(duration >= 360 && duration <= 371 && Math.abs(day(report.end) - Date.parse(year + "-12-31") / 86400000) <= 183) ||
        typeof report.accession !== "string" || !/^\d{10}-\d{2}-\d{6}$/.test(report.accession) ||
        (!Number.isSafeInteger(report.amounts?.net) && !Number.isSafeInteger(report.amounts?.revenue))) throw new Error();
    const values = {};
    for (const [key, value] of Object.entries(report.amounts)) {
      if (!annualAmounts.includes(key) || !Number.isSafeInteger(value)) throw new Error();
      values[key] = value / 1e6;
    }
    return values;
  }

  function annualRecords(data) {
    const at = Date.parse(data?.receivedAt);
    if (data?.source !== "SEC XBRL frames" || !Number.isFinite(at) || new Date(at).toISOString() !== data.receivedAt ||
        at > Date.now() || !Number.isInteger(data.year) || ![1, 2].includes(new Date(at).getUTCFullYear() - data.year) ||
        !Number.isInteger(data.missing) || data.missing < 0 || data.missing > 3 ||
        !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 50000) throw new Error();
    const index = new Map();
    for (const item of data.rows) {
      const { symbol, name, exchange, cik, latest, earlier } = item;
      if (typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || index.has(symbol) ||
          !["NYSE", "Nasdaq"].includes(exchange) || !Number.isSafeInteger(cik) || cik <= 0 || cik > 9999999999 ||
          typeof name !== "string" || !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
          latest.end > data.receivedAt.slice(0, 10) ||
          (earlier !== null && day(latest.start) !== day(earlier.end) + 1)) throw new Error();
      const current = filingReport(latest, data.year), prior = earlier ? filingReport(earlier, data.year - 1) : {};
      const filing = report => "https://www.sec.gov/Archives/edgar/data/" + cik + "/" +
        report.accession.replaceAll("-", "") + "/" + report.accession + "-index.html";
      index.set(symbol, {
        symbol, name, exchange, cik, assetClass: "Equity", frame: true, current, prior,
        period: latest.end, previous: earlier?.end ?? null, asOf: latest.end, receivedAt: data.receivedAt,
        filing: filing(latest), priorFiling: earlier && filing(earlier),
        summary: name + " · annual SEC financial facts. Business model and valuation require separate evidence."
      });
    }
    return index;
  }

  function refreshControl(root, refresh) {
    const box = element("div", null, "research-refresh");
    const status = note(request ? "Loading SEC data…" : refreshMessage);
    status.setAttribute("role", "status");
    const run = button("Refresh US filings", async () => {
      if (request) return;
      const active = new AbortController();
      request = active;
      run.setAttribute("aria-disabled", "true");
      status.textContent = "Loading SEC data…";
      try {
        const response = await fetch("/api/research/annual-facts", {
          method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal: active.signal
        });
        if (!response.ok) throw new Error(response.status === 429 ? "limited" : "unavailable");
        const payload = await response.json();
        if (request !== active) return;
        if (payload?.ok !== true) throw new Error();
        const data = payload.data;
        filings = annualRecords(data);
        refreshMessage = "SEC " + data.year + " · " + filings.size.toLocaleString("en-AU") + " listings" +
          (data.missing ? " · partial" : "") + " · fetched " + data.receivedAt.slice(0, 10);
      } catch (error) {
        if (request !== active) return;
        refreshMessage = (error.message === "limited" ? "SEC access limited." : "SEC unavailable.") +
          (filings.size ? " Earlier filings retained." : " Included reports remain available.") + " Retry later.";
      }
      if (request !== active) return;
      request = null;
      activeControl?.();
    });
    run.title = "Fetch public SEC annual data across the US market. No holdings sent.";
    run.setAttribute("aria-disabled", String(Boolean(request)));
    activeControl = () => {
      run.setAttribute("aria-disabled", "false");
      status.textContent = refreshMessage;
      const focused = document.activeElement === run;
      // A new conflict can invalidate visible exposure or history even when
      // navigation has unmounted this button. The workspace owns that refresh.
      refresh("filings");
      if (focused && !box.isConnected) document.querySelector(".research-refresh button")?.focus({ preventScroll: true });
    };
    box.append(run, status);
    root.append(box);
  }

  function metrics(data) {
    const { revenue, operating, net, assets, currentAssets, currentLiabilities, cashFlow, capex, dividends } = data;
    const margin = (profit) => ratio(profit, revenue) === null ? null : profit / revenue * 100;
    const free = Number.isFinite(cashFlow) && Number.isFinite(capex) && capex >= 0 ? cashFlow - capex : null;
    return {
      ...data, operatingMargin: margin(operating), netMargin: margin(net), free,
      currentRatio: ratio(currentAssets, currentLiabilities),
      assetReturn: ratio(net, assets) === null ? null : net / assets * 100,
      cover: ratio(free, dividends)
    };
  }

  function unresolvedSymbol(row) {
    return !row?.symbol || Boolean(row.fieldReasons?.symbol);
  }
  function candidate(row) {
    if (unresolvedSymbol(row)) return null;
    return records.find(item => item.symbol === row.symbol) ?? filings.get(row.symbol) ?? null;
  }
  // An exact symbol alone cannot choose between conflicting sources. Recheck
  // prior confirmations on every lookup because public data can arrive later.
  function listing(row) {
    if (unresolvedSymbol(row)) return { conflict: true };
    const known = candidate(row), annual = filings.get(row.symbol), selected = selections.get(row);
    if (known && annual && (annual.cik !== known.cik || annual.exchange !== known.exchange ||
        annual.assetClass !== known.assetClass)) return { conflict: true };
    if ((known && !compatible(row, known)) || (selected && !compatible(row, selected)) ||
        (selected?.frame && (selected.cik !== annual?.cik || selected.exchange !== annual.exchange))) {
      return { conflict: true };
    }
    return known ? { exchange: known.exchange ?? null, assetClass: known.assetClass } : null;
  }
  function compatible(row, record) {
    if (row.assetClass && row.assetClass !== record.assetClass) return false;
    // Fund tickers can coincide with native token symbols. Local confirmation
    // cannot override a conflicting or unrecognised populated venue.
    if (record.assetClass === "Crypto") {
      return row.symbol === record.symbol && !row.fieldReasons?.symbol &&
        (row.exchangeName == null || ["CRYPTO", "CRYPTOCURRENCY", "CRYPTOCURRENCIES", "DIGITAL CURRENCY"].includes(row.exchangeName.toUpperCase()));
    }
    if (record.local) {
      const known = candidate(row);
      return (!row.assetCurrency || row.assetCurrency === "USD") &&
        (!known || (known.cik === record.cik && compatible(row, known))) &&
        !records.some(item => item.cik === record.cik && companyKey(item.symbol) !== companyKey(row.symbol));
    }
    return (!row.assetCurrency || row.assetCurrency === "USD") &&
      (!row.exchangeName || matchesExchange(row, record));
  }
  function matchesExchange(row, record) {
    if (!row.exchangeName || !record.exchange) return false;
    const aliases = record.exchange === "Nasdaq" ? ["NASDAQ", "XNAS", "NASDAQ STOCK MARKET"] :
      record.exchange === "NYSE" ? ["NYSE", "XNYS"] : ["NYSE ARCA", "ARCX"];
    return aliases.includes(row.exchangeName.toUpperCase());
  }
  function resolve(row) {
    if (listing(row)?.conflict) return null;
    const selected = selections.get(row);
    if (selected) return selected.frame ? filings.get(row.symbol) : selected;
    const record = candidate(row);
    return record && row.assetClass === record.assetClass && row.assetCurrency === "USD" &&
      matchesExchange(row, record) ? record : null;
  }
  function constituents(record) {
    const combined = new Map();
    for (const [symbol, weight] of Object.entries(record.weights)) {
      const key = companyKey(symbol);
      combined.set(key, (combined.get(key) ?? 0) + weight);
    }
    return [...combined].map(([key, weight]) => {
      const issuer = equities.find(item => item.symbol === key);
      return { symbol: key, companyKey: key, weight: weight / 100, geography: issuer?.geography ?? null, sector: issuer?.sector ?? null };
    });
  }
  function describe(row) {
    return observation(resolve(row), row);
  }
  function observation(rec, row) {
    const output = {
      assetClass: rec?.assetClass ?? row?.assetClass ?? null, confirmed: Boolean(rec),
      asOf: rec?.asOf ?? null, sector: rec?.sector ?? null, geography: rec?.geography ?? null,
      summary: null, metric: null, event: null, constituents: null, constituentsDate: null, companyKey: null
    };
    if (!rec) {
      if (listing(row)?.conflict) {
        output.summary = unresolvedSymbol(row) ? "Identity unavailable" : "Listing conflict";
        return output;
      }
      const match = candidate(row);
      output.companyKey = holdingKey(row);
      output.confirmed = Boolean(output.companyKey);
      output.summary = match ? compatible(row, match) ? "Confirm identity in Research" : "Listing conflict" : output.confirmed ? "Issuer matched for fund overlap only" : "No matched publication";
      return output;
    }
    const upcoming = rec.event && rec.event.date >= today();
    if (upcoming) output.event = rec.event.date + " · " + rec.event.label;
    if (rec.assetClass === "Equity") {
      const growth = change(rec.current.revenue, rec.prior.revenue);
      output.metric = Number.isFinite(growth) ? "FY revenue " + pct(growth) + " YoY" :
        Number.isFinite(rec.current.net) ? "FY net income USD m " + number(rec.current.net) : "FY revenue USD m " + number(rec.current.revenue);
      if (rec.valuation) {
        const [date, price, eps] = rec.valuation[1];
        output.metric += " · FY" + date.slice(0, 4) + " P/E " + number(ratio(price, eps)) + "×";
      }
      output.summary = rec.summary;
      output.companyKey = rec.local ? holdingKey(row) : companyKey(rec.symbol);
    } else if (rec.bullion) {
      output.metric = "Gross expense ratio " + rec.fee + "%";
      output.summary = rec.summary;
    } else if (rec.assetClass === "ETF") {
      output.metric = "Expense ratio " + rec.fee + "%";
      output.constituents = constituents(rec);
      output.constituentsDate = rec.asOf;
      output.summary = rec.benchmark + " · top ten positions " + pct(Object.values(rec.weights).reduce((a, b) => a + b, 0));
    } else {
      output.metric = "Q3 2026 trust flow USD " + number(rec.flows[2] / 1e9) + "bn";
      output.summary = rec.trust + " returned to net creations in Q3, below the prior year’s quarter.";
    }
    return output;
  }

  // Companyfacts can contain several vintages for a period. Never combine
  // accessions, tags, units or duration bases to manufacture a comparison.
  const fields = {
    revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
    net: ["NetIncomeLoss"], operating: ["OperatingIncomeLoss"], cashFlow: ["NetCashProvidedByUsedInOperatingActivities"],
    capex: ["PaymentsToAcquirePropertyPlantAndEquipment"], dividends: ["PaymentsOfDividends"],
    buybacks: ["PaymentsForRepurchaseOfCommonStock"], assets: ["Assets"], currentAssets: ["AssetsCurrent"],
    currentLiabilities: ["LiabilitiesCurrent"]
  };
  const instant = new Set(["assets", "currentAssets", "currentLiabilities"]);
  function day(value) {
    if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value) || value > today()) return NaN;
    const ms = Date.parse(value);
    return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms / 86400000 : NaN;
  }
  function companyFacts(source, cik) {
    const facts = source?.facts?.["us-gaap"];
    if (!facts || !Number.isSafeInteger(cik) || cik <= 0 || cik > 9999999999 || source.cik !== cik ||
        typeof source.entityName !== "string" || !source.entityName.trim() || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(source.entityName) || source.entityName.length > 140) return null;
    const rows = [];
    for (const [key, concepts] of Object.entries(fields)) for (const concept of concepts) {
      const entries = facts[concept]?.units?.USD;
      if (!Array.isArray(entries)) continue;
      for (const item of entries) {
        if (!["10-K", "10-K/A"].includes(item?.form) || item.fp !== "FY") continue;
        if (!/^\d{10}-\d{2}-\d{6}$/.test(item.accn) || typeof item.accn !== "string" ||
            !(day(item.filed) >= day(item.end))) return null;
        const duration = day(item.end) - day(item.start);
        if (instant.has(key) ? item.start !== undefined : !(duration >= 360 && duration <= 371)) continue;
        rows.push({ ...item, key, concept });
      }
    }
    if (!rows.length) return null;
    const latest = rows.reduce((a, b) => a.filed > b.filed ? a : b);
    if (rows.some(item => item.filed === latest.filed && item.accn !== latest.accn)) return null;
    const filing = rows.filter(item => item.accn === latest.accn);
    if (filing.some(item => item.filed !== latest.filed || item.form !== latest.form)) return null;
    const periods = [...new Set(filing.filter(item => !instant.has(item.key)).map(item => item.end))].sort().reverse();
    const [period, previous] = periods;
    if (!period || day(latest.filed) - day(period) > 366) return null;
    const extract = (end) => {
      const annual = filing.filter(item => item.end === end);
      const data = {};
      for (const key of Object.keys(fields)) {
        const values = annual.filter(item => item.key === key);
        if (!values.length) continue;
        const first = values[0];
        if (values.some(item => !Number.isSafeInteger(item.val) || item.val !== first.val ||
            item.start !== first.start || item.concept !== first.concept)) continue;
        data[key] = first.val / 1e6;
      }
      return data;
    };
    const current = extract(period);
    const starts = new Set(filing.filter(item => item.end === period && !instant.has(item.key)).map(item => item.start));
    if (starts.size !== 1 || (!Number.isFinite(current.revenue) && !Number.isFinite(current.net))) return null;
    const priorStarts = new Set(filing.filter(item => item.end === previous && !instant.has(item.key)).map(item => item.start));
    const prior = previous && priorStarts.size === 1 && day([...starts][0]) === day(previous) + 1 ? extract(previous) : {};
    for (const key of Object.keys(prior)) {
      const tags = new Set(filing.filter(item => item.key === key && [period, previous].includes(item.end)).map(item => item.concept));
      if (tags.size !== 1 || !Object.hasOwn(current, key)) delete prior[key];
    }
    const accession = latest.accn;
    return {
      local: true, name: source.entityName, cik, assetClass: "Equity", current, prior, period,
      previous: Object.keys(prior).length ? previous : null, signed: latest.filed, asOf: latest.filed,
      summary: "Local " + latest.form + " · " + source.entityName + " · user-confirmed issuer, file authenticity unverified",
      filing: "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accession.replaceAll("-", "") + "/" + accession + "-index.html"
    };
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  const note = text => element("p", text, "research-note");
  function button(text, run) {
    const control = element("button", text, "icon-button");
    control.type = "button";
    control.addEventListener("click", run);
    return control;
  }
  function link(parent, title, url) {
    const anchor = element("a", title + " ↗");
    anchor.href = url;
    anchor.rel = "noopener noreferrer";
    anchor.target = "_blank";
    const block = element("div", null, "research-source");
    block.append(anchor, element("code", url));
    parent.append(block);
  }
  function table(parent, caption, headers, data) {
    const wrap = element("div", null, "research-table");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", caption);
    const grid = element("table");
    grid.append(element("caption", caption));
    const header = grid.createTHead().insertRow();
    for (const text of headers) {
      const th = element("th", text);
      th.scope = "col";
      header.append(th);
    }
    const body = grid.createTBody();
    for (const [text, ...values] of data) {
      const row = body.insertRow();
      const th = element("th", text);
      th.scope = "row";
      row.append(th);
      values.forEach((value, i) => {
        const cell = element("td", value);
        cell.setAttribute("data-label", headers[i + 1]);
        row.append(cell);
      });
    }
    wrap.append(grid);
    parent.append(wrap);
  }
  // Compare within a metric only. Losses use signed text, never positive bars.
  function performance(root, rec, before, now) {
    const grid = element("div", null, "research-grid research-highlights");
    for (const [key, label] of [["revenue", "Revenue"], ["net", "Net income"], ["cashFlow", "Operating cash flow"]]) {
      if (!Number.isFinite(now[key])) continue;
      const card = element("section");
      card.append(element("h4", label + " · USD m"));
      const maximum = Math.max(now[key], before[key] ?? 0);
      for (const [period, value] of [[rec.previous, before[key]], [rec.period, now[key]]]) {
        if (!period || !Number.isFinite(value)) continue;
        const pair = element("div", null, "research-pair");
        pair.append(element("span", period), element("strong", number(value, 6)));
        card.append(pair);
        if (maximum > 0 && before[key] >= 0 && now[key] >= 0) {
          const bar = element("progress");
          bar.max = maximum;
          bar.value = value;
          bar.setAttribute("aria-hidden", "true");
          card.append(bar);
        }
      }
      grid.append(card);
    }
    root.append(grid);
  }

  function equityDetails(root, rec) {
    const now = metrics(rec.current), before = metrics(rec.prior);
    performance(root, rec, before, now);
    if (rec.result) root.append(element("p", rec.result));
    if (rec.guidance) root.append(note(rec.guidance));
    if (rec.event) root.append(note(rec.event.date + " · " + rec.event.label + (rec.event.date < today() ? " · Scheduled date passed. " : " · Scheduled. ") + rec.event.detail));
    const rows = [
      ["Revenue", "revenue"], ["Operating profit", "operating"], ["Operating margin", "operatingMargin", "%"],
      ["Net income", "net"], ["Net margin", "netMargin", "%"], ["Diluted EPS · USD", "eps"],
      ["Operating cash flow", "cashFlow"], ["Capital spending", "capex"], ["Free cash flow proxy", "free"],
      ["Assets", "assets"], ["Total liabilities", "liabilities"], ["Net income / closing assets", "assetReturn", "%"], ["Current assets", "currentAssets"],
      ["Current liabilities", "currentLiabilities"], ["Current ratio", "currentRatio", "×"], ["Borrowings", "debt"],
      ["Diluted shares · m", "shares"], ["Share repurchases", "buybacks"], ["Cash dividends", "dividends"], ["Free cash flow / dividends", "cover", "×"]
    ];
    const annualLabel = rec.frame ? "SEC annual frames" : rec.issuerRelease ? "Annual results" : "Annual 10-K";
    table(root, annualLabel + " · US GAAP inputs · USD millions unless shown",
      ["Measure", rec.previous ?? "Prior unavailable", rec.period, "Change"],
      rows.filter(([, key]) => Number.isFinite(now[key]) || Number.isFinite(before[key])).map(([name, key, unit]) => {
        const display = value => Number.isFinite(value) ? number(value, unit ? 2 : 6) + (unit ?? "") : "—";
        const delta = unit === "%" && Number.isFinite(now[key]) && Number.isFinite(before[key]) ?
          number(now[key] - before[key]) + " pp" : pct(change(now[key], before[key]));
        return [name, display(before[key]), display(now[key]), delta];
      }));
    const formulas = element("details");
    formulas.append(element("summary", "Metric definitions and gaps"));
    root.append(formulas);
    formulas.append(note("Missing fields are omitted. Bars compare years within each measure. Change = current / positive prior − 1. Margin and return changes use percentage points (pp). Margins divide profit by revenue. Current ratio divides current assets by current liabilities. Dashes mean missing, conflicting or undefined."));
    formulas.append(note("Free cash flow proxy = operating cash flow less property and equipment purchases. Borrowings sum current and long-term debt plus reported commercial paper. Outflows shown as magnitudes. Diluted shares are annual weighted averages. Historical dividend coverage does not establish sustainability."));
    if (rec.symbol === "NVDA") root.append(note("NVIDIA’s investment outflow includes intangible purchases. Its proxy differs from a pure equipment basis."));
    if (rec.symbol === "AAPL") root.append(note("Apple’s dividend outflow includes dividend equivalents."));
    if (rec.valuation) {
      const [first, last] = rec.valuation;
      table(root, "Historical valuation · two fiscal year ends", ["Last trading day", "USD close", "FY diluted EPS · USD", "P/E"],
        rec.valuation.map(([date, price, eps]) => [date, number(price), number(eps), number(ratio(price, eps)) + "×"]));
      root.append(note("Close changed " + pct(change(last[1], first[1])) + " and annual EPS changed " + pct(change(last[2], first[2])) +
        ". Retrospective P/E = fiscal close divided by same-year diluted GAAP earnings published later. Two observations cannot establish a typical multiple or a valuation signal."));
      root.append(element("p", rec.insider), note("One Form 4 sample, excluding other transaction codes. No inference about motive, net insider activity or later amendments."));
    }
    if (rec.valuation) {
      const details = element("details");
      details.append(element("summary", "Compare reported technology results"));
      table(details, "Business context only · fiscal years and product mixes differ",
        ["Common stock", "Year end", "Operating margin", "Revenue YoY"],
        equities.map(item => [item.symbol, item.period, pct(metrics(item.current).operatingMargin), pct(change(item.current.revenue, item.prior.revenue))]));
      for (const item of equities) if (item !== rec) link(details, item.name + " 10-K · signed " + item.signed, item.filing);
      root.append(details);
    }
    if (!rec.valuation) root.append(note("No verified valuation multiple or insider transactions in these figures."));
  }
  function fundDetails(root, rec) {
    if (rec.bullion) {
      table(root, "Issuer report · " + rec.asOf, ["Gold trust", "USD basis"], [
        ["Gross annual expenses", pct(rec.fee)], ["1-year NAV return", pct(rec.nav)],
        ["1-year LBMA Gold Price PM return", pct(rec.index)], ["NAV less benchmark", number(rec.nav - rec.index) + " pp"]
      ]);
      return;
    }
    root.append(element("p", "Tracks " + rec.benchmark + " • " + rec.segment + ". Annual expense ratio " + rec.fee + "%. Distributions • " + (rec.distributions ?? "frequency unverified") + "."));
    table(root, "Issuer disclosure · " + rec.asOf, ["Fund measure", "Reported or calculated"], [
      ["Holdings / stocks", number(rec.count)], ["Technology weight", pct(rec.tech)],
      ["1-year NAV total return · USD", pct(rec.nav)], ["1-year benchmark · USD", pct(rec.index)],
      ["Tracking difference (NAV minus index)", number(rec.nav - rec.index) + " pp"],
      ["Historical issuer P/E", rec.pe ? rec.pe + "×" : "—"]
    ]);
    if (rec.pe) root.append(note("iShares uses trailing 12-month earnings, excludes losses and extraordinary items and caps multiples at 60. No valuation percentile from one observation."));
    table(root, "Ten largest disclosed positions · partial coverage", ["Company / class", "Fund weight"],
      Object.entries(rec.weights).map(([symbol, weight]) => [symbol, pct(weight)]));
    root.append(note(rec.weights.Alphabet ? "Alphabet is disclosed as one company." :
      "Overlap combines Alphabet class A (GOOGL) and class C (GOOG) into " + pct((rec.weights.GOOGL + rec.weights.GOOG)) + " at company level."));
    root.append(note("Top positions only. Totals use rounded line items. Sector conventions and rounding differ by issuer. The target market does not capture revenue geography. Full holdings, regional weights and distribution sustainability are unavailable."));
  }
  function tokenDetails(root, rec) {
    root.append(element("p", rec.supply));
    table(root, rec.trust + " • net capital share transactions", ["Quarter", "USD millions"],
      ["Sep 2025", "Jun 2026", "Sep 2026"].map((date, i) => [date, number(rec.flows[i] / 1e6)]));
    table(root, "Trust-reported token prices · financial reporting basis", ["Period end", "USD per token"],
      ["Dec 2025", "Jun 2026", "Sep 2026"].map((date, i) => [date, number(rec.prices[i])]));
    root.append(note("Flow is the trust’s issuance less redemptions, potentially in kind. These figures cannot identify institutions, total market demand, holder behaviour, adoption or a complete market cycle. No verified realised price or MVRV in these filings."));
  }

  function thesis(root, rec) {
    const grid = element("div", null, "research-grid");
    const cases = rec.assetClass === "ETF" && !rec.bullion ? [
      "Tracking " + rec.benchmark + " could spread issuer risk across " + rec.segment + ".",
      "Index weights can concentrate exposure in a few technology businesses. Trading prices can differ from net asset value.",
      "Check the next rebalance and fund report. A widening tracking shortfall or increasing concentration would challenge that premise."
    ] : [rec.thesis, rec.risk, rec.test];
    ["Possible thesis", "Counterargument", "What to check next"].forEach((title, index) => {
      const section = element("section");
      section.append(element("h4", title), element("p", cases[index] ?? "No qualitative evidence in the supplied statements."));
      grid.append(section);
    });
    root.append(element("h3", "Interpretation · hypotheses to test"), grid);
  }

  function sources(root, rec) {
    const panel = element("details");
    panel.append(element("summary", "Sources and dates"));

    if (rec.assetClass === "Equity") {
      if (rec.frame) {
        link(panel, "SEC filing · year to " + rec.period, rec.filing);
        if (rec.priorFiling) link(panel, "SEC filing · year to " + rec.previous, rec.priorFiling);
        link(panel, "SEC XBRL frames methodology", "https://www.sec.gov/search-filings/edgar-application-programming-interfaces");
        link(panel, "SEC ticker, CIK and exchange directory", "https://www.sec.gov/files/company_tickers_exchange.json");
        panel.append(note("SEC data received " + rec.receivedAt + ". Revenue uses RevenueFromContractWithCustomerExcludingAssessedTax only. Annual facts use NetIncomeLoss, OperatingIncomeLoss and NetCashProvidedByUsedInOperatingActivities. Assets and Liabilities require an identical end date. Each period uses one filing. Revision history and publication time unavailable."));
      } else {
        link(panel, rec.local ? "SEC accession · file reports " + rec.signed :
          rec.filed ? "SEC 10-K · filed " + rec.filed : "SEC 10-K · signed " + rec.signed, rec.filing);
      }
      if (rec.sic) {
        const stem = rec.filing.split("/").at(-2);
        const index = stem.slice(0, 10) + "-" + stem.slice(10, 12) + "-" + stem.slice(12);
        link(panel, "US incorporation · SIC " + rec.sic + " · sector grouped by activity",
          rec.filing.slice(0, rec.filing.lastIndexOf("/") + 1) + index + "-index." + (rec.cik === 1652044 ? "html" : "htm"));
      }
      if (rec.release) link(panel, "Issuer results · " + rec.asOf, rec.release);
      for (const [date, , , url] of rec.valuation ?? []) link(panel, "Proxy disclosure · close on " + date, url);
      if (rec.form4) link(panel, "SEC Form 4 · signed " + rec.signed4, rec.form4);
    }
    if (rec.assetClass === "ETF") {
      link(panel, "Issuer fund disclosure · " + rec.asOf + " · URL may roll forward", rec.url);
      if (rec.profile) link(panel, "Issuer product page · checked " + checked, rec.profile);
    }
    if (rec.assetClass === "Crypto") {
      link(panel, "Supply and risks · trust 10-K to 31 Dec 2025", rec.annual);
      link(panel, "Flows and prices · trust 10-Q signed 6 Nov 2026", rec.filing);
      if (rec.protocol) link(panel, "Ethereum issuance · checked " + checked, rec.protocol);
    }
    panel.append(note("Opening a link visits the publisher directly. In an embedded dashboard, select and copy the URL."));
    root.append(panel);
  }

  function addLocal(root, ctx) {
    const { row } = ctx;
    if (listing(row)?.conflict || (row.assetClass && row.assetClass !== "Equity") || row.fieldReasons?.symbol ||
        (row.assetCurrency && row.assetCurrency !== "USD") || (candidate(row) && candidate(row).assetClass !== "Equity")) return;
    const panel = element("details");
    panel.append(element("summary", "Attach public US company facts locally"));
    root.tabIndex = -1;
    panel.append(note("Use an SEC Companyfacts JSON file for this common stock. Verify the listing, issuer and CIK independently. Only USD facts in a single annual 10-K or amendment are considered. Unknown units, inconsistent facts and unavailable denominators stay blank."));
    link(panel, "SEC Companyfacts format and download instructions", "https://www.sec.gov/search-filings/edgar-application-programming-interfaces");
    const cikLabel = element("label", "Verified issuer CIK ");
    const cik = element("input");
    cik.type = "text";
    cik.inputMode = "numeric";
    cik.maxLength = 10;
    cik.autocomplete = "off";
    cikLabel.append(cik);
    const fileLabel = element("label", "Public JSON file · maximum 20 MB ");
    const file = element("input");
    file.type = "file";
    file.accept = ".json";
    fileLabel.append(file);
    const message = note("");
    message.setAttribute("role", "status");
    const confirm = element("div");
    let pending = 0;
    function invalidate() { pending++; message.textContent = ""; confirm.replaceChildren(); }
    cik.addEventListener("input", invalidate);
    file.addEventListener("change", invalidate);
    const read = button("Review file", async () => {
      invalidate();
      const token = pending, generation = selections;
      const data = file.files?.[0];
      if (!/^\d{1,10}$/.test(cik.value) || !Number(cik.value) || !data?.size || data.size > 20000000) {
        message.textContent = "Provide a valid numeric CIK and a public file within the size limit.";
        return;
      }
      message.textContent = "Validating annual facts…";
      let rec;
      try { rec = companyFacts(JSON.parse(await data.text()), Number(cik.value)); } catch { rec = null; }
      if (token !== pending || generation !== selections || !panel.isConnected) return;
      file.value = "";
      if (!rec || listing(row)?.conflict || !compatible(row, rec)) {
        message.textContent = "Unavailable. Check the issuer, USD listing, CIK, file format and annual filing dates.";
        return;
      }
      message.textContent = rec.name + " · CIK " + rec.cik + " · year to " + rec.period + ". Local assertions only. Verify the filing before matching.";
      link(confirm, "Review declared accession", rec.filing);
      confirm.append(button("Confirm issuer for " + row.symbol, () => {
        if (token !== pending || generation !== selections || !panel.isConnected) return;
        if (listing(row)?.conflict || !compatible(row, rec)) return;
        selections.set(row, rec);
        ctx.refresh();
        root.focus();
      }));
    });
    panel.append(cikLabel, fileLabel, read, message, confirm);
    root.append(panel);
  }

  function publication(article, rec, info) {
    if (rec.assetClass === "Equity") equityDetails(article, rec);
    if (rec.assetClass === "ETF") fundDetails(article, rec);
    if (rec.assetClass === "Crypto") tokenDetails(article, rec);
    if (!info.event) article.append(note("No verified upcoming event date in this record."));
    if (rec.frame || rec.local) {
      article.append(note("No issuer-specific thesis or catalyst verified. Check the source filing for recurring earnings, one-off effects and risks before comparing years."));
    } else thesis(article, rec);
    sources(article, rec);
  }

  function library(root) {
    const panel = element("details", null, "research-brief research-library");
    panel.append(element("summary", "Browse public research · " + records.length + " publications"));
    panel.append(note("Independent reference library. Browsing does not link research to a holding or change the portfolio."));
    const label = element("label", "Public instrument ");
    const select = element("select");
    select.append(element("option", "Choose an instrument"));
    for (const record of records) select.append(element("option", record.symbol + " · " + record.name));
    label.append(select);
    const content = element("article");
    select.addEventListener("change", () => {
      content.replaceChildren();
      const rec = records[select.selectedIndex - 1];
      if (!rec) return;
      const info = observation(rec);
      content.append(element("h3", rec.name + " · " + rec.symbol),
        note((rec.exchange ?? "Native network token") + " · " + rec.assetClass + " · historical evidence " + rec.asOf + " · checked " + checked + " · no automatic updates"),
        element("p", info.summary, "research-summary"));
      publication(content, rec, info);
    });
    panel.append(label, content);
    root.append(panel);
  }

  function render(root, ctx) {
    const { row } = ctx;
    const rec = resolve(row), info = describe(row), match = candidate(row);
    const article = element("article", null, "research-brief");
    root.append(article);
    const heading = element("div", null, "pi-strip");
    heading.append(element("h3", unresolvedSymbol(row) ? row.displayName || "Unresolved holding" : row.symbol + " · " + row.displayName));
    if (row.assetClass === "Equity" && row.assetCurrency === "USD" && ["NYSE", "Nasdaq", "XNAS", "XNYS"].includes(row.exchangeName)) {
      refreshControl(heading, ctx.refresh);
    }
    article.append(heading);
    article.append(note("eToro " + (row.assetClass ?? "class unavailable") + " · " + (row.exchangeName ?? "venue unavailable") + " · " + (row.assetCurrency ?? "denomination unavailable") + ". External research is separate from account values."));
    if (!rec) {
      article.append(element("p", info.summary));
      if (unresolvedSymbol(row)) {
        article.append(note("A verified symbol is required to link research. You can still browse the independent library."));
      } else if (info.companyKey) {
        article.append(note("Confirmed for overlap by symbol, equity type, Nasdaq and USD. No linked annual analysis."));
        if (row.symbol === "AVGO") link(article, "Broadcom common stock · SEC 10-Q to 2 Aug 2026", "https://www.sec.gov/Archives/edgar/data/1730168/000173016826000080/avgo-20260802.htm");
        else link(article, "Invesco listed companies · 30 Sep 2026", funds.find(item => item.symbol === "QQQ").url);
      } else if (match && !listing(row)?.conflict && compatible(row, match)) {
        article.append(note("A symbol alone cannot verify this match. Confirm the underlying identity independently for this snapshot. This does not verify account settlement or ownership."));
        const identity = match.name + " · " + (match.exchange ? match.exchange + " · USD " + (match.assetClass === "Equity" ? "common stock" : "ETF") : "native token");
        link(article, "Check candidate · " + identity, match.url ?? match.filing);
        article.append(button("Confirm " + identity, () => {
          if (!article.isConnected || listing(row)?.conflict || candidate(row) !== match || !compatible(row, match)) return;
          selections.set(row, match);
          ctx.refresh();
          root.focus();
        }));
      } else if (match?.assetClass === "ETF") {
        article.append(note("Listing or class conflict. This public record is separate and excluded from coverage and overlap."));
        link(article, match.symbol + " · " + match.exchange + " · issuer disclosure " + match.asOf, match.url);
      } else if (listing(row)?.conflict) {
        article.append(note("Issuer, listing or asset details disagree. No research is linked. Check the independent library and listing details."));
      } else {
        article.append(note("Business or protocol facts, historical valuation, underlying exposures, catalysts and thesis unavailable without a compatible source. Provider values and any separately verified history remain available."));
      }
    } else {
      const label = rec.local ? "User file · authenticity unverified" : rec.frame ?
        "SEC · annual period end " + rec.period + " · retrieved " + rec.receivedAt.slice(0, 10) + " · filing date unverified" :
        "Included publication · evidence " + info.asOf + " · checked " + checked;
      article.append(note(label + " · " + (selections.has(row) ? "user-confirmed identity" : "matched symbol, class, venue and USD")));
      if (rec.frame) article.append(note("Partial financials. Frames use the closest reporting periods and may include later revisions. Check accessions for comparability."));
      article.append(element("p", info.summary, "research-summary"));
      publication(article, rec, info);
    }
    if (selections.has(row)) article.append(button("Clear local match", () => {
      selections.delete(row);
      ctx.refresh();
      root.focus();
    }));
    if (row.assetClass === "Equity" && row.assetCurrency === "USD") {
      const supplemental = filings.get(row.symbol);
      if (rec && !rec.frame && !rec.local && supplemental?.cik === rec.cik && matchesExchange(row, supplemental)) {
        const extra = element("details");
        extra.append(element("summary", "Separate SEC annual facts · year to " + supplemental.period),
          note("SEC XBRL frames, fetched " + supplemental.receivedAt.slice(0, 10) + ". Filing dates unverified. Periods and revisions can differ from included issuer results."));
        publication(extra, supplemental, observation(supplemental));
        article.append(extra);
      }
    }
    if (!rec || rec.local || rec.assetClass === "Equity") addLocal(article, ctx);
    if (selections.has(row)) article.append(note("Local matches clear on snapshot or profile change."));
    library(root);
  }

  globalThis.PortfolioResearch = Object.freeze({
    describe, listing, render, library, metrics, companyFacts, refreshControl, reset() {
      selections = new WeakMap();
      activeControl = null;
      request?.abort();
      request = null;
      // The accepted market-wide dataset has no holding or account references.
    }
  });
})();
