const state = {
  stocks: [],
  selected: null,
  paper: JSON.parse(localStorage.getItem("paperTrades") || "[]"),
  watchlist: JSON.parse(localStorage.getItem("watchlist") || "[]"),
  thesis: JSON.parse(localStorage.getItem("buyThesis") || "{}"),
  baskets: [],
  tax: null,
  marketMode: "US",
  entryFilter: "ALL",
  analyzeRequestId: 0,
  page: 1,
  pageSize: 25,
};

const $ = (id) => document.getElementById(id);

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const fmt = (value, digits = 2) => {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  return Number(value).toLocaleString("ko-KR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

const krw = (value) => `${fmt(value, 0)}원`;
const money = (stock, value) => `${fmt(value)} ${stock?.currency || ""}`;
const compact = (value) => {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  return Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 }).format(value);
};

const pct = (value) => {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  const cls = value >= 0 ? "up" : "down";
  return `<span class="${cls}">${value >= 0 ? "+" : ""}${fmt(value)}%</span>`;
};

const badgeClass = (verdict) => {
  if (verdict === "위험") return "danger";
  if (verdict === "주의") return "warn";
  if (verdict === "관찰") return "watch";
  return "good";
};

const entryClass = (action) => {
  if (action === "진입 가능") return "good";
  if (action === "분할만") return "watch";
  if (action === "대기") return "warn";
  return "danger";
};

const verdictHelp = (verdict) => {
  if (verdict === "상대적 양호") return "현재 지표 기준으로 큰 경고가 적습니다.";
  if (verdict === "관찰") return "바로 매수보다 며칠 더 확인할 후보입니다.";
  if (verdict === "주의") return "나쁘다는 뜻이 아니라 진입 타이밍을 조심하라는 뜻입니다.";
  return "초보자는 일단 제외하거나 모의매수만 권장합니다.";
};

function isKoreanMode() {
  const market = $("market").value;
  const symbols = $("symbols").value;
  return ["KR", "KR_INDEX", "KR_ETF", "KR_LISTED_300"].includes(market)
    || /\.K[QS]\b/i.test(symbols)
    || /\^K(S|Q)11/i.test(symbols)
    || /[가-힣]/.test(symbols);
}

function displayTitle(stock) {
  return stock.displayName || stock.name || stock.symbol;
}

function displaySubtitle(stock) {
  const title = displayTitle(stock);
  return title === stock.symbol ? stock.name : stock.symbol;
}

function candidateScore(stock) {
  const month = stock.changes.month ?? 0;
  const year = stock.changes.year ?? 0;
  const divYield = stock.dividend.dividendYieldPct ?? 0;
  const rsi = stock.indicators.rsi14 ?? 50;
  const rsiPenalty = rsi > 70 ? 2 : rsi < 30 ? 1 : 0;
  return stock.riskScore * 3 + rsiPenalty - Math.min(divYield, 5) * 0.5 - Math.min(Math.max(month, -5), 8) * 0.15 - Math.min(Math.max(year, -20), 20) * 0.05;
}

function sortedCandidates(stocks) {
  return [...stocks].sort((a, b) => candidateScore(a) - candidateScore(b));
}

function nowBuyDecision(stock) {
  const rsi = stock.indicators.rsi14 ?? 50;
  const month = stock.changes.month ?? 0;
  const week = stock.changes.week ?? 0;
  const price = stock.price || 0;
  const sma20 = stock.indicators.sma20 || null;
  const sma60 = stock.indicators.sma60 || null;
  const priceToSma20 = sma20 ? price / sma20 : 1;
  const priceToSma60 = sma60 ? price / sma60 : 1;
  const volumeRatio = stock.indicators.volumeRatio ?? 1;
  const blockers = [];
  const reasons = [];
  let action = "오늘 제외";
  let tone = "danger";
  let buyPct = 0;

  if (stock.verdict === "위험" || stock.entry?.action === "피하기") blockers.push("위험 판정");
  if (rsi >= 75) blockers.push("RSI 과열");
  if (month >= 25) blockers.push("1개월 급등");
  if (week >= 18) blockers.push("1주 급등");
  if (priceToSma20 >= 1.18) blockers.push("20일 평균보다 너무 높음");
  if (volumeRatio >= 3) blockers.push("거래량 쏠림");

  const calmTrend = rsi >= 38 && rsi <= 66
    && month >= -8 && month <= 12
    && priceToSma20 <= 1.05
    && priceToSma60 >= 0.97
    && stock.riskScore <= 3;
  const oversoldBounce = rsi >= 25 && rsi <= 38
    && month >= -18 && month <= 4
    && priceToSma20 <= 1.03
    && stock.riskScore <= 6;
  const cautiousEntry = rsi > 38 && rsi <= 70
    && month > 12 && month <= 20
    && priceToSma20 <= 1.1
    && stock.riskScore <= 4;

  if (!blockers.length && calmTrend) {
    action = "지금 1차 가능";
    tone = "good";
    buyPct = 20;
    reasons.push("과열이 심하지 않고 20/60일 평균과 괴리가 작습니다.");
  } else if (!blockers.length && oversoldBounce) {
    action = "반등 베팅 소액";
    tone = "watch";
    buyPct = 10;
    reasons.push("많이 눌린 구간이라 1주 맛보기만 가능합니다.");
  } else if (!blockers.length && cautiousEntry) {
    action = "추격 말고 소액";
    tone = "warn";
    buyPct = 10;
    reasons.push("추세는 살아 있지만 이미 오른 편이라 작게만 접근합니다.");
  }

  if (!reasons.length && blockers.length) reasons.push(`${blockers.slice(0, 2).join(", ")} 때문에 지금은 제외합니다.`);
  if (!reasons.length) reasons.push("조건이 애매해서 매수 후보에서 뒤로 미룹니다.");
  if (sma20) reasons.push(`현재가는 20일 평균 대비 ${fmt((priceToSma20 - 1) * 100, 1)}%입니다.`);

  const score = (tone === "good" ? 0 : tone === "watch" ? 10 : tone === "warn" ? 20 : 100)
    + stock.riskScore * 4
    + Math.max(0, rsi - 62) * 0.8
    + Math.max(0, month - 8) * 0.6
    + Math.max(0, priceToSma20 - 1) * 30
    - (tone === "watch" ? Math.max(0, 35 - rsi) * 0.4 : 0);

  return { action, tone, buyPct, reasons, blockers, score };
}

function nowBuyCandidates(stocks) {
  return [...stocks]
    .map((stock) => ({ stock, decision: nowBuyDecision(stock) }))
    .sort((a, b) => a.decision.score - b.decision.score);
}

function allocationWeight(stock) {
  const month = stock.changes.month ?? 0;
  const year = stock.changes.year ?? 0;
  const divYield = stock.dividend.dividendYieldPct ?? 0;
  const rsi = stock.indicators.rsi14 ?? 50;
  const trendBonus = (month > 0 ? 0.8 : 0) + (year > 0 ? 0.6 : 0);
  const dividendBonus = Math.min(divYield, 5) * 0.22;
  const riskPenalty = stock.riskScore * 0.45;
  const rsiPenalty = rsi > 72 ? 1.2 : rsi < 28 ? 0.6 : 0;
  return Math.max(0.15, 4 + trendBonus + dividendBonus - riskPenalty - rsiPenalty);
}

function allocationCandidates(stocks) {
  return sortedCandidates(stocks)
    .filter((stock) => stock.verdict !== "위험")
    .filter((stock) => (stock.indicators.rsi14 ?? 50) < 78);
}

function preBuyCheck(stock) {
  const rsi = stock.indicators.rsi14 ?? 50;
  const month = stock.changes.month ?? 0;
  const volumeRatio = stock.indicators.volumeRatio ?? 1;
  const badNews = (stock.news || []).filter((item) => item.sentiment === "악재").length;
  const blockers = [];
  const cautions = [];
  const positives = [];

  if (stock.verdict === "위험" || stock.entry?.action === "피하기") blockers.push("앱의 기본 판정이 위험/피하기입니다.");
  if (rsi >= 75) blockers.push(`RSI가 ${fmt(rsi, 1)}로 과열 구간입니다.`);
  if (month >= 18) blockers.push(`최근 1개월에 ${fmt(month, 1)}% 올라 추격매수 위험이 큽니다.`);
  if (badNews >= 2) blockers.push("최근 뉴스에 악재가 여러 개 잡혔습니다.");

  if (stock.entry?.action === "대기") cautions.push("진입 판단이 대기라서 오늘 바로 들어갈 이유가 약합니다.");
  if (rsi >= 68 && rsi < 75) cautions.push(`RSI가 ${fmt(rsi, 1)}로 다소 높은 편입니다.`);
  if (month >= 8 && month < 18) cautions.push(`최근 1개월에 ${fmt(month, 1)}% 상승해 분할 접근이 낫습니다.`);
  if (volumeRatio >= 2.5) cautions.push(`거래량이 20일 평균의 ${fmt(volumeRatio, 1)}배라 단기 변동성이 클 수 있습니다.`);
  if (badNews === 1) cautions.push("최근 뉴스에 악재가 하나 있어 확인이 필요합니다.");

  if (stock.entry?.action === "진입 가능") positives.push("진입 판단은 가능 쪽입니다.");
  if (stock.riskScore <= 3) positives.push(`위험점수 ${stock.riskScore}로 낮은 편입니다.`);
  if (rsi >= 35 && rsi <= 65) positives.push(`RSI ${fmt(rsi, 1)}로 과열/침체가 심하지 않습니다.`);
  if (month > -8 && month < 8) positives.push("최근 1개월 움직임이 과하게 치우치지 않았습니다.");

  let action = "소액 분할 가능";
  let tone = "watch";
  if (blockers.length) {
    action = "오늘은 대기";
    tone = "danger";
  } else if (cautions.length >= 2 || stock.entry?.action === "분할만") {
    action = "분할매수만";
    tone = "warn";
  } else if (positives.length >= 3) {
    action = "소액 진입 가능";
    tone = "good";
  }

  const amount = Number($("allocationAmount")?.value || $("investmentKrw")?.value || 0);
  const maxPct = Math.max(10, Math.min(60, Number($("maxPositionPct")?.value || 35)));
  const firstBuyPct = tone === "good" ? Math.min(maxPct, 25) : tone === "warn" ? Math.min(maxPct, 15) : 0;
  const firstBuyWon = amount * firstBuyPct / 100;
  const fx = stock.currency === "USD" ? 1350 : 1;
  const qty = firstBuyWon > 0 ? Math.floor(firstBuyWon / ((stock.price || 1) * fx)) : 0;

  return { action, tone, blockers, cautions, positives, firstBuyPct, firstBuyWon, qty };
}

function plannedAllocationRows(candidates, pcts, amount) {
  return candidates.map((stock, index) => {
    const pctValue = pcts[index];
    const won = amount * pctValue / 100;
    const fx = stock.currency === "USD" ? 1350 : 1;
    const qty = Math.floor(won / ((stock.price || 1) * fx));
    const dividendYield = stock.dividend.dividendYieldPct || 0;
    const withholding = stock.currency === "USD" ? 0.85 : 0.846;
    return {
      stock,
      pctValue,
      won,
      qty,
      afterTaxDividend: won * dividendYield / 100 * withholding,
    };
  });
}

function setMarketMode() {
  state.marketMode = isKoreanMode() ? "KR" : "US";
  const isKr = state.marketMode === "KR";
  document.body.dataset.market = state.marketMode;
  $("usPlanner").classList.toggle("hidden", isKr);
  $("krPlanner").classList.toggle("hidden", !isKr);
  $("basketButtons").classList.toggle("hidden", isKr);
  $("symbolsLabel").textContent = isKr ? "한국 종목명 또는 6자리 코드" : "미국 티커 또는 ETF 코드";
  $("safetyTitle").textContent = isKr ? "한국주식 초보자 안전장치" : "초보자 안전장치";
  $("safetyRules").innerHTML = isKr
    ? `
      <li>종목명만 보고 사지 말고 업종, 실적, 배당, 최근 급등 여부를 같이 봅니다.</li>
      <li>코스닥 중소형주는 변동성이 커서 처음에는 대표주/ETF 중심으로 봅니다.</li>
      <li>국내 배당은 보통 15.4% 원천징수 후 입금된다고 단순 가정합니다.</li>
      <li>테마주, 뉴스 급등주는 모의매수로 먼저 관찰합니다.</li>
    `
    : `
      <li>처음부터 목돈을 한 번에 넣지 말고 3~6회로 나눠서 진입합니다.</li>
      <li>개별주는 전체 투자금의 작은 일부로 제한하고, 핵심은 ETF로 둡니다.</li>
      <li>위험/주의 판정 종목은 “왜 사야 하는지”를 기록하기 전에는 매수하지 않습니다.</li>
      <li>대출, 생활비, 1년 안에 쓸 돈은 투자금에서 제외합니다.</li>
    `;
  document.querySelectorAll("[data-market-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.marketTab === $("market").value);
  });
}

function renderSearchResults(items) {
  const target = $("searchResults");
  if (!items.length) {
    target.classList.remove("hidden");
    target.innerHTML = `<div class="search-empty">검색 결과가 없습니다. 종목명이나 티커를 조금 다르게 입력해보세요.</div>`;
    return;
  }
  target.classList.remove("hidden");
  target.innerHTML = items.map((item) => `
    <button class="search-item" data-search-symbol="${item.symbol}">
      <strong>${item.name}</strong>
      <span>${item.symbol} · ${item.market || "-"} · ${item.type || "종목"}</span>
    </button>
  `).join("");
  document.querySelectorAll("[data-search-symbol]").forEach((button) => {
    button.addEventListener("click", () => {
      $("market").value = "custom";
      $("symbols").disabled = false;
      $("symbols").value = button.dataset.searchSymbol;
      $("searchResults").classList.add("hidden");
      setMarketMode();
      analyze();
    });
  });
}

async function searchStocks() {
  const query = $("stockSearch").value.trim();
  if (!query) {
    $("searchResults").classList.add("hidden");
    return;
  }
  $("searchResults").classList.remove("hidden");
  $("searchResults").innerHTML = `<div class="search-empty">검색 중...</div>`;
  try {
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    const data = await response.json();
    renderSearchResults(data.results || []);
  } catch (error) {
    $("searchResults").innerHTML = `<div class="search-empty">검색에 실패했습니다. 잠시 후 다시 시도해주세요.</div>`;
  }
}

function savePaper() {
  localStorage.setItem("paperTrades", JSON.stringify(state.paper));
}

function filteredStocks() {
  const hideRisky = $("hideRisky").checked;
  const minMonth = Number($("minMonth").value || -100);
  const maxRsi = Number($("maxRsi").value || 100);
  const minYield = Number($("minYield").value || 0);
  const maxRisk = Number($("maxRisk").value || 99);
  const minPrice = $("minPrice").value === "" ? 0 : Number($("minPrice").value);
  const maxPrice = $("maxPrice").value === "" ? Infinity : Number($("maxPrice").value);
  return state.stocks.filter((stock) => {
    const month = stock.changes.month ?? -999;
    const rsi = stock.indicators.rsi14 ?? 0;
    const divYield = stock.dividend.dividendYieldPct ?? 0;
    if (hideRisky && stock.verdict === "위험") return false;
    if (state.entryFilter === "CANDIDATE" && !["진입 가능", "분할만"].includes(stock.entry?.action)) return false;
    if (state.entryFilter !== "ALL" && state.entryFilter !== "CANDIDATE" && stock.entry?.action !== state.entryFilter) return false;
    return month >= minMonth
      && rsi <= maxRsi
      && divYield >= minYield
      && stock.riskScore <= maxRisk
      && stock.price >= minPrice
      && stock.price <= maxPrice;
  });
}

function pagedStocks(rows) {
  const totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
  state.page = Math.min(Math.max(1, state.page), totalPages);
  const start = (state.page - 1) * state.pageSize;
  return {
    totalPages,
    start,
    rows: rows.slice(start, start + state.pageSize),
  };
}

function resetPageAndRender() {
  state.page = 1;
  renderTable();
}

function setEntryFilter(value) {
  state.entryFilter = value;
  document.querySelectorAll("[data-entry-filter]").forEach((button) => {
    button.classList.toggle("active", button.dataset.entryFilter === value);
  });
  resetPageAndRender();
}

function portfolioTaxEstimate(rawProfit) {
  const usedDeduction = Number($("usedDeduction").value || 0);
  const available = Math.max(2500000 - usedDeduction, 0);
  const taxable = Math.max(rawProfit - available, 0);
  return taxable * 0.22;
}

function updateMetrics(stocks = filteredStocks()) {
  $("countMetric").textContent = `${stocks.length}/${state.stocks.length}`;
  $("riskMetric").textContent = stocks.filter((s) => ["위험", "주의"].includes(s.verdict)).length;
  const monthValues = stocks.map((s) => s.changes.month).filter((v) => v !== null && v !== undefined);
  const avg = monthValues.length ? monthValues.reduce((a, b) => a + b, 0) / monthValues.length : null;
  $("avgMetric").innerHTML = avg === null ? "-" : pct(avg);

  const investment = Number($("investmentKrw").value || 0);
  const perStock = stocks.length ? investment / stocks.length : 0;
  const expectedDiv = stocks.reduce((sum, stock) => {
    const y = stock.dividend.dividendYieldPct || 0;
    const withholding = stock.currency === "USD" ? 0.85 : 0.846;
    return sum + perStock * (y / 100) * withholding;
  }, 0);
  $("divMetric").textContent = expectedDiv ? krw(expectedDiv) : "-";

  const totalProfit = state.paper.reduce((sum, trade) => {
    const stock = state.stocks.find((item) => item.symbol === trade.symbol);
    if (!stock) return sum;
    return sum + (stock.price - trade.buyPrice) * trade.quantity * (stock.currency === "USD" ? trade.fxRate || 1350 : 1);
  }, 0);
  const tax = portfolioTaxEstimate(totalProfit);
  const afterTax = totalProfit - tax;
  $("paperMetric").innerHTML = totalProfit === 0 ? "-" : `<span class="${afterTax >= 0 ? "up" : "down"}">${krw(afterTax)}</span>`;
  renderAllocationPlan(stocks);
}

function drawReturnChart(stocks) {
  const container = $("returnChart");
  if (!container) return;
  if (!stocks.length) {
    container.innerHTML = `<div class="chart-empty">표시할 종목이 없습니다.</div>`;
    return;
  }
  const ordered = [...stocks].sort((a, b) => (b.changes.month ?? -999) - (a.changes.month ?? -999)).slice(0, 18);
  const maxAbs = Math.max(1, ...ordered.map((stock) => Math.abs(stock.changes.month ?? 0)));
  container.innerHTML = ordered.map((stock) => {
    const value = stock.changes.month ?? 0;
    const width = Math.max(4, Math.abs(value) / maxAbs * 100);
    return `
      <button class="bar-row" data-chart-symbol="${stock.symbol}" title="${displayTitle(stock)} 최근 1개월 ${fmt(value)}%">
        <span class="bar-name"><strong>${displayTitle(stock)}</strong><em>${stock.symbol}</em></span>
        <span class="bar-track ${value < 0 ? "negative" : "positive"}"><span class="bar-fill" style="width:${width}%"></span></span>
        <span class="bar-value ${value >= 0 ? "up" : "down"}">${value >= 0 ? "+" : ""}${fmt(value)}%</span>
      </button>
    `;
  }).join("");
  bindChartButtons();
}

function drawRiskYieldChart(stocks) {
  const container = $("riskYieldChart");
  if (!container) return;
  if (!stocks.length) {
    container.innerHTML = `<div class="chart-empty">표시할 종목이 없습니다.</div>`;
    return;
  }
  const groups = [
    { title: "낮은 위험 · 배당 있음", test: (s) => s.riskScore <= 3 && (s.dividend.dividendYieldPct || 0) >= 1 },
    { title: "낮은 위험 · 성장형", test: (s) => s.riskScore <= 3 && (s.dividend.dividendYieldPct || 0) < 1 },
    { title: "주의 · 배당 있음", test: (s) => s.riskScore > 3 && s.riskScore <= 6 && (s.dividend.dividendYieldPct || 0) >= 1 },
    { title: "주의 · 성장형", test: (s) => s.riskScore > 3 && s.riskScore <= 6 && (s.dividend.dividendYieldPct || 0) < 1 },
  ];
  container.innerHTML = groups.map((group) => {
    const items = stocks.filter(group.test).slice(0, 6);
    return `
      <div class="risk-bucket">
        <h3>${group.title}</h3>
        ${items.length ? items.map((stock) => `
          <button data-chart-symbol="${stock.symbol}" class="risk-item">
            <strong>${displayTitle(stock)}</strong>
            <span>위험 ${stock.riskScore} · 배당 ${fmt(stock.dividend.dividendYieldPct)}%</span>
          </button>
        `).join("") : `<p>해당 없음</p>`}
      </div>
    `;
  }).join("");
  bindChartButtons();
}

function drawDividendChart(stocks) {
  const container = $("dividendChart");
  if (!container) return;
  if (!stocks.length) {
    container.innerHTML = `<div class="chart-empty">표시할 종목이 없습니다.</div>`;
    return;
  }
  const investment = Number($("investmentKrw").value || 0);
  const perStock = stocks.length ? investment / stocks.length : 0;
  const rows = stocks.map((stock) => {
    const y = stock.dividend.dividendYieldPct || 0;
    const withholding = stock.currency === "USD" ? 0.85 : 0.846;
    return { stock, value: perStock * (y / 100) * withholding };
  }).sort((a, b) => b.value - a.value).slice(0, 18);
  const max = Math.max(1, ...rows.map((row) => row.value));
  container.innerHTML = rows.map(({ stock, value }) => `
    <button class="bar-row" data-chart-symbol="${stock.symbol}" title="${displayTitle(stock)} 예상 세후 연 배당 ${krw(value)}">
      <span class="bar-name"><strong>${displayTitle(stock)}</strong><em>${stock.symbol}</em></span>
      <span class="bar-track dividend"><span class="bar-fill" style="width:${Math.max(4, value / max * 100)}%"></span></span>
      <span class="bar-value">${krw(value)}</span>
    </button>
  `).join("");
  bindChartButtons();
}

function renderOverviewCharts(stocks = filteredStocks()) {
  drawReturnChart(stocks);
  drawRiskYieldChart(stocks);
  drawDividendChart(stocks);
  renderCandidatePicks(stocks);
  renderWatchlist();
}

function bindChartButtons() {
  document.querySelectorAll("[data-chart-symbol]").forEach((button) => {
    button.addEventListener("click", () => selectStock(button.dataset.chartSymbol));
  });
}

function saveWatchlist() {
  localStorage.setItem("watchlist", JSON.stringify(state.watchlist));
}

function saveThesis() {
  localStorage.setItem("buyThesis", JSON.stringify(state.thesis));
}

function watchSnapshot(stock) {
  return {
    symbol: stock.symbol,
    name: displayTitle(stock),
    subtitle: displaySubtitle(stock),
    price: stock.price,
    currency: stock.currency,
    verdict: stock.verdict,
    entry: stock.entry?.action || "-",
    riskScore: stock.riskScore,
    rsi: stock.indicators.rsi14 ?? null,
    month: stock.changes.month ?? null,
    savedAt: new Date().toISOString(),
  };
}

function toggleWatch(symbol) {
  const stock = state.stocks.find((item) => item.symbol === symbol);
  if (!stock) return;
  const exists = state.watchlist.some((item) => item.symbol === symbol);
  state.watchlist = exists
    ? state.watchlist.filter((item) => item.symbol !== symbol)
    : [watchSnapshot(stock), ...state.watchlist.filter((item) => item.symbol !== symbol)].slice(0, 30);
  saveWatchlist();
  renderWatchlist();
  if (state.selected?.symbol === symbol) selectStock(symbol);
}

function renderWatchlist() {
  const target = $("watchList");
  if (!target) return;
  if (!state.watchlist.length) {
    target.innerHTML = `<div class="empty">종목 상세 리포트에서 관심 저장을 누르면 여기에 모입니다.</div>`;
    return;
  }
  target.innerHTML = state.watchlist.map((item) => {
    const live = state.stocks.find((stock) => stock.symbol === item.symbol);
    const priceNow = live?.price ?? item.price;
    const change = item.price ? ((priceNow - item.price) / item.price) * 100 : null;
    return `
      <button class="watch-item" data-watch-symbol="${escapeHtml(item.symbol)}">
        <span class="watch-main"><strong>${escapeHtml(live ? displayTitle(live) : item.name)}</strong><em>${escapeHtml(item.symbol)} · 저장가 ${fmt(item.price)} ${escapeHtml(item.currency)}</em></span>
        <span class="watch-pill ${entryClass(live?.entry?.action || item.entry)}">${escapeHtml(live?.entry?.action || item.entry)}</span>
        <span class="${change === null || change >= 0 ? "up" : "down"}">${change === null ? "-" : `${change >= 0 ? "+" : ""}${fmt(change)}%`}</span>
        <span>위험 ${live?.riskScore ?? item.riskScore}</span>
        <span>${new Date(item.savedAt).toLocaleDateString("ko-KR")}</span>
        <span class="watch-remove" data-remove-watch="${escapeHtml(item.symbol)}">삭제</span>
      </button>
    `;
  }).join("");
  document.querySelectorAll("[data-watch-symbol]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (event.target.dataset.removeWatch) return;
      const symbol = button.dataset.watchSymbol;
      if (state.stocks.some((stock) => stock.symbol === symbol)) selectStock(symbol);
      else $("symbols").value = symbol;
    });
  });
  document.querySelectorAll("[data-remove-watch]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleWatch(button.dataset.removeWatch);
    });
  });
}

function renderCandidatePicks(stocks = filteredStocks()) {
  const target = $("candidatePicks");
  if (!target) return;
  if (!stocks.length) {
    target.innerHTML = `<div class="empty">조건에 맞는 후보가 없습니다. 필터를 조금 느슨하게 해보세요.</div>`;
    return;
  }
  const amount = Number($("allocationAmount")?.value || $("investmentKrw")?.value || 0);
  const ranked = nowBuyCandidates(stocks);
  const actionable = ranked.filter(({ decision }) => decision.tone !== "danger").slice(0, 5);
  const rows = actionable.length ? actionable : ranked.slice(0, 5);
  target.innerHTML = rows.map(({ stock, decision }, index) => {
    const firstBuyWon = amount && decision.buyPct ? amount * decision.buyPct / 100 : 0;
    const fx = stock.currency === "USD" ? 1350 : 1;
    const qty = firstBuyWon ? Math.max(1, Math.floor(firstBuyWon / ((stock.price || 1) * fx))) : 0;
    return `
    <button class="candidate-card now-${decision.tone}" data-chart-symbol="${stock.symbol}">
      <span class="candidate-rank">${index + 1}</span>
      <span class="candidate-title"><strong>${displayTitle(stock)}</strong><em>${displaySubtitle(stock)}</em></span>
      <span class="now-action ${decision.tone}">${decision.action}</span>
      <p>${decision.reasons[0]}</p>
      <span class="candidate-stats">현재 ${money(stock, stock.price)} · 1개월 ${stock.changes.month === null ? "-" : `${fmt(stock.changes.month)}%`} · RSI ${fmt(stock.indicators.rsi14)} · 위험 ${stock.riskScore}</span>
      <span class="candidate-buy">${decision.buyPct ? `예시: 투자금의 ${decision.buyPct}%${qty ? `, 대략 ${qty.toLocaleString("ko-KR")}주` : ""}` : "오늘은 매수 후보 아님"}</span>
    </button>
  `;
  }).join("");
  bindChartButtons();
}

function renderAllocationPlan(stocks = filteredStocks()) {
  const target = $("allocationPlan");
  if (!target) return;
  const amount = Number($("allocationAmount")?.value || $("investmentKrw").value || 0);
  const count = Math.max(2, Math.min(10, Number($("allocationCount")?.value || 5)));
  const maxPct = Math.max(10, Math.min(60, Number($("maxPositionPct")?.value || 35)));
  const holdingMonths = Math.max(1, Math.min(60, Number($("holdingMonths")?.value || 12)));
  const candidates = allocationCandidates(stocks).slice(0, count);

  if (!amount || amount <= 0) {
    target.innerHTML = `<div class="empty">투자할 금액을 입력하면 배분 예시가 나옵니다.</div>`;
    return;
  }
  if (!candidates.length) {
    target.innerHTML = `<div class="empty">현재 필터 기준으로 배분할 만한 후보가 부족합니다. 위험 제외를 풀거나 ETF/대표주 목록을 다시 분석해보세요.</div>`;
    return;
  }

  let weights = candidates.map((stock) => allocationWeight(stock));
  let total = weights.reduce((sum, value) => sum + value, 0);
  let pcts = weights.map((value) => value / total * 100);
  for (let loop = 0; loop < 6; loop += 1) {
    const overflow = pcts.reduce((sum, pctValue) => sum + Math.max(0, pctValue - maxPct), 0);
    if (overflow <= 0.01) break;
    pcts = pcts.map((pctValue) => Math.min(pctValue, maxPct));
    const under = pcts.map((pctValue, index) => ({ index, room: Math.max(0, maxPct - pctValue) })).filter((item) => item.room > 0);
    const roomTotal = under.reduce((sum, item) => sum + item.room, 0);
    under.forEach((item) => {
      pcts[item.index] += overflow * (item.room / roomTotal);
    });
  }
  const pctTotal = pcts.reduce((sum, value) => sum + value, 0);
  pcts = pcts.map((value) => value / pctTotal * 100);
  const rows = plannedAllocationRows(candidates, pcts, amount);
  const expectedReturnPct = Number($("expectedReturnPct")?.value || 0);
  const expectedProfit = amount * expectedReturnPct / 100;
  const stressLoss = amount * 0.05;
  const annualDividend = rows.reduce((sum, row) => sum + row.afterTaxDividend, 0);
  const top = rows[0];
  const topNames = rows.slice(0, Math.min(3, rows.length)).map((row) => displayTitle(row.stock)).join(", ");

  target.innerHTML = `
    <div class="allocation-conclusion">
      <div>
        <span>오늘의 결론</span>
        <strong>${top ? `${displayTitle(top.stock)} 중심으로 ${rows.length}개 분산` : "분산 후보 없음"}</strong>
        <p>${topNames} 순서로 먼저 검토하세요. 이 박스는 매수 지시가 아니라, 현재 필터와 입력값으로 만든 보수적 실행 예시입니다.</p>
      </div>
      <div class="conclusion-metrics">
        <div><span>투자금</span><strong>${krw(amount)}</strong></div>
        <div><span>가정 수익</span><strong>${expectedReturnPct ? krw(expectedProfit) : "-"}</strong><em>${expectedReturnPct ? `${holdingMonths}개월 동안 ${fmt(expectedReturnPct)}% 상승 시` : "예상 수익률 입력 필요"}</em></div>
        <div><span>세후 연 배당</span><strong>${annualDividend ? krw(annualDividend) : "-"}</strong><em>현재 배당률 기준</em></div>
        <div><span>-5% 흔들림</span><strong class="down">-${krw(stressLoss)}</strong><em>감당 가능 여부 확인</em></div>
      </div>
    </div>
    <div class="allocation-note">
      <strong>추천 방식</strong>
      <span>위험 종목은 제외하고, 위험점수·RSI·최근 추세·배당률을 섞어 분산했습니다. 수익 보장이 아니라 첫 매수 계획용 가이드입니다.</span>
    </div>
    ${rows.map(({ stock, pctValue, won, qty }) => {
      return `
        <button class="allocation-row" data-chart-symbol="${stock.symbol}">
          <span class="allocation-main"><strong>${displayTitle(stock)}</strong><em>${displaySubtitle(stock)}</em></span>
          <span class="allocation-bar"><span style="width:${pctValue}%"></span></span>
          <span class="allocation-money">${krw(won)}</span>
          <span class="allocation-pct">${fmt(pctValue, 1)}%</span>
          <span class="allocation-qty">대략 ${qty.toLocaleString("ko-KR")}주</span>
        </button>
      `;
    }).join("")}
  `;
  bindChartButtons();
}

function renderBaskets() {
  if (state.marketMode === "KR") {
    $("basketButtons").innerHTML = "";
    return;
  }
  $("basketButtons").innerHTML = state.baskets.map((basket) => `
    <button class="basket-btn" data-symbols="${basket.symbols.join(", ")}">
      <strong>${basket.name}</strong>
      <span>${basket.note}</span>
    </button>
  `).join("");
  document.querySelectorAll("[data-symbols]").forEach((button) => {
    button.addEventListener("click", () => {
      $("market").value = "custom";
      $("symbols").disabled = false;
      $("symbols").value = button.dataset.symbols;
      analyze();
    });
  });
}

function renderTable() {
  const rows = filteredStocks();
  const pageData = pagedStocks(rows);
  $("stockRows").innerHTML = pageData.rows.length ? pageData.rows.map((stock) => `
    <tr data-symbol="${stock.symbol}">
      <td>
        <div class="symbol-cell">
          <strong>${displayTitle(stock)}</strong>
          <span>${displaySubtitle(stock)}</span>
        </div>
      </td>
      <td><span class="badge ${badgeClass(stock.verdict)}">${stock.verdict}</span></td>
      <td><span class="entry-pill ${entryClass(stock.entry?.action)}">${stock.entry?.action || "-"}</span></td>
      <td>${money(stock, stock.price)}</td>
      <td>${pct(stock.changes.month)}</td>
      <td>${pct(stock.changes.year)}</td>
      <td>${fmt(stock.indicators.rsi14)}</td>
      <td>${compact(stock.indicators.currentVolume)}</td>
      <td>${fmt(stock.dividend.dividendYieldPct)}%</td>
      <td>${stock.riskScore}</td>
      <td><button class="mini-btn" data-paper="${stock.symbol}">모의매수</button></td>
    </tr>
  `).join("") : `
    <tr>
      <td colspan="11">
        <div class="loading-row">조건에 맞는 종목이 없습니다. 가격이나 위험 필터를 조금 넓혀보세요.</div>
      </td>
    </tr>
  `;

  document.querySelectorAll("tr[data-symbol]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.dataset.paper) return;
      selectStock(row.dataset.symbol);
    });
  });

  document.querySelectorAll("[data-paper]").forEach((button) => {
    button.addEventListener("click", () => addPaperTrade(button.dataset.paper));
  });

  renderPagination(rows.length, pageData.totalPages, pageData.start, pageData.rows.length);
  updateMetrics(rows);
  renderOverviewCharts(rows);
}

function renderPagination(totalRows, totalPages, start, pageCount) {
  const target = $("pagination");
  if (!target) return;
  if (!totalRows) {
    target.innerHTML = `
      <span>표시할 종목이 없습니다.</span>
      <div class="pagination-buttons">
        <button type="button" disabled>이전</button>
        <button type="button" disabled>다음</button>
      </div>
    `;
    return;
  }

  const end = start + pageCount;
  target.innerHTML = `
    <span>${start + 1}-${end} / ${totalRows}개 · ${state.page}/${totalPages}페이지</span>
    <div class="pagination-buttons">
      <button id="prevPage" type="button" ${state.page <= 1 ? "disabled" : ""}>이전</button>
      <button id="nextPage" type="button" ${state.page >= totalPages ? "disabled" : ""}>다음</button>
    </div>
  `;

  $("prevPage")?.addEventListener("click", () => {
    state.page -= 1;
    renderTable();
  });
  $("nextPage")?.addEventListener("click", () => {
    state.page += 1;
    renderTable();
  });
}

function renderLoadingState(message) {
  $("stockRows").innerHTML = `
    <tr>
      <td colspan="11">
        <div class="loading-row">${message}</div>
      </td>
    </tr>
  `;
  $("detail").className = "detail-empty";
  $("detail").textContent = state.marketMode === "KR"
    ? "한국 종목 분석 결과를 불러오는 중입니다. 종목명은 삼성전자처럼 표시됩니다."
    : "분석 결과를 불러오는 중입니다. 미국 300개 샘플은 5~8분 정도 걸릴 수 있습니다.";
  $("countMetric").textContent = "0";
  $("riskMetric").textContent = "0";
  $("avgMetric").textContent = "-";
  $("divMetric").textContent = "-";
  $("pagination").innerHTML = "";
  $("candidatePicks").innerHTML = `<div class="empty">분석 중입니다.</div>`;
  renderWatchlist();
  $("returnChart").innerHTML = `<div class="chart-empty">분석 중...</div>`;
  $("riskYieldChart").innerHTML = `<div class="chart-empty">분석 중...</div>`;
  $("dividendChart").innerHTML = `<div class="chart-empty">분석 중...</div>`;
}

function drawChart(canvas, history) {
  const ctx = canvas.getContext("2d");
  const width = canvas.width = canvas.clientWidth * window.devicePixelRatio;
  const height = canvas.height = canvas.clientHeight * window.devicePixelRatio;
  ctx.clearRect(0, 0, width, height);

  const values = history.map((row) => row.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 18 * window.devicePixelRatio;
  const span = max - min || 1;

  ctx.strokeStyle = "#dce3dd";
  ctx.lineWidth = 1 * window.devicePixelRatio;
  for (let i = 1; i < 4; i++) {
    const y = pad + ((height - pad * 2) / 4) * i;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
  }

  ctx.strokeStyle = values[values.length - 1] >= values[0] ? "#1e7a46" : "#b93b3b";
  ctx.lineWidth = 2.5 * window.devicePixelRatio;
  ctx.beginPath();
  values.forEach((value, index) => {
    const x = pad + (index / Math.max(values.length - 1, 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function selectStock(symbol) {
  const stock = state.stocks.find((item) => item.symbol === symbol);
  if (!stock) return;
  state.selected = stock;
  const dividend = stock.dividend;
  const buyCheck = preBuyCheck(stock);
  const thesis = state.thesis[stock.symbol] || {};
  const reasons = thesis.reasons || ["", "", ""];
  const isWatched = state.watchlist.some((item) => item.symbol === stock.symbol);
  const buyCheckItems = [
    ...buyCheck.blockers.map((text) => ({ text, type: "stop" })),
    ...buyCheck.cautions.map((text) => ({ text, type: "caution" })),
    ...buyCheck.positives.map((text) => ({ text, type: "ok" })),
  ].slice(0, 6);
  $("detail").className = "detail";
  $("detail").innerHTML = `
    <div class="price-line">
      <div>
        <h2>${displayTitle(stock)}</h2>
        <p class="muted">${displaySubtitle(stock)}</p>
      </div>
      <strong>${money(stock, stock.price)}</strong>
    </div>
    <canvas id="chart" class="chart"></canvas>
    <div class="detail-actions">
      <button id="watchToggle" type="button" class="ghost">${isWatched ? "관심 해제" : "관심 저장"}</button>
      <button id="saveThesisBtn" type="button">매수 이유 저장</button>
    </div>
    <div class="buy-check ${buyCheck.tone}">
      <div>
        <span>매수 직전 체크</span>
        <strong>${buyCheck.action}</strong>
        <p>${buyCheck.firstBuyWon ? `첫 진입은 최대 ${krw(buyCheck.firstBuyWon)} 정도, 대략 ${buyCheck.qty.toLocaleString("ko-KR")}주 이하로 제한하는 예시입니다.` : "지금은 새로 사기보다 관찰하거나 기존 계획을 다시 확인하는 쪽이 낫습니다."}</p>
      </div>
      <ul>
        ${buyCheckItems.length ? buyCheckItems.map((item) => `<li class="${item.type}">${item.text}</li>`).join("") : `<li class="caution">판단할 데이터가 부족합니다.</li>`}
      </ul>
    </div>
    <div class="thesis-box">
      <div>
        <strong>매수 이유 기록</strong>
        <span>이 4칸을 못 채우면 아직 매수하지 않는 쪽으로 판단합니다.</span>
      </div>
      <label>이유 1<input id="reason1" value="${escapeHtml(reasons[0])}" placeholder="예: ETF라 분산이 충분하다" /></label>
      <label>이유 2<input id="reason2" value="${escapeHtml(reasons[1])}" placeholder="예: 과열이 아니고 장기 보유 목적이다" /></label>
      <label>이유 3<input id="reason3" value="${escapeHtml(reasons[2])}" placeholder="예: 배당/성장 중 어느 쪽을 기대한다" /></label>
      <label class="wide">틀렸을 때 팔 기준<input id="exitRule" value="${escapeHtml(thesis.exitRule || "")}" placeholder="예: 매수 이유가 깨지거나 -10%에서 재검토" /></label>
      <p id="thesisStatus">${thesis.savedAt ? `${new Date(thesis.savedAt).toLocaleString("ko-KR")} 저장됨` : "아직 저장된 매수 이유가 없습니다."}</p>
    </div>
    <div class="stat-grid">
      <div><span>진입 판단</span><strong>${stock.entry?.action || "-"}</strong></div>
      <div><span>판정</span><strong>${stock.verdict}</strong></div>
      <div><span>위험점수</span><strong>${stock.riskScore}</strong></div>
      <div><span>거래량</span><strong>${compact(stock.indicators.currentVolume)}</strong></div>
      <div><span>최근 1년</span><strong>${stock.changes.year === null ? "-" : `${fmt(stock.changes.year)}%`}</strong></div>
      <div><span>세후 배당률</span><strong>${fmt((dividend.dividendYieldPct || 0) * (stock.currency === "USD" ? 0.85 : 0.846))}%</strong></div>
    </div>
    <div class="insight-list">
      <div class="entry-box ${entryClass(stock.entry?.action)}">
        <strong>${stock.entry?.action || "판단 없음"}</strong>
        <span>${stock.entry?.summary || "판단할 데이터가 부족합니다."}</span>
      </div>
      ${(stock.entry?.reasons || []).map((text) => `<div class="insight positive">${text}</div>`).join("")}
      ${(stock.entry?.blockers || []).map((text) => `<div class="insight warning">${text}</div>`).join("")}
      <div class="insight">최근 1년 주당 배당은 ${money(stock, dividend.annualDividend)}이고, ${stock.currency === "KRW" ? "국내 배당은 단순 계산상 15.4% 원천징수 후" : "미국 배당은 단순 계산상 15% 원천징수 후"} ${money(stock, dividend.afterTaxAnnualDividend)} 정도입니다.</div>
      <div class="insight">최근 거래량은 ${compact(stock.indicators.currentVolume)}주, 20일 평균 대비 ${stock.indicators.volumeRatio ? `${fmt(stock.indicators.volumeRatio)}배` : "-"} 수준입니다.</div>
      <div class="news-box">
        <strong>최근 뉴스 빠른 요약</strong>
        ${(stock.news || []).length ? stock.news.map((item) => `
          <a class="news-item ${item.sentiment === "호재" ? "good" : item.sentiment === "악재" ? "danger" : "neutral"}" href="${item.link}" target="_blank" rel="noreferrer">
            <span>${item.sentiment}</span>
            <em>${item.summary}</em>
          </a>
        `).join("") : `<p>가져온 최근 뉴스가 없습니다.</p>`}
      </div>
      <div class="insight">${stock.tax.capitalGainTaxNote}</div>
      <div class="insight">${stock.tax.dividendTaxNote}</div>
      ${stock.warnings.map((text) => `<div class="insight warning">${text}</div>`).join("")}
      ${stock.positives.map((text) => `<div class="insight positive">${text}</div>`).join("")}
      ${stock.beginnerNotes.map((text) => `<div class="insight">${text}</div>`).join("")}
      <div class="insight">초보자 기준: 이 종목을 사야 하는 이유 3개와 틀렸을 때 팔 기준 1개를 적지 못하면 아직 매수하지 않는 편이 낫습니다.</div>
    </div>
  `;
  drawChart($("chart"), stock.history);
  $("watchToggle").addEventListener("click", () => toggleWatch(stock.symbol));
  $("saveThesisBtn").addEventListener("click", () => {
    const savedReasons = [1, 2, 3].map((index) => $(`reason${index}`).value.trim());
    const exitRule = $("exitRule").value.trim();
    state.thesis[stock.symbol] = {
      symbol: stock.symbol,
      name: displayTitle(stock),
      reasons: savedReasons,
      exitRule,
      savedAt: new Date().toISOString(),
    };
    saveThesis();
    $("thesisStatus").textContent = "저장했습니다. 이제 나중에 판단을 복기할 수 있습니다.";
  });
}

function addPaperTrade(symbol) {
  const stock = state.stocks.find((item) => item.symbol === symbol);
  if (!stock) return;
  const quantity = Number(prompt(`${symbol} 모의 매수 수량`, "1"));
  if (!quantity || quantity <= 0) return;
  const fxRate = stock.currency === "USD" ? Number(prompt("적용 환율(원/달러)", "1350")) || 1350 : 1;
  state.paper.push({
    id: crypto.randomUUID(),
    symbol,
    buyPrice: stock.price,
    quantity,
    fxRate,
    currency: stock.currency,
    date: new Date().toISOString().slice(0, 10),
  });
  savePaper();
  renderPaper();
  updateMetrics();
  renderOverviewCharts();
}

function renderPaper() {
  if (!state.paper.length) {
    $("paperTrades").innerHTML = `<div class="empty">아직 모의투자 기록이 없습니다. 종목 옆의 모의매수 버튼으로 시작해보세요.</div>`;
    return;
  }
  $("paperTrades").innerHTML = state.paper.map((trade) => {
    const stock = state.stocks.find((item) => item.symbol === trade.symbol);
    const current = stock?.price;
    const profitPct = current ? ((current - trade.buyPrice) / trade.buyPrice) * 100 : null;
    const rawProfit = current ? (current - trade.buyPrice) * trade.quantity * (trade.currency === "USD" ? trade.fxRate || 1350 : 1) : null;
    const tax = rawProfit && trade.currency === "USD" ? portfolioTaxEstimate(rawProfit) : 0;
    const afterTax = rawProfit === null ? null : rawProfit - tax;
    return `
      <div class="paper-item">
        <strong>${trade.symbol}</strong>
        <span>매수가 ${fmt(trade.buyPrice)}</span>
        <span>수량 ${fmt(trade.quantity, 0)}</span>
        <span>${profitPct === null ? "현재가 갱신 필요" : pct(profitPct)}</span>
        <span>${afterTax === null ? "-" : krw(afterTax)} 세후</span>
        <button class="mini-btn ghost" data-remove="${trade.id}">삭제</button>
      </div>
    `;
  }).join("");

  document.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      state.paper = state.paper.filter((trade) => trade.id !== button.dataset.remove);
      savePaper();
      renderPaper();
      updateMetrics();
      renderOverviewCharts();
    });
  });
}

async function calculateTax() {
  const params = new URLSearchParams({
    investmentKrw: $("investmentKrw").value,
    expectedReturnPct: $("expectedReturnPct").value,
    usedDeduction: $("usedDeduction").value,
    feePct: $("feePct").value,
  });
  const response = await fetch(`/api/tax/us?${params.toString()}`);
  state.tax = await response.json();
  $("taxResult").innerHTML = `
    <div><span>예상 총수익</span><strong>${krw(state.tax.grossGain)}</strong></div>
    <div><span>예상 세금</span><strong>${krw(state.tax.tax)}</strong></div>
    <div><span>세후 수익</span><strong>${krw(state.tax.netGain)}</strong></div>
    <div><span>세후 수익률</span><strong>${fmt(state.tax.netReturnPct)}%</strong></div>
    <p>현재 가정에서는 비용 때문에 약 ${fmt(state.tax.breakEvenReturnPct)}% 이상 올라야 손익분기점을 넘고, 세후 5% 수익을 원하면 대략 ${fmt(state.tax.requiredReturnFor5PctNet)}% 수익률이 필요합니다.</p>
  `;
  updateMetrics();
  renderOverviewCharts();
}

async function analyze() {
  const requestId = ++state.analyzeRequestId;
  const startedAt = Date.now();
  setMarketMode();
  $("loading").textContent = "분석 요청 중...";
  $("analyzeBtn").disabled = true;
  $("analyzeBtn").textContent = "분석 중...";
  const market = $("market").value;
  const symbols = market === "custom" ? $("symbols").value : "";
  const label = $("market").selectedOptions[0]?.textContent || "직접 입력";
  renderLoadingState(`${label} 데이터를 불러오고 있습니다. 잠시만 기다려주세요.`);
  try {
    const params = new URLSearchParams();
    if (symbols) params.set("symbols", symbols);
    if (market !== "custom") params.set("market", market);
    const response = await fetch(`/api/analyze?${params.toString()}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (requestId !== state.analyzeRequestId) return;
    state.stocks = data.results || [];
    state.page = 1;
    state.baskets = data.baskets || [];
    setMarketMode();
    renderBaskets();
    renderTable();
    renderPaper();
    if (state.stocks[0]) selectStock(state.stocks[0].symbol);
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const requested = data.requestedCount || state.stocks.length + (data.errors?.length || 0);
    $("loading").textContent = data.errors?.length
      ? `${state.stocks.length}/${requested}개 완료, ${data.errors.length}개 오류 (${elapsed}초)`
      : `${state.stocks.length}/${requested}개 분석 완료 (${elapsed}초)`;
  } catch (error) {
    if (requestId !== state.analyzeRequestId) return;
    $("loading").textContent = "데이터를 불러오지 못했습니다.";
    $("detail").className = "detail-empty";
    $("detail").textContent = "네트워크나 종목 코드를 확인해주세요. 한국 종목은 예: 005930.KS 형식입니다.";
  } finally {
    if (requestId === state.analyzeRequestId) {
      $("analyzeBtn").disabled = false;
      $("analyzeBtn").textContent = "분석하기";
    }
  }
}

$("analyzeBtn").addEventListener("click", analyze);
$("searchBtn").addEventListener("click", searchStocks);
$("stockSearch").addEventListener("keydown", (event) => {
  if (event.key === "Enter") searchStocks();
});
$("stockSearch").addEventListener("input", () => {
  clearTimeout(window.__stockSearchTimer);
  window.__stockSearchTimer = setTimeout(searchStocks, 450);
});
$("market").addEventListener("change", () => {
  $("symbols").disabled = $("market").value !== "custom";
  setMarketMode();
  if ($("market").value !== "custom") analyze();
});
$("symbols").addEventListener("input", setMarketMode);
document.querySelectorAll("[data-market-tab]").forEach((button) => {
  button.addEventListener("click", () => {
      $("market").value = button.dataset.marketTab;
      $("symbols").disabled = true;
    setMarketMode();
    analyze();
  });
});
["hideRisky", "minMonth", "maxRsi", "minYield", "maxRisk", "minPrice", "maxPrice"].forEach((id) => {
  $(id).addEventListener("input", resetPageAndRender);
});
document.querySelectorAll("[data-entry-filter]").forEach((button) => {
  button.addEventListener("click", () => setEntryFilter(button.dataset.entryFilter));
});
["investmentKrw", "expectedReturnPct", "usedDeduction", "feePct"].forEach((id) => {
  $(id).addEventListener("input", () => {
    calculateTax();
    renderAllocationPlan();
  });
});
["allocationAmount", "allocationCount", "maxPositionPct", "holdingMonths"].forEach((id) => {
  $(id).addEventListener("input", () => renderAllocationPlan());
});
$("clearPaper").addEventListener("click", () => {
  state.paper = [];
  savePaper();
  renderPaper();
  updateMetrics();
  renderOverviewCharts();
});

renderPaper();
renderWatchlist();
setMarketMode();
calculateTax();
analyze();

window.addEventListener("resize", () => {
  if (state.selected) {
    const canvas = $("chart");
    if (canvas) drawChart(canvas, state.selected.history);
  }
});
