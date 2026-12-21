// Public filings are fetched as a fixed market-wide set. Joins happen only in memory.
(() => {
  "use strict";
  const { equities, releases, funds, bullion, tokens, checked } = globalThis.PortfolioSources;
  const records = [...equities, ...releases, ...funds, bullion, ...tokens];
  const companyKey = symbol => ["GOOG", "GOOGL"].includes(symbol) ? "Alphabet" : symbol;
  // Only reviewed operating-company reports have a supported industry
  // and revenue basis for these generic margins and cash-flow measures.
  const comparable = rec => !rec.frame && !rec.local && rec.sector && rec.sector !== "Financials";
  const number = (n, digits = 2) => Number.isFinite(n) ? n.toLocaleString("en-AU", { maximumFractionDigits: digits }) : "—";
  const pct = (n) => Number.isFinite(n) ? number(n) + "%" : "—";
  const ratio = (n, d) => Number.isFinite(n) && Number.isFinite(d) && d > 0 && Number.isFinite(n / d) ? n / d : null;
  const change = (a, b) => ratio(a, b) === null ? null : (a / b - 1) * 100;
  const today = () => new Date().toISOString().slice(0, 10);
  let selections = new WeakMap();
  let filings = new Map(), request = null, refreshMessage = "", activeControl;
  let secRetryAt = 0;
  let retained = false, secondary = new Map(), secondaryRetained = false;
  let archives = new Map(), foreignListings = new Map(), archiveRequest, archiveUpdate;
  let archiveRetained = false, archiveMessage = "Fixed 20 Dec 2026 edition · reuses a verified local copy or saves 59 MB of public data. Use US filings for listing matches.";
  const annualAmounts = ["net", "operating", "revenue", "gross", "cashFlow", "capex", "dividends",
    "buybacks", "assets", "liabilities", "currentAssets", "currentLiabilities", "cash", "equity"];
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
      const { older = [] } = item;
      if (!Array.isArray(older) || older.length > 3 || (!earlier && older.length)) throw new Error();
      const filing = report => "https://www.sec.gov/Archives/edgar/data/" + cik + "/" +
        report.accession.replaceAll("-", "") + "/" + report.accession + "-index.html";
      const reports = earlier ? [latest, earlier, ...older] : [latest];
      const history = reports.map((r, i) => {
        if (i && day(reports[i - 1].start) !== day(r.end) + 1) throw new Error();
        return { start: r.start, end: r.end, amounts: filingReport(r, data.year - i), filing: filing(r) };
      }).reverse();
      const current = history.at(-1).amounts, prior = history.at(-2)?.amounts ?? {};
      index.set(symbol, {
        symbol, name, exchange, cik, assetClass: "Equity", frame: true, current, prior, history,
        period: latest.end, previous: earlier?.end ?? null, asOf: latest.end, receivedAt: data.receivedAt,
        filing: filing(latest), priorFiling: earlier && filing(earlier),
        summary: name + " · annual SEC financial facts. Business model and valuation require separate evidence."
      });
    }
    return index;
  }

  function secondaryRecords(data) {
    const at = Date.parse(data?.receivedAt);
    if (data?.source !== "JANalytics" || !Number.isFinite(at) || new Date(at).toISOString() !== data.receivedAt ||
        at > Date.now() || !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 12000) throw new Error();
    const index = new Map(), names = new Map();
    for (const { symbol, name, exchange, cik, facts, profileDate, omitRevenue, scaleFlags = [] } of data.rows) {
      if (typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || index.has(symbol) ||
          !["NYSE", "Nasdaq"].includes(exchange) || !Number.isSafeInteger(cik) || cik <= 0 || cik > 9999999999 ||
          typeof name !== "string" || !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
          (names.has(cik) && names.get(cik) !== name) || !Number.isFinite(day(profileDate)) ||
          profileDate > data.receivedAt.slice(0, 10) || typeof omitRevenue !== "boolean" || (omitRevenue && facts.revenue) ||
          !Array.isArray(scaleFlags) || scaleFlags.length > annualAmounts.length ||
          scaleFlags.some(key => !annualAmounts.includes(key) || Object.hasOwn(facts, key)) ||
          (!facts.net && !facts.revenue)) throw new Error();
      names.set(cik, name);
      const values = {};
      for (const [key, { value, end }] of Object.entries(facts)) {
        if (!annualAmounts.includes(key) || !Number.isSafeInteger(value) || !Number.isFinite(day(end)) ||
            end > data.receivedAt.slice(0, 10)) throw new Error();
        values[key] = { value: value / 1e6, end };
      }
      for (const fact of Object.values(values)) {
        if (fact.value !== 0 && Math.abs(fact.value) < 0.01 &&
            Object.values(values).some(other => other.end === fact.end && Math.abs(other.value) >= 1000)) throw new Error();
      }
      const asOf = [values.net?.end, values.revenue?.end].filter(Boolean).sort().at(-1);
      index.set(symbol, { name, symbol, cik, exchange, assetClass: "Equity", secondary: true, asOf,
        facts: values, receivedAt: data.receivedAt, profileDate, omitRevenue, scaleFlags,
        summary: name + " · partial financial facts from JANalytics. Each measure has its own reporting date." });
    }
    const foreign = new Map();
    if (data.foreign !== undefined && (!Array.isArray(data.foreign) || data.foreign.length > 12000)) throw new Error();
    for (const { symbol, name, exchange, cik, profileDate, form } of data.foreign ?? []) {
      if (typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || index.has(symbol) || foreign.has(symbol) ||
          !["NYSE", "Nasdaq"].includes(exchange) || !Number.isSafeInteger(cik) || cik <= 0 || cik > 9999999999 ||
          typeof name !== "string" || !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
          !Number.isFinite(day(profileDate)) || profileDate > data.receivedAt.slice(0, 10) ||
          (names.has(cik) && names.get(cik) !== name) || !["20-F", "40-F"].includes(form)) throw new Error();
      names.set(cik, name);
      foreign.set(symbol, { symbol, name, exchange, cik, profileDate, form, assetClass: "Equity" });
    }
    return { listings: index, foreign };
  }

  async function publicRead(route, normalize, signal) {
    try {
      const response = await fetch(route, { method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal });
      if (!response.ok) return { status: response.status };
      const payload = await response.json();
      if (payload?.ok !== true) return {};
      return { index: normalize(payload.data), data: payload.data };
    } catch { return {}; }
  }

  function refreshControl(root, refresh) {
    const box = element("div", null, "research-refresh");
    const status = note(request ? "Loading SEC frames and JANalytics…" : refreshMessage);
    status.setAttribute("role", "status");
    const run = button("Refresh US filings", async () => {
      if (request) return;
      const active = new AbortController();
      request = active;
      const requestedAt = Date.now();
      run.setAttribute("aria-disabled", "true");
      status.textContent = "Loading SEC frames and JANalytics…";
      const [sec, market] = await Promise.all([
        publicRead("/api/research/annual-facts", annualRecords, active.signal),
        publicRead("/api/research/public-universe", secondaryRecords, active.signal)
      ]);
      if (request !== active) return;
      if (sec.index) filings = sec.index;
      if (market.index) {
        secondary = market.index.listings;
        foreignListings = market.index.foreign;
      }
      retained = !sec.index && filings.size > 0;
      secondaryRetained = !market.index && secondary.size > 0;
      const received = result => {
        const count = (result.index.listings ?? result.index).size;
        return count.toLocaleString("en-AU") + (count === 1 ? " listing" : " listings") +
          (result.data.missing ? " · partial" : "") + " · fetched " + result.data.receivedAt.slice(0, 10);
      };
      // The server enforces provider backoff. A click can still refresh
      // JANalytics without moving an existing SEC suggestion forward.
      if (sec.status === 429 && requestedAt >= secRetryAt) secRetryAt = Date.now() + 600000;
      if (sec.index) secRetryAt = 0;
      const first = sec.index ? "SEC " + sec.data.year + " · " + received(sec) :
        (sec.status === 429 ? "SEC access limited. Suggested retry after " +
          new Date(Math.ceil(secRetryAt / 1000) * 1000).toISOString().slice(0, 19).replace("T", " ") +
          " UTC. Minimum local wait of 10 minutes. The provider may require longer." :
          sec.status === 403 ? "SEC access denied. Check request identification." : "SEC unavailable. Retry later.") +
        (retained ? " Earlier filings retained." : "");
      const other = market.index ? "JANalytics · " + received(market) :
        (market.status === 429 ? "JANalytics rate limited." : "JANalytics unavailable. Retry later.") +
        (secondaryRetained ? " Earlier facts retained." : "");
      refreshMessage = first + " • " + other;
      request = null;
      activeControl?.();
    });
    run.title = "Request public SEC frames and the JANalytics US market file. No holdings sent.";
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
    return run;
  }

  const archivePin = "52ffbbfad9272e6c35fd0e93053b8854033a2384";
  function archiveRecords(data) {
    const at = Date.parse(data?.receivedAt);
    if (data?.storage !== undefined || data?.downloadedAt !== undefined) {
      const download = Date.parse(data.downloadedAt);
      if (!["reused", "saved", "memory"].includes(data.storage) || !(download <= at) ||
          new Date(download).toISOString() !== data.downloadedAt) throw new Error();
    }
    if (data?.source !== "ZanderL1337" || data.revision !== archivePin || !Number.isFinite(at) ||
        at > Date.now() || new Date(at).toISOString() !== data.receivedAt ||
        !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 12000) throw new Error();
    const index = new Map();
    for (const { symbol, name, cik, history } of data.rows) {
      if (typeof symbol !== "string" || !/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol) || index.has(symbol) ||
          typeof name !== "string" || !name.trim() || name.length > 140 || /[\p{Cc}\p{Cf}]/u.test(name) ||
          !Number.isSafeInteger(cik) || cik <= 0 || cik > 9999999999 ||
          !Array.isArray(history) || history.length < 1 || history.length > 10) throw new Error();
      const { currency, taxonomy } = history[0], form = history[0].form.split("/")[0];
      if (!["10-K", "20-F", "40-F"].includes(form) || !["us-gaap", "ifrs-full"].includes(taxonomy) ||
          !["USD", "EUR", "CAD", "GBP", "AUD", "JPY", "CNY", "CHF", "TWD", "KRW", "BRL", "INR"].includes(currency) ||
          (form === "10-K" && (taxonomy !== "us-gaap" || currency !== "USD"))) throw new Error();
      const periods = history.map((item, n) => {
        const { start, end, filed, fetched, accession, revenueTag } = item;
        const duration = day(end) - day(start);
        if (!(duration >= 360 && duration <= 371 && day(filed) >= day(end)) || filed > "2026-12-20" ||
            (fetched !== undefined && (!(day(fetched) >= day(filed)) || fetched > "2026-12-20")) ||
            (n && day(start) !== day(history[n - 1].end) + 1) ||
            ![form, form + "/A"].includes(item.form) || currency !== item.currency || taxonomy !== item.taxonomy ||
            typeof accession !== "string" || !/^\d{10}-\d{2}-\d{6}$/.test(accession) ||
            !Number.isSafeInteger(item.amounts?.net)) throw new Error();
        const tags = taxonomy === "us-gaap" ? ["Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax"] :
          ["Revenue", "RevenueFromContractsWithCustomers"];
        if (Object.hasOwn(item.amounts, "revenue") ? !tags.includes(revenueTag) : revenueTag !== undefined) throw new Error();
        const amounts = {};
        for (const [key, value] of Object.entries(item.amounts)) {
          if (!["revenue", "net", "operating", "gross", "assets", "liabilities", "cashFlow"].includes(key) ||
              !Number.isSafeInteger(value)) throw new Error();
          amounts[key] = value / 1e6;
        }
        const sizes = Object.values(amounts).map(Math.abs);
        if (sizes.some(v => v >= 1000) && sizes.some(v => v > 0 && v < 0.01)) throw new Error();
        const filing = "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accession.replaceAll("-", "") + "/" + accession + "-index.html";
        return { start, end, amounts, filed, fetched, form: item.form, accession, revenueTag, filing };
      });
      index.set(symbol, { symbol, name, cik, currency, taxonomy, form, period: periods.at(-1).end,
        history: periods, receivedAt: data.receivedAt });
    }
    return index;
  }

  function archiveStorage({ receivedAt, downloadedAt, storage }) {
    const date = " · read " + receivedAt.slice(0, 10);
    if (!storage) return date;
    const mode = { reused: "reused verified copy · 59 MB", saved: "saved verified copy · 59 MB", memory: "memory only" };
    return date + " · " + mode[storage] + " · downloaded " + downloadedAt.slice(0, 10);
  }

  function archiveControl(root, refresh) {
    const box = element("div", null, "research-refresh");
    const loading = "Reading the annual archive · up to 90 seconds…";
    const status = note(archiveRequest ? loading : archiveMessage);
    status.setAttribute("role", "status");
    const run = button("Refresh annual archive", async () => {
      if (archiveRequest) return;
      const active = new AbortController();
      archiveRequest = active;
      run.setAttribute("aria-disabled", "true");
      status.textContent = loading;
      const result = await publicRead("/api/research/filing-history", archiveRecords, active.signal);
      if (archiveRequest !== active) return;
      if (result.index) archives = result.index;
      archiveRetained = !result.index && archives.size > 0;
      archiveMessage = result.index ?
        "ZanderL1337 · " + archives.size.toLocaleString("en-AU") + " public histories · 20 Dec 2026 edition" + archiveStorage(result.data) :
        (result.status === 429 ? "Archive rate limited." : "Archive unavailable.") + (archiveRetained ? " Earlier tags retained." : "");
      archiveRequest = null;
      archiveUpdate?.();
    });
    const help = element("details");
    help.append(element("summary", "About archive storage"),
      note("Refresh reads the same edition throughout this session. Only verified public filing data is cached on disk, without your holdings. The download date is separate from filing dates."),
      note("To force a new download of this edition, quit Yogi OS and Dashboard, remove ~/.etoro-dashboard-public/annual.bin and refresh after restarting."));
    run.setAttribute("aria-disabled", String(Boolean(archiveRequest)));
    archiveUpdate = () => {
      run.setAttribute("aria-disabled", "false");
      status.textContent = archiveMessage;
      refresh("filings");
    };
    box.append(run, status, help);
    root.append(box);
    return run;
  }

  function archive(row) {
    if (unresolvedSymbol(row) || row.assetClass !== "Equity" || !row.displayName ||
        listing(row)?.conflict || selections.has(row)) return null;
    const association = globalThis.PortfolioIssuerLinks?.match(row);
    if (association) {
      const company = archives.get(association.symbol);
      if (!company || company.form !== "20-F" || company.taxonomy !== association.taxonomy ||
          company.currency !== association.currency || company.cik !== association.cik || company.name !== association.name ||
          (row.cik != null && row.cik !== company.cik) || (candidate(row) && candidate(row).cik !== company.cik)) return null;
      return { ...company, issuerOnly: true, issuerUrl: association.url, retained: archiveRetained };
    }
    if (row.assetCurrency !== "USD") return null;
    const item = archives.get(row.symbol);
    if (!item) return null;
    const foreign = foreignListings.get(row.symbol);
    const known = resolve(row) ?? foreign;
    // The directory omits the apostrophe. Only the reviewed Nasdaq tuple
    // can corroborate this literal archive name against the public label.
    const alternate = row.symbol === "DPZ" && item.name === "Domino’s Pizza, Inc." &&
      globalThis.PortfolioIssuerLinks?.secondaryAlias?.(row, known);
    if (!known || known.cik !== item.cik || !matchesExchange(row, known) || !compatible(row, known) ||
        !issuer(item.name) || (!alternate && issuer(item.name) !== issuer(known.name.replace(/ · Class [A-Z]$/, ""))) ||
        (foreign?.form ?? "10-K") !== item.form ||
        (foreign && (foreign.cik !== item.cik || !compatible(row, foreign)))) return null;
    return { ...item, issuerOnly: !!foreign, retained: archiveRetained || ((known.secondary || !!foreign) && secondaryRetained) ||
      Boolean(known.frame && retained) };
  }

  function metrics(data) {
    const { revenue, operating, net, assets, currentAssets, currentLiabilities, cashFlow, capex, dividends } = data;
    const margin = (profit) => ratio(profit, revenue) === null ? null : profit / revenue * 100;
    const free = Number.isFinite(cashFlow) && Number.isFinite(capex) && capex >= 0 ? cashFlow - capex : null;
    return {
      ...data, grossMargin: margin(data.gross), operatingMargin: margin(operating), netMargin: margin(net),
      free, freeMargin: margin(free), liabilitiesToAssets: ratio(data.liabilities, assets) === null ? null : data.liabilities / assets * 100,
      netDebt: Number.isFinite(data.debt) && Number.isFinite(data.cash) ? data.debt - data.cash : null,
      currentRatio: ratio(currentAssets, currentLiabilities),
      workingCapital: Number.isFinite(currentAssets) && Number.isFinite(currentLiabilities) &&
        Number.isFinite(currentAssets - currentLiabilities) ? currentAssets - currentLiabilities : null,
      cashConversion: ratio(cashFlow, net),
      returnOnEquity: ratio(net, data.equity) === null ? null : net / data.equity * 100,
      debtToEquity: ratio(data.debt, data.equity),
      payout: ratio(dividends, net) === null ? null : dividends / net * 100,
      assetReturn: ratio(net, assets) === null ? null : net / assets * 100,
      cover: ratio(free, dividends)
    };
  }

  // Evidence dates are the publication/period dates, never retrieval clocks.
  // Do not synthesize a longer run by stitching together different providers.
  function overviewFor(row) {
    const item = globalThis.PortfolioIssuerLinks?.annual?.(row);
    if (!item || candidate(row) || selections.has(row) || listing(row)?.conflict ||
        foreignListings.has(row.symbol) || archives.has(row.symbol)) return null;
    const association = globalThis.PortfolioIssuerLinks.match(row);
    if (association && archives.has(association.symbol) && !archive(row)) return null;
    return item;
  }
  function coverage(row) {
    const rec = resolve(row);
    const report = !rec && overviewFor(row);
    if (report) return { provider: "Issuer overview", issuerOnly: true, comparable: false, currency: report.currency,
      years: report.history.length, history: report.history, overview: report, performanceYears: 0, manual: false,
      metrics: Object.keys(report.history.at(-1).amounts), date: report.period, retained: false };
    if (!rec) return { provider: null, years: 0, performanceYears: 0, metrics: [], manual: false, date: null, retained: false };
    if (rec.secondary) return { provider: "JANalytics", years: 0, performanceYears: 0,
      metrics: Object.keys(rec.facts).filter(key => rec.facts[key].end === rec.asOf), manual: false,
      date: rec.asOf, retained: secondaryRetained, secondary: true };
    const annual = rec.assetClass === "Equity";
    const provider = rec.local ? "Local file" : rec.frame ? "SEC frames" : annual ? "Issuer" :
      rec.assetClass === "Crypto" ? "Trust filing" : "Fund issuer";
    const values = annual && comparable(rec) ? metrics(rec.current) : rec.current ?? {};
    const keys = [...Object.keys(rec.current ?? {}), "free"].filter(key => Number.isFinite(values[key]));
    return { provider, rawTags: Boolean(rec.frame || rec.local), manual: selections.has(row), date: rec.asOf, retained: Boolean(rec.frame && retained),
      performanceYears: rec.performance ? rec.performance.rows.length - 1 : 0,
      years: annual ? rec.history?.length ?? (rec.previous ? 2 : 1) : 0, metrics: keys };
  }

  // Require agreement on the substantive issuer name for a dynamic ticker.
  // No fuzzy/prefix matches. Never strip class letters or ticker suffixes.
  function issuer(name) {
    return name.toUpperCase().replace(/\/[A-Z]{2}\/?$/, "").replace(/&/g, " AND ")
      .replace(/[^A-Z0-9 ]/g, " ").trim().replace(/\s+/g, " ")
      .replace(/ (?:CORP(?:ORATION)?|INC(?:ORPORATED)?|CO(?:MPANY)?|LTD|LIMITED|PLC)$/, "");
  }
  // The symbol, class, exchange, denomination and known CIK remain mandatory
  // checks. A name can veto a match but never establish one on its own.
  function includedName(row, record) {
    if (!row.displayName) return true;
    const label = row.displayName.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
    const share = label.match(/ CLASS ([A-Z])$/);
    const expected = record.symbol === "GOOG" ? "C" : record.symbol === "GOOGL" ? "A" :
      record.name.match(/ · Class ([A-Z])$/)?.[1];
    if (share && share[1] !== expected) return false;
    const name = issuer(share ? label.slice(0, share.index) : row.displayName);
    const base = issuer(record.name.replace(/ · Class [A-Z]$/, ""));
    if (name && name === base) return true;
    if (record.symbol === "TSLA" && record.cik === 1318605 && name === "TESLA MOTORS") return true;
    // Alternate public names of these same products. Never accept a ticker
    // alone, an arbitrary prefix, a different class or a leveraged wrapper.
    const aliases = {
      AMZN: ["AMAZON"], CRM: ["SALESFORCE COM"], JPM: ["JPMORGAN CHASE AND"],
      ETH: ["ETHER", "ETHEREUM"], QQQ: ["INVESCO QQQ", "INVESCO QQQ TRUST"],
      SPY: ["SPDR S AND P 500 ETF TRUST"], VTI: ["VANGUARD TOTAL STOCK MARKET ETF"],
      XLK: ["TECHNOLOGY SELECT SECTOR SPDR FUND", "TECHNOLOGY SELECT SECTOR SPDR ETF"]
    };
    return aliases[record.symbol]?.includes(name) === true;
  }
  function unresolvedSymbol(row) {
    return !row?.symbol || Boolean(row.fieldReasons?.symbol);
  }
  function candidate(row) {
    if (unresolvedSymbol(row)) return null;
    return records.find(item => item.symbol === row.symbol) ?? filings.get(row.symbol) ?? secondary.get(row.symbol) ?? null;
  }
  // A US filing directory or archive can invalidate an existing identity.
  // Neither supplies a new security match. Ignore collisions elsewhere.
  function filingConflict(row, selected = selections.get(row)) {
    const known = candidate(row);
    const usVenue = ["NYSE", "Nasdaq", "NYSE Arca"].some(exchange => matchesExchange(row, { exchange }));
    if (!known?.exchange && !selected?.local && !usVenue) return null;
    const foreign = foreignListings.get(row.symbol), archived = archives.get(row.symbol);
    if (foreign) {
      for (const rec of [known, selected, row]) {
        if (!rec) continue;
        if (rec.cik != null && rec.cik !== foreign.cik) return foreign.form + " directory CIK disagrees";
        if ((rec.exchange && rec.exchange !== foreign.exchange) || (rec === row && row.exchangeName && !matchesExchange(row, foreign))) {
          return foreign.form + " directory venue disagrees";
        }
        if (rec.assetClass && rec.assetClass !== "Equity") return foreign.form + " directory asset class disagrees";
        if (rec !== row && rec.name && !includedName({ displayName: foreign.name }, rec)) {
          return foreign.form + " directory issuer name disagrees";
        }
      }
      if (!compatible(row, foreign)) return foreign.form + " directory issuer, class or denomination disagrees";
    }
    if (archived) {
      for (const rec of [known, selected, row, foreign]) {
        if (rec?.cik != null && rec.cik !== archived.cik) return "Annual archive CIK disagrees";
      }
      if (foreign && archived.form !== foreign.form) return "Annual archive and directory filing forms disagree";
    }
    return null;
  }
  // An exact symbol alone cannot choose between conflicting sources. Recheck
  // prior confirmations on every lookup because public data can arrive later.
  function listing(row) {
    if (unresolvedSymbol(row)) return { conflict: true };
    const known = candidate(row), annual = filings.get(row.symbol), selected = selections.get(row);
    if (filingConflict(row, selected)) return { conflict: true };
    for (const source of [annual, secondary.get(row.symbol)]) {
      if (known && source && (source.cik !== known.cik || source.exchange !== known.exchange ||
          source.assetClass !== known.assetClass)) return { conflict: true };
    }
    if ((known && !compatible(row, known)) || (selected && !compatible(row, selected)) ||
        (selected?.frame && (selected.cik !== annual?.cik || selected.exchange !== annual.exchange))) {
      return { conflict: true };
    }
    return known ? { exchange: known.exchange ?? null, assetClass: known.assetClass } : null;
  }
  function compatible(row, record) {
    if (row.assetClass && row.assetClass !== record.assetClass) return false;
    if (row.cik != null && record.cik !== row.cik) return false;
    if (!record.secondary && !record.frame && !record.local && !includedName(row, record)) return false;
    if (record.secondary && (!row.displayName || !issuer(record.name) ||
        (issuer(record.name) !== issuer(row.displayName) && !globalThis.PortfolioIssuerLinks?.secondaryAlias?.(row, record)) ||
        row.assetCurrency !== "USD" || row.assetClass !== "Equity" || !matchesExchange(row, record))) return false;
    if ((record.frame || record.local) && row.displayName && (!issuer(record.name) || issuer(record.name) !== issuer(row.displayName))) return false;
    // Fund tickers can coincide with native token symbols. Local confirmation
    // cannot override a conflicting or unrecognised populated venue.
    if (record.assetClass === "Crypto") {
      return row.symbol === record.symbol && !row.fieldReasons?.symbol &&
        (row.exchangeName == null || ["CRYPTO", "CRYPTOCURRENCY", "CRYPTOCURRENCIES", "DIGITAL CURRENCY"].includes(row.exchangeName.toUpperCase()));
    }
    if (record.local) {
      const known = candidate(row);
      return !filingConflict(row, record) && (!row.assetCurrency || row.assetCurrency === "USD") &&
        (!known || (known.cik === record.cik && compatible(row, known))) &&
        !records.some(item => item.cik === record.cik && companyKey(item.symbol) !== companyKey(row.symbol));
    }
    return (!row.assetCurrency || row.assetCurrency === "USD") &&
      (!row.exchangeName || matchesExchange(row, record));
  }
  function matchesExchange(row, record) {
    if (!row.exchangeName || !record.exchange) return false;
    const aliases = record.exchange === "Nasdaq" ? ["NASDAQ", "XNAS", "NASDAQ STOCK MARKET"] :
      record.exchange === "NYSE" ? ["NYSE", "XNYS"] : record.exchange === "NYSE Arca" ? ["NYSE ARCA", "ARCX"] : [];
    return aliases.includes(row.exchangeName.toUpperCase());
  }
  function resolve(row) {
    if (listing(row)?.conflict) return null;
    const selected = selections.get(row);
    // Only issuer-file assertions and native-token identities are manual.
    // Never restore a listed security from a prior confirmation.
    if (selected?.local || selected?.assetClass === "Crypto") return selected;
    const record = candidate(row);
    return record && row.assetClass === record.assetClass && row.assetCurrency === "USD" &&
      !["assetClass", "assetCurrency", "exchangeName", "displayName", "cik"].some(key => row.fieldReasons?.[key]) &&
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
    const info = observation(resolve(row), row);
    const report = overviewFor(row);
    return !report ? info : { ...info, asOf: report.period, geography: report.geography,
      summary: "Issuer only · " + report.history.length + " FY in " + report.currency };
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
      const match = candidate(row), history = archive(row);
      output.summary = history ? "Issuer archive tags through " + history.period :
        match?.assetClass === "Crypto" ? "Confirm identity in Research" : match ? "Identity unavailable" : "No matched publication";
      return output;
    }
    const upcoming = rec.event && rec.event.date >= today();
    if (upcoming) output.event = rec.event.date + " · " + rec.event.label;
    if (rec.secondary) {
      const income = rec.facts.net?.end === rec.asOf;
      const value = income ? rec.facts.net.value : rec.facts.revenue.value;
      output.summary = rec.summary;
      output.metric = "Secondary " + (income ? "net income tag" : "revenue tag · scope unverified") + " USD m " + number(value, 6);
      return output;
    }
    if (rec.assetClass === "Equity") {
      const growth = comparable(rec) ? change(rec.current.revenue, rec.prior.revenue) : null;
      output.metric = Number.isFinite(growth) ? "FY revenue " + pct(growth) + " YoY" :
        Number.isFinite(rec.current.net) ? (rec.frame || rec.local ? "Net income tag USD m " : "FY net income USD m ") + number(rec.current.net) :
          (rec.frame || rec.local ? "Revenue tag · scope unverified · USD m " : "FY revenue USD m ") + number(rec.current.revenue);
      if (rec.valuation) {
        const [date, price, eps] = rec.valuation[1];
        output.metric += " · FY" + date.slice(0, 4) + " P/E " + number(ratio(price, eps)) + "×";
      }
      output.summary = rec.summary;
      output.companyKey = rec.local || rec.frame ? null : companyKey(rec.symbol);
    } else if (rec.bullion) {
      output.metric = "Gross expense ratio " + rec.fee + "%";
      output.summary = rec.summary;
    } else if (rec.assetClass === "ETF") {
      output.metric = "Expense ratio " + rec.fee + "%";
      if (!rec.weights) return { ...output, summary: rec.benchmark + " · constituent weights unavailable" };
      output.constituents = constituents(rec);
      output.constituentsDate = rec.asOf;
      output.summary = rec.benchmark + (rec.holdingsNote ? " · selected positions " : " · top ten positions ") +
        pct(Object.values(rec.weights).reduce((a, b) => a + b, 0));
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
    gross: ["GrossProfit"], net: ["NetIncomeLoss"], operating: ["OperatingIncomeLoss"], cashFlow: ["NetCashProvidedByUsedInOperatingActivities"],
    capex: ["PaymentsToAcquirePropertyPlantAndEquipment"], dividends: ["PaymentsOfDividends"],
    buybacks: ["PaymentsForRepurchaseOfCommonStock"], assets: ["Assets"], currentAssets: ["AssetsCurrent"],
    currentLiabilities: ["LiabilitiesCurrent"], liabilities: ["Liabilities"],
    cash: ["CashAndCashEquivalentsAtCarryingValue"], equity: ["StockholdersEquity"]
  };
  const instant = new Set(["assets", "currentAssets", "currentLiabilities", "liabilities", "cash", "equity"]);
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
      revenueTag: Number.isFinite(current.revenue) ? filing.find(item => item.end === period && item.key === "revenue").concept : null,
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
  function compound(values) {
    if (values.length < 2 || !values.every(v => Number.isFinite(v) && v > 0)) return null;
    const growth = 100 * ((values.at(-1) / values[0]) ** (1 / (values.length - 1)) - 1);
    return Number.isFinite(growth) ? growth : null;
  }
  function performance(root, rec, before, now) {
    const grid = element("div", null, "research-grid research-highlights");
    const periods = rec.history ?? [
      { end: rec.previous, amounts: before }, { end: rec.period, amounts: now }
    ].filter(item => item.end);
    for (const [key, label] of [["revenue", "Revenue"], ["net", "Net income"], ["cashFlow", "Operating cash flow"]]) {
      if (!Number.isFinite(now[key])) continue;
      const card = element("section");
      card.append(element("h4", label + " · USD m"));
      const values = periods.map(item => item.amounts[key]);
      const maximum = Math.max(...values.filter(Number.isFinite));
      const showBars = maximum > 0 && !values.some(value => value < 0);
      for (const [i, { end }] of periods.entries()) {
        const value = values[i];
        const pair = element("div", null, "research-pair");
        pair.append(element("span", end), element("strong", number(value, 6)));
        card.append(pair);
        if (showBars && Number.isFinite(value)) {
          const bar = element("progress");
          bar.max = maximum;
          bar.value = value;
          bar.setAttribute("aria-hidden", "true");
          card.append(bar);
        }
      }
      if (values.length > 2) card.append(note((values.length - 1) + " fiscal intervals · CAGR " + pct(compound(values))));
      grid.append(card);
    }
    root.append(grid);
  }

  function stockPerformance(root, rec) {
    if (!rec.performance) return;
    const { rows, benchmark } = rec.performance;
    const growth = rows.map(row => row[1]), index = rows.map(row => row[2]);
    const total = values => pct(change(values.at(-1), values[0]));
    const panel = element("details");
    panel.append(element("summary", (rows.length - 1) + " years · issuer total return " + total(growth) + " · " + benchmark + " " + total(index)));
    table(panel, "Issuer total return · USD 100 invested with dividends reinvested",
      ["Period", rec.name, benchmark], rows.map(([date, stock, reference]) => [date, number(stock), number(reference)]));
    if (rec.performance.basis) panel.append(note(rec.performance.basis));
    panel.append(note("Compound growth per annual interval • stock " + pct(compound(growth)) + " • " + benchmark + " " + pct(compound(index)) +
      ". Based on the published index values, including rounding. Endpoints cannot establish daily risk, drawdowns between observations or account performance."));
    globalThis.PortfolioHistory?.issuerPanel?.(panel, rec.performance);
    root.append(panel);
  }

  function averageReturns(current, prior) {
    if (!prior || !current?.filing || current.filing !== prior.filing ||
        day(prior.end) + 1 !== day(current.start)) return {};
    const duration = day(current.end) - day(current.start);
    if (!(duration >= 360 && duration <= 371)) return {};
    function percentOfAverage(key) {
      const start = prior.amounts[key], end = current.amounts[key];
      if (!(Number.isFinite(start) && start > 0 && Number.isFinite(end) && end > 0)) return null;
      const value = ratio(current.amounts.net, (start + end) / 2);
      return value !== null && Number.isFinite(value * 100) ? value * 100 : null;
    }
    return { averageROA: percentOfAverage("assets"), averageROE: percentOfAverage("equity") };
  }

  function equityDetails(root, rec) {
    const derived = comparable(rec);
    const valuesFor = data => derived ? metrics(data) : data;
    const now = valuesFor(rec.current), before = valuesFor(rec.prior);
    if (derived) performance(root, rec, before, now);
    stockPerformance(root, rec);
    if (rec.result) root.append(element("p", rec.result));
    if (rec.priorComparative) {
      const bridge = element("details");
      bridge.append(element("summary", "2023 operating profit · unresolved filing difference"),
        note("USD millions. Both the 2023 and 2024 filings show gross profit 3,630.281 less operating expenses 1,373.032 = 2,257.249. Rounding that result to one decimal gives 2,257.2."),
        note("The 2025 comparative shows 3,630.3 less 1,373.0 = 2,257.3. Subtracting separately rounded amounts reproduces the later figure. The issuer’s reason for the difference remains unverified. Neither figure has been adjusted."));
      link(bridge, "2024 10-K · comparative income statement", rec.priorComparative);
      root.append(bridge);
    }
    if (rec.guidance) root.append(note(rec.guidance));
    if (rec.event) root.append(note(rec.event.date + " · " + rec.event.label + (rec.event.date < today() ? " · Scheduled date passed. " : " · Scheduled. ") + rec.event.detail));
    const rows = [
      [rec.frame || rec.local ? "Reported revenue tag" : "Revenue", "revenue"], ["Gross profit", "gross"], ["Gross margin", "grossMargin", "%"], ["Operating profit", "operating"], ["Operating margin", "operatingMargin", "%"],
      ["Net income", "net"], ["Net margin", "netMargin", "%"], ["Diluted EPS · USD", "eps"],
      ["Operating cash flow", "cashFlow"], ["Capital spending", "capex"], ["Free cash flow proxy", "free"],
      ["Free cash flow margin", "freeMargin", "%"], ["Cash and equivalents", "cash"],
      ["Shareholders’ equity", "equity"], ["Liabilities / assets", "liabilitiesToAssets", "%"], ["Net debt", "netDebt"],
      ["Assets", "assets"], ["Total liabilities", "liabilities"],
      ["ROA · average assets", "averageROA", "%"], ["ROE · average equity", "averageROE", "%"],
      ["Net income / closing assets", "assetReturn", "%"], ["Current assets", "currentAssets"],
      ["Current liabilities", "currentLiabilities"], ["Working capital", "workingCapital"], ["Current ratio", "currentRatio", "×"],
      ["Operating cash / net income", "cashConversion", "×"], ["Net income / closing equity", "returnOnEquity", "%"],
      ["Borrowings", "debt"], ["Borrowings / equity", "debtToEquity", "×"], ["Dividend payout", "payout", "%"],
      ["Diluted shares · m", "shares"], ["Share repurchases", "buybacks"], ["Cash dividends", "dividends"], ["Free cash flow / dividends", "cover", "×"]
    ];
    const annualLabel = rec.frame ? "SEC frames · raw XBRL tags" : rec.local ? "Local 10-K · raw XBRL tags" :
      rec.issuerRelease ? "Annual results" : "Annual 10-K";
    if (rec.frame || rec.local) {
      root.append(note("Revenue tags may cover only part of company revenue. Industry, revenue scope and revision comparability are unverified. Growth, margins and cash-flow proxies are withheld."));
    }
    const periods = rec.history?.map((item, i, history) => ({ end: item.end,
      values: derived ? { ...valuesFor(item.amounts), ...averageReturns(item, history[i - 1]) } : item.amounts })) ??
      [{ end: rec.previous ?? "Prior unavailable", values: before }, { end: rec.period, values: now }];
    table(root, annualLabel + " · US GAAP inputs · USD millions unless shown",
      ["Measure", ...periods.map(period => period.end), ...(derived ? ["Latest YoY"] : [])],
      rows.filter(([, key]) => periods.some(period => Number.isFinite(period.values[key]))).map(([name, key, unit]) => {
        const display = value => Number.isFinite(value) ? number(value, unit ? 2 : 6) + (unit ?? "") : "—";
        if (!derived) return [name, ...periods.map(period => display(period.values[key]))];
        const current = periods.at(-1).values[key], prior = periods.at(-2)?.values[key];
        const delta = unit === "%" && Number.isFinite(current) && Number.isFinite(prior) ?
          number(current - prior) + " pp" : pct(change(current, prior));
        return [name, ...periods.map(period => display(period.values[key])), delta];
      }));
    if (rec.valuation) {
      const [first, last] = rec.valuation;
      table(root, "Historical valuation · two fiscal year ends", ["Last trading day", "USD close", "FY diluted EPS · USD", "P/E", "Earnings yield"],
        rec.valuation.map(([date, price, eps]) => [date, number(price, 3), number(eps),
          number(ratio(price, eps)) + "×", pct(100 * eps / price)]));
      if (rec.valuationBasis) root.append(note(rec.valuationBasis));
      root.append(note("Close changed " + pct(change(last[1], first[1])) + ", annual EPS changed " + pct(change(last[2], first[2])) +
        " and P/E changed " + pct(change(last[1] / last[2], first[1] / first[2])) +
        ". Retrospective P/E = fiscal close divided by same-year diluted GAAP earnings published later. Two observations cannot establish a typical multiple or a valuation signal."));
      if (rec.insider) root.append(element("p", rec.insider), note("One Form 4 sample, excluding other transaction codes. No inference about motive, net insider activity or later amendments."));
    }
    if (!derived) {
      if (rec.sector === "Financials") root.append(note("Financial services • sector-specific ratios require separately verified inputs."));
      return;
    }
    const formulas = element("details");
    formulas.append(element("summary", "Metric definitions and gaps"));
    root.append(formulas);
    formulas.append(note("Missing fields are omitted. Bars compare years within each measure. Change = current / positive prior − 1. Margin and return changes use percentage points (pp). Margins divide profit by revenue. Current ratio divides current assets by current liabilities. Dashes mean missing, conflicting or undefined."));
    formulas.append(note("CAGR = (last / first) raised to 1 / annual intervals, less 1. Annual intervals follow fiscal years and may differ in length. Growth requires positive comparable inputs throughout. Assets and equity are closing balances. Average ROA and ROE divide annual net income by the mean of positive opening and closing balances from one filing. Net debt is reported borrowings less cash and equivalents."));
    formulas.append(note("Working capital subtracts current liabilities from current assets. Cash conversion and dividend payout divide operating cash and dividends respectively by positive net income. Changes in diluted shares can reflect issuance, awards or buybacks. Equity ratios require positive reported closing equity."));
    formulas.append(note("Free cash flow proxy = operating cash flow less property and equipment purchases. Borrowings sum current and long-term debt plus reported commercial paper. Outflows shown as magnitudes. Diluted shares are annual weighted averages. Historical dividend coverage does not establish sustainability."));
    if (rec.history?.some(item => item.filing !== rec.filing) && !rec.frame) {
      root.append(note("Earlier annual columns use older filings. Overlapping headline totals were checked. Later revisions may exist. Earlier share counts and per-share figures are omitted across filing vintages."));
    }
    if (rec.symbol === "NVDA") root.append(note("NVIDIA’s investment outflow includes intangible purchases. Its proxy differs from a pure equipment basis."));
    if (rec.symbol === "AAPL") root.append(note("Apple’s dividend outflow includes dividend equivalents."));
    if (equities.includes(rec)) {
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
    if (rec.nameChange) root.append(note("Vanguard added Morningstar to the fund name on 29 July 2026 following the CRSP index rebranding. The investment objective was unchanged."));
    table(root, "Issuer disclosure · " + rec.asOf, ["Fund measure", "Reported or calculated"], [
      ["Holdings / stocks", number(rec.count)], ["Technology weight", pct(rec.tech)],
      ...(rec.assetsMillion ? [["ETF net assets · USD m", number(rec.assetsMillion)]] : []),
      ["1-year NAV total return · USD", pct(rec.nav)], ["1-year benchmark · USD", pct(rec.index)],
      ["Tracking difference (NAV minus index)", number(rec.nav - rec.index) + " pp"],
      ["Historical issuer P/E", rec.pe ? rec.pe + "×" : "—"]
    ]);
    if (rec.annualized) {
      const panel = element("details");
      panel.append(element("summary", "Fund returns · 5 years annualised " + pct(rec.annualized.find(([years]) => years === 5)?.[1]) + " in USD"));
      const comparison = (caption, period, rows) => table(panel, caption,
        [period, "NAV", rec.returnIndex ?? rec.benchmark, "NAV less index"],
        rows.map(([label, nav, index]) => [String(label), pct(nav), pct(index), number(nav - index) + " pp"]));
      comparison("Annualised total returns · USD · to " + rec.asOf, "Years", rec.annualized);
      if (rec.calendar) comparison("Calendar year returns · USD", "Year", rec.calendar);
      if (rec.marketAnnualized) {
        table(panel, "Market value total returns · USD · to " + rec.asOf, ["Years", "Annualised"],
          Object.entries(rec.marketAnnualized).map(([years, rate]) => [years, pct(rate)]));
        panel.append(note(rec.marketBasis));
      }
      if (rec.highlights) {
        const { end, nav, paid, returns, adjustment, url } = rec.highlights;
        table(panel, "Financial highlights · USD per share", ["Fiscal end", "Opening NAV", "Closing NAV", "Distributions", "NAV total return"],
          returns.map((value, i) => [String(Number(end.slice(0, 4)) - returns.length + i + 1) + end.slice(4),
            number(nav[i]), number(nav[i + 1]), number(paid[i], 3), pct(value)]));
        panel.append(note("Distributions are annual amounts. The issuer total return includes reinvestment. " + (adjustment ?? "")));
        link(panel, "Vanguard prospectus · financial highlights to " + end, url);
      }
      globalThis.PortfolioHistory?.fundPanel?.(panel, rec);
      panel.append(note("NAV measures the fund’s net asset value per share. Exchange-traded returns can differ. Annualised periods overlap. Differences use rounded issuer figures."));
      link(panel, "Return tables · issuer fact sheet " + rec.asOf + " · URL may roll forward", rec.url);
      root.append(panel);
    }
    if (rec.pe) root.append(note("iShares uses trailing 12-month earnings, excludes losses and extraordinary items and caps multiples at 60. No valuation percentile from one observation."));
    if (!rec.weights) {
      root.append(note("No constituent weights in this source. Funds tracking the same index can have different holdings."));
      return;
    }
    if (rec.holdingsNote) root.append(note(rec.holdingsNote));
    table(root, rec.holdingsNote ? "Selected positions · partial coverage" : "Ten largest disclosed positions · partial coverage", ["Company / class", "Fund weight"],
      Object.entries(rec.weights).map(([symbol, weight]) => [symbol, pct(weight)]));
    if (rec.weights.Alphabet || (rec.weights.GOOGL && rec.weights.GOOG)) root.append(note(rec.weights.Alphabet ? "Alphabet is disclosed as one company." :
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
        for (const item of rec.history) link(panel, "SEC filing · " + item.start + " to " + item.end, item.filing);
        link(panel, "SEC XBRL frames methodology", "https://www.sec.gov/search-filings/edgar-application-programming-interfaces");
        link(panel, "SEC ticker, CIK and exchange directory", "https://www.sec.gov/files/company_tickers_exchange.json");
        panel.append(note("SEC data received " + rec.receivedAt + ". Revenue uses RevenueFromContractWithCustomerExcludingAssessedTax only. Core flows use NetIncomeLoss, GrossProfit, OperatingIncomeLoss, NetCashProvidedByUsedInOperatingActivities and PaymentsToAcquirePropertyPlantAndEquipment. The latest two frames also request PaymentsOfDividends, PaymentsForRepurchaseOfCommonStock and Q4 Assets, Liabilities, AssetsCurrent, LiabilitiesCurrent, CashAndCashEquivalentsAtCarryingValue and StockholdersEquity. Instant facts must match the fiscal end. Each period uses one filing. Revision history and publication time unavailable."));
      } else {
        link(panel, rec.local ? "SEC accession · file reports " + rec.signed :
          rec.filed ? "SEC 10-K · filed " + rec.filed : "SEC 10-K · signed " + rec.signed, rec.filing);
      }
      if (rec.local && rec.revenueTag) panel.append(note("US GAAP revenue tag · " + rec.revenueTag + " · scope unverified"));
      if (!rec.frame) {
        for (const item of rec.history ?? []) if (item.filing !== rec.filing) link(panel, "Annual facts · " + item.start + " to " + item.end + (item.signed ? " · 10-K signed " + item.signed : ""), item.filing);
      }
      if (rec.symbol === "TSLA" && rec.cik === 1318605) link(panel,
        "Tesla Motors became Tesla · 1 Feb 2017", "https://www.sec.gov/Archives/edgar/data/1318605/000156459017000802/tsla-8k_20170201.htm");
      if (rec.performance) link(panel, "Shareholder returns · issuer filing", rec.performance.filing ?? rec.filing);
      if (rec.venueSource) link(panel, "Class A venue transfer · 2024 10-K", rec.venueSource);
      if (rec.symbolSource) link(panel, "Ticker change · FB to META · 9 June 2022", rec.symbolSource);
      if (rec.sic) {
        const stem = rec.filing.split("/").at(-2);
        const index = stem.slice(0, 10) + "-" + stem.slice(10, 12) + "-" + stem.slice(12);
        link(panel, "US incorporation · SIC " + rec.sic + " · sector grouped by activity",
          rec.filing.slice(0, rec.filing.lastIndexOf("/") + 1) + index + "-index." + (rec.cik === 1652044 ? "html" : "htm"));
      }
      if (rec.release) link(panel, "Issuer results · " + rec.asOf, rec.release);
      for (const [date, , , url] of rec.valuation ?? []) link(panel, "Issuer disclosure · close on " + date, url);
      if (rec.form4) link(panel, "SEC Form 4 · signed " + rec.signed4, rec.form4);
    }
    if (rec.assetClass === "ETF") {
      link(panel, "Issuer fund disclosure · " + rec.asOf + " · URL may roll forward", rec.url);
      if (rec.nameChange) link(panel, "Vanguard name change · 29 April 2026", rec.nameChange);
      if (rec.profile) link(panel, "Issuer product information · checked " + (rec.checked ?? checked), rec.profile);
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

  function secondaryDetails(article, rec, primary) {
    const flowNames = { revenue: "Revenue tag", net: "Net income", gross: "Gross profit",
      operating: "Operating income", cashFlow: "Operating cash flow", capex: "Capital spending",
      dividends: "Common dividends", buybacks: "Share repurchases" };
    const stockNames = { assets: "Assets", liabilities: "Liabilities", equity: "Equity",
      cash: "Cash and equivalents", currentAssets: "Current assets", currentLiabilities: "Current liabilities" };
    article.append(note("JANalytics · secondary SEC data · " + rec.name + " · CIK " + rec.cik +
      " · profile " + rec.profileDate + " · retrieved " + rec.receivedAt.slice(0, 10) +
      (secondaryRetained ? " · retained after refresh failure" : "")));
    article.append(note("These are separate observations. Filing references, publication dates, revisions and exact annual durations are unverified. No ratios or growth are calculated."));
    if (rec.facts.revenue) article.append(note("The selected revenue tag may cover only part of company revenue."));
    const label = key => flowNames[key] ?? stockNames[key];
    if (rec.scaleFlags.length) article.append(note("Scale check • withheld " + rec.scaleFlags.map(label).join(", ") +
      ". A non-zero amount under USD 10,000 alongside USD 1bn or more at the same date requires verification."));
    const conflicts = new Set();
    if (primary) {
      const periods = primary.history ?? [{ end: primary.period, amounts: primary.current }, { end: primary.previous, amounts: primary.prior }];
      for (const [key, fact] of Object.entries(rec.facts)) {
        const source = periods.find(item => item.end === fact.end)?.amounts[key];
        if (Number.isFinite(source) && Math.abs(source - fact.value) > 1) conflicts.add(key);
      }
    }
    if (conflicts.size) article.append(note("Withheld due to differences over USD 1m from the same-period primary report • " +
      [...conflicts].map(label).join(", ")));
    for (const [title, labels] of [["Annual frame", flowNames], ["Balance sheet", stockNames]]) {
      const entries = Object.entries(labels).filter(([key]) => rec.facts[key] && !conflicts.has(key));
      if (entries.length) table(article, title + " · USD millions", ["Measure", "Period end", "Amount"],
        entries.map(([key, label]) => [label, rec.facts[key].end, number(rec.facts[key].value, 6)]));
    }
    const details = element("details");
    details.append(element("summary", "Data limitations and sources"),
      note(rec.omitRevenue ? "Revenue omitted for financial or unknown industry codes. Customer revenue may exclude interest or premiums." :
        "The publisher selects a customer revenue or sales tag by priority. It may cover only part of revenue."),
      note("USD XBRL tags can differ by issuer. Income may use profit or loss, cash flow may cover continuing operations and equity may include non-controlling interests. Missing fields are omitted. Verify each figure in the issuer filing before use."));
    link(details, "JANalytics dataset and update notes", "https://github.com/JANalytics/us-stock-universe");
    link(details, "USD tag selection", "https://github.com/JANalytics/us-stock-universe/blob/main/enrich_fundamentals.py");
    link(details, "EDGAR issuer filings", "https://www.sec.gov/edgar/browse/?CIK=" + rec.cik);
    article.append(details);
  }

  function publication(article, rec, info) {
    if (rec.secondary) return secondaryDetails(article, rec);
    if (rec.assetClass === "Equity") equityDetails(article, rec);
    if (rec.assetClass === "ETF") fundDetails(article, rec);
    if (rec.assetClass === "Crypto") tokenDetails(article, rec);
    if (!info.event) article.append(note("No verified upcoming event date in this record."));
    if (rec.frame || rec.local) {
      article.append(note("No issuer-specific thesis or catalyst verified. Check the source filing for recurring earnings, one-off effects and risks before comparing years."));
    } else thesis(article, rec);
    sources(article, rec);
  }

  // Reviewed pairs in USD millions, keyed by both filing accessions. A change
  // in either amount or vintage must be investigated afresh. Archive tags
  // and the issuer series always stay distinct, even where they agree.
  const reviews = [
    ["AMD", 2488, "2025-12-27", "000000248826000018", "0000002488-26-000018", {
      cashFlow: [6493, 7709, "continuing"]
    }],
    ["ANET", 1596532, "2023-12-31", "000159653226000013", "0001596532-24-000043", {
      revenue: [5860.2, 5860.168, "precision"],
      operating: [2257.3, 2257.249, "vintage"],
      net: [2087.3, 2087.321, "precision"],
      cashFlow: [2034, 2034.014, "precision"]
    }],
    ["ANET", 1596532, "2024-12-31", "000159653226000013", "0001596532-25-000028", {
      revenue: [7003.1, 7003.146, "precision"],
      operating: [2944.6, 2944.616, "precision"],
      net: [2852.1, 2852.054, "precision"],
      assets: [14043.9, 14043.921, "precision"],
      liabilities: [4049.1, 4049.114, "precision"],
      cashFlow: [3708.2, 3708.235, "precision"]
    }],
    ["LLY", 59478, "2021-12-31", "000005947824000065", "0000059478-22-000068", {
      cashFlow: [7365.9, 7260.7, "reclassification"]
    }],
    ["LLY", 59478, "2022-12-31", "000005947824000065", "0000059478-23-000082", {
      cashFlow: [7585.7, 7084.4, "reclassification"]
    }],
    ["LLY", 59478, "2023-12-31", "000005947826000013", "0000059478-24-000065", {
      revenue: [34124, 34124.1, "precision"],
      net: [5240, 5240.4, "precision"],
      cashFlow: [4240, 4240.1, "precision"]
    }],
    ["LLY", 59478, "2024-12-31", "000005947826000013", "0000059478-25-000067", {
      revenue: [45043, 45042.7, "precision"],
      cashFlow: [8818, 8817.9, "precision"]
    }],
    ["TSLA", 1318605, "2023-12-31", "000162828026003952", "0001628280-24-002390", {
      net: [14974, 14997, "attribution"]
    }],
    ["TSLA", 1318605, "2024-12-31", "000162828026003952", "0001628280-25-003063", {
      net: [7153, 7091, "attribution"]
    }],
    ["TSLA", 1318605, "2025-12-31", "000162828026003952", "0001628280-26-003952", {
      net: [3855, 3794, "attribution"]
    }],
    ["PLTR", 1321655, "2022-12-31", "000132165524000022", "0001321655-23-000011", {
      net: [-371.094, -373.705, "attribution"]
    }],
    ["PLTR", 1321655, "2023-12-31", "000132165526000011", "0001321655-24-000022", {
      net: [217.375, 209.825, "attribution"]
    }],
    ["PLTR", 1321655, "2024-12-31", "000132165526000011", "0001321655-25-000022", {
      net: [467.918, 462.19, "attribution"]
    }],
    ["PLTR", 1321655, "2025-12-31", "000132165526000011", "0001321655-26-000011", {
      net: [1634.644, 1625.033, "attribution"]
    }],
    ["COST", 909832, "2022-08-28", "000090983224000049", "0000909832-22-000021", {
      net: [5915, 5844, "attribution"]
    }],
    ["WMT", 104169, "2022-01-31", "000010416924000056", "0000104169-22-000012", {
      revenue: [572754, 567762, "sales"],
      net: [13940, 13673, "attribution"]
    }],
    ["WMT", 104169, "2023-01-31", "000010416924000056", "0000104169-23-000020", {
      revenue: [611289, 605881, "sales"],
      net: [11292, 11680, "attribution"]
    }],
    ["WMT", 104169, "2024-01-31", "000010416926000055", "0000104169-24-000056", {
      revenue: [648125, 642637, "sales"],
      net: [16270, 15511, "attribution"]
    }],
    ["WMT", 104169, "2025-01-31", "000010416926000055", "0000104169-25-000021", {
      revenue: [680985, 674538, "sales"],
      net: [20157, 19436, "attribution"]
    }],
    ["WMT", 104169, "2026-01-31", "000010416926000055", "0000104169-26-000055", {
      revenue: [713163, 706413, "sales"],
      net: [22270, 21893, "attribution"]
    }]
  ];
  const reasons = {
    sales: ["Sales basis", "The archive uses net sales. Walmart adds membership and other income to total revenue."],
    attribution: ["Ownership", "The report includes non-controlling interests. The archive uses the amount attributable to the parent or common shareholders."],
    continuing: ["Operations", "AMD’s continuing operations exclude USD 1,216m of operating cash from discontinued operations included in the archive."],
    reclassification: ["Reclassified", "Lilly’s 2023 filing moved development milestones into investing cash flows. Operating cash rose USD 105.2m for 2021 and USD 501.3m for 2022."],
    precision: ["Precision", "The earlier figure agrees when rounded to the later report’s precision."],
    vintage: ["Unresolved", "Arista’s later comparative differs by USD 0.051m. Subtracting rounded expenses from rounded gross profit reproduces it. The cause is unverified."],
    unknown: ["Review", "The cause is unverified. Check scope, dates, units and revisions."],
    scale: ["Check scale", "These values differ by at least 1,000 times. Check the source units before use. No multiplier applied."]
  };

  function sameIssuer(rec, primary) {
    return rec?.form === "10-K" && rec.taxonomy === "us-gaap" && rec.currency === "USD" && !rec.issuerOnly &&
      primary?.assetClass === "Equity" && primary.symbol === rec.symbol && Number.isSafeInteger(rec.cik) &&
      rec.cik > 0 && primary.cik === rec.cik;
  }
  function exactAnnualPairs(rec, primary) {
    if (!sameIssuer(rec, primary) || rec.retained || !primary.thesis || !comparable(primary) || primary.secondary ||
        !primary.history || primary.history.length < 5 || rec.history.length < 5) return false;
    const recent = rec.history.slice(-5);
    return primary.history.slice(-5).every(({ start, end, amounts }, i) => {
      const item = recent[i], duration = day(end) - day(start);
      return item.start === start && item.end === end && duration >= 360 && duration <= 371 &&
        (!i || day(start) === day(recent[i - 1].end) + 1) &&
        ["revenue", "net"].every(key => Number.isFinite(amounts[key]) && amounts[key] === item.amounts[key]);
    });
  }
  function archiveDifferences(rec, primary) {
    if (!sameIssuer(rec, primary)) return [];
    const differences = [];
    for (const item of rec.history) {
      const { start, end, amounts, accession, filing } = item;
      const report = primary.history?.find(row => row.end === end);
      const review = report && !primary.frame && !primary.local && !primary.secondary && report.start === start &&
        item.form === "10-K" && archivePin === "52ffbbfad9272e6c35fd0e93053b8854033a2384" &&
        reviews.find(([symbol, cik, date, source, tag]) => rec.symbol === symbol && rec.cik === cik && date === end &&
          accession === tag && report.filing?.includes("/" + cik + "/" + source + "/"));
      for (const [key, value] of Object.entries(amounts)) {
        const fact = primary.secondary ? primary.facts[key] : null;
        const reference = fact?.end === end ? fact.value : report?.amounts[key];
        if (!Number.isFinite(reference) || !Number.isFinite(value) || reference === value) continue;
        const pair = review?.[5]?.[key];
        const tag = rec.symbol === "LLY" ? "Revenues" : "RevenueFromContractWithCustomerExcludingAssessedTax";
        const scale = Math.min(Math.abs(value), Math.abs(reference));
        let reason = "unknown";
        if (pair && pair[0] === reference && pair[1] === value && (key !== "revenue" || item.revenueTag === tag)) reason = pair[2];
        else if (primary.secondary && scale > 0 && Math.max(Math.abs(value), Math.abs(reference)) >= 1000 * scale) reason = "scale";
        differences.push({ end, key, reference, value, reason, filing, report: report?.filing });
      }
    }
    return differences;
  }

  function reconciliation(detail, rec, primary, names) {
    if (exactAnnualPairs(rec, primary)) {
      detail.append(note("Exact five-year cross-check · revenue and net income match for the same five fiscal periods. This checks two amounts only. Both sources draw on filings and business scope may change."));
    }
    const differences = archiveDifferences(rec, primary);
    if (!differences.length) return;
    const panel = element("details");
    panel.append(element("summary", "Review " + differences.length + (differences.length === 1 ? " difference" : " differences") + " · USD millions"));
    const label = primary.secondary ? "JANalytics" : primary.frame ? "SEC frame" : "Issuer";
    table(panel, "Same period end · separate observations", ["Period and measure", label, "Archive", "Reason"],
      differences.map(({ end, key, reference, value, reason }) =>
        [end + " · " + names[key], number(reference, 6), number(value, 6), reasons[reason][0]]));
    for (const reason of new Set(differences.map(row => row.reason))) panel.append(note(reasons[reason][1]));
    const documents = element("details");
    documents.append(element("summary", "Compare source documents"));
    const seen = new Set();
    for (const { end, report, filing } of differences) {
      if (report && !seen.has(report)) {
        link(documents, label + " · includes " + end, report);
        seen.add(report);
      }
      if (!seen.has(filing)) link(documents, "Archive filing · " + end, filing);
      seen.add(filing);
    }
    if (primary.secondary) link(documents, "JANalytics · individual accessions unavailable", "https://github.com/JANalytics/us-stock-universe");
    panel.append(documents);
    detail.append(panel);
  }

  function archiveDetails(root, rec, primary) {
    const { name, symbol, currency, taxonomy } = rec;
    const history = [...rec.history].reverse();
    const basis = taxonomy === "us-gaap" ? "US GAAP" : "IFRS";
    const detail = element("details");
    detail.append(element("summary", symbol + " · " + history.length + " FY · " + basis + " · " + currency + " · annual archive"));
    detail.append(note(name + " · CIK " + rec.cik + " · secondary SEC XBRL tags · ZanderL1337 · edition 20 Dec 2026 · read " +
      rec.receivedAt.slice(0, 10) + (rec.retained ? " · retained after a failed refresh" : "")));
    if (rec.issuerOnly) {
      detail.append(note("Issuer only. Archive and listing symbols can differ. No security equivalence, ADR ratio, per-share value or price link is implied."));
      if (rec.issuerUrl) link(detail, "Issuer and listing evidence", rec.issuerUrl);
    }
    if (day(today()) - day(rec.period) > 365) detail.append(note("Latest annual period ended more than one year ago."));
    detail.append(note("Each column uses one filing. Income scope, selected revenue tags and later revisions can differ. Growth, ratios and valuation are withheld. A dash means no eligible tag."));
    const names = { revenue: "Revenue tag", gross: "Gross profit", operating: "Operating profit",
      net: taxonomy === "us-gaap" ? "Net income tag" : "Profit or loss", cashFlow: "Operating cash flow",
      assets: "Assets", liabilities: "Liabilities" };
    reconciliation(detail, rec, primary, names);
    if (history.length > 4) detail.append(note("Newest first. On wide tables, scroll across or focus the table and use the arrow keys."));
    table(detail, basis + " · " + currency + " millions · reported tags",
      ["Measure", ...history.map(r => r.end)], Object.entries(names)
        .filter(([key]) => history.some(r => Number.isFinite(r.amounts[key])))
        .map(([key, label]) => [label, ...history.map(r => number(r.amounts[key], 6))]));
    const citations = element("details");
    citations.append(element("summary", "Filing dates, concepts and accessions"));
    link(citations, "Archive source · pinned release", "https://huggingface.co/datasets/ZanderL1337/financial-fundamentals/tree/" + archivePin);
    citations.append(note(taxonomy === "us-gaap" ?
      "NetIncomeLoss, GrossProfit, OperatingIncomeLoss, NetCashProvidedByUsedInOperatingActivities, Assets and Liabilities." :
      "ProfitLoss, GrossProfit, ProfitLossFromOperatingActivities, CashFlowsFromUsedInOperatingActivities, Assets and Liabilities."));
    for (const item of history) link(citations, item.form + " · " + item.start + " to " + item.end + " · filed " + item.filed +
      (item.fetched ? " · source retrieved " + item.fetched : "") + (item.revenueTag ? " · " + item.revenueTag : ""), item.filing);
    detail.append(citations);
    root.append(detail);
    return detail;
  }

  function archiveLibrary(root, refresh) {
    const panel = element("details", null, "research-brief research-library-archive");
    panel.append(element("summary", "Browse annual archive · US GAAP and IFRS"));
    const results = element("div");
    const populate = () => {
      if (!archives.size) return;
      results.replaceChildren();
      const search = element("input"), label = element("label", "Find a public issuer by symbol or name");
      search.type = "search";
      label.append(search);
      const output = element("div"), matches = element("select");
      const options = element("label", "Choose a filing history");
      options.append(matches);
      const count = note("");
      count.setAttribute("role", "status");
      const all = [...archives.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
      let items;
      function filter() {
        const term = search.value.trim().toUpperCase();
        const found = all.filter(r => (r.symbol + " " + r.name).toUpperCase().includes(term));
        items = found.sort((a, b) => Number(b.symbol === term) - Number(a.symbol === term)).slice(0, 50);
        count.textContent = items.length + " of " + found.length + " shown · narrow the search for more. Independent of holdings.";
        output.replaceChildren();
        matches.replaceChildren(element("option", "Choose a public issuer"));
        for (const item of items) matches.append(element("option", item.symbol + " · " + item.name + " · " + item.history.length + " FY"));
      }
      search.addEventListener("input", filter);
      matches.addEventListener("change", () => {
        output.replaceChildren();
        const item = items[matches.selectedIndex - 1];
        if (item) {
          const primary = records.find(rec => rec.symbol === item.symbol && rec.cik === item.cik &&
            issuer(item.name) === issuer(rec.name.replace(/ · Class [A-Z]$/, "")));
          archiveDetails(output, { ...item, retained: archiveRetained }, primary).open = true;
        }
      });
      results.append(label, count, options, output);
      filter();
    };
    archiveControl(panel, refresh ?? populate);
    panel.append(results);
    populate();
    root.append(panel);
  }

  function issuerOverview(article, report) {
    const { symbol, name, currency, scope, labels, period, published, standard } = report;
    const history = [...report.history].reverse();
    article.append(element("h4", name + " · " + history.length + " fiscal years"),
      note("Issuer only · " + standard + " · " + currency + " millions. No security, ADR or price match."),
      element("p", scope, "research-summary"));
    if (day(today()) - day(period) > 365) article.append(note("The latest period ended more than one year ago."));
    const names = { revenue: "Revenue", gross: "Gross profit", operating: "Operating profit", net: "Net profit",
      cashFlow: "Operating cash flow", assets: "Assets", liabilities: "Liabilities", ...labels };
    table(article, "Reported figures · " + currency + " millions", ["Measure", ...history.map(item => item.end)],
      Object.keys(history[0].amounts).map(key => [names[key], ...history.map(item => number(item.amounts[key]))]));
    const details = element("details");
    details.append(element("summary", "Source, fiscal periods and limits"),
      note("Selected figures from one retrospective publication. Scope, accounting changes and later restatements can affect comparability. Ratios and growth are withheld."),
      note("Checked 2026-12-21 · " + (published ? "published " + published : "publication date unverified") +
        " · filing dates unverified · no automatic updates."),
      note(history.map(r => r.start + " to " + r.end).join(" · ")));
    link(details, name + " · financial overview", report.source);
    link(details, "Public instrument label", "https://www.etoro.com/markets/" + symbol.toLowerCase());
    article.append(details);
  }

  function library(root, refresh) {
    const panel = element("details", null, "research-brief research-library");
    const reports = globalThis.PortfolioIssuerLinks?.reports ?? [];
    panel.append(element("summary", "Browse public research · " + (records.length + reports.length) + " publications"));
    panel.append(note("Independent reference library. Browsing does not link research to a holding or change the portfolio."));
    const label = element("label", "Public instrument ");
    const select = element("select");
    select.append(element("option", "Choose an instrument"));
    for (const record of records) select.append(element("option", record.symbol + " · " + record.name));
    for (const item of reports) select.append(element("option", item.symbol + " · " + item.name + " · issuer overview"));
    label.append(select);
    const content = element("article");
    select.addEventListener("change", () => {
      content.replaceChildren();
      const rec = records[select.selectedIndex - 1];
      const report = reports[select.selectedIndex - records.length - 1];
      if (report) return issuerOverview(content, report);
      if (!rec) return;
      const info = observation(rec);
      content.append(element("h3", rec.name + " · " + rec.symbol),
        note((rec.exchange ?? "Native network token") + " · " + rec.assetClass + " · historical evidence " + rec.asOf + " · checked " + (rec.checked ?? checked) + " · no automatic updates"),
        element("p", info.summary, "research-summary"));
      publication(content, rec, info);
    });
    panel.append(label, content);
    root.append(panel);
    archiveLibrary(root, refresh);
  }

  function supplementalConflict(row, primary, frame) {
    if (!compatible(row, frame) || !matchesExchange(row, frame) ||
        !includedName({ displayName: frame.name }, primary)) return true;
    const periods = primary.history ?? [
      { end: primary.period, amounts: primary.current }, { end: primary.previous, amounts: primary.prior }
    ];
    // Keep the primary report intact. A different amount could represent
    // a revision or a different tag. Do not silently combine vintages.
    return frame.history.some(({ end, amounts }) => {
      const known = periods.find(item => item.end === end)?.amounts;
      return known && Object.entries(amounts).some(([key, value]) =>
        Number.isFinite(known[key]) && known[key] !== value);
    });
  }

  function conflictReason(row) {
    if (!listing(row)?.conflict) return null;
    if (unresolvedSymbol(row)) return "Symbol unavailable or ambiguous";
    const conflict = filingConflict(row);
    if (conflict) return conflict;
    const rec = candidate(row);
    if (!rec) return "Previously confirmed identity needs review";
    if (row.assetClass !== rec.assetClass) return "Asset class differs or is missing";
    if (row.cik != null && row.cik !== rec.cik) return "Issuer identifiers differ";
    if (rec.assetClass !== "Crypto") {
      if (row.assetCurrency !== "USD") return "USD listing denomination differs or is missing";
      if (!matchesExchange(row, rec)) return "Listing venue differs or is missing";
    }
    if (!compatible(row, rec)) return "Issuer name, share class or security type disagrees";
    return "Public sources or a prior confirmation disagree";
  }
  function render(root, ctx) {
    const { row } = ctx;
    const rec = resolve(row), info = describe(row), match = candidate(row);
    const article = element("article", null, "research-brief");
    root.append(article);
    const heading = element("div", null, "pi-strip");
    heading.append(element("h3", unresolvedSymbol(row) ? row.displayName || "Unresolved holding" : row.symbol + " · " + row.displayName));
    if (row.assetClass === "Equity" && row.assetCurrency === "USD" &&
        ["NYSE", "Nasdaq"].some(exchange => matchesExchange(row, { exchange }))) {
      refreshControl(heading, ctx.refresh);
    }
    article.append(heading);
    article.append(note("eToro " + (row.assetClass ?? "class unavailable") + " · " + (row.exchangeName ?? "venue unavailable") + " · " + (row.assetCurrency ?? "denomination unavailable") + ". External research is separate from account values."));
    const history = archive(row);
    if (history) archiveDetails(article, history, rec).open = !rec;
    const report = overviewFor(row);
    if (report) {
      issuerOverview(article, report);
    } else if (!rec && history) {
      article.append(note("Partial issuer history through " + history.period +
        ". Business research, comparable statements and valuation need separate evidence."));
    } else if (!rec) {
      const reason = conflictReason(row);
      article.append(element("p", reason ? info.summary + " · " + reason : info.summary));
      if (unresolvedSymbol(row)) {
        article.append(note("A verified symbol is required to link research. You can still browse the independent library."));
      } else if (match?.assetClass === "Crypto" && !listing(row)?.conflict && compatible(row, match)) {
        article.append(note("A symbol alone cannot verify this match. Confirm the underlying identity independently for this snapshot. This does not verify account settlement or ownership."));
        const identity = match.name + " · native token";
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
      const label = rec.secondary ? "JANalytics · partial research" : rec.local ? "User file · authenticity unverified" : rec.frame ?
        "SEC · annual period end " + rec.period + " · retrieved " + rec.receivedAt.slice(0, 10) + " · filing date unverified" :
        "Included publication · evidence " + info.asOf + " · checked " + (rec.checked ?? checked);
      article.append(note(label + " · " + (selections.has(row) ? "user-confirmed identity" : "matched symbol, class, venue and USD")));
      if (rec.frame && retained) article.append(note("Earlier SEC data retained after refresh failure. Check the retrieval date."));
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
      const market = secondary.get(row.symbol);
      if (rec && !rec.secondary && !rec.local && market?.cik === rec.cik && compatible(row, market)) {
        const extra = element("details");
        extra.append(element("summary", "Separate JANalytics facts · check individual periods"),
          note("Source vintages and revenue definitions may differ from the issuer report above. These figures do not replace it."));
        secondaryDetails(extra, market, rec);
        article.append(extra);
      }
      const supplemental = filings.get(row.symbol);
      if (rec && !rec.frame && !rec.local && supplemental?.cik === rec.cik && supplementalConflict(row, rec, supplemental)) {
        article.append(note("Additional SEC frames withheld. Issuer, share class or same-period amounts could not be reconciled with the included report."));
      } else if (rec && !rec.frame && !rec.local && supplemental?.cik === rec.cik) {
        const extra = element("details");
        extra.append(element("summary", "Separate SEC annual facts · year to " + supplemental.period),
          note("SEC XBRL frames, fetched " + supplemental.receivedAt.slice(0, 10) + ". Filing dates unverified. Periods and revisions can differ from included issuer results."));
        publication(extra, supplemental, observation(supplemental));
        article.append(extra);
      }
    }
    if (!rec || rec.local || rec.assetClass === "Equity") addLocal(article, ctx);
    if (selections.has(row)) article.append(note("Local matches clear on snapshot or profile change."));
    library(root, ctx.refresh);
  }

  globalThis.PortfolioResearch = Object.freeze({
    describe, listing, render, library, issuerOverview, metrics, compound, companyFacts, refreshControl, coverage,
    resolve, comparable, sources, archive, archiveControl, conflictReason, exactAnnualPairs, archiveDifferences, averageReturns,
    status: () => ({ loading: Boolean(request), message: refreshMessage, retained: retained || secondaryRetained }),
    reset() {
      selections = new WeakMap();
      archiveRequest?.abort();
      archiveRequest = archiveUpdate = null;
      activeControl = null;
      request?.abort();
      request = null;
      // The accepted market-wide dataset has no holding or account references.
    }
  });
})();
