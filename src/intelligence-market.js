// Deliberate, fixed reads only. Browser selections never enter a request.
(() => {
  "use strict";
  const quant = globalThis.PortfolioQuant;
  const symbols = ["AAPL", "MSFT", "TSLA", "VTI", "AMZN", "MCD"];
  const source = "/api/research/market-history";
  const validTime = t => typeof t === "string" && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
  const bounded = n => Number.isFinite(n) && n > 0 && n < 1e9;
  function requireValid(test) { if (!test) throw new Error("Invalid sample"); }
  const companies = {
    AAPL: [320193, "Apple"], MSFT: [789019, "Microsoft"], TSLA: [1318605, "Tesla"],
    AMZN: [1018724, "Amazon.com"], MCD: [63908, "McDonald's"]
  };
  const name = s => typeof s === "string" ? s.toUpperCase().replace(/[’']/g, "").replace(/[^A-Z0-9]+/g, " ").trim()
    .replace(/ (CORPORATION|CORP|INCORPORATED|INC)$/, "") : "";
  const validDate = d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0,10) === d;
  function identified(s) {
    const id = s.identity;
    if (!id || id.Code !== s.symbol || id.CurrencyCode !== "USD" || !validDate(id.UpdatedAt) ||
        id.UpdatedAt < "2026-12-18" || id.UpdatedAt > s.receivedAt.slice(0,10)) return false;
    if (s.symbol === "VTI") return id.Type === "ETF" && id.Exchange === "NYSE ARCA" &&
      (!Object.hasOwn(id, "IsDelisted") || id.IsDelisted === false) &&
      ["Vanguard Total Stock Market Index Fund ETF Shares", "Vanguard Morningstar Total Stock Market ETF",
        "Vanguard Morningstar Total Stock Market Index Fund ETF Shares"].includes(id.Name);
    const stock = companies[s.symbol];
    return !!stock && id.CIK === String(stock[0]).padStart(10, "0") && name(id.Name) === name(stock[1]) &&
      id.Type === "Common Stock" && id.PrimaryTicker === s.symbol + ".US" && id.IsDelisted === false &&
      id.Exchange === (s.symbol === "MCD" ? "NYSE" : "NASDAQ") && validDate(id.IPODate) && id.IPODate >= "1900-01-01" && id.IPODate <= "2015-12-31";
  }
  async function validate(payload, now = Date.now()) {
    const data = payload?.data;
    requireValid(payload?.ok === true && ["ready", "empty", "partial", "unavailable"].includes(data?.status) &&
      [data.bytes, data.calls].every(n => Number.isSafeInteger(n) && n >= 0) &&
      (data.retryAt === null || validTime(data.retryAt)) && Array.isArray(data.issues) &&
      data.issues.length <= 24 && data.issues.every(i => symbols.includes(i.symbol) &&
        typeof i.reason === "string" && /^[a-zA-Z .-]{1,80}$/.test(i.reason)) &&
      Array.isArray(data.series) && data.series.length <= symbols.length);
    const seen = new Set();
    for (const s of data.series) {
      requireValid(symbols.includes(s.symbol) && !seen.has(s.symbol) && s.currency === "USD" &&
        validTime(s.receivedAt) && s.receivedAt >= "2026-12-19T00:00:00.000Z" && Date.parse(s.receivedAt) <= now + 60000 &&
        identified(s) && typeof s.revision === "boolean" && Array.isArray(s.rows) && s.rows.length === 2758 &&
        s.rows.every(r => typeof r.date === "string" && /^\d{4}-\d\d-\d\d$/.test(r.date) &&
          bounded(r.close) && bounded(r.adjusted) && bounded(r.splitClose)));
      seen.add(s.symbol);
      // SHA-256 of sessions.join(",") in src/market-calendar.mjs.
      const dates = s.rows.map(r => r.date);
      const bytes = new TextEncoder().encode(dates.join(","));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      requireValid(Array.from(hash, b => b.toString(16).padStart(2, "0")).join("") ===
        "8c966731be41e4ef92f59badba2d90f1a8f5f89fe42af88e7442840a9201b573");
      for (const [events, field] of [[s.splits, "ratio"], [s.dividends, "amount"]]) {
        requireValid(Array.isArray(events) && events.length <= 250 &&
          events.every((e, i) => dates.includes(e.date) && (!i || e.date > events[i-1].date) && bounded(e[field])));
      }
      const splits = new Map(s.splits.map(e => [e.date, e.ratio]));
      const cash = new Map(s.dividends.map(e => [e.date, e.amount]));
      const expected = { AAPL: [["2020-08-31", 4]], TSLA: [["2020-08-31", 5], ["2022-08-25", 3]], AMZN: [["2022-06-06", 20]] };
      requireValid(JSON.stringify([...splits]) === JSON.stringify(expected[s.symbol] ?? []) &&
        s.dividends.every(d => d.currency === "USD") && !cash.has(dates[0]) && cash.size === (["AMZN", "TSLA"].includes(s.symbol) ? 0 : s.symbol === "VTI" ? 43 : 44) &&
        (s.symbol !== "VTI" || Math.round(cash.get("2025-12-22") * 100) === 95) &&
        (s.symbol !== "MSFT" || cash.get("2025-11-20") === .91) &&
        (s.symbol !== "MCD" || cash.get("2025-12-01") === 1.86) &&
        (s.symbol !== "AAPL" || cash.get("2025-11-10") === 0.26));
      let factor = 1;
      for (let i = dates.length - 1; i >= 0; i--) {
        const r = s.rows[i], prior = s.rows[i-1];
        requireValid(r.splitClose === r.close / factor && !(splits.has(r.date) && cash.has(r.date)));
        const split = splits.get(r.date) ?? 1;
        factor *= split;
        if (!i) continue;
        const base = prior.close - (cash.get(r.date) ?? 0);
        const adjusted = r.adjusted / prior.adjusted;
        requireValid(base > 0 && Math.abs(adjusted - 1) <= .30 && Math.abs(adjusted - r.close * split / base) <= .0001);
      }
    }
    requireValid((data.status === "ready" ? seen.size === symbols.length : data.status === "partial" ? seen.size > 0 : !seen.size));
    return data;
  }

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const note = text => el("p", text, "pi-note");
  const format = (value, dp = 2) => Number.isFinite(value) ? value.toLocaleString("en-AU", { maximumFractionDigits: dp }) : "—";
  const pct = n => Number.isFinite(n) ? format(n * 100) + "%" : "—";
  function button(text, run) {
    const control = el("button", text, "pi-button");
    control.type = "button";
    control.addEventListener("click", run);
    return control;
  }
  function disclosure(root, title) {
    const detail = el("details");
    detail.append(el("summary", title));
    root.append(detail);
    return detail;
  }
  function table(root, title, headers, rows) {
    const box = el("div", null, "pi-scroll market-table");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", title);
    box.tabIndex = 0;
    const t = el("table");
    t.setAttribute("aria-label", title);
    const h = t.createTHead().insertRow(), body = t.createTBody();
    h.append(...headers.map(key => el("th", key)));
    for (const row of rows) {
      const tr = body.insertRow();
      row.forEach((value, i) => {
        const cell = tr.insertCell();
        cell.dataset.label = headers[i];
        cell.append(value);
      });
    }
    box.append(t);
    root.append(box);
  }

  let data, pending, notice = "", update, choices = {}, changed;
  function notify() {
    update?.();
    changed?.();
  }
  function reset() {
    pending?.abort();
    data = pending = null;
    notice = "";
    choices = {};
    notify();
  }
  async function load(action) {
    if (pending) return;
    const request = new AbortController();
    pending = request;
    const timer = setTimeout(() => request.abort(), 170000);
    notice = action ? "Downloading and checking sessions, splits and distributions…" : "Validating local editions…";
    notify();
    try {
      const response = await fetch(source + action, {
        method: action ? "POST" : "GET", headers: { "X-Market-Request": "1" }, signal: request.signal,
        credentials: "omit", cache: "no-store", redirect: "error"
      });
      if (!response.ok) throw new Error("Unavailable", { cause: response.status });
      const result = await validate(await response.json());
      if (pending !== request) return;
      // The server decides which editions remain usable. A rejected or
      // quarantined edition must not return through a browser fallback.
      data = result;
      notice = action ? "Download check" : "Local check";
    } catch (error) {
      if (pending !== request) return;
      data = null;
      notice = error.cause === 429 ? "Rate limited. Retry later." : "Market data offline, unavailable or invalid.";
    } finally {
      clearTimeout(timer);
      if (pending === request) { pending = null; notify(); }
    }
  }

  // Current publication and historical vendor metadata must agree. Recheck
  // after any directory or filing update. VTI remains an unlinked ETF proxy.
  function linked(row, series = data?.series) {
    if (pending || data?.issues.some(i => i.symbol === row?.symbol)) return null;
    if (!row || !series || row.assetClass !== "Equity" || row.assetCurrency !== "USD" || !row.displayName ||
        row.fieldReasons?.symbol) return null;
    const s = series.find(item => item.symbol === row.symbol);
    if (!s || s.symbol === "VTI" || !identified(s)) return null;
    const rec = globalThis.PortfolioResearch.resolve(row);
    if (!rec || rec.local || rec.symbol !== s.symbol || rec.cik !== Number(s.identity.CIK) ||
        rec.assetClass !== "Equity" || rec.exchange?.toUpperCase() !== s.identity.Exchange ||
        globalThis.PortfolioResearch.coverage(row).retained) return null;
    const names = [name(s.identity.Name)];
    if (s.symbol === "AMZN") names.push("AMAZON");
    if (s.symbol === "TSLA") names.push("TESLA MOTORS");
    return [row.displayName, rec.name].every(label => names.includes(name(label))) ? s : null;
  }
  function describe(row) {
    const series = linked(row);
    if (!series) return null;
    const prices = quant.reinvest(series).map(r => r.gross);
    const dates = series.rows.map(r => r.date);
    const stats = globalThis.PortfolioHistory.analyse({ prices, dates });
    return { provider: "EODHD", asOf: stats.asOf, volatility: stats.volatility, momentum: stats.momentum,
      drawdown: stats.drawdown, count: stats.count, gaps: 0 };
  }
  function rowsFor(view) {
    return view.instruments.map(row => ({ row, value: globalThis.PortfolioSimulator.marketValue(view, row), series: linked(row) }));
  }
  function overlap(view) {
    if (!view?.instruments || !data?.series.length) return "";
    const { count, share } = globalThis.PortfolioIntelligence.coverageStats(rowsFor(view), r => r.series);
    return count + " historical stock matches · " +
      (Number.isFinite(share) ? format(share) + "% of covered long value" : "value share unknown") +
      ". Automatic research matches only. No current prices. VTI stays unlinked.";
  }
  function risk(root, ctx, componentRisk) {
    const panel = el("section", null, "pi-market");
    root.append(panel);
    const { view, money } = ctx;
    let status;
    const render = () => {
      const opened = new Set([...panel.querySelectorAll("details[open] > summary")].map(s => s.textContent));
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      const key = node => node.getAttribute("aria-label") ?? node.textContent;
      const openedMain = panel.querySelector("details")?.open;
      panel.replaceChildren();
      panel.hidden = true;
      const fallback = () => { if (focused) root.querySelector("summary")?.focus({ preventScroll: true }); };
      if (!data?.series.length || !["current", "partial", "expired"].includes(status)) return fallback();
      const rows = rowsFor(view), matched = rows.filter(r => r.series && r.value > 0);
      const instruments = new Map();
      for (const { series, value } of matched) {
        const prior = instruments.get(series.symbol);
        if (prior) prior.value += value;
        else instruments.set(series.symbol, { symbol: series.symbol, value, series });
      }
      if (!instruments.size) return fallback();
      panel.hidden = false;
      const total = rows.reduce((sum, r) => sum + (r.value ?? 0), 0);
      const covered = matched.reduce((sum, r) => sum + r.value, 0);
      const detail = disclosure(panel, "Historical stock risk · " + pct(covered / total) + " of covered value");
      detail.open = Boolean(openedMain);
      detail.append(note("EODHD historical examples · " + data.status + " · " + notice + ". " + matched.length +
        " automatically linked rows, " + (rows.length - matched.length) + " excluded · " + money(covered) + " of " + money(total) +
        " covered long value. Snapshot " + status + " · " + view.cache.cachedAt + "."),
        note("2015-12-31 to 2026-12-18 · 2,757 US daily simple returns. Gross hypothetical distributions reinvested at ex-date close. Fixed snapshot weights every day, no rescaling or costs. Current survivors only. This component excludes unlinked returns and covariance."));
      const dates = matched[0].series.rows.map(r => r.date);
      const rates = dates.map(d => globalThis.PortfolioHistory.rateAt(d, "USD"));
      for (const unit of ["USD","AUD"]) {
        if (unit === "AUD") {
          detail.append(note(globalThis.PortfolioHistory.fxStatus()));
          if (rates.some(q => !q)) {
            detail.append(note("AUD risk needs dated ECB rates for every session."));
            continue;
          }
        }
        const inputs = new Map();
        for (const [symbol, spec] of instruments) {
          const prices = quant.reinvest(spec.series).map((r,i) => r.gross * (unit === "AUD" ? rates[i].rate : 1));
          inputs.set(symbol, { ...spec, series: { prices } });
        }
        const result = componentRisk(inputs, total, dates, matched.length);
        if (!result) {
          detail.append(note(unit + " needs two distinct stocks and stable, positive sample volatility."));
          continue;
        }
        detail.append(el("strong", unit + " · " + format(result.sigma, 4) + " bp daily volatility · " +
          pct(result.sigma * Math.sqrt(252) / 10000) + " annualised"),
          note("Sample covariance with this component divided by its volatility gives marginal risk. Weight × marginal risk gives contribution. Diversification reduction " + format(result.benefit, 4) + " bp daily."));
        table(detail, unit + " historical contributions", ["Stock", "Weight", "Daily bp", "Marginal bp", "Contribution bp", "Linked share"],
          result.components.map(c => [c.symbol, pct(c.weight), format(c.deviation), format(c.marginal, 4), format(c.contribution, 4), pct(c.contribution / result.sigma)]));
        const events = disclosure(detail, "Historical stress · " + unit);
        for (const [name, start, end] of quant.events) {
          const a = dates.indexOf(start), b = dates.indexOf(end);
          if (a < 0 || b <= a) continue;
          const terms = [...inputs.values()].map(({ symbol, value, series }) => ({
            symbol, impact: series.prices.slice(a, b + 1).map(p => value / total * (p / series.prices[a] - 1))
          }));
          const path = dates.slice(a, b + 1).map((_, i) => terms.reduce((v,t) => v + t.impact[i], 0));
          const trough = Math.min(...path), index = path.indexOf(trough);
          const basket = quant.basketDrawdown(path, covered / total);
          events.append(note(name + " · " + start + " to " + end + " · " + (b-a) +
            " intervals. Buy and hold at starting weights. Lowest change from start " + format(100 * trough) +
            " pp of covered value on " + dates[a+index] + ". Ending change " + format(100 * path.at(-1)) + " pp."),
            note(basket?.loss < 0 ? "Linked basket only · " + pct(basket.loss) +
              " from peak " + dates[a+basket.peak] + " to trough " + dates[a+basket.low] +
              (basket.recovery >= 0 ? " · recovered " + dates[a+basket.recovery] : " · unrecovered in window") :
              basket ? "Linked basket only · no decline in window." : "Basket drawdown unavailable."),
            note("At lowest change from start · " + terms.map(t => t.symbol + " " + format(t.impact[index] * 100) + " pp").join(" · ")));
        }
      }
      const exclusions = disclosure(detail, "Excluded from historical stock risk");
      exclusions.append(note("Missing value or no agreed stock identity · " +
        rows.filter(r => !matched.includes(r)).map(r => r.row.fieldReasons?.symbol ? "Unknown" : r.row.symbol).join(", ")));
      for (const item of panel.querySelectorAll("details > summary")) {
        if (opened.has(item.textContent)) item.parentElement.open = true;
      }
      if (focused) {
        const replacement = [...panel.querySelectorAll("summary, [role=region]")].find(n => key(n) === key(focused));
        (replacement ?? detail.firstElementChild).focus({ preventScroll: true });
        if (replacement) replacement.scrollTop = focused.scrollTop;
      }
    };
    update = render;
    return next => { status = next; render(); };
  }

  function remember(root) {
    const open = new Set([...root.querySelectorAll("details[open] > summary")].map(el => el.textContent));
    const focus = root.contains(document.activeElement) ? document.activeElement : null;
    const key = el => el.getAttribute("aria-label") ?? el.labels?.[0]?.firstChild?.textContent ?? el.textContent;
    const top = focus?.scrollTop, left = focus?.scrollLeft;
    return fallback => {
      for (const summary of root.querySelectorAll("summary")) {
        if (open.has(summary.textContent)) summary.parentElement.open = true;
      }
      if (!focus) return;
      const replacement = [...root.querySelectorAll("input, select, [role=region], button, summary")]
        .find(el => key(el) === key(focus) && !el.disabled && el.getClientRects().length);
      (replacement ?? fallback).focus({ preventScroll: true });
      if (replacement) { replacement.scrollTop = top; replacement.scrollLeft = left; }
    };
  }

  function receiptCounts(payload) {
    const d = payload?.data;
    const count = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
    requireValid(payload?.ok === true && d?.listings === 10 &&
      validDate(d.from) && validDate(d.to) && Date.parse(d.to) - Date.parse(d.from) === 13 * 86400000 &&
      d.to <= new Date().toISOString().slice(0, 10) &&
      count(d.conflicts, 10) && count(d.identities, 10 - d.conflicts) && count(d.rejected, 280) &&
      [d.prices, d.splits, d.dividends].every(n => count(n, d.identities)) &&
      count(d.bars, 280) && d.bars >= d.prices && (!d.bars || d.prices > 0) &&
      count(d.splitEvents, d.splits ? 280 * 181 : 0) && count(d.dividendEvents, d.dividends ? 280 * 181 : 0) &&
      (d.identities ? d.status === "partial" && validTime(d.latestAt) && d.latestAt.slice(0, 10) >= d.from &&
        d.latestAt.slice(0, 10) <= d.to && Date.parse(d.latestAt) <= Date.now() + 60000 :
        d.status === "unavailable" && d.latestAt === null));
    return d;
  }

  let receiptRequest;
  function receiptPanel() {
    const panel = el("section", null, "pi-market"), status = note(""), results = el("div");
    panel.setAttribute("aria-label", "EODHD receipt coverage");
    status.setAttribute("role", "status");
    const check = button("Check local receipts", async () => {
      if (receiptRequest) return;
      const request = new AbortController();
      receiptRequest = request;
      const timer = setTimeout(() => request.abort(), 15000);
      check.setAttribute("aria-disabled", "true");
      status.textContent = "Checking private receipts…";
      results.replaceChildren();
      try {
        const response = await fetch("/api/research/eodhd-evidence", {
          method: "POST", headers: { "X-Market-Request": "1" }, signal: request.signal,
          credentials: "omit", cache: "no-store", redirect: "error"
        });
        requireValid(response.ok);
        const d = receiptCounts(await response.json());
        if (receiptRequest !== request) return;
        status.textContent = (d.identities ? "Partial coverage" : "No verified listings. The archive may be missing or unreadable.") +
          " · receipt dates checked " + d.from + " to " + d.to + " (14 UTC days)" +
          (d.latestAt ? " · latest usable receipt " + d.latestAt.slice(0, 16).replace("T", " ") + " UTC" : "");
        if (!d.identities) {
          if (d.rejected || d.conflicts) results.append(note(d.rejected + " receipts excluded · " + d.conflicts +
            " listings withheld for conflicts."));
          return;
        }
        const cards = el("div", null, "market-cards");
        for (const [label, n] of [["Directory matches", d.identities], ["Daily prices", d.prices],
          ["Split responses", d.splits], ["Dividend responses", d.dividends]]) {
          const card = el("div");
          card.append(el("span", label), el("strong", n + " / " + d.listings));
          cards.append(card);
        }
        const events = (listings, rows) => !listings ? "unverified" : rows ? rows + " reported" : "empty responses";
        results.append(cards, note((d.bars ? d.bars + " daily observations" : "Prices unverified") + " · Splits — " + events(d.splits, d.splitEvents) +
          " · Dividends — " + events(d.dividends, d.dividendEvents) + ". Each action request looks back 180 days from its session. " +
          "Counts include each distinct event once across requests. Empty responses cannot rule out actions."),
          note(d.rejected + " receipts excluded · " + d.conflicts + " listings withheld for conflicts. " +
            "These checks cover a fixed research list. They cannot establish a complete history for returns or risk."));
      } catch {
        if (receiptRequest === request) status.textContent = "Local receipts unavailable or invalid.";
      } finally {
        clearTimeout(timer);
        if (receiptRequest === request) receiptRequest = null;
        check.setAttribute("aria-disabled", "false");
      }
    });
    panel.append(el("h4", "EODHD receipt coverage"),
      note("Check Finance Brief’s private research archive locally. All 20 daily free calls stay reserved for Finance Brief."),
      check, status, results);
    return panel;
  }

  function mount(root, page, view, row, audit) {
    const panel = el("section", null, "pi-market");
    const title = page === "coverage" ? "Daily price archive" : page === "compare" ? "Compare daily histories" : "Historical investment";
    const box = page === "coverage" ? panel : disclosure(panel, title + " · public US examples");
    if (box === panel) panel.append(el("h4", title + " · EODHD examples"));
    else box.open = Boolean(data?.series.length && page === "history");
    const controls = el("div", null, "pi-presets");
    const check = button("Check local archive", () => load(""));
    const resume = button("Download missing", () => load("/resume"));
    const refresh = button("Recheck all six", () => load("/refresh"));
    const clear = button("Clear market view", () => { reset(); check.focus(); });
    controls.append(check, resume, refresh, clear);
    const status = note(""), issues = note(""), match = note(""), content = el("div");
    status.setAttribute("role", "status");
    const progress = el("progress");
    progress.setAttribute("aria-label", "Checking market histories");
    const actions = page === "coverage" ? box : disclosure(box, "Archive controls");
    actions.append(note("Private use · AAPL, MSFT, TSLA, VTI, AMZN and MCD. Downloads request up to 24 public EODHD reads and store validated editions locally. Clearing this view keeps the archive."), controls, progress);
    box.append(status, issues, match);
    if (audit) {
      const inspect = el("div", null, "pi-presets");
      inspect.append(button("Show stock matches", () => audit.filter("Historical stock matches")),
        button("Review identity issues", () => audit.filter("Identity issue")));
      box.append(inspect);
    }
    box.append(content);
    if (page === "history") root.prepend(panel);
    else root.append(panel);
    // Coverage requires a holding. The research archive is independent.
    if (page === "coverage" || (page === "history" && !row)) panel.after(receiptPanel());
    let prior, repaint, selection = {};
    update = () => {
      if (!panel.isConnected) return;
      const n = data?.series.length ?? 0;
      progress.hidden = !pending;
      for (const control of [check, resume, refresh]) control.setAttribute("aria-disabled", String(Boolean(pending)));
      clear.hidden = !pending && !data;
      const memory = data ? " · " + data.status + " · " + n + "/6 histories in view · " + format(data.bytes) + " bytes · " +
        data.calls + (data.calls === 1 ? " request" : " requests") : "";
      status.textContent = (notice || "Check the local archive first. Downloads are separate from public refresh.") + memory;
      issues.textContent = data?.issues.map(i => i.symbol + " · " + i.reason).join(" / ") ?? "";
      if (data?.retryAt && Date.parse(data.retryAt) > Date.now()) {
        if (data.issues.length) issues.textContent += " · retry after " + data.retryAt.slice(0,19).replace("T"," ") + " UTC";
        else if (page === "coverage") status.textContent += " · Full recheck available after " + data.retryAt.slice(11,19) + " UTC";
      }
      audit?.update();
      const matchSeries = linked(row);
      if (page === "history" && box !== panel) box.firstElementChild.textContent = title +
        (matchSeries ? " · " + matchSeries.symbol + " match and public US examples" : " · public US examples");
      match.textContent = page === "coverage" ? overlap(view) : page === "history" && n ?
        (matchSeries ? "Selected holding matches " + matchSeries.symbol + ". The public sample picker is independent." :
          "No historical stock match for this selection. Explore independent samples below.") : "";
      if (prior === data) { repaint?.(); return; }
      const restore = remember(content);
      const fallback = page === "coverage" || actions.open ? check : actions.firstElementChild;
      const initialMatch = prior?.series.length ? null : matchSeries;
      prior = data;
      content.replaceChildren();
      repaint = null;
      if (!n) {
        selection = {};
        return restore(fallback);
      }
      content.append(note("EODHD · historical samples through 18 Dec 2026 only. Hypothetical performance excludes account transactions."));
      if (page === "coverage") {
        const metadata = disclosure(content, "Retrieval dates and action counts");
        table(metadata, "Stored samples", ["USD", "Venue", "Metadata", "Received UTC", "Sessions", "Splits", "Distributions", "Prior edition"],
          data.series.map(s => [s.symbol, s.identity.Exchange, s.identity.UpdatedAt, s.receivedAt, s.rows.length, s.splits.length, s.dividends.length, s.revision ? "Yes" : "No"]));
        content.append(note("Open History for hypothetical growth or Compare for aligned daily comparisons."));
      } else repaint = workspace(content, data.series, page, initialMatch, selection);
      restore(fallback);
    };
    update();
  }

  function chart(root, lines, mode, currency, selection) {
    const key = { Growth: "values", Drawdown: "depths", Price: "prices", "Raw USD": "raw" }[mode];
    const units = mode === "Drawdown" ? "Drawdown %" : mode === "Raw USD" ? "Raw close · USD" :
      mode === "Price" ? "Price · " + currency + (lines[0].gross ? " · split only" : "") : "Hypothetical wealth · " + currency;
    const dates = lines[0].dates;
    const values = lines.map(line => key === "depths" ? line.draw.depths.map(d => d * 100) : line[key]);
    const min = Math.min(...values.flat()), max = Math.max(...values.flat());
    const display = v => format(v, key === "values" ? 2 : 4);
    const unit = mode === "Drawdown" ? "%" : mode === "Raw USD" ? "USD" : currency;
    if (mode === "Raw USD") root.append(note("Unadjusted USD closes can jump at splits. The cards and returns use the selected return basis and currency."));
    const holder = el("figure"), legend = el("figcaption", units);
    lines.forEach((line, i) => legend.append(el("b", line.symbol, "market-line-" + i)));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 1000 200");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    function path(coords, cls) {
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.setAttribute("d", coords);
      line.setAttribute("class", cls);
      svg.append(line);
      return line;
    }
    const x = i => 1000 * i / (dates.length - 1);
    values.forEach((points, i) => path("M" + points.map((v, j) =>
      x(j).toFixed(2) + "," + (max === min ? 100 : 196 - (v - min) / (max - min) * 192).toFixed(2)).join(" L"), "market-line-" + i));
    const marker = path("", "market-marker");
    const plot = el("div", null, "market-chart"), axis = el("div", null, "market-axis");
    axis.append(el("span", display(max)), el("span", display((min + max) / 2)), el("span", display(min)));
    plot.append(axis, svg);
    const endpoints = el("div", null, "pi-strip");
    endpoints.append(el("time", dates[0]), el("time", dates.at(-1)));
    const range = el("input"), readout = el("output");
    Object.assign(range, { type: "range", min: 0, max: dates.length - 1, value: dates.length - 1 });
    const selected = dates.indexOf(selection.date);
    if (selected >= 0) range.value = selected;
    range.setAttribute("aria-label", "Inspect daily observation");
    const inspect = () => {
      const j = range.valueAsNumber;
      marker.setAttribute("d", "M" + x(j) + ",0v200");
      selection.date = dates[j];
      readout.textContent = dates[j] + " · " + unit + " · " + lines.map((l, i) => l.symbol + " " + display(values[i][j])).join(" · ");
      range.setAttribute("aria-valuetext", readout.textContent);
    };
    range.addEventListener("input", inspect);
    inspect();
    holder.append(legend, plot, endpoints, range, readout);
    root.append(holder);
  }

  function diagnostics(root, lines, reference, unit) {
    const detail = disclosure(root, "Drawdowns, recovery and benchmark statistics");
    table(detail, "Maximum drawdowns", ["Sample", "Decline", "Peak", "Trough", "Recovered", "Days from trough"],
      lines.map(({ symbol, dates, draw }) => {
        const { loss, peak, low, recovery } = draw;
        return [symbol, pct(loss), loss ? dates[peak] : "—", loss ? dates[low] : "—",
          dates[recovery] ?? (loss ? "Not in window" : "—"), recovery < 0 ? "—" : quant.elapsed(dates[low], dates[recovery])];
      }));
    const { dates } = lines[0];
    const n = dates.length - 1;
    detail.append(note(n + " adjacent daily returns · " + unit + " · " + dates[0] + " to " + dates.at(-1) +
      ". Need ≥90 intervals for sample volatility, correlation, beta and tracking error. Annualised volatility and tracking error use √252. Constant returns can leave ratios undefined."));
    if (n < 90) return;
    detail.append(note("Daily downside deviation vs zero · " + lines.map(l => l.symbol + " " + pct(l.stats?.downside)).join(" · ") +
      ". Root mean square of losses over all returns, counting non-losses as zero."));
    if (reference) {
      table(detail, "Benchmark diagnostics", ["Against " + reference.symbol, "Cumulative gap · pp", "Beta", "Tracking error", "Correlation"],
        lines.filter(l => l !== reference).map(l => {
          const stats = quant.moments(l.changes, reference.changes);
          return [l.symbol, format(100 * (l.total - reference.total)), format(stats?.beta), pct(stats?.trackingError), format(stats?.correlation, 3)];
        }));
    }
    if (lines.length > 1) {
      const matrix = disclosure(detail, "Daily return correlations");
      table(matrix, "Daily correlations", ["Sample", ...lines.map(l => l.symbol)], lines.map(l => [l.symbol, ...lines.map(other => {
        const r = quant.moments(l.changes, other.changes)?.correlation;
        return el("span", format(r, 3), !Number.isFinite(r) ? "" : (r < 0 ? "pi-h-neg" : "pi-h-pos") +
          " level-" + Math.round(Math.abs(r) * 3));
      })]));
    }
  }

  function calendar(root, first, unit) {
    const years = quant.calendarYears(first);
    if (!years.length) return;
    const detail = disclosure(root, first.symbol + " · complete calendar years · " + unit);
    const sorted = [...years].sort((a,b) => a.change - b.change);
    const label = y => y.to.slice(0,4) + " · " + pct(y.change);
    if (years.length > 1) detail.append(note("Best " + label(sorted.at(-1)) + " · worst " + label(sorted[0])));
    detail.append(note("Last US session of the prior year to the last session of the year. Only full years inside the selected range. Metrics use unrounded inputs and round for display."));
    table(detail, "Calendar returns", ["Year", "Start", "End", "Return"], years.map(y => [y.to.slice(0,4), y.from, y.to, pct(y.change)]));
  }

  function records(root, first, rates, selection, reference) {
    const { symbol, rows, dates, values, changes, series } = first;
    const actions = new Map(series.splits.map(e => [e.date, format(e.ratio, 6) + " for 1"]));
    const payouts = new Map(series.dividends.map(e => [e.date, format(e.amount, 6)]));
    const detail = disclosure(root, symbol + " · daily observations and corporate actions");
    detail.append(note("All close fields and distributions in USD. Adjusted includes the vendor’s dividend adjustment. Splits and distributions are provider records, not a complete action register. Rolling return uses 252 intervals. Rolling volatility uses 90, annualised. Trailing three-year annualised growth starts at the last session on or before the anniversary."));
    if (reference) detail.append(note("Rolling correlation vs " + reference.symbol + " uses 90 adjacent daily returns."));
    // Materialise a bounded page at a time rather than thousands of mobile cards.
    const controls = el("div", null, "pi-presets"), box = el("div");
    let page = Math.min(selection.page ?? 0, Math.floor((rows.length - 1) / 50));
    const back = button("Previous", () => { if (page) { page--; render(); } });
    const next = button("Next", () => { if ((page + 1) * 50 < rows.length) { page++; render(); } });
    const status = note("");
    controls.append(back, next, status);
    detail.append(controls, box);
    function render() {
      selection.page = page;
      const start = page * 50;
      back.setAttribute("aria-disabled", String(!page));
      next.setAttribute("aria-disabled", String(start + 50 >= rows.length));
      status.textContent = (start + 1) + "–" + Math.min(start + 50, rows.length) + " of " + rows.length;
      box.replaceChildren();
      table(box, symbol + " daily prices", ["Date", "Raw", "Split only", "Adjusted", "Split", "Distribution",
        "ECB date · AUD/USD", "Wealth", "Rolling return", "Rolling vol.", "3y annualised", ...(reference ? ["90d corr."] : [])], rows.slice(start, start + 50).map((r, j) => {
        const i = start + j;
        const rolling = i >= 90 ? quant.moments(changes.slice(i-90, i), reference?.changes.slice(i-90, i)) : null;
        const three = quant.trailingThree(first, i);
        return [dates[i], format(r.close, 5), format(r.splitClose, 5), format(r.adjusted, 5),
          actions.get(r.date) ?? "—", payouts.get(r.date) ?? "—", rates ? rates[i].date + " · " + format(rates[i].rate, 6) : "—",
          format(values[i]), i >= 252 ? pct(values[i] / values[i-252] - 1) : "—",
          pct(rolling?.annualVol), three ? pct(three.annual) + " from " + three.from : "—",
          ...(reference ? [format(rolling?.correlation, 3)] : [])];
      }));
    }
    detail.addEventListener("toggle", () => { if (detail.open && !box.childElementCount) render(); });
    if (selection.page != null) render();
  }

  const windows = new Map([["1 month", 1], ["3 months", 3], ["6 months", 6], ["1 year", 12], ["3 years", 36], ["5 years", 60], ["10 years", 120]]);
  function rangeFor(key, from, to) {
    if (key === "Custom") return [from, to];
    if (key === "YTD") return ["2025-12-31", "2026-12-18"];
    if (key === "Maximum") return ["2015-12-31", "2026-12-18"];
    const event = quant.events.find(e => e[0] === key);
    if (event) return event.slice(1);
    const start = new Date(Date.UTC(2026, 11 - windows.get(key), 18));
    return [start.toISOString().slice(0, 10), "2026-12-18"];
  }

  function workspace(root, series, page, match, selection) {
    const items = series.map(s => s.symbol), compare = page === "compare";
    const state = choices[page] ??= {};
    const controls = el("div", null, "pi-controls"), results = el("div");
    function field(label, control, value) {
      const node = el("label", label);
      node.append(control);
      controls.append(node);
      control.value = state[label] ?? value;
      control.addEventListener(control.type === "number" ? "input" : "change", () => {
        state[label] = control.value;
        if (control === from || control === to) period.value = state.Period = "Custom";
        if (control === period) {
          [from.value, to.value] = rangeFor(period.value, from.value, to.value);
          if (windows.has(period.value)) from.value = series[0].rows.findLast(r => r.date <= from.value).date;
          state.From = from.value;
          state.Through = to.value;
        }
        render();
      });
      return control;
    }
    function select(name, options, initial = options[0]) {
      const box = el("select");
      for (const opt of options) box.append(new Option(opt, opt));
      if (!options.includes(state[name])) state[name] = initial;
      return field(name, box, initial);
    }
    if (match) state["Public sample"] = match.symbol;
    const sample = select("Public sample", items);
    const benchmark = select("Benchmark", ["None", ...items], items.includes("VTI") && sample.value !== "VTI" ? "VTI" : "None");
    const amount = field("Investment", Object.assign(el("input"), {
      type: "number", min: 0.01, max: 1e9, step: 0.01
    }), 10000);
    const currency = select("Currency", ["AUD", "USD"]);
    const basis = select("Return basis", ["Gross reinvested", "Vendor adjusted", "Split only"]);
    const period = select("Period", ["Maximum", "YTD", ...windows.keys(), ...quant.events.map(e => e[0]), "Custom"]);
    const date = () => Object.assign(el("input"), { type: "date", min: "2015-12-31", max: "2026-12-18" });
    const from = field("From", date(), "2015-12-31"), to = field("Through", date(), "2026-12-18");
    const mode = select("Chart", ["Growth", "Drawdown", "Price", "Raw USD"]);
    const extras = compare ? [1,2,3].map(i => select("Also compare " + i, ["None", ...items])) : [];
    root.append(controls, results);
    function render() {
      const restore = remember(results);
      draw();
      restore(currency);
    }
    function draw() {
      results.replaceChildren();
      const chosen = [...new Set([sample, benchmark, ...extras].map(s => s.value).filter(s => s !== "None"))];
      const usd = currency.value === "USD", amountIn = amount.valueAsNumber;
      if (!amount.validity.valid || !Number.isFinite(amountIn)) {
        results.append(note("Enter 0.01 to 1,000,000,000 with up to two decimal places."));
        return;
      }
      if (!from.value || !to.value || !from.validity.valid || !to.validity.valid || from.value >= to.value) {
        results.append(note("Choose a start before the end within the available dates."));
        return;
      }
      if (compare && chosen.length < 2) {
        results.append(note("Select two or more distinct public samples, including the benchmark if used."));
        return;
      }
      const selected = chosen.map(key => series.find(s => s.symbol === key));
      const window = s => quant.reinvest(s).filter(r => r.date >= from.value && r.date <= to.value);
      const dates = window(selected[0]).map(r => r.date);
      if (dates.length < 2) {
        results.append(note("This interval needs at least two closing observations."));
        return;
      }
      if (!usd) results.append(note(globalThis.PortfolioHistory.fxStatus()));
      const rates = usd ? null : dates.map(d => globalThis.PortfolioHistory.rateAt(d, "USD"));
      if (rates?.some(q => !q)) {
        results.append(note("Missing historical FX. Load historical FX in History or Coverage, shorten the window or choose USD."));
        return;
      }
      const lines = [];
      for (const s of selected) {
        const rows = window(s);
        const performance = quant.performance(rows, basis.value === "Split only" ? "splitClose" : basis.value === "Gross reinvested" ? "gross" : "adjusted", rates, amountIn);
        if (!performance) {
          results.append(note("Calculation outside supported range."));
          return;
        }
        const prices = basis.value === "Gross reinvested" ?
          rows.map((r, i) => r.splitClose * (rates ? rates[i].rate : 1)) : performance.prices;
        lines.push({ ...performance, gross: basis.value === "Gross reinvested", prices, rows, series: s, raw: rows.map(r => r.close), symbol: s.symbol });
      }
      const first = lines[0], unit = currency.value;
      const reference = lines.find(l => l !== first && l.symbol === benchmark.value);
      const cards = el("div", null, "market-cards");
      for (const [label, text] of [["Ending " + unit, format(first.values.at(-1))], ["Gain / loss", format(first.values.at(-1) - amountIn)],
        ["Cumulative", pct(first.total)], ["Annualised", pct(first.annual)]]) {
        const card = el("div");
        card.append(el("span", label), el("strong", text));
        cards.append(card);
      }
      results.append(note(first.symbol + " · " + format(amountIn) + " " + unit + " · " + basis.value +
        " · " + dates[0] + " to " + dates.at(-1) + " · " + dates.length + " US sessions"), cards);
      chart(results, lines, mode.value, unit, selection);
      results.append(note("USD price change " + pct(first.price) +
        (basis.value === "Split only" ? " · excludes distributions" : (basis.value === "Gross reinvested" ? " · reinvested distributions " : " · vendor adjustment difference ") +
          format(100 * (first.asset - first.price)) + " pp") +
        (usd ? "." : " · FX " + pct(first.fx) + " · interaction " + format(100 * first.fx * first.asset) + " pp.")));
      if (reference) results.append(note((reference.symbol === "VTI" ? "VTI · broad US ETF proxy" : reference.symbol + " · selected security") +
        " · " + unit + " " + format(reference.values.at(-1)) + " · difference " + unit + " " + format(first.values.at(-1) - reference.values.at(-1))));
      if (benchmark.value === first.symbol) results.append(note("Choose a different benchmark for relative returns."));
      table(results, "Daily comparison", ["Sample", "End · " + unit, "Return", "Annual vol.", "Max decline", "Retrieved UTC"],
        lines.map(l => [l.symbol, format(l.values.at(-1)), pct(l.total), pct(l.stats?.annualVol), pct(l.draw.loss), l.series.receivedAt.slice(0,10)]));
      diagnostics(results, lines, reference, unit);
      calendar(results, first, unit);
      records(results, first, rates, selection, reference);
      const method = disclosure(results, "Calculation and data limits");
      method.append(note("Hypothetical buy and hold over sessions inside the window. Trailing presets start at or before the anniversary of 18 Dec 2026. No 15 years, 20 years or 2008 coverage. Chart spacing follows sessions. Annualisation starts at 365 days and compounds on 365.2425 days per year."),
        note("Gross reinvested models fractional shares purchased with unadjusted USD distributions at the ex-date close, ignoring payment delays. No tax, brokerage, spreads or account cash flows. Split-only prices exclude distributions. Vendor adjusted close incorporates split and dividend factors, without proof of gross or net reinvestment. The difference is not cash income. No dividends are added again. Raw USD closes can jump at splits and never drive returns."),
        note("AUD uses indicative ECB AUD per USD on each date or the last scheduled publication on TARGET closures. Reference and US closing times differ. No filling absent observations. Current survivors and revised histories can bias comparisons. These examples are not an index or a portfolio backtest."));
    }
    render();
    return render;
  }
  globalThis.PortfolioMarket = Object.freeze({ mount, reset, validate, rangeFor, risk, linked, describe,
    refresh: () => update?.(), detach: listener => {
      receiptRequest?.abort();
      receiptRequest = null;
      update = null;
      changed = listener;
    } });
})();
