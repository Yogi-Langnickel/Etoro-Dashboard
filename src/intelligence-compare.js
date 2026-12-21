// Private, snapshot-scoped selections. Never fetch from a selection or join on ticker.
(() => {
  "use strict";
  const research = globalThis.PortfolioResearch, history = globalThis.PortfolioHistory;
  const { equities, releases, funds, bullion, tokens } = globalThis.PortfolioSources;
  const publications = [...equities, ...releases, ...funds, bullion, ...tokens];
  const finite = Number.isFinite;
  const show = (v, unit = "", digits = 2) => finite(v) ? v.toLocaleString("en-AU", { maximumFractionDigits: digits }) + unit : "—";
  const pct = v => show(v, "%");
  const ratio = (v, base) => finite(v) && finite(base) && base > 0 && finite(v / base) ? v / base : null;
  const change = (v, base) => ratio(v, base) === null ? null : 100 * (v / base - 1);
  const trends = {
    revenue: "Revenue · USD m", net: "Net income · USD m", operatingMargin: "Operating margin · %",
    netMargin: "Net margin · %", free: "Free cash flow · USD m", freeMargin: "Free cash flow margin · %",
    performance: "Issuer return · full USD history", commonUSD: "Shared dates · USD 100", commonAUD: "Shared dates · AUD 100",
    pe: "Retrospective P/E · ×",
    archiveNet: "Archive · net income tag · millions", archiveRevenue: "Archive · revenue tag · millions"
  };

  function financials(rec) {
    // Curated annual observations only. An industry or revision exclusion
    // in Research must survive navigation to Compare.
    if (rec?.assetClass !== "Equity" || rec.secondary || !publications.includes(rec)) return {};
    const current = rec.current;
    if (!research.comparable(rec)) return { current };
    const prior = rec.prior;
    return { current: research.metrics(current), derived: true,
      revenueGrowth: change(current.revenue, prior.revenue), earningsGrowth: change(current.net, prior.net),
      shareGrowth: change(current.shares, prior.shares), conversion: ratio(current.cashFlow, current.net) };
  }

  function points({ rec, annual, archive }, key) {
    if (key === "performance") return rec?.performance?.rows.map(([date, value]) => [date, value]) ?? [];
    if (key === "pe") return rec?.valuation?.map(([date, price, eps]) => [date, ratio(price, eps)]) ?? [];
    if (key === "archiveNet" || key === "archiveRevenue") {
      return archive?.history.map(r => [r.end, r.amounts[key === "archiveNet" ? "net" : "revenue"]]) ?? [];
    }
    if (!annual.current || (!annual.derived && !["net", "revenue"].includes(key))) return [];
    return rec.history.map(r => [r.end, (annual.derived ? research.metrics(r.amounts) : r.amounts)[key]]);
  }

  // Intersect exact reporting dates for every selected stock. Each issuer's
  // benchmark uses its own rounded observations, even for the same index.
  function commonSeries(cols, start, aud) {
    const reports = cols.map(c => c.rec?.performance?.rows ?? []);
    const valid = rows => rows.length >= 2 && rows.every(([date, value, index], i) =>
      /^\d{4}-\d\d-\d\d$/.test(date) && finite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) &&
      (!i || rows[i - 1][0] < date) && finite(value) && value > 0 && finite(index) && index > 0);
    if (reports.length < 2 || !reports.every(valid)) return null;
    const dates = reports[0].map(row => row[0]).filter(date => reports.every(rows => rows.some(row => row[0] === date)));
    if (dates.length < 2) return null;
    const from = start ?? dates[0], available = dates.slice(0, -1);
    if (!available.includes(from)) return { available, series: null };
    const series = reports.map(rows => {
      const base = rows.find(row => row[0] === from);
      return rows.filter(([date]) => date >= from && dates.includes(date)).map(row => {
        const growth = index => {
          if (row[0] === from) return 100;
          const value = aud ? history.attribution(from, row[0], base[index], row[index], "USD")?.aud :
            change(row[index], base[index]);
          return finite(value) ? 100 + value : null;
        };
        return [row[0], growth(1), growth(2)];
      });
    });
    return { available, series, from, to: dates.at(-1) };
  }

  function column(choice) {
    const { row, publication } = choice;
    const rec = row ? research.resolve(row) : publication;
    const info = row ? research.coverage(row) : null;
    const series = row && history.comparison(row);
    const archive = row && research.archive(row);
    const perf = rec?.performance;
    const total = i => perf && change(perf.rows.at(-1)[i], perf.rows[0][i]);
    const overview = info?.overview ?? choice.overview;
    const status = row ? info.provider || (archive ? "ZanderL1337 · annual tags" : research.describe(row).summary) : overview ? "Issuer overview" : "Public library";
    return {
      ...choice, rec, overview, archive, series, annual: financials(rec),
      status: status + (info?.manual ? " · confirmed" : "") + (info?.retained ? " · retained" : ""),
      period: perf && perf.rows[0][0] + " – " + perf.rows.at(-1)[0],
      issuer: total(1), benchmark: total(2), fx: perf && history.audPerformance(perf),
      trailing: series && history.trailing(series, 12), dailyFx: series && history.audTrailing(series, 12),
      recovery: series && history.recovery(series)
    };
  }

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  const note = text => node("p", text, "pi-note");
  function action(text, run) {
    const button = node("button", text, "pi-button");
    button.type = "button";
    button.addEventListener("click", run);
    return button;
  }

  function trendView(root, cols, key, shared) {
    const raw = key.startsWith("archive");
    const bases = new Set(cols.filter(c => c.archive).map(c => c.archive.taxonomy + " · " + c.archive.currency));
    if (raw && bases.size > 1) {
      root.append(note("Different archive currencies or accounting conventions. Review these annual tags separately in Research."));
      return;
    }
    if (key === "commonUSD" || key === "commonAUD") {
      if (!shared) {
        root.append(note("Select stocks with at least two identical full reporting dates, such as the public JPM and MA reports. Use full USD history for differing periods."));
        return;
      }
      if (!shared.series) {
        root.append(note("The selected start is unavailable. Choose another shared date."));
        return;
      }
      const missing = shared.series[0].filter(row => !finite(row[1])).length;
      root.append(note("Reinvested issuer indices rebased to 100 · " + shared.from + " to " + shared.to +
        " · " + shared.series[0].length + " shared reporting dates. Each issuer supplies its own rounded benchmark. Peer groups can differ." +
        (key === "commonAUD" ? " Missing FX dates affect " + missing + (missing === 1 ? " interval" : " intervals") + " from the base. " + history.fxStatus() : "")));
      if (missing === shared.series[0].length - 1) return;
    }
    const series = shared?.series ?? cols.map(c => points(c, key));
    const values = series.flatMap(list => list.map(p => p[1])).filter(finite);
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    if (!values.length) {
      root.append(note("No compatible " + trends[key].toLowerCase() + " observations. Choose another measure or inspect the evidence below."));
      return;
    }
    const chart = node("div", null, "pi-trends");
    const unit = trends[key].endsWith("%") ? "%" : key === "pe" ? "×" : "";
    const y = v => 60 - 56 * ((v - low) / (high - low || 1));
    const svg = (type, attrs) => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", type);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    for (const [i, list] of series.entries()) {
      const card = node("section");
      card.append(node("strong", cols[i].label));
      if (raw && cols[i].archive) card.append(node("small", [...bases][0] + " m" + (cols[i].archive.issuerOnly ? " · issuer only" : "")));
      const latest = list.at(-1)?.[1];
      if (!list.some(p => finite(p[1]))) card.append(note("Unavailable"));
      else {
        const graph = svg("svg", { viewBox: "0 0 160 64", "aria-hidden": "true", preserveAspectRatio: "none" });
        graph.append(svg("line", { x1: 0, x2: 160, y1: y(0), y2: y(0), stroke: "#98afc5" }));
        const step = 160 / list.length;
        for (const [j, [, v]] of list.entries()) {
          if (!finite(v)) continue;
          graph.append(svg("rect", { x: (j + .13) * step, width: step * .74, y: Math.min(y(0), y(v)),
            height: Math.abs(y(v) - y(0)), fill: v < 0 ? "#ffa88c" : "#76aff4" }));
        }
        const detail = node("details");
        detail.append(node("summary", "Observations"));
        for (const [end, value, benchmark] of list) detail.append(node("div", end + " · " + show(value, unit) +
          (shared ? " · " + cols[i].rec.performance.benchmark + " " + show(benchmark) : "")));
        const dates = node("small", null, "pi-chart-dates");
        dates.append(node("time", list[0][0]), " – ", node("time", list.at(-1)[0]));
        card.append(node("b", show(latest, unit)), graph, dates, detail);
      }
      chart.append(card);
    }
    root.append(chart, note("Latest value above each chart. Common scale " + show(low, unit) + " to " + show(high, unit) +
      ". Bars run from oldest to newest by observation." + (shared ? " Same reporting dates. Tables below retain each full period." : " Dates and intervals can differ.") +
      " A dash indicates a gap." +
      (key.startsWith("archive") ? " ZanderL1337 · SEC XBRL tags can omit business lines and differ in scope or revision. No growth inferred." : "")));
  }

  function matrix(root, cols, title, rows) {
    const wrap = node("div", null, "research-table pi-matrix");
    const table = node("table"), head = node("thead"), row = node("tr"), body = node("tbody");
    for (const label of ["Measure", ...cols.map(c => c.label)]) {
      const th = node("th", label);
      th.scope = "col";
      row.append(th);
    }
    for (const [label, field] of rows) {
      const tr = node("tr"), th = node("th", label);
      th.scope = "row";
      tr.append(th);
      for (const c of cols) {
        const td = node("td", field(c) ?? "—");
        td.dataset.label = c.label;
        tr.append(td);
      }
      body.append(tr);
    }
    head.append(row);
    table.append(node("caption", title), head, body);
    wrap.append(table);
    root.append(wrap);
  }

  function results(root, cols, open) {
    const current = (key, unit) => c => show(c.annual.current?.[key], unit);
    const year = c => c.annual.current && c.rec.period;
    const dates = new Set(cols.map(year).filter(Boolean));
    const warning = dates.size > 1 ? "Fiscal year ends differ. " : "";
    root.append(note(warning + "Read each column on its own dates and basis. Dashes indicate missing or inapplicable evidence."));
    matrix(root, cols, "Evidence and scope", [
      ["Name", c => c.row?.displayName ?? c.rec?.name ?? c.overview?.name],
      ["Source", c => c.status], ["Evidence date", c => c.rec?.asOf ?? c.overview?.period ?? c.archive?.period],
      ["Venue", c => c.row?.exchangeName ?? c.rec?.exchange ?? c.overview?.exchange],
      ["Asset currency", c => c.row ? c.row.assetCurrency : c.rec?.exchange ? "USD" : c.overview?.quote],
      ["Sector or industry", c => c.rec?.sector ?? c.row?.industryName],
      ["Domicile or target", c => c.rec?.geography ?? c.overview?.geography],
      ["Archive · raw tags", c => c.archive && (c.archive.issuerOnly ? "Issuer only · " : "") + c.archive.taxonomy + " · " + c.archive.currency + " · " + c.archive.history.length + " FY through " + c.archive.period + (c.archive.retained ? " · retained" : "")]
    ]);
    for (const c of cols) if (c.overview) {
      const detail = node("details", null, "research-brief");
      detail.append(node("summary", c.label + " · " + c.overview.history.length + " fiscal years · " + c.overview.currency + " m"));
      research.issuerOverview(detail, c.overview);
      root.append(detail);
    }
    if (cols.some(c => c.annual.current)) {
      matrix(root, cols, "Issuer financials · US GAAP · USD millions unless shown", [
        ["Fiscal year end", year], ["Revenue", current("revenue")], ["Revenue YoY", c => pct(c.annual.revenueGrowth)],
        ["Net income", current("net")], ["Net income YoY", c => pct(c.annual.earningsGrowth)],
        ["Gross margin", current("grossMargin", "%")], ["Operating margin", current("operatingMargin", "%")],
        ["Net margin", current("netMargin", "%")], ["Operating cash / net", c => show(c.annual.conversion, "×")],
        ["Free cash flow", current("free")], ["FCF margin", current("freeMargin", "%")],
        ["Net income / closing assets", current("assetReturn", "%")], ["Net debt", current("netDebt")],
        ["Current ratio", current("currentRatio", "×")], ["Diluted shares YoY", c => pct(c.annual.shareGrowth)],
        ["Cash dividends", current("dividends")], ["Share buybacks", current("buybacks")],
        ["Fiscal close date", c => c.rec?.valuation?.at(-1)[0]],
        ["Retrospective P/E", c => show(points(c, "pe").at(-1)?.[1], "×")]
      ]);
      root.append(note("Year-on-year change uses a positive prior year. Margins divide by revenue. Free cash flow is operating cash less capital spending. Net debt deducts cash from borrowings. Current ratio divides current assets by current liabilities. Dilution uses weighted average diluted shares. Generic ratios exclude financial services. P/E uses fiscal closes and later published diluted EPS. No current valuation from untimed quotes."));
      if (cols.some(c => c.rec?.symbol === "NVDA")) root.append(note("NVIDIA includes intangible purchases in its capital spending proxy."));
    }
    if (cols.some(c => c.period)) {
      matrix(root, cols, "Issuer total return · distributions reinvested", [
        ["Index endpoints", c => c.period], ["USD return", c => pct(c.issuer)],
        ["Issuer benchmark", c => c.rec?.performance?.benchmark], ["Benchmark · USD", c => pct(c.benchmark)],
        ["Historical AUD", c => pct(c.fx?.aud)], ["Currency change", c => pct(c.fx?.fx)],
        ["Interaction", c => show(c.fx?.interaction, " pp")],
        ["ECB dates", c => c.fx && c.fx.startDate + " – " + c.fx.endDate]
      ]);
      root.append(note(history.fxStatus()), note("USD 100 initial index. Rounded issuer observations cannot establish daily risk. Refresh historical FX in Coverage. AUD requires compatible dated ECB rates and includes the asset return, currency movement and their interaction."));
    }
    if (cols.some(c => c.rec?.assetClass === "ETF")) matrix(root, cols, "Fund disclosures · USD", [
      ["Benchmark", c => c.rec?.bullion ? "LBMA Gold Price PM" : c.rec?.benchmark],
      ["Annual costs", c => show(c.rec?.fee, "%", 4)], ["1y NAV return", c => pct(c.rec?.nav)],
      ["1y benchmark", c => pct(c.rec?.index)], ["Tracking difference", c => show(c.rec?.nav - c.rec?.index, " pp")]
    ]);
    if (cols.some(c => c.series)) {
      matrix(root, cols, "Linked daily observations · instrument history only", [
        ["Source", c => c.series && (c.series.source ? "Local assertion" : "Coin Metrics")],
        ["Basis", c => c.series && c.series.currency + " · " + c.series.basis],
        ["Sample", c => c.series && c.series.dates[0] + " – " + c.series.dates.at(-1)],
        ["Intervals", c => c.series?.count], ["Missing", c => c.series && c.series.dates.length - c.series.observed],
        ["1y start", c => c.trailing?.from], ["1y native", c => pct(c.trailing?.change)], ["1y AUD", c => pct(c.dailyFx?.aud)],
        ["Daily volatility", c => pct(c.series?.volatility)], ["Worst drawdown", c => pct(c.series?.maxDrawdown)],
        ["Trough to recovery", c => c.recovery && (c.recovery.days == null ? "Unrecovered" : c.recovery.days + " days")]
      ]);
      root.append(note(history.fxStatus()), note("Daily volatility uses at least 20 adjacent log returns. Gaps can obscure drawdowns. Correlations require matching sessions, market, currency and adjustment basis."));
      for (const [i, a] of cols.entries()) for (const b of cols.slice(i + 1)) {
        if (!a.series || !b.series) continue;
        const pair = history.correlate(a.series, b.series, false);
        root.append(note(a.label + " / " + b.label + " · " + (pair ?
          "correlation " + show(pair.r) + " · " + pair.n + " common intervals · " + pair.dropped + " excluded" +
          (pair.from ? " · " + pair.from + " – " + pair.to : "") : "incompatible histories")));
      }
    }
    const samples = cols.map(c => globalThis.PortfolioMarket?.linked(c.row)).filter(Boolean);
    if (samples.length) {
      root.append(note("EODHD historical matches · " + samples.map(s => s.symbol).join(", ") + " through " +
        samples[0].rows.at(-1).date + ". Open Compare daily histories above to choose public samples and return basis independently."));
    } else if (!cols.some(c => c.series)) root.append(note("No daily series linked to these holdings. Public daily comparisons above are independent."));
    const detail = node("details", null, "research-brief");
    detail.append(node("summary", "Business, risks and sources"));
    const grid = node("div", null, "research-grid");
    for (const { label, rec, row } of cols) {
      const card = node("section");
      card.append(node("h4", label), node("p", rec?.summary ?? rec?.segment ?? rec?.supply ?? "No business description."));
      if (rec?.thesis) card.append(node("p", "Hypothesis · " + rec.thesis), node("p", "Risk · " + rec.risk), note(rec.test));
      if (rec && publications.includes(rec)) research.sources(card, rec);
      if (row) card.append(action("Research " + label, () => open("research", row)), action("History " + label, () => open("history", row)));
      grid.append(card);
    }
    detail.append(grid);
    root.append(detail);
  }

  function render(root, rows, selected, state, open) {
    const held = rows.map((row, i) => ({
      row, label: (row.fieldReasons?.symbol ? "Unresolved" : row.symbol) + " · " + (row.scope ?? "direct") + " #" + (i + 1)
    }));
    const library = publications.map(publication => ({ publication, label: publication.symbol + " · public" }));
    for (const overview of globalThis.PortfolioIssuerLinks?.reports ?? []) library.push({ overview, label: overview.symbol + " · issuer" });
    const choices = held.concat(library);
    function defaults() {
      const first = held.find(c => c.row === selected) ?? library[0];
      const symbol = first.row ? first.row.symbol : first.publication.symbol;
      const other = held.find(c => c.row.symbol !== symbol && c.row.assetClass === first.row?.assetClass &&
        publications.includes(research.resolve(c.row))) ?? library.find(c => c.publication.symbol !== symbol);
      state.picks = [choices.indexOf(first), choices.indexOf(other)];
    }
    if (!state.picks) defaults();
    const head = node("div", null, "pi-strip"), controls = node("div", null, "pi-controls pi-choice");
    const metric = node("select");
    for (const [key, title] of Object.entries(trends)) metric.append(new Option(title, key));
    metric.value = state.metric ?? "revenue";
    const label = node("label", "Trend");
    label.append(metric);
    const badges = node("div", null, "pi-presets"), picker = node("select");
    const pick = node("label", "Add a holding or public instrument");
    pick.append(picker);
    controls.append(pick, label);
    head.append(node("h3", "Company comparison"), action("Reset selection", () => {
      defaults();
      state.start = null;
      metric.value = state.metric = "revenue";
      update();
      picker.focus();
    }));
    const charts = node("div"), output = node("div"), message = note("");
    const start = node("select"), startLabel = node("label", "Common start");
    startLabel.append(start);
    const drawTrend = cols => {
      charts.replaceChildren();
      const common = metric.value === "commonUSD" || metric.value === "commonAUD";
      const shared = common && commonSeries(cols, state.start, metric.value === "commonAUD");
      if (shared) {
        if (!controls.contains(startLabel)) controls.append(startLabel);
        start.replaceChildren(...shared.available.map(date => new Option(date, date)));
        start.value = state.start ?? shared.from;
      } else startLabel.remove();
      if (cols.length >= 2) trendView(charts, cols, metric.value, shared);
    };
    message.setAttribute("role", "status");
    root.append(head, controls, badges, message, charts, output);
    const selectedColumns = () => state.picks.map(i => column(choices[i]));
    const redraw = () => {
      const expanded = new Set([...root.querySelectorAll("details[open] > summary")].map(n => n));
      const focus = document.activeElement;
      const elements = () => [...root.querySelectorAll("summary, .research-grid button")];
      const before = elements();
      const cols = selectedColumns();
      drawTrend(cols);
      output.replaceChildren();
      message.textContent = cols.length < 2 ? "Choose at least two instruments." :
        cols.length + " of 5 · public selections are independent of holdings. Refresh annual tags and historical FX in Coverage.";
      if (cols.length < 2) return;
      results(output, cols, open);
      const after = elements();
      for (const [i, prior] of before.entries()) {
        if (after[i]?.textContent !== prior.textContent) continue;
        if (expanded.has(prior)) after[i].parentElement.open = true;
        if (focus === prior) after[i].focus({ preventScroll: true });
      }
    };
    function update() {
      picker.replaceChildren(new Option(state.picks.length < 5 ? "Choose to add" : "Remove one to add another", ""));
      for (const [name, items] of [["Holdings", held], ["Public library", library]]) {
        if (!items.length) continue;
        const group = node("optgroup");
        group.label = name;
        for (const c of items) {
          const index = choices.indexOf(c);
          const option = new Option(c.label + " · " + (c.row?.displayName ?? c.publication?.name ?? c.overview?.name ?? "Unknown"), String(index));
          option.disabled = state.picks.includes(index);
          group.append(option);
        }
        picker.append(group);
      }
      picker.disabled = state.picks.length >= 5;
      badges.replaceChildren();
      for (const i of state.picks) {
        const remove = action(choices[i].label + " ×", () => {
          state.picks.splice(state.picks.indexOf(i), 1);
          state.start = null;
          update();
          picker.focus();
        });
        remove.setAttribute("aria-label", "Remove " + choices[i].label);
        badges.append(remove);
      }
      redraw();
    }
    picker.addEventListener("change", () => {
      if (picker.value === "" || state.picks.length >= 5) return;
      const i = Number(picker.value);
      if (!choices[i] || state.picks.includes(i)) return;
      state.picks.push(i);
      state.start = null;
      update();
      if (picker.disabled) badges.lastElementChild.focus();
    });
    metric.addEventListener("change", () => {
      state.metric = metric.value;
      drawTrend(selectedColumns());
    });
    start.addEventListener("change", () => {
      state.start = start.value;
      drawTrend(selectedColumns());
    });
    update();
    return redraw;
  }
  globalThis.PortfolioCompare = Object.freeze({ render, financials, points, commonSeries });
})();
