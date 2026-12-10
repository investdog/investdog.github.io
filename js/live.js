/* ==========================================================================
   InvestDog Live Engine (v2.2) — 台股盤中即時跳動・多空強弱雷達・20大供應鏈即時重算・五檔明細
   - 瀏覽器直連即時報價與 1 分鐘江波圖（CORS 原生支援，零金鑰、零付費伺服器）
   - 台灣市場慣例：紅漲 (Up) / 綠跌 (Down)，支援除權息參考價與市價鎖漲跌停五檔顯示
   ========================================================================== */

(function () {
  const QUOTE_API = 'https://ws.api.cnyes.com/ws/api/v1/quote/quotes/';
  const CHART_API = 'https://ws.api.cnyes.com/ws/api/v1/charting/history';

  const D = window.INVESTDOG_DATA || { stocks: [], themes: [], marketSummary: {} };
  const stockMap = new Map((D.stocks || []).map(s => [s.ticker, s]));
  const themeMap = new Map((D.themes || []).map(t => [t.slug, t]));

  // 收集全部 20 大供應鏈成分股代號，確保每次輪詢都能即時重算 20 大題材漲跌與領頭羊
  const allThemeTickers = new Set();
  (D.themes || []).forEach(t => {
    const ch = t.chain || {};
    ['up', 'mid', 'down'].forEach(stage => {
      ((ch[stage] && ch[stage].tickers) || []).forEach(code => {
        if (stockMap.has(code)) allThemeTickers.add(code);
      });
    });
  });

  // 預留前 45 大權值與高成交核心股，讓強弱榜與多空雷達涵蓋全場指標股
  const coreLeaderTickers = new Set(
    [...(D.stocks || [])]
      .sort((a, b) => (b.turnoverB || 0) - (a.turnoverB || 0))
      .slice(0, 45)
      .map(s => s.ticker)
  );

  // 判斷目前是否處於台股交易時段（週一至週五 08:30–13:45 台灣時間）
  function getTaipeiClock() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(now);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    const h = Number(map.hour || 0) % 24;
    const m = Number(map.minute || 0);
    const s = Number(map.second || 0);
    const wd = map.weekday || 'Mon';
    const isWeekday = !['Sat', 'Sun'].includes(wd);
    const mins = h * 60 + m;
    const isTrading = isWeekday && mins >= 510 && mins <= 825; // 08:30 ~ 13:45
    const hh = String(h).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return { isTrading, isWeekday, timeStr: `${hh}:${mm}:${ss}`, mins };
  }

  const savedMs = localStorage.getItem('investdog_live_ms');
  const initialClock = getTaipeiClock();

  const live = {
    app: null,
    pollMs: savedMs !== null ? Number(savedMs) : (initialClock.isTrading ? 5000 : 10000),
    timer: null,
    fetching: false,
    tickCount: 0,
    lastSyncStr: '--:--:--',
    isMarketOpen: initialClock.isTrading,
    activeIndexChart: 'TSE01', // 'TSE01' | 'OTC01'
    themeBoardFilter: 'top',   // 'top' | 'all' | 'weak'
    quoteTab: 'watch',         // 'watch' | 'bull' | 'bear' | 'hot' | 'theme'
    selectedThemeSlug: 'cowos',
    openModalTicker: null,
    // 大盤與櫃買即時快照
    indices: {
      TSE01: {
        code: 'TSE01',
        name: '加權指數',
        price: D.marketSummary?.index || 0,
        change: D.marketSummary?.change || 0,
        pct: D.marketSummary?.pct || 0,
        open: D.marketSummary?.open || D.marketSummary?.index || 0,
        high: D.marketSummary?.high || D.marketSummary?.index || 0,
        low: D.marketSummary?.low || D.marketSummary?.index || 0,
        prevClose: D.marketSummary?.prevClose || D.marketSummary?.index || 0,
        turnoverB: (D.marketSummary?.turnoverTrillion || 0) * 10000 * 0.78,
        tickDir: ''
      },
      OTC01: {
        code: 'OTC01',
        name: '櫃買指數',
        price: D.tpexSummary?.index || 302.13,
        change: D.tpexSummary?.change || 0,
        pct: D.tpexSummary?.pct || 0,
        open: D.tpexSummary?.index || 302.13,
        high: D.tpexSummary?.index || 302.13,
        low: D.tpexSummary?.index || 302.13,
        prevClose: D.tpexSummary?.index || 302.13,
        turnoverB: (D.marketSummary?.turnoverTrillion || 0) * 10000 * 0.22,
        tickDir: ''
      }
    },
    quotes: new Map(), // ticker -> raw parsed quote object
    bullBear: null,
    chartCache: new Map()
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtPct(v) {
    const n = Number(v || 0);
    return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
  }

  function fmtPrice(v) {
    const n = Number(v || 0);
    if (!n) return '-';
    return n >= 100 ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function dirCls(v) {
    return v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  }

  function pctBadgeHtml(s) {
    const pct = Number(s.pct || 0);
    if (s.isLimitUp || pct >= 9.75) return `<span class="badge-limit-up num">▲ 漲停 ${fmtPct(pct)}</span>`;
    if (s.isLimitDown || pct <= -9.75) return `<span class="badge-limit-down num">▼ 跌停 ${fmtPct(pct)}</span>`;
    const cls = pct > 0 ? 'badge-up' : pct < 0 ? 'badge-down' : 'badge-flat';
    return `<span class="${cls} num">${fmtPct(pct)}</span>`;
  }

  function trendBadgeHtml(trendState) {
    if (trendState === '多頭排列') return `<span class="badge-up">▲ 多頭排列</span>`;
    if (trendState === '偏多整理') return `<span class="badge-up" style="opacity:0.85">↗ 偏多整理</span>`;
    if (trendState === '空頭排列') return `<span class="badge-down">▼ 空頭排列</span>`;
    if (trendState === '偏空弱勢') return `<span class="badge-down" style="opacity:0.85">↘ 偏空弱勢</span>`;
    return `<span class="badge-flat">↔ 區間盤整</span>`;
  }

  // 計算單一個股「盤中即時多空強弱分數 (0–100)」與均線位階動態更新
  function calcStockStrength(s) {
    const price = Number(s.close || 0);
    const ma5 = Number(s.ma5 || price);
    const ma10 = Number(s.ma10 || price);
    const ma20 = Number(s.ma20 || price);
    const ma60 = Number(s.ma60 || price);

    // 動態重算盤中均線排列狀態
    if (price > 0 && s.ma5 && s.ma10 && s.ma20 && s.ma60) {
      if (price > ma5 && ma5 > ma10 && ma10 > ma20 && ma20 > ma60) s.trendState = '多頭排列';
      else if (price < ma5 && ma5 < ma10 && ma10 < ma20 && ma20 < ma60) s.trendState = '空頭排列';
      else if (price >= ma20 && price >= ma5) s.trendState = '偏多整理';
      else if (price < ma20 && price < ma5) s.trendState = '偏空弱勢';
      else s.trendState = '區間盤整';
      s.bias20 = Number((((price - ma20) / Math.max(0.01, ma20)) * 100).toFixed(2));
      s.ma60Above = price >= ma60;
    }

    let score = 50;
    // 1. 均線位階權重 (±20 分)
    if (price >= ma5) score += 5; else score -= 5;
    if (price >= ma10) score += 4; else score -= 4;
    if (price >= ma20) score += 6; else score -= 6;
    if (price >= ma60) score += 5; else score -= 5;

    // 2. 盤中漲跌幅動能 (±18 分)
    const pct = Number(s.pct || 0);
    score += Math.max(-18, Math.min(18, pct * 2.4));

    // 3. 內外盤主動買賣力道 (±8 分)
    const outerPct = s.liveOuterPct != null ? Number(s.liveOuterPct) : null;
    if (outerPct !== null && (s.liveOuterLots + s.liveInnerLots) > 0) {
      score += Math.max(-8, Math.min(8, (outerPct - 50) * 0.28));
    }

    // 4. 當日高低位階 (±4 分)
    if (s.liveHigh && s.liveLow && s.liveHigh > s.liveLow) {
      const pos = (price - s.liveLow) / (s.liveHigh - s.liveLow); // 0..1
      score += (pos - 0.5) * 8;
    }

    score = Math.max(2, Math.min(99, Math.round(score)));
    let label = '多空拉鋸';
    let shortLabel = '拉鋸';
    let cls = 'flat';
    let barCol = 'var(--accent)';
    if (score >= 74) {
      label = '多頭強攻'; shortLabel = '強多'; cls = 'up'; barCol = 'var(--up-text)';
    } else if (score >= 57) {
      label = '偏多站穩'; shortLabel = '偏多'; cls = 'up'; barCol = 'var(--up-text)';
    } else if (score <= 26) {
      label = '空頭破位'; shortLabel = '弱空'; cls = 'down'; barCol = 'var(--down-text)';
    } else if (score <= 43) {
      label = '偏空承壓'; shortLabel = '偏空'; cls = 'down'; barCol = 'var(--down-text)';
    }

    s.liveStrength = { score, label, shortLabel, cls, barCol };
    return s.liveStrength;
  }

  function renderStrengthCellHtml(s) {
    const st = s.liveStrength || calcStockStrength(s);
    const icon = st.score >= 74 ? '🔥' : st.score >= 57 ? '▲' : st.score <= 26 ? '❄️' : st.score <= 43 ? '▼' : '⚖';
    return `<div class="strength-cell">
      <span class="strength-tag ${st.cls}">${icon} ${st.label} <span class="num">${st.score}</span></span>
      <span class="strength-mini-track"><span class="strength-mini-fill" style="width:${st.score}%;background:${st.barCol}"></span></span>
    </div>`;
  }

  function renderPowerCellHtml(s) {
    const outer = s.liveOuterPct != null ? Number(s.liveOuterPct) : null;
    const inner = s.liveInnerPct != null ? Number(s.liveInnerPct) : null;
    if (outer === null || ((s.liveOuterLots || 0) + (s.liveInnerLots || 0) === 0)) {
      return `<span class="num" style="font-size:11.5px;color:var(--ink-muted)">尚無內外盤</span>`;
    }
    return `<div style="min-width:108px">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px" class="num">
        <span class="up">外 ${outer.toFixed(0)}%</span>
        <span class="down">${inner.toFixed(0)}% 內</span>
      </div>
      <div class="tug-track" style="height:5px">
        <div class="tug-seg-bull" style="width:${outer}%"></div>
        <div class="tug-seg-bear" style="width:${inner}%"></div>
      </div>
    </div>`;
  }

  function renderDayRangeHtml(s) {
    const hi = Number(s.liveHigh || s.close || 0);
    const lo = Number(s.liveLow || s.close || 0);
    const p = Number(s.close || 0);
    if (!hi || !lo || hi <= lo) {
      return `<span class="num" style="font-size:11.5px;color:var(--ink-muted)">${fmtPrice(p)}</span>`;
    }
    const pos = Math.max(0, Math.min(100, ((p - lo) / (hi - lo)) * 100));
    const col = s.pct > 0 ? 'var(--up-text)' : s.pct < 0 ? 'var(--down-text)' : 'var(--flat-text)';
    return `<div class="day-range-wrap">
      <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--ink-muted)" class="num">
        <span>低 ${fmtPrice(lo)}</span>
        <span>高 ${fmtPrice(hi)}</span>
      </div>
      <div class="day-range-track">
        <span class="day-range-dot" style="left:${pos}%;background:${col}"></span>
      </div>
    </div>`;
  }

  // 即時重算 20 大產業供應鏈漲跌幅、成交額、紅綠家數比、領頭羊與多空定調
  function recomputeThemesLive() {
    let upThemes = 0;
    (D.themes || []).forEach(t => {
      const ch = t.chain || {};
      const codes = Array.from(new Set([
        ...((ch.up && ch.up.tickers) || []),
        ...((ch.mid && ch.mid.tickers) || []),
        ...((ch.down && ch.down.tickers) || [])
      ]));
      const members = codes.map(c => stockMap.get(c)).filter(Boolean);
      if (!members.length) return;

      const avgPct = members.reduce((acc, s) => acc + Number(s.pct || 0), 0) / members.length;
      const sumTurn = members.reduce((acc, s) => acc + Number(s.turnoverB || 0), 0);
      const upCnt = members.filter(s => s.pct > 0).length;
      const downCnt = members.filter(s => s.pct < 0).length;
      const bullCnt = members.filter(s => s.trendState === '多頭排列' || s.trendState === '偏多整理').length;
      const sortedByPct = [...members].sort((a, b) => b.pct - a.pct);
      const leader = sortedByPct[0];
      const laggard = sortedByPct[sortedByPct.length - 1];

      t.pct = Number(avgPct.toFixed(2));
      t.turnoverB = Number(sumTurn.toFixed(1));
      t.liveUpCount = upCnt;
      t.liveDownCount = downCnt;
      t.liveTotalCount = members.length;
      t.liveBullCount = bullCnt;
      t.liveLeader = leader ? { ticker: leader.ticker, name: leader.name, pct: leader.pct } : null;
      t.liveLaggard = laggard ? { ticker: laggard.ticker, name: laggard.name, pct: laggard.pct } : null;

      const avgScore = Math.round(members.reduce((acc, s) => acc + (s.liveStrength?.score || 50), 0) / members.length);
      t.liveScore = avgScore;
      if (t.pct >= 1.8 || avgScore >= 68) t.liveStance = { label: '🔥 多頭領漲', cls: 'up' };
      else if (t.pct > 0.15) t.liveStance = { label: '▲ 偏多輪動', cls: 'up' };
      else if (t.pct <= -1.8 || avgScore <= 34) t.liveStance = { label: '❄️ 空方修正', cls: 'down' };
      else if (t.pct < -0.15) t.liveStance = { label: '▼ 偏空壓回', cls: 'down' };
      else t.liveStance = { label: '⚖ 多空分歧', cls: 'flat' };

      if (t.pct > 0) upThemes++;
    });

    if (D.marketSummary) {
      D.marketSummary.upThemesCount = upThemes;
      const topT = [...(D.themes || [])].sort((a, b) => b.pct - a.pct)[0];
      if (topT) {
        D.marketSummary.strongestTheme = { slug: topT.slug, name: topT.name, pct: topT.pct };
      }
    }
  }

  // 計算全市場「盤中多空強弱總覽雷達」
  function computeMarketBullBear() {
    const tracked = [];
    live.quotes.forEach((_, ticker) => {
      const s = stockMap.get(ticker);
      if (s && s.assetType === 'stock') tracked.push(s);
    });
    const pool = tracked.length >= 30 ? tracked : (D.stocks || []).filter(s => s.assetType === 'stock');

    let up = 0, down = 0, flat = 0, limUp = 0, limDown = 0;
    let bullMA = 0, bearMA = 0, neutralMA = 0;
    let outerTurnSum = 0, innerTurnSum = 0;

    pool.forEach(s => {
      if (s.pct > 0) up++;
      else if (s.pct < 0) down++;
      else flat++;
      if (s.isLimitUp || s.pct >= 9.75) limUp++;
      if (s.isLimitDown || s.pct <= -9.75) limDown++;

      if (s.trendState === '多頭排列' || s.trendState === '偏多整理') bullMA++;
      else if (s.trendState === '空頭排列' || s.trendState === '偏空弱勢') bearMA++;
      else neutralMA++;

      if (s.liveOuterLots != null && s.liveInnerLots != null && (s.liveOuterLots + s.liveInnerLots) > 0) {
        const w = Math.max(0.1, Number(s.turnoverB || 0.1));
        outerTurnSum += (Number(s.liveOuterPct || 50) / 100) * w;
        innerTurnSum += (Number(s.liveInnerPct || 50) / 100) * w;
      }
    });

    const tot = Math.max(1, pool.length);
    const upRatio = (up / tot) * 100;
    const downRatio = (down / tot) * 100;
    const flatRatio = Math.max(0, 100 - upRatio - downRatio);

    const outerRatio = (outerTurnSum + innerTurnSum) > 0
      ? (outerTurnSum / (outerTurnSum + innerTurnSum)) * 100
      : 50;
    const innerRatio = 100 - outerRatio;

    const maTot = Math.max(1, bullMA + bearMA + neutralMA);
    const bullMARatio = (bullMA / maTot) * 100;
    const bearMARatio = (bearMA / maTot) * 100;
    const neutralMARatio = Math.max(0, 100 - bullMARatio - bearMARatio);

    const themes = D.themes || [];
    const upThemes = themes.filter(t => t.pct > 0).length;
    const downThemes = themes.filter(t => t.pct < 0).length;
    const flatThemes = Math.max(0, themes.length - upThemes - downThemes);
    const themeTot = Math.max(1, themes.length);

    const taiexPct = Number(live.indices.TSE01.pct || 0);
    const tpexPct = Number(live.indices.OTC01.pct || 0);

    // 綜合多空強弱分數 (0–100)
    let score = 50;
    score += Math.max(-14, Math.min(14, (taiexPct * 0.55 + tpexPct * 0.45) * 6.2));
    score += ((up - down) / tot) * 18;
    score += (outerRatio - 50) * 0.45;
    score += ((upThemes - downThemes) / themeTot) * 9;
    score += ((bullMA - bearMA) / maTot) * 6;
    score = Math.max(3, Math.min(98, Math.round(score)));

    let verdict = '⚖ 多空拉鋸震盪';
    let cls = 'flat';
    if (score >= 72) { verdict = '🔥 多頭強勢控盤'; cls = 'up'; }
    else if (score >= 56) { verdict = '▲ 多方占優偏多'; cls = 'up'; }
    else if (score <= 28) { verdict = '❄️ 空頭賣壓主導'; cls = 'down'; }
    else if (score <= 44) { verdict = '▼ 空方占優承壓'; cls = 'down'; }

    const topThemes = [...themes].sort((a, b) => b.pct - a.pct).slice(0, 2).map(t => t.name.split('（')[0].split(' ')[0]);
    const weakThemes = [...themes].sort((a, b) => a.pct - b.pct).slice(0, 1).map(t => t.name.split('（')[0].split(' ')[0]);
    const breadthDriver = outerRatio >= 50.5
      ? `主動外盤追價達 ${outerRatio.toFixed(1)}%`
      : `上漲家數高達 ${upRatio.toFixed(0)}%（紅 ${up} : 綠 ${down}）`;
    const summary = score >= 56
      ? `加權 ${fmtPct(taiexPct)}、櫃買 ${fmtPct(tpexPct)}，${breadthDriver}，資金聚焦「${topThemes.join('、')}」領軍上攻，盤面由多方掌握發球權。`
      : score <= 44
      ? `加權 ${fmtPct(taiexPct)}、櫃買 ${fmtPct(tpexPct)}，內盤主動調節占比 ${innerRatio.toFixed(1)}%，「${weakThemes.join('、')}」等族群面臨修正壓力，操作宜嚴控追高風險。`
      : `指數與內外盤力道（外盤 ${outerRatio.toFixed(1)}% vs 內盤 ${innerRatio.toFixed(1)}%）呈現多空拉鋸，資金於「${topThemes.join('、')}」個別題材點火輪動。`;

    live.bullBear = {
      score, verdict, cls,
      poolCount: pool.length,
      up, down, flat, limUp, limDown, upRatio, downRatio, flatRatio,
      outerRatio, innerRatio,
      bullMA, bearMA, neutralMA, bullMARatio, bearMARatio, neutralMARatio,
      upThemes, downThemes, flatThemes, themeTot,
      summary
    };
    return live.bullBear;
  }

  // 解析單筆即時報價並寫回記憶層
  function ingestQuoteItem(item, changedMap) {
    const code = String(item['200010'] || '');
    if (!code) return;

    if (code === 'TSE01' || code === 'OTC01') {
      const idxObj = live.indices[code];
      const newP = Number(item['6'] || item['21'] || idxObj.price);
      const prevP = Number(idxObj.price || newP);
      if (newP && prevP && newP !== prevP) {
        idxObj.tickDir = newP > prevP ? 'up' : 'down';
        changedMap.set(code, idxObj.tickDir);
      }
      idxObj.price = newP;
      idxObj.change = Number(item['11'] ?? idxObj.change);
      idxObj.pct = Number(item['56'] ?? idxObj.pct);
      idxObj.open = Number(item['19'] || newP);
      idxObj.high = Number(item['12'] || newP);
      idxObj.low = Number(item['13'] || newP);
      idxObj.prevClose = Number(item['21'] || idxObj.prevClose);
      if (item['200067']) idxObj.turnoverB = Number(item['200067']) / 1e8;

      if (code === 'TSE01' && D.marketSummary) {
        D.marketSummary.index = idxObj.price;
        D.marketSummary.change = idxObj.change;
        D.marketSummary.pct = idxObj.pct;
        D.marketSummary.open = idxObj.open;
        D.marketSummary.high = idxObj.high;
        D.marketSummary.low = idxObj.low;
        const totTril = (live.indices.TSE01.turnoverB + live.indices.OTC01.turnoverB) / 10000;
        if (totTril > 0.01) D.marketSummary.turnoverTrillion = Number(totTril.toFixed(2));
      }
      if (code === 'OTC01' && D.tpexSummary) {
        D.tpexSummary.index = idxObj.price;
        D.tpexSummary.change = idxObj.change;
        D.tpexSummary.pct = idxObj.pct;
      }
      return;
    }

    const s = stockMap.get(code);
    if (!s) return;
    if (s._baseClose === undefined) s._baseClose = s.close;

    const rawLast = item['6'];
    const prevClose = Number(item['21'] || s.close);
    const chg = Number(item['11'] ?? 0);
    const refPrice = (rawLast != null && item['11'] != null) ? Number((rawLast - chg).toFixed(2)) : prevClose;

    // 若個股當盤尚未撮合第一筆，取買一或昨收避免顯示 0
    const newPrice = Number(rawLast || item['436'] || prevClose || s.close);
    const oldPrice = Number(s.close || newPrice);
    if (live.tickCount > 0 && newPrice && oldPrice && newPrice !== oldPrice) {
      const dir = newPrice > oldPrice ? 'up' : 'down';
      s.liveTickDir = dir;
      changedMap.set(code, dir);
    }

    s.close = newPrice;
    s.liveChange = chg;
    s.pct = Number(item['56'] ?? s.pct);
    s.liveOpen = Number(item['19'] || newPrice);
    s.liveHigh = Number(item['12'] || newPrice);
    s.liveLow = Number(item['13'] || newPrice);
    s.livePrevClose = prevClose;
    s.liveRefPrice = refPrice;
    s.liveVolLots = Math.round(Number(item['800001'] || item['200013'] || 0));
    if (item['200067'] != null) {
      s.turnoverB = Number((Number(item['200067']) / 1e8).toFixed(2));
    }
    s.liveInnerLots = Math.round(Number(item['200054'] || 0));
    s.liveOuterLots = Math.round(Number(item['200055'] || 0));
    s.liveInnerPct = item['200056'] != null ? Number(item['200056']) : null;
    s.liveOuterPct = item['200057'] != null ? Number(item['200057']) : null;
    s.liveTickTs = item['200007'] || null;

    // 最佳五檔委買 (436..440, 量 200014..200018) 與委賣 (441..445, 量 200019..200023)
    const bids = [];
    const asks = [];
    let bidVolSum = 0;
    let askVolSum = 0;
    for (let i = 0; i < 5; i++) {
      const bp = item[String(436 + i)];
      const bv = Number(item[String(200014 + i)] || 0);
      const ap = item[String(441 + i)];
      const av = Number(item[String(200019 + i)] || 0);
      bids.push({ price: bp, vol: bv });
      asks.push({ price: ap, vol: av });
      bidVolSum += bv;
      askVolSum += av;
    }
    s.liveBids = bids;
    s.liveAsks = asks;
    s.liveBidVolSum = bidVolSum;
    s.liveAskVolSum = askVolSum;
    s.isLimitUp = (s.pct >= 9.5 && askVolSum === 0 && bidVolSum > 0) || s.pct >= 9.85;
    s.isLimitDown = (s.pct <= -9.5 && bidVolSum === 0 && askVolSum > 0) || s.pct <= -9.85;

    calcStockStrength(s);
    live.quotes.set(code, item);
  }

  // 組裝本次需要即時抓價的代號清單（指數 + 自選 + 20大供應鏈成分股 + 核心權值股 + 當前畫面可見個股 + 開啟中的彈窗個股）
  function collectTargetSymbols() {
    const codes = new Set();
    (live.app?.state?.watchlistStocks || []).forEach(c => { if (stockMap.has(c)) codes.add(c); });
    allThemeTickers.forEach(c => codes.add(c));
    coreLeaderTickers.forEach(c => codes.add(c));

    // 自動偵測當前頁面任何表格／卡片上可見的股票代號（支援全市場 2,310 檔翻頁即時跳動！）
    document.querySelectorAll('[data-open-stock],[data-live-price]').forEach(el => {
      const c = el.dataset.openStock || el.dataset.livePrice;
      if (c && stockMap.has(c)) codes.add(c);
    });

    if (live.openModalTicker && stockMap.has(live.openModalTicker)) {
      codes.add(live.openModalTicker);
    }

    const syms = ['TWS:TSE01:INDEX', 'TWS:OTC01:INDEX'];
    codes.forEach(c => syms.push(`TWS:${c}:STOCK`));
    return syms;
  }

  async function pollQuotes(manual = false) {
    if (live.fetching) return;
    live.fetching = true;
    try {
      const clock = getTaipeiClock();
      live.isMarketOpen = clock.isTrading;

      const syms = collectTargetSymbols();
      const chunks = [];
      const CHUNK_SIZE = 140;
      for (let i = 0; i < syms.length; i += CHUNK_SIZE) {
        chunks.push(syms.slice(i, i + CHUNK_SIZE));
      }

      const results = await Promise.all(
        chunks.map(ch =>
          fetch(`${QUOTE_API}${ch.join(',')}?column=I,K`, { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null)
        )
      );

      const changedMap = new Map();
      let received = 0;
      results.forEach(res => {
        if (res && Array.isArray(res.data)) {
          res.data.forEach(item => {
            ingestQuoteItem(item, changedMap);
            received++;
          });
        }
      });

      if (received > 0) {
        live.tickCount++;
        live.lastSyncStr = getTaipeiClock().timeStr;
        recomputeThemesLive();
        computeMarketBullBear();
        patchLiveDom(changedMap, manual);
      }
    } finally {
      live.fetching = false;
    }
  }

  function scheduleTimer() {
    if (live.timer) {
      clearInterval(live.timer);
      live.timer = null;
    }
    if (live.pollMs > 0) {
      live.timer = setInterval(() => {
        if (document.hidden) return;
        pollQuotes(false);
      }, live.pollMs);
    }
  }

  function setPollInterval(ms) {
    live.pollMs = Number(ms);
    localStorage.setItem('investdog_live_ms', String(live.pollMs));
    scheduleTimer();
    renderTickerStrip();
    if (live.pollMs > 0) pollQuotes(true);
  }

  function triggerFlash(el, dir) {
    if (!el || !dir) return;
    const cls = dir === 'up' ? 'tick-flash-up' : 'tick-flash-down';
    el.classList.remove('tick-flash-up', 'tick-flash-down');
    void el.offsetWidth;
    el.classList.add(cls);
  }

  // 頂部常駐「加權／櫃買即時指數 ＋ 多空強弱溫度計 ＋ 秒數切換條」
  function renderTickerStrip() {
    const strip = document.getElementById('live-ticker-strip');
    if (!strip) return;

    const tse = live.indices.TSE01;
    const otc = live.indices.OTC01;
    const bb = live.bullBear || computeMarketBullBear();
    const isPaused = live.pollMs === 0;
    const statusCls = isPaused ? 'is-paused' : (live.isMarketOpen ? 'is-live' : '');
    const statusLabel = isPaused
      ? '⏸ 已暫停更新'
      : (live.isMarketOpen ? `● 盤中即時 LIVE` : `○ 收盤即時報價`);

    const tseSign = tse.change > 0 ? '▲ +' : tse.change < 0 ? '▼ ' : '';
    const otcSign = otc.change > 0 ? '▲ +' : otc.change < 0 ? '▼ ' : '';

    strip.innerHTML = `
      <div class="live-strip-inner">
        <div class="live-strip-left">
          <span class="live-status-pill ${statusCls}" title="台灣時間最新更新 ${live.lastSyncStr}">
            <span>${statusLabel}</span>
            <span class="num" style="opacity:0.82">${live.lastSyncStr}</span>
          </span>

          <button type="button" class="live-idx-chip" id="strip-goto-tse" data-strip-idx="TSE01">
            <span class="live-idx-label">加權</span>
            <strong class="num ${dirCls(tse.change)}">${tse.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            <span class="num ${dirCls(tse.change)}">${tseSign}${tse.change.toFixed(2)} (${fmtPct(tse.pct)})</span>
          </button>

          <button type="button" class="live-idx-chip" id="strip-goto-otc" data-strip-idx="OTC01">
            <span class="live-idx-label">櫃買</span>
            <strong class="num ${dirCls(otc.change)}">${otc.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            <span class="num ${dirCls(otc.change)}">${otcSign}${otc.change.toFixed(2)} (${fmtPct(otc.pct)})</span>
          </button>

          <button type="button" class="live-bb-chip" id="strip-goto-bb" title="點擊檢視全場多空強弱雷達">
            <span style="color:var(--ink-muted)">多空強弱</span>
            <strong class="${bb.cls} num">${bb.verdict.replace(/^[^\s]+\s/, '')} ${bb.score}</strong>
            <span class="mini-tug" aria-hidden="true"><span class="mini-tug-bull" style="width:${bb.score}%"></span></span>
            <span class="num" style="font-size:11px"><span class="up">紅${bb.up}</span>:<span class="down">綠${bb.down}</span></span>
          </button>
        </div>

        <div class="live-strip-right">
          <div class="live-freq-group" role="group" aria-label="即時報價更新頻率">
            ${[
              { ms: 3000, label: '3秒' },
              { ms: 5000, label: '5秒' },
              { ms: 10000, label: '10秒' },
              { ms: 0, label: '暫停' }
            ].map(opt => `<button type="button" class="live-freq-btn ${live.pollMs === opt.ms ? 'active' : ''}" data-live-ms="${opt.ms}">${opt.label}</button>`).join('')}
          </div>
          <button type="button" class="live-freq-btn" id="strip-refresh-now" style="background:var(--bg-surface-2);border:1px solid var(--border-subtle);padding:3px 9px" title="立即刷新最新報價">↻ 刷新</button>
        </div>
      </div>
    `;

    strip.querySelectorAll('[data-live-ms]').forEach(btn => {
      btn.onclick = () => setPollInterval(Number(btn.dataset.liveMs));
    });
    const refreshBtn = strip.querySelector('#strip-refresh-now');
    if (refreshBtn) refreshBtn.onclick = () => {
      pollQuotes(true);
      if (live.app?.state?.section === 'live') drawIntradayCanvas('live-intraday-canvas', `TWS:${live.activeIndexChart}:INDEX`, 'live-intraday-readout', true);
    };
    strip.querySelectorAll('[data-strip-idx]').forEach(btn => {
      btn.onclick = () => {
        live.activeIndexChart = btn.dataset.stripIdx;
        if (live.app) live.app.navigate('live');
      };
    });
    const bbBtn = strip.querySelector('#strip-goto-bb');
    if (bbBtn) bbBtn.onclick = () => { if (live.app) live.app.navigate('live'); };
  }

  // 繪製盤中 1 分鐘即時走勢江波圖 ＋ 均價線 (VWAP)
  async function drawIntradayCanvas(canvasId, symbol, readoutId, forceFetch = false) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const nowTs = Date.now();
    let cached = live.chartCache.get(symbol);
    if (!cached || forceFetch || (nowTs - cached.fetchedAt > 12000)) {
      try {
        const r = await fetch(`${CHART_API}?resolution=1&symbol=${encodeURIComponent(symbol)}&quote=1`, { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j && j.data && Array.isArray(j.data.t) && j.data.t.length > 0) {
            const raw = j.data;
            let idxs = raw.t.map((_, i) => i);
            idxs.sort((a, b) => raw.t[a] - raw.t[b]);
            const pts = [];
            let cumPV = 0;
            let cumV = 0;
            idxs.forEach(i => {
              const close = Number(raw.c[i]);
              if (!close) return;
              const vol = Math.max(0, Number(raw.v?.[i] || 0));
              const w = vol > 0 ? vol : 1;
              cumPV += close * w;
              cumV += w;
              pts.push({
                t: raw.t[i],
                o: Number(raw.o?.[i] || close),
                h: Number(raw.h?.[i] || close),
                l: Number(raw.l?.[i] || close),
                c: close,
                v: vol,
                vwap: cumPV / cumV
              });
            });
            const q = raw.quote || {};
            const ref = (q['6'] != null && q['11'] != null)
              ? Number((Number(q['6']) - Number(q['11'])).toFixed(2))
              : Number(q['21'] || pts[0]?.o || 0);
            const sess = (raw.session && raw.session[0]) ? raw.session[0] : null;
            cached = { pts, ref, sess, fetchedAt: nowTs };
            live.chartCache.set(symbol, cached);
          }
        }
      } catch (_) {}
    }

    if (!cached || !cached.pts || !cached.pts.length) return;
    const { pts, ref, sess } = cached;
    const el = document.getElementById(canvasId);
    if (!el) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = el.getBoundingClientRect();
    const W = Math.max(280, rect.width || 320);
    const H = Number(el.getAttribute('height') || 235);
    el.width = W * dpr;
    el.height = H * dpr;
    const ctx = el.getContext('2d');
    ctx.scale(dpr, dpr);

    const cs = getComputedStyle(document.documentElement);
    const upCol = cs.getPropertyValue('--up-text').trim() || '#f26464';
    const downCol = cs.getPropertyValue('--down-text').trim() || '#38b87c';
    const borderCol = cs.getPropertyValue('--border-subtle').trim() || '#2a2a31';
    const mutedCol = cs.getPropertyValue('--ink-muted').trim() || '#8b8b96';
    const vwapCol = '#eab308';

    const padL = 8, padR = 56, padT = 12;
    const priceH = Math.round(H * 0.68);
    const volTop = padT + priceH + 12;
    const volH = Math.max(24, H - volTop - 20);
    const plotW = W - padL - padR;

    const allPrices = [ref, ...pts.map(p => p.h), ...pts.map(p => p.l)];
    const rawMin = Math.min(...allPrices);
    const rawMax = Math.max(...allPrices);
    const maxDev = Math.max(ref * 0.004, rawMax - ref, ref - rawMin);
    const minP = ref - maxDev * 1.08;
    const maxP = ref + maxDev * 1.08;
    const maxV = Math.max(1, ...pts.map(p => p.v)) * 1.15;

    const startT = sess ? sess[0] : pts[0].t;
    const endT = sess ? Math.max(sess[1], pts[pts.length - 1].t) : (startT + 270 * 60);
    const spanT = Math.max(60, endT - startT);

    const xOf = t => padL + Math.max(0, Math.min(1, (t - startT) / spanT)) * plotW;
    const yOf = p => padT + (1 - (p - minP) / Math.max(0.001, maxP - minP)) * priceH;

    const fmtHm = ts => new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(ts * 1000));

    function draw(hoverIdx = -1) {
      ctx.clearRect(0, 0, W, H);
      ctx.font = '10.5px monospace';

      // 水平格線與價格刻度
      for (let i = 0; i <= 4; i++) {
        const y = padT + (priceH / 4) * i;
        const val = maxP - ((maxP - minP) / 4) * i;
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();

        ctx.fillStyle = i === 2 ? mutedCol : (val > ref ? upCol : downCol);
        ctx.fillText(val >= 1000 ? Math.round(val).toLocaleString() : val.toFixed(1), W - padR + 5, y + 4);
      }

      // 昨收／平盤參考虛線
      const yRef = yOf(ref);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = mutedCol;
      ctx.beginPath();
      ctx.moveTo(padL, yRef);
      ctx.lineTo(W - padR, yRef);
      ctx.stroke();
      ctx.restore();

      // 時間軸刻度 (09:00 ~ 13:30)
      ctx.fillStyle = mutedCol;
      [0, 0.25, 0.5, 0.75, 1].forEach(r => {
        const ts = startT + spanT * r;
        const x = padL + plotW * r;
        ctx.fillText(fmtHm(ts), Math.max(padL, Math.min(W - padR - 30, x - 14)), H - 4);
      });

      // 分鐘成交量柱
      const barW = Math.max(1.4, (plotW / 270) * 0.72);
      pts.forEach((p, idx) => {
        const x = xOf(p.t);
        const prevC = idx > 0 ? pts[idx - 1].c : ref;
        const col = p.c >= prevC ? upCol : downCol;
        const bh = Math.max(1.5, (p.v / maxV) * volH);
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(x - barW / 2, volTop + volH - bh, barW, bh);
      });
      ctx.globalAlpha = 1;

      // 江波圖漸層填色與主價格線
      const lastPt = pts[pts.length - 1];
      const mainCol = lastPt.c >= ref ? upCol : downCol;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = xOf(p.t), y = yOf(p.c);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = mainCol;
      ctx.lineWidth = 1.9;
      ctx.stroke();

      ctx.lineTo(xOf(lastPt.t), yRef);
      ctx.lineTo(xOf(pts[0].t), yRef);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + priceH);
      grad.addColorStop(0, lastPt.c >= ref ? 'rgba(242, 100, 100, 0.22)' : 'rgba(56, 184, 124, 0.05)');
      grad.addColorStop(1, lastPt.c >= ref ? 'rgba(242, 100, 100, 0.03)' : 'rgba(56, 184, 124, 0.22)');
      ctx.fillStyle = grad;
      ctx.fill();

      // VWAP 均價線
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = xOf(p.t), y = yOf(p.vwap);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = vwapCol;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // 最新成交點呼吸圓點
      const lx = xOf(lastPt.t), ly = yOf(lastPt.c);
      ctx.beginPath();
      ctx.arc(lx, ly, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = mainCol;
      ctx.fill();

      // 十字查價線
      if (hoverIdx >= 0 && hoverIdx < pts.length) {
        const hp = pts[hoverIdx];
        const hx = xOf(hp.t), hy = yOf(hp.c);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = mutedCol;
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, volTop + volH);
        ctx.moveTo(padL, hy);
        ctx.lineTo(W - padR, hy);
        ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.arc(hx, hy, 4, 0, Math.PI * 2);
        ctx.fillStyle = hp.c >= ref ? upCol : downCol;
        ctx.fill();
      }
    }

    draw(-1);

    const readout = readoutId ? document.getElementById(readoutId) : null;
    const showAt = clientX => {
      const r = el.getBoundingClientRect();
      const targetT = startT + ((clientX - r.left - padL) / Math.max(1, plotW)) * spanT;
      let best = 0;
      let bestDiff = Infinity;
      pts.forEach((p, idx) => {
        const d = Math.abs(p.t - targetT);
        if (d < bestDiff) { bestDiff = d; best = idx; }
      });
      draw(best);
      if (readout && pts[best]) {
        const p = pts[best];
        const diff = p.c - ref;
        const pct = ref ? (diff / ref) * 100 : 0;
        const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
        const volTxt = symbol.includes(':INDEX')
          ? `${(p.v / 1e8).toFixed(1)} 億`
          : `${Math.round(p.v).toLocaleString()} 張`;
        readout.innerHTML = `${fmtHm(p.t)}｜成交 <strong class="${cls}">${fmtPrice(p.c)} (${fmtPct(pct)})</strong>｜均價 <strong style="color:#eab308">${fmtPrice(Number(p.vwap.toFixed(2)))}</strong>｜單分 ${volTxt}`;
      }
    };

    el.onmousemove = ev => showAt(ev.clientX);
    el.onmouseleave = () => draw(-1);
    el.style.touchAction = 'pan-y';
    el.ontouchstart = ev => { if (ev.touches[0]) showAt(ev.touches[0].clientX); };
    el.ontouchmove = ev => { if (ev.touches[0]) showAt(ev.touches[0].clientX); };
  }

  // 產生多空強弱雷達卡片內部 HTML
  function buildBullBearCardInner() {
    const bb = live.bullBear || computeMarketBullBear();
    return `
      <div class="card-header" style="margin-bottom:10px">
        <h2 class="card-title">盤中即時多空強弱總覽</h2>
        <span class="card-meta num">即時監控 ${bb.poolCount} 檔核心股・更新 ${live.lastSyncStr}</span>
      </div>

      <div class="bb-score-hero">
        <div>
          <div style="font-size:11.5px;color:var(--ink-muted);margin-bottom:3px">全場多空強弱綜合指數 (0–100)</div>
          <div style="font-size:17px;font-weight:800" class="${bb.cls}">${bb.verdict}</div>
        </div>
        <div class="bb-score-num ${bb.cls}">${bb.score}</div>
      </div>

      <div>
        <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--ink-muted)">
          <span class="down">◀ 空頭賣壓 (0)</span>
          <span>多空分水嶺 (50)</span>
          <span class="up">多頭強攻 (100) ▶</span>
        </div>
        <div class="bb-meter-track">
          <span class="bb-meter-needle" style="left:${bb.score}%"></span>
        </div>
      </div>

      <div class="tug-list">
        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">▲ 上漲 ${bb.up}（漲停 ${bb.limUp}）</span>
            <span style="color:var(--ink-muted);font-size:11px">漲跌家數拔河</span>
            <span class="down num">下跌 ${bb.down}（跌停 ${bb.limDown}）▼</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.upRatio.toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${bb.flatRatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.downRatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">外盤追價 ${bb.outerRatio.toFixed(1)}%</span>
            <span style="color:var(--ink-muted);font-size:11px">主動買賣力道</span>
            <span class="down num">${bb.innerRatio.toFixed(1)}% 內盤殺低</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.outerRatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.innerRatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">多頭／偏多 ${bb.bullMA} 檔</span>
            <span style="color:var(--ink-muted);font-size:11px">即時均線多空位階</span>
            <span class="down num">${bb.bearMA} 檔 空頭／偏空</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.bullMARatio.toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${bb.neutralMARatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.bearMARatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">翻紅上攻 ${bb.upThemes} 條</span>
            <span style="color:var(--ink-muted);font-size:11px">20 大供應鏈版圖</span>
            <span class="down num">${bb.downThemes} 條 翻綠走弱</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${((bb.upThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${((bb.flatThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${((bb.downThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
          </div>
        </div>
      </div>

      <div style="margin-top:12px;padding:9px 11px;border-radius:var(--radius-sm);background:var(--bg-surface-2);font-size:12px;color:var(--ink-secondary);line-height:1.55">
        <strong style="color:var(--ink-primary)">盤中結構判讀：</strong>${esc(bb.summary)}
      </div>
    `;
  }

  // 產生 20 大產業供應鏈盤中即時強弱重算卡片列表
  function buildLiveThemesInner() {
    const sorted = [...(D.themes || [])].sort((a, b) => b.pct - a.pct);
    let list = sorted;
    if (live.themeBoardFilter === 'top') list = sorted.slice(0, 8);
    else if (live.themeBoardFilter === 'weak') list = [...sorted].reverse().slice(0, 8);

    return list.map(t => {
      const stance = t.liveStance || { label: t.pct >= 0 ? '▲ 偏多' : '▼ 偏空', cls: dirCls(t.pct) };
      const leader = t.liveLeader;
      const isSel = live.quoteTab === 'theme' && live.selectedThemeSlug === t.slug;
      return `
        <div class="live-theme-card ${isSel ? 'selected' : ''}" data-live-pick-theme="${t.slug}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <strong style="font-size:13.5px;line-height:1.3">${esc(t.name)}</strong>
            <span class="${t.pct > 0 ? 'badge-up' : t.pct < 0 ? 'badge-down' : 'badge-flat'} num" style="flex-shrink:0">${fmtPct(t.pct)}</span>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;gap:6px">
            <span class="${stance.cls}" style="font-weight:700">${stance.label}</span>
            <span class="num" style="color:var(--ink-muted)">紅 <span class="up">${t.liveUpCount ?? '-'}</span> : 綠 <span class="down">${t.liveDownCount ?? '-'}</span>・${t.turnoverB.toFixed(0)}億</span>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;padding-top:5px;border-top:1px dashed var(--border-subtle)">
            <span style="color:var(--ink-secondary)">領頭：${leader ? `<strong>${esc(leader.name)}</strong> <span class="num ${dirCls(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</span>
            <a href="#themes" data-open-theme="${t.slug}" style="color:var(--accent-ink);font-weight:600">圖譜 ›</a>
          </div>
        </div>
      `;
    }).join('');
  }

  // 取得即時看盤報價板目前分頁要顯示的股票列表
  function getLiveBoardStocks() {
    const watch = (live.app?.state?.watchlistStocks || []).map(c => stockMap.get(c)).filter(Boolean);
    const allTracked = (D.stocks || []);

    if (live.quoteTab === 'watch') {
      return watch.length ? watch : [...allTracked].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 20);
    }
    if (live.quoteTab === 'bull') {
      return [...allTracked]
        .filter(s => s.assetType === 'stock' && s.turnoverB >= 0.5)
        .sort((a, b) => ((b.liveStrength?.score || 50) * 2 + b.pct * 5) - ((a.liveStrength?.score || 50) * 2 + a.pct * 5))
        .slice(0, 35);
    }
    if (live.quoteTab === 'bear') {
      return [...allTracked]
        .filter(s => s.assetType === 'stock' && s.turnoverB >= 0.5)
        .sort((a, b) => ((a.liveStrength?.score || 50) * 2 + a.pct * 5) - ((b.liveStrength?.score || 50) * 2 + b.pct * 5))
        .slice(0, 35);
    }
    if (live.quoteTab === 'theme') {
      const th = themeMap.get(live.selectedThemeSlug) || (D.themes || [])[0];
      if (!th) return watch;
      const codes = Array.from(new Set([
        ...(th.chain?.up?.tickers || []),
        ...(th.chain?.mid?.tickers || []),
        ...(th.chain?.down?.tickers || [])
      ]));
      return codes.map(c => stockMap.get(c)).filter(Boolean).sort((a, b) => b.pct - a.pct);
    }
    // 'hot': 權值與高成交人氣 Top 40
    return [...allTracked].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 40);
  }

  function buildLiveQuoteRowsHtml(stocks) {
    if (!stocks.length) {
      return `<tr><td colspan="8" style="text-align:center;color:var(--ink-muted);padding:24px">尚無符合條件之盯盤標的，可於上方輸入股票代號加入。</td></tr>`;
    }
    return stocks.map(s => {
      const starred = live.app ? live.app.isStockStarred(s.ticker) : false;
      const chg = s.liveChange != null ? Number(s.liveChange) : Number(((s.close * s.pct) / (100 + s.pct || 100)).toFixed(2));
      const chgTxt = `${chg > 0 ? '▲ +' : chg < 0 ? '▼ ' : ''}${Math.abs(chg) >= 100 ? chg.toFixed(1) : chg.toFixed(2)}`;
      const volTxt = s.liveVolLots ? `${s.liveVolLots.toLocaleString()} 張` : `${s.volRatio?.toFixed(1) || '-'}x 量比`;
      return `
        <tr class="clickable" data-open-stock="${s.ticker}" data-live-row="${s.ticker}">
          <td><button class="star-btn ${starred ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
          <td>
            <div class="stock-cell"><span class="stock-name">${esc(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div>
            <span class="sub-cell">${s.market}・${esc(s.sector)}</span>
          </td>
          <td class="right num">
            <strong class="${dirCls(s.pct)}" style="font-size:14.5px;padding:2px 5px" data-live-price="${s.ticker}">${fmtPrice(s.close)}</strong>
            <span class="sub-cell ${dirCls(s.pct)}" data-live-chg="${s.ticker}">${chgTxt}</span>
          </td>
          <td class="right num" data-live-pct="${s.ticker}">${pctBadgeHtml(s)}</td>
          <td data-live-strength="${s.ticker}">${renderStrengthCellHtml(s)}</td>
          <td data-live-power="${s.ticker}">${renderPowerCellHtml(s)}</td>
          <td data-live-range="${s.ticker}">${renderDayRangeHtml(s)}</td>
          <td class="right num" data-live-turn="${s.ticker}">
            <strong>${s.turnoverB.toFixed(2)} 億</strong>
            <span class="sub-cell">${volTxt}</span>
          </td>
        </tr>
      `;
    }).join('');
  }

  // 獨立「即時看盤・多空強弱戰情室」主頁面
  function renderLiveView() {
    recomputeThemesLive();
    computeMarketBullBear();

    const idxObj = live.indices[live.activeIndexChart] || live.indices.TSE01;
    const chgSign = idxObj.change > 0 ? '+' : '';
    const boardStocks = getLiveBoardStocks();
    const curTheme = themeMap.get(live.selectedThemeSlug) || (D.themes || [])[0];

    return `
      <div class="page-header">
        <div class="page-eyebrow">
          <span>InvestDog 盤中即時戰情室</span>
          <span>｜</span>
          <span>${live.isMarketOpen ? '台股盤中自動跳動更新中' : '目前為收盤時段（顯示最新即時收盤與五檔快照）'}</span>
        </div>
        <h1 class="page-title">台股即時股價跳動・多空強弱雷達 &amp; 20 大供應鏈盤中資金流</h1>
        <p class="page-subtitle">整合加權／櫃買 1 分鐘即時江波圖、全場四維度多空拔河指標、20 大供應鏈盤中強弱重算與紅綠閃爍看盤表；點擊任一個股即可查看<strong>即時最佳五檔委買委賣</strong>。</p>
      </div>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header" style="margin-bottom:8px">
            <div>
              <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap" id="live-hero-idx">
                <h2 class="card-title" style="font-size:16px">${esc(idxObj.name)}盤中即時走勢</h2>
                <span class="num ${dirCls(idxObj.change)}" style="font-size:22px;font-weight:800" data-live-idx-hero-price="${idxObj.code}">${idxObj.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                <span class="${idxObj.pct > 0 ? 'badge-up' : idxObj.pct < 0 ? 'badge-down' : 'badge-flat'} num" data-live-idx-hero-pct="${idxObj.code}">${chgSign}${idxObj.change.toFixed(2)} (${fmtPct(idxObj.pct)})</span>
              </div>
              <div id="live-intraday-readout" class="card-meta num" style="margin-top:4px">手指點按或移動滑鼠可查閱每分鐘成交指數、均價線 (VWAP) 與單分成交值</div>
            </div>
            <div class="seg-group" role="group" aria-label="即時走勢指數切換">
              <button type="button" class="seg-btn ${live.activeIndexChart === 'TSE01' ? 'active' : ''}" data-live-chart-sym="TSE01">加權 TAIEX</button>
              <button type="button" class="seg-btn ${live.activeIndexChart === 'OTC01' ? 'active' : ''}" data-live-chart-sym="OTC01">櫃買 TPEx</button>
            </div>
          </div>

          <div style="width:100%;position:relative">
            <canvas id="live-intraday-canvas" height="235" style="width:100%;height:235px;display:block;cursor:crosshair"></canvas>
          </div>

          <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--ink-muted)" id="live-idx-meta-strip">
            <span><i style="display:inline-block;width:10px;height:3px;background:#eab308;vertical-align:middle;margin-right:4px"></i>盤中均價線 (VWAP)</span>
            <span>開盤 <strong class="num">${idxObj.open.toLocaleString()}</strong></span>
            <span>最高 <strong class="num up">${idxObj.high.toLocaleString()}</strong></span>
            <span>最低 <strong class="num down">${idxObj.low.toLocaleString()}</strong></span>
            <span>昨收 <strong class="num">${idxObj.prevClose.toLocaleString()}</strong></span>
          </div>
        </div>

        <div class="card" id="live-bullbear-card">
          ${buildBullBearCardInner()}
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div>
            <h2 class="card-title">20 大產業供應鏈・盤中即時強弱重算</h2>
            <div class="card-meta">依各供應鏈成分股最新盤中價動態結算領漲族群與多空強度；點擊卡片可在下方直接盯盤該鏈成分股</div>
          </div>
          <div class="seg-group">
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'top' ? 'active' : ''}" data-live-tfilter="top">領漲強勢 Top 8</button>
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'all' ? 'active' : ''}" data-live-tfilter="all">全部 20 條</button>
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'weak' ? 'active' : ''}" data-live-tfilter="weak">弱勢修正 Top 8</button>
          </div>
        </div>
        <div class="live-themes-grid" id="live-themes-board">
          ${buildLiveThemesInner()}
        </div>
      </section>

      <section class="card">
        <div class="filter-toolbar" style="margin-bottom:12px">
          <div class="filter-row">
            <div class="seg-group">
              <button type="button" class="seg-btn ${live.quoteTab === 'watch' ? 'active' : ''}" data-live-qtab="watch">★ 我的自選 (${(live.app?.state?.watchlistStocks || []).length})</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'bull' ? 'active' : ''}" data-live-qtab="bull">🔥 多頭強攻榜</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'bear' ? 'active' : ''}" data-live-qtab="bear">❄️ 空頭轉弱榜</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'hot' ? 'active' : ''}" data-live-qtab="hot">👑 權值人氣 Top 40</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'theme' ? 'active' : ''}" data-live-qtab="theme">🔗 供應鏈盯盤</button>
            </div>

            ${live.quoteTab === 'theme' ? `
              <select id="live-theme-select" class="input-field" style="padding:5px 12px">
                ${(D.themes || []).map(t => `<option value="${t.slug}" ${t.slug === (curTheme?.slug || '') ? 'selected' : ''}>${esc(t.name)} (${fmtPct(t.pct)})</option>`).join('')}
              </select>
            ` : ''}
          </div>

          <form id="live-add-watch-form" style="display:flex;align-items:center;gap:6px;flex:1 1 240px;max-width:340px">
            <input id="live-add-watch-input" class="input-field" style="flex:1;min-width:0" type="search" placeholder="輸入代號/股名加自選盯盤..." autocomplete="off" />
            <button type="submit" class="btn-primary" style="padding:6px 13px;white-space:nowrap;flex-shrink:0">+ 盯盤</button>
          </form>
        </div>

        <div class="table-wrap">
          <table class="data-table sticky-stock" id="live-quote-table">
            <thead>
              <tr>
                <th>自選</th>
                <th>個股 / 產業</th>
                <th class="right">即時成交價</th>
                <th class="right">今日漲跌幅</th>
                <th>多空強弱顯示</th>
                <th>內外盤買賣力道</th>
                <th>當日高低位階</th>
                <th class="right">成交額 / 張數</th>
              </tr>
            </thead>
            <tbody id="live-quote-tbody">
              ${buildLiveQuoteRowsHtml(boardStocks)}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  // 個股彈窗內嵌「盤中即時五檔委買／委賣價量表 ＋ 內外盤力道 ＋ 1 分鐘分時圖 ＋ 多空強弱診斷」
  function buildModalOrderBookHtml(s) {
    const st = s.liveStrength || calcStockStrength(s);
    const bids = s.liveBids || [];
    const asks = s.liveAsks || [];
    const maxVol = Math.max(1, ...bids.map(b => b.vol || 0), ...asks.map(a => a.vol || 0));
    const outer = s.liveOuterPct != null ? Number(s.liveOuterPct) : 50;
    const inner = s.liveInnerPct != null ? Number(s.liveInnerPct) : 50;
    const hasInnerOuter = ((s.liveOuterLots || 0) + (s.liveInnerLots || 0)) > 0;
    const hasOrderBook = (s.liveBidVolSum || 0) + (s.liveAskVolSum || 0) > 0;

    const fmtObPrice = (price, vol, isBid) => {
      if (!vol) return '<span style="color:var(--ink-muted)">—</span>';
      if (price == null || Number(price) === 0) {
        return `<strong class="${isBid ? 'up' : 'down'}">市價</strong>`;
      }
      const ref = Number(s.liveRefPrice || s.livePrevClose || s.close);
      const cls = price > ref ? 'up' : price < ref ? 'down' : 'flat';
      return `<strong class="${cls}">${fmtPrice(price)}</strong>`;
    };

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <strong style="font-size:13.5px">⚡ 盤中即時五檔・買賣力道・多空強弱診斷</strong>
          <span class="tag-pill accent num">${st.label} ${st.score} 分</span>
        </div>
        <span class="num" style="font-size:11.5px;color:var(--ink-muted)">
          開 ${fmtPrice(s.liveOpen || s.close)}｜高 <span class="up">${fmtPrice(s.liveHigh || s.close)}</span>｜低 <span class="down">${fmtPrice(s.liveLow || s.close)}</span>｜量 ${(s.liveVolLots || 0).toLocaleString()} 張
        </span>
      </div>

      ${hasInnerOuter ? `
        <div style="margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:4px" class="num">
            <span class="up"><strong>外盤主動買進 ${(s.liveOuterLots || 0).toLocaleString()} 張 (${outer.toFixed(1)}%)</strong></span>
            <span class="down"><strong>內盤主動賣出 ${(s.liveInnerLots || 0).toLocaleString()} 張 (${inner.toFixed(1)}%)</strong></span>
          </div>
          <div class="tug-track" style="height:7px">
            <div class="tug-seg-bull" style="width:${outer}%"></div>
            <div class="tug-seg-bear" style="width:${inner}%"></div>
          </div>
        </div>
      ` : ''}

      ${hasOrderBook ? `
        <div class="orderbook-cols">
          <div class="ob-side">
            <div class="ob-head"><span>委買張數</span><span>最佳五檔買價</span></div>
            ${bids.map(b => {
              const w = b.vol ? Math.min(100, Math.round((b.vol / maxVol) * 100)) : 0;
              return `<div class="ob-row num">
                <div class="ob-fill-bid" style="width:${w}%"></div>
                <span>${b.vol ? b.vol.toLocaleString() : '—'}</span>
                <span>${fmtObPrice(b.price, b.vol, true)}</span>
              </div>`;
            }).join('')}
          </div>
          <div class="ob-side">
            <div class="ob-head"><span>最佳五檔賣價</span><span>委賣張數</span></div>
            ${asks.map(a => {
              const w = a.vol ? Math.min(100, Math.round((a.vol / maxVol) * 100)) : 0;
              return `<div class="ob-row num">
                <div class="ob-fill-ask" style="width:${w}%"></div>
                <span>${fmtObPrice(a.price, a.vol, false)}</span>
                <span>${a.vol ? a.vol.toLocaleString() : '—'}</span>
              </div>`;
            }).join('')}
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11.5px;margin-top:8px;padding-top:6px;border-top:1px dashed var(--border-subtle)" class="num">
          <span style="white-space:nowrap">買盤合計 <strong class="up">${(s.liveBidVolSum || 0).toLocaleString()}張</strong></span>
          <span style="white-space:nowrap">委買賣差 <strong class="${dirCls((s.liveBidVolSum || 0) - (s.liveAskVolSum || 0))}">${((s.liveBidVolSum || 0) - (s.liveAskVolSum || 0)) > 0 ? '+' : ''}${((s.liveBidVolSum || 0) - (s.liveAskVolSum || 0)).toLocaleString()}張</strong></span>
          <span style="white-space:nowrap">賣盤合計 <strong class="down">${(s.liveAskVolSum || 0).toLocaleString()}張</strong></span>
        </div>
      ` : `<div style="font-size:12px;color:var(--ink-muted);padding:4px 0">正在連線取得即時最佳五檔委買／委賣明細...</div>`}
    `;
  }

  function mountStockModal(ticker) {
    live.openModalTicker = ticker;
    const s = stockMap.get(ticker);
    const panel = document.getElementById('stock-modal-live-panel');
    if (!s || !panel) return;

    panel.innerHTML = `
      <div class="live-modal-box">
        <div id="stock-modal-orderbook-inner">${buildModalOrderBookHtml(s)}</div>
        <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <strong style="font-size:12.5px">盤中 1 分鐘即時走勢與均價線 (VWAP)</strong>
            <span id="modal-intraday-readout" class="num" style="font-size:11px;color:var(--ink-muted)">手指點按或滑動可查價</span>
          </div>
          <canvas id="modal-intraday-canvas" height="175" style="width:100%;height:175px;display:block;cursor:crosshair"></canvas>
        </div>
      </div>
    `;

    // 立即針對該檔個股拉取最新五檔與 1 分鐘走勢圖
    fetch(`${QUOTE_API}TWS:${encodeURIComponent(ticker)}:STOCK?column=I,K`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(res => {
        if (res && Array.isArray(res.data) && res.data[0]) {
          const cmap = new Map();
          ingestQuoteItem(res.data[0], cmap);
          patchLiveDom(cmap, true);
        }
      })
      .catch(() => {});

    drawIntradayCanvas('modal-intraday-canvas', `TWS:${ticker}:STOCK`, 'modal-intraday-readout', true);
  }

  // 全站無閃爍精準 DOM 更新（大盤頂條、即時看盤頁、全市場總表、選股器、自選股、個股彈窗同步跳動閃爍！）
  function patchLiveDom(changedMap) {
    renderTickerStrip();

    if (changedMap.has('TSE01')) triggerFlash(document.getElementById('strip-goto-tse'), changedMap.get('TSE01'));
    if (changedMap.has('OTC01')) triggerFlash(document.getElementById('strip-goto-otc'), changedMap.get('OTC01'));

    // 1. 更新即時看盤主頁（若使用者正在即時頁）
    if (live.app?.state?.section === 'live') {
      const bbCard = document.getElementById('live-bullbear-card');
      if (bbCard) bbCard.innerHTML = buildBullBearCardInner();

      const themesBoard = document.getElementById('live-themes-board');
      if (themesBoard) {
        themesBoard.innerHTML = buildLiveThemesInner();
        bindLiveThemeBoardEvents(themesBoard);
      }

      const idxObj = live.indices[live.activeIndexChart] || live.indices.TSE01;
      const heroP = document.querySelector(`[data-live-idx-hero-price="${idxObj.code}"]`);
      const heroPct = document.querySelector(`[data-live-idx-hero-pct="${idxObj.code}"]`);
      if (heroP) {
        heroP.className = `num ${dirCls(idxObj.change)}`;
        heroP.textContent = idxObj.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (changedMap.has(idxObj.code)) triggerFlash(heroP, changedMap.get(idxObj.code));
      }
      if (heroPct) {
        const sign = idxObj.change > 0 ? '+' : '';
        heroPct.className = `${idxObj.pct > 0 ? 'badge-up' : idxObj.pct < 0 ? 'badge-down' : 'badge-flat'} num`;
        heroPct.textContent = `${sign}${idxObj.change.toFixed(2)} (${fmtPct(idxObj.pct)})`;
      }
    }

    // 2. 更新大盤總覽頁 KPI 磚（若使用者正在焦點大盤頁）
    document.querySelectorAll('[data-live-kpi-taiex]').forEach(el => {
      const tse = live.indices.TSE01;
      el.className = `kpi-value num ${dirCls(tse.change)}`;
      el.textContent = tse.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (changedMap.has('TSE01')) triggerFlash(el, changedMap.get('TSE01'));
    });
    document.querySelectorAll('[data-live-kpi-taiex-pct]').forEach(el => {
      const tse = live.indices.TSE01;
      el.className = `${tse.pct > 0 ? 'badge-up' : tse.pct < 0 ? 'badge-down' : 'badge-flat'} num`;
      el.textContent = fmtPct(tse.pct);
    });

    // 3. 更新全站所有可見的個股列（包含即時看盤表、全市場 2,310 檔總表、強弱排行、供應鏈成分股、選股器與我的自選）
    document.querySelectorAll('tr[data-open-stock]').forEach(row => {
      const ticker = row.dataset.openStock;
      const s = stockMap.get(ticker);
      if (!s) return;
      const dir = changedMap.get(ticker);

      const priceEl = row.querySelector(`[data-live-price="${ticker}"]`) || row.querySelector('td:nth-child(3) strong');
      if (priceEl) {
        priceEl.textContent = fmtPrice(s.close);
        if (priceEl.hasAttribute('data-live-price')) {
          priceEl.className = dirCls(s.pct);
        }
        if (dir) triggerFlash(priceEl, dir);
      }

      const chgEl = row.querySelector(`[data-live-chg="${ticker}"]`);
      if (chgEl) {
        const chg = s.liveChange != null ? Number(s.liveChange) : 0;
        chgEl.className = `sub-cell ${dirCls(s.pct)}`;
        chgEl.textContent = `${chg > 0 ? '▲ +' : chg < 0 ? '▼ ' : ''}${Math.abs(chg) >= 100 ? chg.toFixed(1) : chg.toFixed(2)}`;
      }

      const pctCell = row.querySelector(`[data-live-pct="${ticker}"]`);
      if (pctCell) {
        pctCell.innerHTML = pctBadgeHtml(s);
      } else {
        const fallbackBadge = row.querySelector('td:nth-child(4) span');
        if (fallbackBadge) {
          fallbackBadge.outerHTML = pctBadgeHtml(s);
        }
      }

      const strCell = row.querySelector(`[data-live-strength="${ticker}"]`);
      if (strCell) strCell.innerHTML = renderStrengthCellHtml(s);

      const pwrCell = row.querySelector(`[data-live-power="${ticker}"]`);
      if (pwrCell) pwrCell.innerHTML = renderPowerCellHtml(s);

      const rngCell = row.querySelector(`[data-live-range="${ticker}"]`);
      if (rngCell) rngCell.innerHTML = renderDayRangeHtml(s);

      const turnCell = row.querySelector(`[data-live-turn="${ticker}"]`);
      if (turnCell) {
        const volTxt = s.liveVolLots ? `${s.liveVolLots.toLocaleString()} 張` : `${s.volRatio?.toFixed(1) || '-'}x 量比`;
        turnCell.innerHTML = `<strong>${s.turnoverB.toFixed(2)} 億</strong><span class="sub-cell">${volTxt}</span>`;
      }

      if (dir) triggerFlash(row, dir);
    });

    // 4. 若個股彈窗正在開啟中，同步即時刷新彈窗頂部報價與五檔明細！
    const modal = document.getElementById('stock-modal');
    if (modal && modal.classList.contains('open') && live.openModalTicker) {
      const ms = stockMap.get(live.openModalTicker);
      if (ms) {
        const mp = document.getElementById('modal-live-price');
        const mpct = document.getElementById('modal-live-pct');
        const mtrend = document.getElementById('modal-live-trend');
        const obInner = document.getElementById('stock-modal-orderbook-inner');
        if (mp) {
          mp.className = `num ${dirCls(ms.pct)}`;
          mp.textContent = fmtPrice(ms.close);
          if (changedMap.has(ms.ticker)) triggerFlash(mp, changedMap.get(ms.ticker));
        }
        if (mpct) mpct.innerHTML = pctBadgeHtml(ms);
        if (mtrend) mtrend.innerHTML = trendBadgeHtml(ms.trendState);
        if (obInner) obInner.innerHTML = buildModalOrderBookHtml(ms);
      }
    }
  }

  function bindLiveThemeBoardEvents(container) {
    container.querySelectorAll('[data-live-pick-theme]').forEach(card => {
      card.onclick = (e) => {
        const link = e.target.closest('[data-open-theme]');
        if (link) {
          e.preventDefault();
          e.stopPropagation();
          if (live.app) live.app.navigate('themes', 'detail', link.dataset.openTheme);
          return;
        }
        live.selectedThemeSlug = card.dataset.livePickTheme;
        live.quoteTab = 'theme';
        if (live.app) live.app.renderApp();
        document.getElementById('live-quote-table')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };
    });
  }

  function afterRenderMain(root) {
    renderTickerStrip();

    if (live.app?.state?.section === 'live') {
      root.querySelectorAll('[data-live-chart-sym]').forEach(btn => {
        btn.onclick = () => {
          live.activeIndexChart = btn.dataset.liveChartSym;
          live.app.renderApp();
        };
      });
      root.querySelectorAll('[data-live-tfilter]').forEach(btn => {
        btn.onclick = () => {
          live.themeBoardFilter = btn.dataset.liveTfilter;
          live.app.renderApp();
        };
      });
      root.querySelectorAll('[data-live-qtab]').forEach(btn => {
        btn.onclick = () => {
          live.quoteTab = btn.dataset.liveQtab;
          live.app.renderApp();
        };
      });
      const sel = root.querySelector('#live-theme-select');
      if (sel) {
        sel.onchange = e => {
          live.selectedThemeSlug = e.target.value;
          live.app.renderApp();
        };
      }
      const addForm = root.querySelector('#live-add-watch-form');
      if (addForm) {
        addForm.onsubmit = e => {
          e.preventDefault();
          const inp = root.querySelector('#live-add-watch-input');
          const q = (inp?.value || '').trim().toLowerCase();
          if (!q) return;
          const hit = (D.stocks || []).find(s => s.ticker.toLowerCase() === q || s.name.toLowerCase().includes(q));
          if (hit && live.app) {
            if (!live.app.isStockStarred(hit.ticker)) live.app.toggleStockStar(hit.ticker);
            live.quoteTab = 'watch';
            inp.value = '';
            live.app.renderApp();
            pollQuotes(true);
          } else if (inp) {
            inp.value = '';
            inp.placeholder = '查無此代號，請重試（例 2330）';
          }
        };
      }
      const themesBoard = root.querySelector('#live-themes-board');
      if (themesBoard) bindLiveThemeBoardEvents(themesBoard);

      drawIntradayCanvas('live-intraday-canvas', `TWS:${live.activeIndexChart}:INDEX`, 'live-intraday-readout', false);
    }

    // 若翻到新頁面有尚未抓過即時報價的個股，立即補抓一次
    let hasUnfetchedVisible = false;
    root.querySelectorAll('tr[data-open-stock]').forEach(tr => {
      const c = tr.dataset.openStock;
      if (c && !live.quotes.has(c)) hasUnfetchedVisible = true;
    });
    if (hasUnfetchedVisible && !live.fetching) {
      pollQuotes(false);
    }
  }

  function init(appHooks) {
    live.app = appHooks;
    (D.stocks || []).forEach(s => {
      if (s._baseClose === undefined) s._baseClose = s.close;
      calcStockStrength(s);
    });
    recomputeThemesLive();
    computeMarketBullBear();
    renderTickerStrip();
    pollQuotes(true);
    scheduleTimer();

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && live.pollMs > 0) pollQuotes(false);
    });
    window.addEventListener('resize', () => {
      if (live.app?.state?.section === 'live') {
        drawIntradayCanvas('live-intraday-canvas', `TWS:${live.activeIndexChart}:INDEX`, 'live-intraday-readout', false);
      }
      const modal = document.getElementById('stock-modal');
      if (modal && modal.classList.contains('open') && live.openModalTicker) {
        drawIntradayCanvas('modal-intraday-canvas', `TWS:${live.openModalTicker}:STOCK`, 'modal-intraday-readout', false);
      }
    });
  }

  window.InvestDogLive = {
    init,
    renderLiveView,
    afterRenderMain,
    mountStockModal,
    renderStrengthCellHtml,
    pollQuotes
  };
})();
