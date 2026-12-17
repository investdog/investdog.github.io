/* ==========================================================================
   InvestDog Live & Multi-Timeframe K-Line Engine (v2.3)
   - 支援「分時 / 5分K / 60分K / 日K / 週K / 月K」＋「MA5 / MA10 / MA20 / MA60」四條均線
   - 盤中即時跳動、多空強弱雷達、20大供應鏈即時重算、最佳五檔委買委賣與極簡提示詞互動
   ========================================================================== */

(function () {
  const QUOTE_API = 'https://ws.api.cnyes.com/ws/api/v1/quote/quotes/';
  const CHART_API = 'https://ws.api.cnyes.com/ws/api/v1/charting/history';

  const D = window.INVESTDOG_DATA || { stocks: [], themes: [], marketSummary: {} };
  const stockMap = new Map((D.stocks || []).map(s => [s.ticker, s]));
  const themeMap = new Map((D.themes || []).map(t => [t.slug, t]));

  // 精簡供應鏈顯示名稱（去除冗長括號，保留核心題材識別）
  const SHORT_THEME_MAP = {
    'cowos': 'CoWoS 先進封裝',
    'cpo-silicon-photonics': 'CPO 矽光子',
    'testing-interface': 'AI 高頻測試介面',
    'asic-ip': '雲端 ASIC・矽智財',
    'ai-server-odm': 'GB200 / 300 伺服器',
    'ai-cooling': 'AI 液冷散熱',
    'ccl-ic-substrate': '高階 CCL・ABF 載板',
    'bbu-power': 'HVDC 電源・BBU',
    'hbm-memory': 'HBM・記憶體控制',
    'edge-ai-pc': 'Edge AI・高速傳輸',
    'robotics-automation': '人形機器人・視覺',
    'grid-heavy-electric': '重電電網・儲能',
    'apple-optics': '高階光學・AR 鏡頭',
    'auto-ev': '車用電子・ADAS',
    'aerospace-defense': '低軌衛星・無人機',
    'biotech-cdmo': '新藥・ADC 生技',
    'financial-holdings': '大型金控・高股息',
    'aviation-shipping': '貨櫃航運・航空',
    'passive-power-comp': '高階被動元件・電感',
    'foundry-specialty-semi': '晶圓代工・廠務工程'
  };

  function shortThemeName(themeOrName) {
    if (!themeOrName) return '';
    if (typeof themeOrName === 'object') {
      if (SHORT_THEME_MAP[themeOrName.slug]) return SHORT_THEME_MAP[themeOrName.slug];
      return shortThemeName(themeOrName.name);
    }
    const str = String(themeOrName);
    for (const [, t] of themeMap) {
      if (t.name === str && SHORT_THEME_MAP[t.slug]) return SHORT_THEME_MAP[t.slug];
    }
    const base = str.split('（')[0].split('(')[0].trim();
    return base.length > 14 ? base.split('・').slice(0, 2).join('・') : base;
  }

  const allThemeTickers = new Set();
  (D.themes || []).forEach(t => {
    const ch = t.chain || {};
    ['up', 'mid', 'down'].forEach(stage => {
      ((ch[stage] && ch[stage].tickers) || []).forEach(code => {
        if (stockMap.has(code)) allThemeTickers.add(code);
      });
    });
  });

  const coreLeaderTickers = new Set(
    [...(D.stocks || [])]
      .sort((a, b) => (b.turnoverB || 0) - (a.turnoverB || 0))
      .slice(0, 45)
      .map(s => s.ticker)
  );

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
    const isCashOpen = isWeekday && mins >= 540 && mins <= 810; // 09:00–13:30
    const isTxfDay = isWeekday && mins >= 525 && mins <= 825;   // 08:45–13:45
    const isTxfNight = (isWeekday && mins >= 900)
      || (((isWeekday && wd !== 'Mon') || wd === 'Sat') && mins <= 300); // 15:00–05:00
    const isTxfOpen = isTxfDay || isTxfNight;
    const isTwnSchedOpen = (isWeekday && mins >= 520 && mins <= 830)
      || (isWeekday && mins >= 840)
      || (((isWeekday && wd !== 'Mon') || wd === 'Sat') && mins <= 315); // 08:40–13:50 & 14:00–05:15
    const isWeekend = (wd === 'Sat' && mins > 315) || wd === 'Sun' || (wd === 'Mon' && mins < 520);
    const isTrading = isCashOpen || isTxfOpen;
    return {
      isTrading,
      isCashOpen,
      isTxfDay,
      isTxfNight,
      isTxfOpen,
      isTwnSchedOpen,
      isWeekend,
      isWeekday,
      wd,
      timeStr: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
      mins
    };
  }

  const INDEX_META = {
    TSE01: { symbol: 'TWS:TSE01:INDEX', name: '加權指數', shortName: '加權', decimals: 2, kind: 'index' },
    OTC01: { symbol: 'TWS:OTC01:INDEX', name: '櫃買指數', shortName: '櫃買', decimals: 2, kind: 'index' },
    TXF:   { symbol: 'TWF:TXF:FUTURES', name: '全天台指期', shortName: '台指期', decimals: 0, kind: 'futures' },
    TWN:   { symbol: 'GF:TWNCON:FUTURES', name: '新加坡富台指', shortName: '富台指', decimals: 1, kind: 'futures' }
  };

  function getIndexSymbol(code) {
    return (INDEX_META[code] || INDEX_META.TSE01).symbol;
  }

  const savedMs = localStorage.getItem('investdog_live_ms');
  const initialClock = getTaipeiClock();

  // K 線週期設定表
  const TF_CONFIG = [
    { id: '1m',  label: '分時', res: '1',   days: 2,    bars: 270, isLine: true },
    { id: '5m',  label: '5分K', res: '5c',  days: 18,   bars: 64,  isLine: false },
    { id: '60m', label: '60分K', res: '60c', days: 320, bars: 60,  isLine: false },
    { id: '1D',  label: '日K',  res: 'D',   days: 420,  bars: 64,  isLine: false },
    { id: '1W',  label: '週K',  res: 'W',   days: 1500, bars: 60,  isLine: false },
    { id: '1M',  label: '月K',  res: 'M',   days: 3800, bars: 54,  isLine: false }
  ];

  const live = {
    app: null,
    pollMs: savedMs !== null ? Number(savedMs) : (initialClock.isTrading ? 5000 : 10000),
    timer: null,
    fetching: false,
    tickCount: 0,
    lastSyncStr: '--:--:--',
    isMarketOpen: initialClock.isCashOpen,
    isFuturesOpen: initialClock.isTxfOpen,
    lastTwnSyncMs: 0,
    lastTse5mSyncMs: 0,
    tseLast5mTs: 0,
    tseLast5mClose: 0,
    activeIndexChart: 'TSE01',
    liveTf: '5m',              // 即時頁預設 5分K（可切分時/5分/60分/日/週/月）
    marketTf: '1D',            // 焦點大盤頁預設 日K
    modalTf: '1D',             // 個股彈窗預設 日K
    modalTab: 'ob',            // 'ob' 五檔內外盤 | 'fund' 財報籌碼 | 'memo' 產業評析
    maEnabled: { 5: true, 10: true, 20: true, 60: true },
    themeBoardFilter: 'top',
    quoteTab: 'watch',
    selectedThemeSlug: 'cowos',
    openModalTicker: null,
    widgetStates: new Map(),   // containerId -> { symbol, tf }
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
      },
      TXF: {
        code: 'TXF',
        name: '全天台指期',
        price: D.marketSummary?.index ? Math.round(D.marketSummary.index) : 0,
        change: 0,
        pct: 0,
        open: D.marketSummary?.index ? Math.round(D.marketSummary.index) : 0,
        high: D.marketSummary?.index ? Math.round(D.marketSummary.index) : 0,
        low: D.marketSummary?.index ? Math.round(D.marketSummary.index) : 0,
        prevClose: D.marketSummary?.index ? Math.round(D.marketSummary.index) : 0,
        volLots: 0,
        isTradingApi: null,
        tickDir: ''
      },
      TWN: {
        code: 'TWN',
        name: '新加坡富台指',
        price: 0,
        change: 0,
        pct: 0,
        open: 0,
        high: 0,
        low: 0,
        prevClose: 0,
        volLots: 0,
        isTradingApi: null,
        lastBarTs: 0,
        anchorTwnAtTse: 0,
        anchorTseTs: 0,
        tickDir: ''
      }
    },
    quotes: new Map(),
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

  function fmtIdxPrice(code, val) {
    const n = Number(val || 0);
    if (!n) return '—';
    const dec = INDEX_META[code]?.decimals ?? 2;
    return n.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function fmtIdxChg(code, val) {
    const n = Number(val || 0);
    const dec = INDEX_META[code]?.decimals ?? 2;
    return n.toFixed(dec);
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
    if (trendState === '多頭排列') return `<span class="badge-up">▲ 多頭</span>`;
    if (trendState === '偏多整理') return `<span class="badge-up" style="opacity:0.85">↗ 偏多</span>`;
    if (trendState === '空頭排列') return `<span class="badge-down">▼ 空頭</span>`;
    if (trendState === '偏空弱勢') return `<span class="badge-down" style="opacity:0.85">↘ 偏空</span>`;
    return `<span class="badge-flat">↔ 盤整</span>`;
  }

  // 全站共用：互動式「按鍵顯示提示詞」綁定器
  function bindTipToggles(root) {
    if (!root) return;
    root.querySelectorAll('[data-tip-target]').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const target = document.getElementById(btn.dataset.tipTarget);
        if (!target) return;
        const open = target.classList.toggle('open');
        btn.classList.toggle('active', open);
      };
    });
  }

  // 計算單一個股盤中即時多空強弱分數 (0–100) 與均線位階
  function calcStockStrength(s) {
    const price = Number(s.close || 0);
    const ma5 = Number(s.ma5 || price);
    const ma10 = Number(s.ma10 || price);
    const ma20 = Number(s.ma20 || price);
    const ma60 = Number(s.ma60 || price);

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
    if (price >= ma5) score += 5; else score -= 5;
    if (price >= ma10) score += 4; else score -= 4;
    if (price >= ma20) score += 6; else score -= 6;
    if (price >= ma60) score += 5; else score -= 5;

    const pct = Number(s.pct || 0);
    score += Math.max(-18, Math.min(18, pct * 2.4));

    const outerPct = s.liveOuterPct != null ? Number(s.liveOuterPct) : null;
    if (outerPct !== null && (s.liveOuterLots + s.liveInnerLots) > 0) {
      score += Math.max(-8, Math.min(8, (outerPct - 50) * 0.28));
    }

    if (s.liveHigh && s.liveLow && s.liveHigh > s.liveLow) {
      const pos = (price - s.liveLow) / (s.liveHigh - s.liveLow);
      score += (pos - 0.5) * 8;
    }

    score = Math.max(2, Math.min(99, Math.round(score)));
    let label = '拉鋸', cls = 'flat', barCol = 'var(--accent)';
    if (score >= 74) { label = '強多'; cls = 'up'; barCol = 'var(--up-text)'; }
    else if (score >= 57) { label = '偏多'; cls = 'up'; barCol = 'var(--up-text)'; }
    else if (score <= 26) { label = '弱空'; cls = 'down'; barCol = 'var(--down-text)'; }
    else if (score <= 43) { label = '偏空'; cls = 'down'; barCol = 'var(--down-text)'; }

    s.liveStrength = { score, label, cls, barCol };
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
      return `<span class="num" style="font-size:11px;color:var(--ink-muted)">—</span>`;
    }
    return `<div style="min-width:96px">
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px" class="num">
        <span class="up">外${outer.toFixed(0)}%</span>
        <span class="down">${inner.toFixed(0)}%內</span>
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
      return `<span class="num" style="font-size:11px;color:var(--ink-muted)">${fmtPrice(p)}</span>`;
    }
    const pos = Math.max(0, Math.min(100, ((p - lo) / (hi - lo)) * 100));
    const col = s.pct > 0 ? 'var(--up-text)' : s.pct < 0 ? 'var(--down-text)' : 'var(--flat-text)';
    return `<div class="day-range-wrap">
      <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--ink-muted)" class="num">
        <span>${fmtPrice(lo)}</span>
        <span>${fmtPrice(hi)}</span>
      </div>
      <div class="day-range-track">
        <span class="day-range-dot" style="left:${pos}%;background:${col}"></span>
      </div>
    </div>`;
  }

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

      t.pct = Number(avgPct.toFixed(2));
      t.turnoverB = Number(sumTurn.toFixed(1));
      t.liveUpCount = upCnt;
      t.liveDownCount = downCnt;
      t.liveTotalCount = members.length;
      t.liveBullCount = bullCnt;
      t.liveLeader = leader ? { ticker: leader.ticker, name: leader.name, pct: leader.pct } : null;

      const avgScore = Math.round(members.reduce((acc, s) => acc + (s.liveStrength?.score || 50), 0) / members.length);
      t.liveScore = avgScore;
      if (t.pct >= 1.8 || avgScore >= 68) t.liveStance = { label: '🔥 領漲', cls: 'up' };
      else if (t.pct > 0.15) t.liveStance = { label: '▲ 偏多', cls: 'up' };
      else if (t.pct <= -1.8 || avgScore <= 34) t.liveStance = { label: '❄️ 弱勢', cls: 'down' };
      else if (t.pct < -0.15) t.liveStance = { label: '▼ 偏空', cls: 'down' };
      else t.liveStance = { label: '⚖ 分歧', cls: 'flat' };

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

    let score = 50;
    score += Math.max(-14, Math.min(14, (taiexPct * 0.55 + tpexPct * 0.45) * 6.2));
    score += ((up - down) / tot) * 18;
    score += (outerRatio - 50) * 0.45;
    score += ((upThemes - downThemes) / themeTot) * 9;
    score += ((bullMA - bearMA) / maTot) * 6;
    score = Math.max(3, Math.min(98, Math.round(score)));

    let verdict = '⚖ 多空拉鋸', cls = 'flat';
    if (score >= 72) { verdict = '🔥 多頭控盤'; cls = 'up'; }
    else if (score >= 56) { verdict = '▲ 偏多占優'; cls = 'up'; }
    else if (score <= 28) { verdict = '❄️ 空頭主導'; cls = 'down'; }
    else if (score <= 44) { verdict = '▼ 偏空承壓'; cls = 'down'; }

    const topThemes = [...themes].sort((a, b) => b.pct - a.pct).slice(0, 2).map(shortThemeName);
    const weakThemes = [...themes].sort((a, b) => a.pct - b.pct).slice(0, 1).map(shortThemeName);
    const breadthDriver = outerRatio >= 50.5
      ? `主動外盤追價 ${outerRatio.toFixed(1)}%`
      : `上漲占比 ${upRatio.toFixed(0)}%（紅 ${up} : 綠 ${down}）`;
    const summary = score >= 56
      ? `加權 ${fmtPct(taiexPct)}、櫃買 ${fmtPct(tpexPct)}，${breadthDriver}，資金聚焦「${topThemes.join('、')}」領漲。`
      : score <= 44
      ? `加權 ${fmtPct(taiexPct)}、櫃買 ${fmtPct(tpexPct)}，內盤調節占比 ${innerRatio.toFixed(1)}%，「${weakThemes.join('、')}」承壓，宜控管追高風險。`
      : `內外盤（外 ${outerRatio.toFixed(1)}% : 內 ${innerRatio.toFixed(1)}%）多空拉鋸，資金於「${topThemes.join('、')}」個別點火。`;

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

  function ingestQuoteItem(item, changedMap) {
    const code = String(item['200010'] || '');
    if (!code) return;

    if (code === 'TSE01' || code === 'OTC01' || code === 'TXF') {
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

      if (code === 'TXF') {
        idxObj.volLots = Math.round(Number(item['800001'] || item['200013'] || idxObj.volLots || 0));
        if (item['isTrading'] != null) idxObj.isTradingApi = Number(item['isTrading']);
        return;
      }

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

    const bids = [], asks = [];
    let bidVolSum = 0, askVolSum = 0;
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

  async function syncTwnAndTaiexAnchor(changedMap, force = false) {
    const nowMs = Date.now();
    const minGap = live.app?.state?.section === 'live' ? 8000 : 20000;
    if (!force && live.indices.TWN.price > 0 && (nowMs - live.lastTwnSyncMs < minGap)) {
      return 0;
    }
    live.lastTwnSyncMs = nowMs;

    const needTse5m = force || !live.tseLast5mTs || (nowMs - live.lastTse5mSyncMs >= 45000);
    const twnUrl = `${CHART_API}?resolution=5c&symbol=GF%3ATWNCON%3AFUTURES&quote=1`;
    const tseUrl = `${CHART_API}?resolution=5c&symbol=TWS%3ATSE01%3AINDEX&quote=1`;

    const [twnRes, tseRes] = await Promise.all([
      fetchJsonWithRetry(twnUrl, 6500),
      needTse5m ? fetchJsonWithRetry(tseUrl, 6500) : Promise.resolve(null)
    ]);

    if (tseRes && tseRes.data && Array.isArray(tseRes.data.t) && tseRes.data.t.length) {
      live.lastTse5mSyncMs = nowMs;
      let maxIdx = 0;
      for (let i = 1; i < tseRes.data.t.length; i++) {
        if (tseRes.data.t[i] > tseRes.data.t[maxIdx]) maxIdx = i;
      }
      live.tseLast5mTs = Number(tseRes.data.t[maxIdx] || 0);
      live.tseLast5mClose = Number(tseRes.data.c?.[maxIdx] || live.indices.TSE01.price || 0);
    }

    if (!twnRes || !twnRes.data) return 0;
    const raw = twnRes.data;
    const q = raw.quote || {};
    const tArr = Array.isArray(raw.t) ? raw.t : [];
    const idxs = tArr.map((_, i) => i).sort((a, b) => tArr[a] - tArr[b]);
    const lastI = idxs.length ? idxs[idxs.length - 1] : -1;

    const twnObj = live.indices.TWN;
    const newP = Number(q['6'] || (lastI >= 0 ? raw.c?.[lastI] : 0) || twnObj.price);
    if (!newP) return 0;

    const prevP = Number(twnObj.price || newP);
    if (prevP && newP !== prevP) {
      twnObj.tickDir = newP > prevP ? 'up' : 'down';
      changedMap.set('TWN', twnObj.tickDir);
    }

    const chg = Number(q['11'] ?? twnObj.change ?? 0);
    twnObj.price = newP;
    twnObj.change = chg;
    twnObj.pct = Number(q['56'] ?? twnObj.pct ?? 0);
    twnObj.prevClose = Number(q['21'] || (q['11'] != null ? Number((newP - chg).toFixed(2)) : twnObj.prevClose || newP));
    twnObj.open = Number(q['19'] || twnObj.prevClose || newP);
    twnObj.high = Number(q['12'] || (lastI >= 0 ? raw.h?.[lastI] : newP) || newP);
    twnObj.low = Number(q['13'] || (lastI >= 0 ? raw.l?.[lastI] : newP) || newP);
    twnObj.volLots = Math.round(Number(q['800001'] || (lastI >= 0 ? raw.v?.[lastI] : 0) || 0));
    if (q['isTrading'] != null) twnObj.isTradingApi = Number(q['isTrading']);
    if (lastI >= 0) twnObj.lastBarTs = Number(tArr[lastI] || 0);

    if (live.tseLast5mTs > 0 && idxs.length) {
      let bestPrice = 0;
      for (let k = 0; k < idxs.length; k++) {
        const bi = idxs[k];
        const bt = Number(tArr[bi]);
        const bc = Number(raw.c?.[bi] || 0);
        if (bt <= live.tseLast5mTs + 120 && bc > 0) {
          bestPrice = bc;
        }
      }
      if (bestPrice > 0) {
        twnObj.anchorTwnAtTse = bestPrice;
        twnObj.anchorTseTs = live.tseLast5mTs;
      }
    }
    return 1;
  }

  // 台指期全天盤狀態與正逆價差計算
  function getTxfBasisInfo() {
    const txf = live.indices.TXF;
    const tse = live.indices.TSE01;
    const clock = getTaipeiClock();
    const diff = (txf.price && tse.price) ? Math.round(txf.price - tse.price) : 0;
    const label = diff > 2 ? '正價差' : diff < -2 ? '逆價差' : '平價差';
    const diffTxt = `${diff > 0 ? '+' : ''}${diff}`;
    let sessLabel = '○ 期貨休市';
    let isLive = false;
    if (clock.isTxfDay) {
      sessLabel = '● 日盤即時';
      isLive = true;
    } else if (clock.isTxfNight || txf.isTradingApi === 1) {
      sessLabel = '🌙 夜盤即時';
      isLive = true;
    } else if (clock.isWeekday && clock.mins > 825 && clock.mins < 900) {
      sessLabel = '⏸ 15:00 夜盤開';
    }
    return {
      ready: Boolean(txf.price && tse.price),
      diff,
      diffTxt,
      label,
      cls: dirCls(diff),
      sessLabel,
      isLive
    };
  }

  // 富台指 (SGX FTSE Taiwan) 預估換算加權指數（同步收盤錨定，支援跨日國定假日／連假累積）
  function getTwnImpliedTaiex() {
    const twn = live.indices.TWN;
    const tse = live.indices.TSE01;
    const clock = getTaipeiClock();
    if (!twn.price || !tse.price) {
      return {
        ready: false,
        est: 0,
        diff: 0,
        estPct: 0,
        cls: 'flat',
        sessLabel: '假日照開',
        isLive: false,
        formulaHtml: '正在同步新加坡富台指與加權指數換算基準...'
      };
    }

    const isLive = twn.isTradingApi === 1;
    const sessLabel = isLive
      ? '● 盤中・假日照開'
      : (clock.isWeekend ? '週末收盤・假日照開' : '假日照開・新加坡盤');

    // 現貨盤中 (09:00–13:30)：以昨收等幅推算富台隱含加權點位
    if (clock.isCashOpen) {
      const base = Number(tse.prevClose || (tse.price - tse.change) || tse.price);
      const est = Math.round(base * (1 + Number(twn.pct || 0) / 100));
      const diff = Math.round(est - base);
      const leadLag = Math.round(est - tse.price);
      const estPct = Number(twn.pct || 0);
      return {
        ready: true,
        est,
        diff,
        leadLag,
        estPct,
        cls: dirCls(diff),
        sessLabel,
        isLive,
        refLabel: '較昨收',
        formulaHtml: `台股現貨盤中以<strong>加權昨收 ${base.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong> 乘上富台指今日漲跌幅 <strong>${fmtPct(estPct)}</strong> 等幅推算：<span class="num"><strong>≈ ${est.toLocaleString()} 點（較現貨 ${leadLag > 0 ? '+' : ''}${leadLag} 點）</strong></span>。`
      };
    }

    // 台股現貨休市／盤後／夜盤／盤前／台灣國定假日：以台股最後收盤同時刻富台價同步錨定
    if (twn.anchorTwnAtTse > 0) {
      const base = Number(tse.price);
      const ratio = twn.price / twn.anchorTwnAtTse;
      const est = Math.round(base * ratio);
      const diff = Math.round(est - base);
      const estPct = Number(((ratio - 1) * 100).toFixed(2));
      const anchorStr = twn.anchorTseTs ? formatBarDate(twn.anchorTseTs, '5m') : '台股收盤';
      return {
        ready: true,
        est,
        diff,
        estPct,
        cls: dirCls(diff),
        sessLabel,
        isLive,
        refLabel: '估開盤',
        formulaHtml: `以台股最新收盤時點（<strong>${anchorStr}</strong> 加權 <strong>${base.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong>、同刻富台 <strong>${twn.anchorTwnAtTse.toFixed(1)}</strong>）同步錨定，不重複計算日盤已反應漲跌：<br><span class="num"><strong>${base.toLocaleString(undefined, { maximumFractionDigits: 2 })} × (${twn.price.toFixed(1)} ÷ ${twn.anchorTwnAtTse.toFixed(1)}) ≈ ${est.toLocaleString()} 點（預估 ${diff > 0 ? '+' : ''}${diff} 點 / ${fmtPct(estPct)}）</strong></span>。<br>台灣國定假日、春節或颱風休市期間富台指照常開盤，自動跨日累計休市漲跌。（註：富台單一個股權重上限 20%，若台積電單獨領漲領跌，加權實際波動約為富台之 1.05～1.15 倍。）`
      };
    }

    // 初始錨點載入前之備援換算
    const base = Number(tse.prevClose || tse.price);
    const est = Math.round(base * (1 + Number(twn.pct || 0) / 100));
    const diff = Math.round(est - tse.price);
    const estPct = tse.price ? Number((((est - tse.price) / tse.price) * 100).toFixed(2)) : 0;
    return {
      ready: true,
      est,
      diff,
      estPct,
      cls: dirCls(diff),
      sessLabel,
      isLive,
      refLabel: '估加權',
      formulaHtml: `依加權基準與富台指漲跌幅（${fmtPct(twn.pct)}）等幅換算預估加權約 <strong class="num">${est.toLocaleString()}</strong> 點。`
    };
  }

  function collectTargetSymbols() {
    const codes = new Set();
    (live.app?.state?.watchlistStocks || []).forEach(c => { if (stockMap.has(c)) codes.add(c); });
    allThemeTickers.forEach(c => codes.add(c));
    coreLeaderTickers.forEach(c => codes.add(c));

    document.querySelectorAll('[data-open-stock],[data-live-price]').forEach(el => {
      const c = el.dataset.openStock || el.dataset.livePrice;
      if (c && stockMap.has(c)) codes.add(c);
    });

    if (live.openModalTicker && stockMap.has(live.openModalTicker)) {
      codes.add(live.openModalTicker);
    }

    const syms = ['TWS:TSE01:INDEX', 'TWS:OTC01:INDEX', 'TWF:TXF:FUTURES'];
    codes.forEach(c => syms.push(`TWS:${c}:STOCK`));
    return syms;
  }

  async function pollQuotes(manual = false) {
    if (live.fetching) return;
    live.fetching = true;
    try {
      const clock = getTaipeiClock();
      live.isMarketOpen = clock.isCashOpen;

      const syms = collectTargetSymbols();
      const chunks = [];
      for (let i = 0; i < syms.length; i += 140) chunks.push(syms.slice(i, i + 140));

      const changedMap = new Map();
      const [results, twnReceived] = await Promise.all([
        Promise.all(
          chunks.map(ch =>
            fetch(`${QUOTE_API}${ch.join(',')}?column=I,K`, { cache: 'no-store' })
              .then(r => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        ),
        syncTwnAndTaiexAnchor(changedMap, manual).catch(() => 0)
      ]);

      let received = Number(twnReceived || 0);
      results.forEach(res => {
        if (res && Array.isArray(res.data)) {
          res.data.forEach(item => {
            ingestQuoteItem(item, changedMap);
            received++;
          });
        }
      });

      live.isFuturesOpen = clock.isTxfOpen || live.indices.TXF.isTradingApi === 1 || live.indices.TWN.isTradingApi === 1;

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
    if (live.timer) { clearInterval(live.timer); live.timer = null; }
    if (live.pollMs > 0) {
      live.timer = setInterval(() => {
        if (!document.hidden) pollQuotes(false);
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

  // 頂部常駐精簡指數＋全天台指期＋富台指（含預估換算加權）即時條
  function renderTickerStrip() {
    const strip = document.getElementById('live-ticker-strip');
    if (!strip) return;

    const clock = getTaipeiClock();
    const tse = live.indices.TSE01;
    const otc = live.indices.OTC01;
    const txf = live.indices.TXF;
    const twn = live.indices.TWN;
    const txfBasis = getTxfBasisInfo();
    const twnEst = getTwnImpliedTaiex();
    const bb = live.bullBear || computeMarketBullBear();
    const isPaused = live.pollMs === 0;
    const anyLive = live.isMarketOpen || live.isFuturesOpen;
    const statusCls = isPaused ? 'is-paused' : (anyLive ? 'is-live' : '');
    const statusLabel = isPaused
      ? '⏸ 暫停'
      : (live.isMarketOpen
          ? '● 現貨 LIVE'
          : (clock.isTxfNight ? '🌙 夜盤 LIVE' : (anyLive ? '● 期貨 LIVE' : '○ 休市')));

    const tseSign = tse.change > 0 ? '▲+' : tse.change < 0 ? '▼' : '';
    const otcSign = otc.change > 0 ? '▲+' : otc.change < 0 ? '▼' : '';
    const txfSign = txf.change > 0 ? '▲+' : txf.change < 0 ? '▼' : '';
    const twnSign = twn.change > 0 ? '▲+' : twn.change < 0 ? '▼' : '';

    strip.innerHTML = `
      <div class="live-strip-inner">
        <div class="live-strip-left">
          <span class="live-status-pill ${statusCls}">
            <span>${statusLabel}</span>
            <span class="num" style="opacity:0.82">${live.lastSyncStr}</span>
          </span>

          <button type="button" class="live-idx-chip ${live.activeIndexChart === 'TSE01' ? 'is-selected' : ''}" id="strip-goto-tse" data-strip-idx="TSE01">
            <span class="live-idx-label">加權</span>
            <strong class="num ${dirCls(tse.change)}">${fmtIdxPrice('TSE01', tse.price)}</strong>
            <span class="num ${dirCls(tse.change)}">${tseSign}${fmtIdxChg('TSE01', tse.change)} (${fmtPct(tse.pct)})</span>
          </button>

          <button type="button" class="live-idx-chip ${live.activeIndexChart === 'OTC01' ? 'is-selected' : ''}" id="strip-goto-otc" data-strip-idx="OTC01">
            <span class="live-idx-label">櫃買</span>
            <strong class="num ${dirCls(otc.change)}">${fmtIdxPrice('OTC01', otc.price)}</strong>
            <span class="num ${dirCls(otc.change)}">${otcSign}${fmtIdxChg('OTC01', otc.change)} (${fmtPct(otc.pct)})</span>
          </button>

          <button type="button" class="live-idx-chip ${live.activeIndexChart === 'TXF' ? 'is-selected' : ''}" id="strip-goto-txf" data-strip-idx="TXF" title="全天台指期貨（日盤 08:45–13:45 ＋ 夜盤 15:00–05:00）">
            <span class="live-idx-label">台指期</span>
            <strong class="num ${dirCls(txf.change)}">${fmtIdxPrice('TXF', txf.price)}</strong>
            <span class="num ${dirCls(txf.change)}">${txfSign}${fmtIdxChg('TXF', txf.change)} (${fmtPct(txf.pct)})</span>
            ${txfBasis.ready ? `<span class="strip-sub-tag num ${txfBasis.cls}">價差${txfBasis.diffTxt}</span>` : ''}
          </button>

          <button type="button" class="live-idx-chip ${live.activeIndexChart === 'TWN' ? 'is-selected' : ''}" id="strip-goto-twn" data-strip-idx="TWN" title="新加坡富台指近月（台灣國定假日／春節照常開盤）＋預估換算加權">
            <span class="live-idx-label">富台指</span>
            <strong class="num ${dirCls(twn.change)}">${twn.price ? fmtIdxPrice('TWN', twn.price) : '同步中'}</strong>
            ${twn.price ? `<span class="num ${dirCls(twn.change)}">${twnSign}${fmtIdxChg('TWN', twn.change)} (${fmtPct(twn.pct)})</span>` : ''}
            ${twnEst.ready ? `<span class="strip-est-pill num">估加權 <strong class="${twnEst.cls}">≈${twnEst.est.toLocaleString()}</strong> <span class="${twnEst.cls}">(${twnEst.diff > 0 ? '+' : ''}${twnEst.diff})</span></span>` : ''}
          </button>

          <button type="button" class="live-bb-chip" id="strip-goto-bb">
            <strong class="${bb.cls} num">${bb.verdict} ${bb.score}</strong>
            <span class="mini-tug" aria-hidden="true"><span class="mini-tug-bull" style="width:${bb.score}%"></span></span>
            <span class="num" style="font-size:11px"><span class="up">紅${bb.up}</span>:<span class="down">綠${bb.down}</span></span>
          </button>
        </div>

        <div class="live-strip-right">
          <div class="live-freq-group" role="group" aria-label="更新頻率">
            ${[
              { ms: 3000, label: '3s' },
              { ms: 5000, label: '5s' },
              { ms: 10000, label: '10s' },
              { ms: 0, label: '暫停' }
            ].map(opt => `<button type="button" class="live-freq-btn ${live.pollMs === opt.ms ? 'active' : ''}" data-live-ms="${opt.ms}">${opt.label}</button>`).join('')}
          </div>
          <button type="button" class="live-freq-btn" id="strip-refresh-now" style="background:var(--bg-surface-2);border:1px solid var(--border-subtle);padding:2px 8px" title="立即刷新">↻</button>
        </div>
      </div>
    `;

    strip.querySelectorAll('[data-live-ms]').forEach(btn => {
      btn.onclick = () => setPollInterval(Number(btn.dataset.liveMs));
    });
    const refreshBtn = strip.querySelector('#strip-refresh-now');
    if (refreshBtn) refreshBtn.onclick = () => {
      pollQuotes(true);
      live.widgetStates.forEach((st, cid) => mountKlineWidget(cid, st.symbol, st.tf, st.height, true));
    };
    strip.querySelectorAll('[data-strip-idx]').forEach(btn => {
      btn.onclick = () => {
        live.activeIndexChart = btn.dataset.stripIdx;
        if (live.app) {
          if (live.app.state?.section === 'live') live.app.renderApp();
          else live.app.navigate('live');
        }
      };
    });
    const bbBtn = strip.querySelector('#strip-goto-bb');
    if (bbBtn) bbBtn.onclick = () => { if (live.app) live.app.navigate('live'); };
  }

  /* ========================================================================
     多週期 K 線 ＋ 四條均線 (MA5 / MA10 / MA20 / MA60) 共用繪圖元件
     支援：分時 (1m) | 5分K (5m) | 60分K (60m) | 日K (1D) | 週K (1W) | 月K (1M)
     ======================================================================== */
  function renderKlineWidgetShell(containerId, tfId, height = 250, extraRightHtml = '') {
    const tfObj = TF_CONFIG.find(t => t.id === tfId) || TF_CONFIG[3];
    const maDefs = [
      { p: 5, col: 'var(--ma-5)' },
      { p: 10, col: 'var(--ma-10)' },
      { p: 20, col: 'var(--ma-20)' },
      { p: 60, col: 'var(--ma-60)' }
    ];
    return `
      <div id="${containerId}" class="kline-widget">
        <div class="kline-toolbar">
          <div class="seg-group" role="group" aria-label="K線週期切換">
            ${TF_CONFIG.map(t => `<button type="button" class="seg-btn ${t.id === tfObj.id ? 'active' : ''}" data-kwidget-tf="${t.id}">${t.label}</button>`).join('')}
          </div>
          ${extraRightHtml}
        </div>

        <div class="ma-legend-bar" id="${containerId}-ma-bar">
          ${tfObj.isLine ? `
            <span class="ma-chip" style="cursor:default"><span class="ma-dot" style="background:#eab308"></span><span>均價線 VWAP</span> <strong class="num" id="${containerId}-vwap-val">-</strong></span>
          ` : maDefs.map(m => `
            <button type="button" class="ma-chip ${live.maEnabled[m.p] ? '' : 'off'}" data-kwidget-ma="${m.p}" title="點擊開關 MA${m.p}">
              <span class="ma-dot" style="background:${m.col}"></span>
              <span>MA${m.p}</span>
              <strong class="num" id="${containerId}-ma-${m.p}">-</strong>
            </button>
          `).join('')}
        </div>

        <div class="kline-ohlc-strip num" id="${containerId}-ohlc">載入線圖中...</div>

        <div style="width:100%;position:relative">
          <canvas id="${containerId}-canvas" height="${height}" style="width:100%;height:${height}px;display:block;cursor:crosshair"></canvas>
        </div>
      </div>
    `;
  }

  async function fetchJsonWithRetry(url, timeoutMs = 7500) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const r = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
        if (timer) clearTimeout(timer);
        if (r.ok) return await r.json();
      } catch (_) {
        if (timer) clearTimeout(timer);
      }
      if (attempt === 0) await new Promise(res => setTimeout(res, 350));
    }
    return null;
  }

  function buildLocalFallbackSeries(symbol, tfObj) {
    const isTaiexLike = symbol === 'TWS:TSE01:INDEX' || symbol === 'TWF:TXF:FUTURES' || symbol === 'GF:TWNCON:FUTURES';
    if (tfObj.id === '1D' && isTaiexLike && Array.isArray(D.marketSummary?.taiexSeries) && D.marketSummary.taiexSeries.length) {
      const year = Number(String(D.DATA_DATE || '2026').slice(0, 4)) || 2026;
      const scale = symbol === 'GF:TWNCON:FUTURES' ? 0.0848 : 1;
      const dec = symbol === 'TWF:TXF:FUTURES' ? 0 : (symbol === 'GF:TWNCON:FUTURES' ? 1 : 2);
      const roundV = v => Number((Number(v || 0) * scale).toFixed(dec));
      const pts = D.marketSummary.taiexSeries.map(item => {
        const [mm, dd] = String(item.date || '01/01').split('/').map(Number);
        const ts = Math.floor(Date.UTC(year, Math.max(0, (mm || 1) - 1), dd || 1, 5, 30) / 1000);
        const c = roundV(item.close);
        return {
          t: ts,
          o: roundV(item.open || item.close),
          h: roundV(item.high || item.close),
          l: roundV(item.low || item.close),
          c,
          v: symbol.includes(':FUTURES') ? 85000 : Number(item.turnover || 0) * 1e12,
          vwap: c
        };
      }).filter(p => p.c > 0);
      [5, 10, 20, 60].forEach(period => {
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
          sum += pts[i].c;
          if (i >= period) sum -= pts[i - period].c;
          pts[i][`ma${period}`] = i >= period - 1 ? sum / period : null;
        }
      });
      if (pts.length) return { pts, ref: pts[Math.max(0, pts.length - 2)].c, sess: null, fetchedAt: Date.now() };
    }
    const m = symbol.match(/^TWS:([^:]+):STOCK$/);
    const stk = m ? stockMap.get(m[1]) : null;
    if (tfObj.id === '1D' && stk && Array.isArray(stk.spark20d) && stk.spark20d.length >= 5) {
      const nowSec = Math.floor(Date.now() / 1000);
      const len = stk.spark20d.length;
      const pts = stk.spark20d.map((val, idx) => {
        const c = Number(val || stk.close);
        const prev = idx > 0 ? Number(stk.spark20d[idx - 1] || c) : c;
        return {
          t: nowSec - (len - 1 - idx) * 86400,
          o: prev,
          h: Math.max(prev, c),
          l: Math.min(prev, c),
          c,
          v: Math.round((stk.turnoverB || 1) * 1e8 / Math.max(1, c * 1000)),
          vwap: c
        };
      });
      [5, 10, 20, 60].forEach(period => {
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
          sum += pts[i].c;
          if (i >= period) sum -= pts[i - period].c;
          pts[i][`ma${period}`] = i >= period - 1 ? sum / period : null;
        }
      });
      const last = pts[pts.length - 1];
      if (last) {
        if (stk.ma5) last.ma5 = stk.ma5;
        if (stk.ma10) last.ma10 = stk.ma10;
        if (stk.ma20) last.ma20 = stk.ma20;
        if (stk.ma60) last.ma60 = stk.ma60;
      }
      return { pts, ref: pts[Math.max(0, pts.length - 2)].c, sess: null, fetchedAt: Date.now() };
    }
    return null;
  }

  async function fetchChartSeries(symbol, tfObj, forceFetch = false) {
    const cacheKey = `${symbol}|${tfObj.id}`;
    const nowMs = Date.now();
    const cached = live.chartCache.get(cacheKey);
    const ttl = tfObj.isLine ? 12000 : (tfObj.id === '5m' ? 20000 : 60000);
    if (cached && !forceFetch && (nowMs - cached.fetchedAt < ttl)) {
      return cached;
    }

    const nowSec = Math.floor(nowMs / 1000) + 86400;
    const toSec = nowSec - tfObj.days * 86400;
    const url = tfObj.isLine
      ? `${CHART_API}?resolution=1&symbol=${encodeURIComponent(symbol)}&quote=1`
      : `${CHART_API}?resolution=${tfObj.res}&symbol=${encodeURIComponent(symbol)}&from=${nowSec}&to=${toSec}&quote=1`;

    const j = await fetchJsonWithRetry(url);
    if (!j || !j.data || !Array.isArray(j.data.t) || !j.data.t.length) {
      return cached || buildLocalFallbackSeries(symbol, tfObj);
    }

    const raw = j.data;
    const idxs = raw.t.map((_, i) => i).sort((a, b) => raw.t[a] - raw.t[b]);
    const pts = [];
    let cumPV = 0, cumV = 0;

    idxs.forEach(i => {
      const c = Number(raw.c?.[i]);
      if (!c) return;
      const o = Number(raw.o?.[i] || c);
      const h = Number(raw.h?.[i] || Math.max(o, c));
      const l = Number(raw.l?.[i] || Math.min(o, c));
      const v = Math.max(0, Number(raw.v?.[i] || 0));
      const w = v > 0 ? v : 1;
      cumPV += c * w;
      cumV += w;
      pts.push({ t: raw.t[i], o, h, l, c, v, vwap: cumPV / cumV });
    });

    if (!pts.length) return cached || buildLocalFallbackSeries(symbol, tfObj);

    // 在完整歷史序列上計算真實 MA5 / MA10 / MA20 / MA60，再截取可視根數
    [5, 10, 20, 60].forEach(period => {
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        sum += pts[i].c;
        if (i >= period) sum -= pts[i - period].c;
        pts[i][`ma${period}`] = i >= period - 1 ? sum / period : null;
      }
    });

    const q = raw.quote || {};
    const ref = (q['6'] != null && q['11'] != null)
      ? Number((Number(q['6']) - Number(q['11'])).toFixed(2))
      : Number(q['21'] || pts[0]?.o || 0);
    let sess = null;
    if (Array.isArray(raw.session) && raw.session.length) {
      const firstS = raw.session[0];
      const lastS = raw.session[raw.session.length - 1];
      const lastPtT = pts[pts.length - 1]?.t || 0;
      sess = (raw.session.length > 1 && lastPtT > firstS[1])
        ? [firstS[0], lastS[1]]
        : firstS;
    }

    const entry = { pts, ref, sess, fetchedAt: nowMs };
    live.chartCache.set(cacheKey, entry);
    return entry;
  }

  function formatBarDate(ts, tfId) {
    const d = new Date(ts * 1000);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d);
    const m = {};
    parts.forEach(p => { m[p.type] = p.value; });
    if (tfId === '1m') return `${m.hour}:${m.minute}`;
    if (tfId === '5m' || tfId === '60m') return `${m.month}/${m.day} ${m.hour}:${m.minute}`;
    if (tfId === '1M') return `${m.year}/${m.month}`;
    return `${m.year.slice(2)}/${m.month}/${m.day}`;
  }

  async function mountKlineWidget(containerId, symbol, tfId, height = 250, forceFetch = false, onTfChange = null) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;
    const tfObj = TF_CONFIG.find(t => t.id === tfId) || TF_CONFIG[3];
    live.widgetStates.set(containerId, { symbol, tf: tfObj.id, height, onTfChange });

    // 綁定週期按鈕與 MA 開關按鈕
    wrap.querySelectorAll('[data-kwidget-tf]').forEach(btn => {
      btn.onclick = () => {
        const nextTf = btn.dataset.kwidgetTf;
        if (onTfChange) onTfChange(nextTf);
        const rightSlot = wrap.querySelector('.kline-extra-slot')?.outerHTML || '';
        wrap.outerHTML = renderKlineWidgetShell(containerId, nextTf, height, rightSlot);
        mountKlineWidget(containerId, symbol, nextTf, height, false, onTfChange);
      };
    });

    let data = null;
    try {
      data = await fetchChartSeries(symbol, tfObj, forceFetch);
    } catch (_) {
      data = buildLocalFallbackSeries(symbol, tfObj);
    }
    const canvas = document.getElementById(`${containerId}-canvas`);
    const ohlcEl = document.getElementById(`${containerId}-ohlc`);
    if (!canvas) return;
    if (!data || !data.pts || !data.pts.length) {
      if (ohlcEl) {
        ohlcEl.innerHTML = `<span>暫無此週期連線資料</span> <button type="button" class="kline-retry-btn" data-kline-retry="1">↻ 點此重試</button>`;
        const rBtn = ohlcEl.querySelector('[data-kline-retry]');
        if (rBtn) rBtn.onclick = () => {
          ohlcEl.textContent = '重新載入中...';
          mountKlineWidget(containerId, symbol, tfObj.id, height, true, onTfChange);
        };
      }
      return;
    }

    wrap.querySelectorAll('[data-kwidget-ma]').forEach(btn => {
      btn.onclick = () => {
        const p = Number(btn.dataset.kwidgetMa);
        live.maEnabled[p] = !live.maEnabled[p];
        btn.classList.toggle('off', !live.maEnabled[p]);
        drawCurrent(-1);
      };
    });

    const { pts, ref, sess } = data;
    const viewPts = tfObj.isLine ? pts : pts.slice(-tfObj.bars);
    if (!viewPts.length) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 50 && !canvas.dataset.retriedWidth) {
      canvas.dataset.retriedWidth = '1';
      setTimeout(() => mountKlineWidget(containerId, symbol, tfObj.id, height, false, onTfChange), 80);
    }
    const W = Math.max(270, rect.width || 320);
    const H = height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const cs = getComputedStyle(document.documentElement);
    const upCol = cs.getPropertyValue('--up-text').trim() || '#f26464';
    const downCol = cs.getPropertyValue('--down-text').trim() || '#38b87c';
    const borderCol = cs.getPropertyValue('--border-subtle').trim() || '#2a2a31';
    const mutedCol = cs.getPropertyValue('--ink-muted').trim() || '#8b8b96';
    const inkCol = cs.getPropertyValue('--ink-primary').trim() || '#f4f4f6';
    const maCols = {
      5: cs.getPropertyValue('--ma-5').trim() || '#eab308',
      10: cs.getPropertyValue('--ma-10').trim() || '#22d3ee',
      20: cs.getPropertyValue('--ma-20').trim() || '#3b82f6',
      60: cs.getPropertyValue('--ma-60').trim() || '#fb923c'
    };

    const padL = 8, padR = 58, padT = 14;
    const priceH = Math.round(H * 0.68);
    const volTop = padT + priceH + 10;
    const volH = Math.max(24, H - volTop - 18);
    const plotW = W - padL - padR;

    function updateReadout(idx) {
      const targetIdx = idx >= 0 && idx < viewPts.length ? idx : viewPts.length - 1;
      const b = viewPts[targetIdx];
      if (!b) return;
      const prevC = tfObj.isLine
        ? ref
        : (targetIdx > 0 ? viewPts[targetIdx - 1].c : b.o);
      const diff = b.c - prevC;
      const pct = prevC ? (diff / prevC) * 100 : 0;
      const cls = diff > 0 ? 'up' : (diff < 0 ? 'down' : '');
      const volTxt = symbol.includes(':INDEX')
        ? `${(b.v / 1e8).toFixed(1)}億`
        : (symbol.includes(':FUTURES')
            ? `${Math.round(b.v).toLocaleString()}口`
            : `${Math.round(b.v).toLocaleString()}張`);

      if (ohlcEl) {
        ohlcEl.innerHTML = tfObj.isLine
          ? `<span>${formatBarDate(b.t, tfObj.id)}</span><span>價 <strong class="${cls}">${fmtPrice(b.c)} (${fmtPct(pct)})</strong></span><span>量 ${volTxt}</span>`
          : `<span>${formatBarDate(b.t, tfObj.id)}</span><span>開 <strong>${fmtPrice(b.o)}</strong></span><span>高 <strong class="up">${fmtPrice(b.h)}</strong></span><span>低 <strong class="down">${fmtPrice(b.l)}</strong></span><span>收 <strong class="${cls}">${fmtPrice(b.c)} (${fmtPct(pct)})</strong></span><span>量 ${volTxt}</span>`;
      }

      if (tfObj.isLine) {
        const vwEl = document.getElementById(`${containerId}-vwap-val`);
        if (vwEl) vwEl.textContent = fmtPrice(Number(b.vwap.toFixed(2)));
      } else {
        [5, 10, 20, 60].forEach(p => {
          const mEl = document.getElementById(`${containerId}-ma-${p}`);
          if (mEl) mEl.textContent = b[`ma${p}`] != null ? fmtPrice(Number(b[`ma${p}`].toFixed(2))) : '-';
        });
      }
    }

    function drawCurrent(hoverIdx = -1) {
      ctx.clearRect(0, 0, W, H);
      ctx.font = '10.5px monospace';

      if (tfObj.isLine) {
        // 1 分鐘分時江波圖 ＋ VWAP
        const allP = [ref, ...viewPts.map(p => p.h), ...viewPts.map(p => p.l)];
        const maxDev = Math.max(ref * 0.004, Math.max(...allP) - ref, ref - Math.min(...allP));
        const minP = ref - maxDev * 1.08;
        const maxP = ref + maxDev * 1.08;
        const maxV = Math.max(1, ...viewPts.map(p => p.v)) * 1.15;
        const startT = sess ? sess[0] : viewPts[0].t;
        const endT = sess ? Math.max(sess[1], viewPts[viewPts.length - 1].t) : (startT + 270 * 60);
        const spanT = Math.max(60, endT - startT);
        const xOf = t => padL + Math.max(0, Math.min(1, (t - startT) / spanT)) * plotW;
        const yOf = p => padT + (1 - (p - minP) / Math.max(0.001, maxP - minP)) * priceH;

        for (let i = 0; i <= 4; i++) {
          const y = padT + (priceH / 4) * i;
          const val = maxP - ((maxP - minP) / 4) * i;
          ctx.strokeStyle = borderCol;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
          ctx.fillStyle = i === 2 ? mutedCol : (val > ref ? upCol : downCol);
          ctx.fillText(val >= 1000 ? Math.round(val).toLocaleString() : val.toFixed(1), W - padR + 5, y + 4);
        }

        const yRef = yOf(ref);
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = mutedCol;
        ctx.beginPath(); ctx.moveTo(padL, yRef); ctx.lineTo(W - padR, yRef); ctx.stroke();
        ctx.restore();

        ctx.fillStyle = mutedCol;
        [0, 0.25, 0.5, 0.75, 1].forEach(r => {
          const ts = startT + spanT * r;
          const x = padL + plotW * r;
          ctx.fillText(formatBarDate(ts, '1m'), Math.max(padL, Math.min(W - padR - 30, x - 14)), H - 3);
        });

        const barSlots = Math.max(60, Math.min(960, Math.round(spanT / 60)));
        const barW = Math.max(1.2, (plotW / barSlots) * 0.72);
        viewPts.forEach((p, i) => {
          const x = xOf(p.t);
          const col = p.c >= (i > 0 ? viewPts[i - 1].c : ref) ? upCol : downCol;
          const bh = Math.max(1.5, (p.v / maxV) * volH);
          ctx.fillStyle = col; ctx.globalAlpha = 0.55;
          ctx.fillRect(x - barW / 2, volTop + volH - bh, barW, bh);
        });
        ctx.globalAlpha = 1;

        const lastPt = viewPts[viewPts.length - 1];
        const mainCol = lastPt.c >= ref ? upCol : downCol;
        ctx.beginPath();
        viewPts.forEach((p, i) => { const x = xOf(p.t), y = yOf(p.c); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
        ctx.strokeStyle = mainCol; ctx.lineWidth = 1.85; ctx.stroke();

        ctx.lineTo(xOf(lastPt.t), yRef); ctx.lineTo(xOf(viewPts[0].t), yRef); ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + priceH);
        grad.addColorStop(0, lastPt.c >= ref ? 'rgba(242,100,100,0.22)' : 'rgba(56,184,124,0.05)');
        grad.addColorStop(1, lastPt.c >= ref ? 'rgba(242,100,100,0.03)' : 'rgba(56,184,124,0.22)');
        ctx.fillStyle = grad; ctx.fill();

        ctx.beginPath();
        viewPts.forEach((p, i) => { const x = xOf(p.t), y = yOf(p.vwap); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
        ctx.strokeStyle = maCols[5]; ctx.lineWidth = 1.3; ctx.stroke();

        if (hoverIdx >= 0 && hoverIdx < viewPts.length) {
          const hp = viewPts[hoverIdx];
          const hx = xOf(hp.t), hy = yOf(hp.c);
          ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = mutedCol;
          ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, volTop + volH); ctx.moveTo(padL, hy); ctx.lineTo(W - padR, hy); ctx.stroke();
          ctx.restore();
          ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2); ctx.fillStyle = hp.c >= ref ? upCol : downCol; ctx.fill();
        }
        updateReadout(hoverIdx);
        return;
      }

      // ── K 線圖 (5分K / 60分K / 日K / 週K / 月K) ＋ MA5 / MA10 / MA20 / MA60 ──
      const vals = [];
      let hiIdx = 0, loIdx = 0;
      viewPts.forEach((b, i) => {
        vals.push(b.h, b.l);
        if (b.h > viewPts[hiIdx].h) hiIdx = i;
        if (b.l < viewPts[loIdx].l) loIdx = i;
        [5, 10, 20, 60].forEach(p => {
          if (live.maEnabled[p] && b[`ma${p}`] != null) vals.push(b[`ma${p}`]);
        });
      });

      const rawMin = Math.min(...vals);
      const rawMax = Math.max(...vals);
      const padRange = Math.max(0.5, (rawMax - rawMin) * 0.07);
      const minP = rawMin - padRange;
      const maxP = rawMax + padRange;
      const maxV = Math.max(1, ...viewPts.map(b => b.v)) * 1.15;

      const step = plotW / Math.max(1, viewPts.length);
      const bodyW = Math.max(2.5, Math.min(13, step * 0.66));
      const xOfIdx = i => padL + step * (i + 0.5);
      const yOf = p => padT + (1 - (p - minP) / Math.max(0.001, maxP - minP)) * priceH;

      // 背景價格格線
      for (let i = 0; i <= 4; i++) {
        const y = padT + (priceH / 4) * i;
        const val = maxP - ((maxP - minP) / 4) * i;
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        ctx.fillStyle = mutedCol;
        ctx.fillText(val >= 1000 ? Math.round(val).toLocaleString() : val.toFixed(1), W - padR + 5, y + 4);
      }

      // 紅綠 K 棒與下方量柱
      viewPts.forEach((b, i) => {
        const cx = xOfIdx(i);
        const isUp = b.c >= b.o;
        const col = isUp ? upCol : downCol;

        // 上下影線
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, yOf(b.h));
        ctx.lineTo(cx, yOf(b.l));
        ctx.stroke();

        // 實體 K 棒
        const yOpen = yOf(b.o);
        const yClose = yOf(b.c);
        const top = Math.min(yOpen, yClose);
        const bh = Math.max(1.4, Math.abs(yClose - yOpen));
        ctx.fillStyle = col;
        ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);

        // 下方成交量柱
        const vh = Math.max(1.5, (b.v / maxV) * volH);
        ctx.globalAlpha = 0.58;
        ctx.fillRect(cx - bodyW / 2, volTop + volH - vh, bodyW, vh);
        ctx.globalAlpha = 1;
      });

      // X 軸時間標籤（自適應間距，手機版零重疊，5分K顯示時間）
      const tickSlots = plotW < 380 ? 3 : 5;
      let lastRightX = -999;
      let prevDayPart = '';
      for (let tIdx = 0; tIdx <= tickSlots; tIdx++) {
        const i = Math.min(viewPts.length - 1, Math.round((tIdx / tickSlots) * (viewPts.length - 1)));
        const fullLbl = formatBarDate(viewPts[i].t, tfObj.id);
        let lbl = fullLbl.split(' ')[0];
        if (tfObj.id === '5m') {
          const [dayPart, timePart] = fullLbl.split(' ');
          lbl = (dayPart !== prevDayPart) ? dayPart : (timePart || dayPart);
          prevDayPart = dayPart;
        }
        const tw = ctx.measureText(lbl).width;
        const cx = xOfIdx(i);
        const lx = Math.max(padL, Math.min(W - padR - tw - 2, cx - tw / 2));
        if (lx >= lastRightX + 10) {
          ctx.fillStyle = mutedCol;
          ctx.fillText(lbl, lx, H - 3);
          lastRightX = lx + tw;
        }
      }

      // 四條均線 (MA5 / MA10 / MA20 / MA60)
      [5, 10, 20, 60].forEach(p => {
        if (!live.maEnabled[p]) return;
        ctx.beginPath();
        let started = false;
        viewPts.forEach((b, i) => {
          const mv = b[`ma${p}`];
          if (mv == null) return;
          const x = xOfIdx(i), y = yOf(mv);
          if (!started) { ctx.moveTo(x, y); started = true; }
          else ctx.lineTo(x, y);
        });
        if (started) {
          ctx.strokeStyle = maCols[p];
          ctx.lineWidth = p === 20 ? 1.65 : 1.3;
          ctx.stroke();
        }
      });

      // 區間最高／最低價標註
      ctx.font = '10px monospace';
      ctx.fillStyle = inkCol;
      const hiX = xOfIdx(hiIdx), hiY = Math.max(11, yOf(viewPts[hiIdx].h) - 4);
      ctx.fillText(`↑${fmtPrice(viewPts[hiIdx].h)}`, Math.min(W - padR - 46, Math.max(padL, hiX - 14)), hiY);
      const loX = xOfIdx(loIdx), loY = Math.min(padT + priceH + 9, yOf(viewPts[loIdx].l) + 10);
      ctx.fillText(`↓${fmtPrice(viewPts[loIdx].l)}`, Math.min(W - padR - 46, Math.max(padL, loX - 14)), loY);

      // 滑鼠／觸控十字線
      if (hoverIdx >= 0 && hoverIdx < viewPts.length) {
        const hb = viewPts[hoverIdx];
        const hx = xOfIdx(hoverIdx), hy = yOf(hb.c);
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
      }

      updateReadout(hoverIdx);
    }

    drawCurrent(-1);

    const handlePointer = clientX => {
      const r = canvas.getBoundingClientRect();
      if (tfObj.isLine) {
        const startT = sess ? sess[0] : viewPts[0].t;
        const endT = sess ? Math.max(sess[1], viewPts[viewPts.length - 1].t) : (startT + 270 * 60);
        const targetT = startT + ((clientX - r.left - padL) / Math.max(1, plotW)) * Math.max(60, endT - startT);
        let best = 0, bestDiff = Infinity;
        viewPts.forEach((p, idx) => { const d = Math.abs(p.t - targetT); if (d < bestDiff) { bestDiff = d; best = idx; } });
        drawCurrent(best);
      } else {
        const step = plotW / Math.max(1, viewPts.length);
        const idx = Math.max(0, Math.min(viewPts.length - 1, Math.floor((clientX - r.left - padL) / step)));
        drawCurrent(idx);
      }
    };

    canvas.onmousemove = ev => handlePointer(ev.clientX);
    canvas.onmouseleave = () => drawCurrent(-1);
    canvas.style.touchAction = 'pan-y';
    canvas.ontouchstart = ev => { if (ev.touches[0]) handlePointer(ev.touches[0].clientX); };
    canvas.ontouchmove = ev => { if (ev.touches[0]) handlePointer(ev.touches[0].clientX); };
  }

  // 多空強弱卡片（極簡乾淨版，文字判讀收折為「💡 判讀」按鈕）
  function buildBullBearCardInner() {
    const bb = live.bullBear || computeMarketBullBear();
    const wasOpen = document.getElementById('tip-bb-summary')?.classList.contains('open');
    return `
      <div class="card-header" style="margin-bottom:10px">
        <h2 class="card-title">多空強弱雷達</h2>
        <div style="display:flex;align-items:center;gap:6px">
          <span class="card-meta num">${live.lastSyncStr}</span>
          <button type="button" class="tip-btn ${wasOpen ? 'active' : ''}" data-tip-target="tip-bb-summary">💡 判讀</button>
        </div>
      </div>

      <div id="tip-bb-summary" class="tip-drawer ${wasOpen ? 'open' : ''}">
        ${esc(bb.summary)}
      </div>

      <div class="bb-score-hero">
        <div>
          <div style="font-size:11px;color:var(--ink-muted);margin-bottom:2px">綜合多空指數 (0–100)</div>
          <div style="font-size:17px;font-weight:800" class="${bb.cls}">${bb.verdict}</div>
        </div>
        <div class="bb-score-num ${bb.cls}">${bb.score}</div>
      </div>

      <div class="bb-meter-track">
        <span class="bb-meter-needle" style="left:${bb.score}%"></span>
      </div>

      <div class="tug-list">
        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">▲ 漲 ${bb.up} (停${bb.limUp})</span>
            <span style="color:var(--ink-muted);font-size:11px">漲跌家數</span>
            <span class="down num">跌 ${bb.down} (停${bb.limDown}) ▼</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.upRatio.toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${bb.flatRatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.downRatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">外盤 ${bb.outerRatio.toFixed(1)}%</span>
            <span style="color:var(--ink-muted);font-size:11px">買賣力道</span>
            <span class="down num">${bb.innerRatio.toFixed(1)}% 內盤</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.outerRatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.innerRatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">多方 ${bb.bullMA}</span>
            <span style="color:var(--ink-muted);font-size:11px">均線位階</span>
            <span class="down num">${bb.bearMA} 空方</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${bb.bullMARatio.toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${bb.neutralMARatio.toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${bb.bearMARatio.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tug-item">
          <div class="tug-head">
            <span class="up num">紅 ${bb.upThemes} 條</span>
            <span style="color:var(--ink-muted);font-size:11px">20 供應鏈</span>
            <span class="down num">${bb.downThemes} 條 綠</span>
          </div>
          <div class="tug-track">
            <div class="tug-seg-bull" style="width:${((bb.upThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
            <div class="tug-seg-flat" style="width:${((bb.flatThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
            <div class="tug-seg-bear" style="width:${((bb.downThemes / bb.themeTot) * 100).toFixed(1)}%"></div>
          </div>
        </div>
      </div>
    `;
  }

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
        <div class="live-theme-card ${isSel ? 'selected' : ''}" data-live-pick-theme="${t.slug}" title="${esc(t.name)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <strong style="font-size:13.5px;line-height:1.25">${esc(shortThemeName(t))}</strong>
            <span class="${t.pct > 0 ? 'badge-up' : t.pct < 0 ? 'badge-down' : 'badge-flat'} num" style="flex-shrink:0">${fmtPct(t.pct)}</span>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;gap:6px">
            <span class="${stance.cls}" style="font-weight:700">${stance.label}</span>
            <span class="num" style="color:var(--ink-muted)"><span class="up">${t.liveUpCount ?? '-'}</span>/<span class="down">${t.liveDownCount ?? '-'}</span>・${t.turnoverB.toFixed(0)}億</span>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;padding-top:5px;border-top:1px dashed var(--border-subtle)">
            <span style="color:var(--ink-secondary)">${leader ? `<strong>${esc(leader.name)}</strong> <span class="num ${dirCls(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</span>
            <a href="#themes" data-open-theme="${t.slug}" style="color:var(--accent-ink);font-weight:600">圖譜 ›</a>
          </div>
        </div>
      `;
    }).join('');
  }

  function getLiveBoardStocks() {
    const watch = (live.app?.state?.watchlistStocks || []).map(c => stockMap.get(c)).filter(Boolean);
    const allTracked = (D.stocks || []);

    if (live.quoteTab === 'watch') return watch.length ? watch : [...allTracked].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 20);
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
    return [...allTracked].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 40);
  }

  function buildLiveQuoteRowsHtml(stocks) {
    if (!stocks.length) {
      return `<tr><td colspan="8" style="text-align:center;color:var(--ink-muted);padding:20px">尚無盯盤標的，可於上方輸入代號加入。</td></tr>`;
    }
    return stocks.map(s => {
      const starred = live.app ? live.app.isStockStarred(s.ticker) : false;
      const chg = s.liveChange != null ? Number(s.liveChange) : Number(((s.close * s.pct) / (100 + s.pct || 100)).toFixed(2));
      const chgTxt = `${chg > 0 ? '▲+' : chg < 0 ? '▼' : ''}${Math.abs(chg) >= 100 ? chg.toFixed(1) : chg.toFixed(2)}`;
      const volTxt = s.liveVolLots ? `${s.liveVolLots.toLocaleString()}張` : `${s.volRatio?.toFixed(1) || '-'}x`;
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
            <strong>${s.turnoverB.toFixed(2)}億</strong>
            <span class="sub-cell">${volTxt}</span>
          </td>
        </tr>
      `;
    }).join('');
  }

  // 即時四大基準看板：加權、櫃買、全天台指期（日+夜）、新加坡富台指（假日照開＋預估換算加權）
  function buildLiveBenchmarkBarHtml() {
    const tse = live.indices.TSE01;
    const otc = live.indices.OTC01;
    const txf = live.indices.TXF;
    const twn = live.indices.TWN;
    const txfBasis = getTxfBasisInfo();
    const twnEst = getTwnImpliedTaiex();
    const wasFormulaOpen = document.getElementById('tip-twn-formula')?.classList.contains('open');

    const chgTxt = (code, v) => `${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${fmtIdxChg(code, v)}`;

    return `
      <div class="live-bench-grid">
        <div role="button" tabindex="0" class="live-bench-card ${live.activeIndexChart === 'TSE01' ? 'active' : ''}" id="bench-card-TSE01" data-live-chart-sym="TSE01">
          <div class="bench-head">
            <span class="bench-title">加權指數</span>
            <span class="bench-sess ${live.isMarketOpen ? 'is-live' : ''}">${live.isMarketOpen ? '● 現貨盤中' : '現貨 09:00–13:30'}</span>
          </div>
          <div class="bench-main">
            <strong class="bench-price num ${dirCls(tse.change)}">${fmtIdxPrice('TSE01', tse.price)}</strong>
            <span class="${tse.pct > 0 ? 'badge-up' : tse.pct < 0 ? 'badge-down' : 'badge-flat'} num">${fmtPct(tse.pct)}</span>
          </div>
          <div class="bench-sub num">
            <span class="${dirCls(tse.change)}">${chgTxt('TSE01', tse.change)}</span>
            <span>高 ${Math.round(tse.high).toLocaleString()} / 低 ${Math.round(tse.low).toLocaleString()}</span>
          </div>
        </div>

        <div role="button" tabindex="0" class="live-bench-card ${live.activeIndexChart === 'OTC01' ? 'active' : ''}" id="bench-card-OTC01" data-live-chart-sym="OTC01">
          <div class="bench-head">
            <span class="bench-title">櫃買指數</span>
            <span class="bench-sess ${live.isMarketOpen ? 'is-live' : ''}">${live.isMarketOpen ? '● 現貨盤中' : '上櫃 09:00–13:30'}</span>
          </div>
          <div class="bench-main">
            <strong class="bench-price num ${dirCls(otc.change)}">${fmtIdxPrice('OTC01', otc.price)}</strong>
            <span class="${otc.pct > 0 ? 'badge-up' : otc.pct < 0 ? 'badge-down' : 'badge-flat'} num">${fmtPct(otc.pct)}</span>
          </div>
          <div class="bench-sub num">
            <span class="${dirCls(otc.change)}">${chgTxt('OTC01', otc.change)}</span>
            <span>高 ${fmtIdxPrice('OTC01', otc.high)} / 低 ${fmtIdxPrice('OTC01', otc.low)}</span>
          </div>
        </div>

        <div role="button" tabindex="0" class="live-bench-card bench-card-txf ${live.activeIndexChart === 'TXF' ? 'active' : ''}" id="bench-card-TXF" data-live-chart-sym="TXF">
          <div class="bench-head">
            <span class="bench-title">全天台指期 <span class="bench-code">TXF</span></span>
            <span class="bench-sess ${txfBasis.isLive ? 'is-live' : ''}">${txfBasis.sessLabel}</span>
          </div>
          <div class="bench-main">
            <strong class="bench-price num ${dirCls(txf.change)}">${fmtIdxPrice('TXF', txf.price)}</strong>
            <span class="${txf.pct > 0 ? 'badge-up' : txf.pct < 0 ? 'badge-down' : 'badge-flat'} num">${fmtPct(txf.pct)}</span>
          </div>
          <div class="bench-sub num">
            <span class="${dirCls(txf.change)}">${chgTxt('TXF', txf.change)}</span>
            <span>${txfBasis.ready ? `${txfBasis.label} <strong class="${txfBasis.cls}">${txfBasis.diffTxt} 點</strong>` : '日+夜全天盤'}${txf.volLots ? `・${txf.volLots.toLocaleString()}口` : ''}</span>
          </div>
        </div>

        <div role="button" tabindex="0" class="live-bench-card bench-card-twn ${live.activeIndexChart === 'TWN' ? 'active' : ''}" id="bench-card-TWN" data-live-chart-sym="TWN">
          <div class="twn-card-split">
            <div class="twn-left">
              <div class="bench-head">
                <span class="bench-title">新加坡富台指</span>
                <span class="bench-sess ${twnEst.isLive ? 'is-live' : 'is-holiday'}">${twnEst.sessLabel}</span>
              </div>
              <div class="bench-main">
                <strong class="bench-price num ${dirCls(twn.change)}">${twn.price ? fmtIdxPrice('TWN', twn.price) : '同步中'}</strong>
                ${twn.price ? `<span class="${twn.pct > 0 ? 'badge-up' : twn.pct < 0 ? 'badge-down' : 'badge-flat'} num">${fmtPct(twn.pct)}</span>` : ''}
              </div>
              <div class="bench-sub num">
                <span class="${dirCls(twn.change)}">${twn.price ? chgTxt('TWN', twn.change) : '載入報價'}</span>
                <span>台灣假日照開</span>
              </div>
            </div>

            <div class="twn-est-box">
              <div class="twn-est-top">
                <span class="twn-est-lbl">預估換算加權</span>
                <button type="button" class="tip-btn twn-tip-btn ${wasFormulaOpen ? 'active' : ''}" data-tip-target="tip-twn-formula" title="查看富台指換算加權公式">ⓘ 換算</button>
              </div>
              <div class="twn-est-val num ${twnEst.cls}">${twnEst.ready ? `≈ ${twnEst.est.toLocaleString()}` : '計算中...'}</div>
              <div class="twn-est-diff num ${twnEst.cls}">${twnEst.ready ? `${twnEst.refLabel || '估開盤'} ${twnEst.diff > 0 ? '▲+' : twnEst.diff < 0 ? '▼' : ''}${twnEst.diff} 點 (${fmtPct(twnEst.estPct)})` : '同步收盤錨點'}</div>
            </div>
          </div>
        </div>
      </div>

      <div id="tip-twn-formula" class="tip-drawer ${wasFormulaOpen ? 'open' : ''}">
        ${twnEst.formulaHtml}
      </div>
    `;
  }

  function buildLiveHeroIdxHtml(idxObj) {
    const chgSign = idxObj.change > 0 ? '+' : '';
    const txfBasis = idxObj.code === 'TXF' ? getTxfBasisInfo() : null;
    const twnEst = idxObj.code === 'TWN' ? getTwnImpliedTaiex() : null;
    return `
      <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap" id="live-hero-idx">
        <h2 class="card-title" style="font-size:15.5px">${esc(idxObj.name)}</h2>
        <span class="num ${dirCls(idxObj.change)}" style="font-size:22px;font-weight:800" data-live-idx-hero-price="${idxObj.code}">${fmtIdxPrice(idxObj.code, idxObj.price)}</span>
        <span class="${idxObj.pct > 0 ? 'badge-up' : idxObj.pct < 0 ? 'badge-down' : 'badge-flat'} num" data-live-idx-hero-pct="${idxObj.code}">${chgSign}${fmtIdxChg(idxObj.code, idxObj.change)} (${fmtPct(idxObj.pct)})</span>
        ${txfBasis && txfBasis.ready ? `<span class="tag-pill num">${txfBasis.sessLabel}｜${txfBasis.label} <strong class="${txfBasis.cls}">${txfBasis.diffTxt} 點</strong></span>` : ''}
        ${twnEst && twnEst.ready ? `<span class="tag-pill accent num">預估換算加權 <strong class="${twnEst.cls}">≈ ${twnEst.est.toLocaleString()} (${twnEst.diff > 0 ? '+' : ''}${twnEst.diff} 點)</strong></span>` : ''}
      </div>
      <span class="card-meta num">高 <span class="up">${fmtIdxPrice(idxObj.code, idxObj.high)}</span> / 低 <span class="down">${fmtIdxPrice(idxObj.code, idxObj.low)}</span></span>
    `;
  }

  // 極簡乾淨版「即時看盤」主頁
  function renderLiveView() {
    recomputeThemesLive();
    computeMarketBullBear();

    const clock = getTaipeiClock();
    const idxObj = live.indices[live.activeIndexChart] || live.indices.TSE01;
    const boardStocks = getLiveBoardStocks();
    const curTheme = themeMap.get(live.selectedThemeSlug) || (D.themes || [])[0];
    const anyLive = live.isMarketOpen || live.isFuturesOpen;
    const pageBadge = live.isMarketOpen
      ? '● 現貨＋期貨盤中跳動'
      : (clock.isTxfNight ? '🌙 台指期夜盤即時跳動' : (anyLive ? '● 期貨盤中即時跳動' : '收盤快照'));

    const idxSwitchHtml = `
      <div class="seg-group kline-extra-slot" role="group" aria-label="指數與期貨切換">
        <button type="button" class="seg-btn ${live.activeIndexChart === 'TSE01' ? 'active' : ''}" data-live-chart-sym="TSE01">加權</button>
        <button type="button" class="seg-btn ${live.activeIndexChart === 'OTC01' ? 'active' : ''}" data-live-chart-sym="OTC01">櫃買</button>
        <button type="button" class="seg-btn ${live.activeIndexChart === 'TXF' ? 'active' : ''}" data-live-chart-sym="TXF">台指期</button>
        <button type="button" class="seg-btn ${live.activeIndexChart === 'TWN' ? 'active' : ''}" data-live-chart-sym="TWN">富台指</button>
      </div>
    `;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">即時看盤</h1>
          <span class="tag-pill num">${pageBadge}</span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-live-guide">ⓘ 操作提示</button>
      </div>
      <div id="tip-live-guide" class="tip-drawer">
        點選上方<strong>加權、櫃買、全天台指期（日+夜）、新加坡富台指（台灣假日照開＋預估換算加權）</strong>可一鍵切換下方 <strong>分時 / 5分K / 60分K / 日K / 週K / 月K</strong> 與 <strong>MA5~MA60</strong> 均線；點選任一個股可看最佳五檔委買委賣。
      </div>

      <section id="live-bench-section">
        ${buildLiveBenchmarkBarHtml()}
      </section>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header" style="margin-bottom:8px" id="live-hero-header">
            ${buildLiveHeroIdxHtml(idxObj)}
          </div>

          ${renderKlineWidgetShell('live-main-kwidget', live.liveTf, 245, idxSwitchHtml)}
        </div>

        <div class="card" id="live-bullbear-card">
          ${buildBullBearCardInner()}
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:8px">
            <h2 class="card-title">供應鏈即時強弱</h2>
            <button type="button" class="tip-btn" data-tip-target="tip-live-themes">ⓘ</button>
          </div>
          <div class="seg-group">
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'top' ? 'active' : ''}" data-live-tfilter="top">領漲 Top 8</button>
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'all' ? 'active' : ''}" data-live-tfilter="all">全部 20</button>
            <button type="button" class="seg-btn ${live.themeBoardFilter === 'weak' ? 'active' : ''}" data-live-tfilter="weak">弱勢 Top 8</button>
          </div>
        </div>
        <div id="tip-live-themes" class="tip-drawer">
          依各供應鏈成分股最新盤中價即時結算平均漲跌、紅綠家數與領頭羊；點選卡片可於下方直接盯盤該鏈全體個股。
        </div>
        <div class="live-themes-grid" id="live-themes-board">
          ${buildLiveThemesInner()}
        </div>
      </section>

      <section class="card">
        <div class="filter-toolbar" style="margin-bottom:10px">
          <div class="filter-row">
            <div class="seg-group">
              <button type="button" class="seg-btn ${live.quoteTab === 'watch' ? 'active' : ''}" data-live-qtab="watch">★ 自選 (${(live.app?.state?.watchlistStocks || []).length})</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'bull' ? 'active' : ''}" data-live-qtab="bull">🔥 強多榜</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'bear' ? 'active' : ''}" data-live-qtab="bear">❄️ 轉弱榜</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'hot' ? 'active' : ''}" data-live-qtab="hot">👑 熱門 Top 40</button>
              <button type="button" class="seg-btn ${live.quoteTab === 'theme' ? 'active' : ''}" data-live-qtab="theme">🔗 供應鏈</button>
            </div>

            ${live.quoteTab === 'theme' ? `
              <select id="live-theme-select" class="input-field" style="padding:5px 12px">
                ${(D.themes || []).map(t => `<option value="${t.slug}" ${t.slug === (curTheme?.slug || '') ? 'selected' : ''}>${esc(shortThemeName(t))} (${fmtPct(t.pct)})</option>`).join('')}
              </select>
            ` : ''}
          </div>

          <form id="live-add-watch-form" style="display:flex;align-items:center;gap:6px;flex:1 1 220px;max-width:300px">
            <input id="live-add-watch-input" class="input-field" style="flex:1;min-width:0" type="search" placeholder="輸入代號加盯盤..." autocomplete="off" />
            <button type="submit" class="btn-primary" style="padding:6px 12px;white-space:nowrap;flex-shrink:0">+ 盯盤</button>
          </form>
        </div>

        <div class="table-wrap">
          <table class="data-table sticky-stock" id="live-quote-table">
            <thead>
              <tr>
                <th>★</th>
                <th>個股</th>
                <th class="right">成交價</th>
                <th class="right">漲跌幅</th>
                <th>多空強弱</th>
                <th>內外盤</th>
                <th>當日高低</th>
                <th class="right">成交額 / 量</th>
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

  // 個股彈窗：最佳五檔與內外盤區塊
  function buildModalOrderBookHtml(s) {
    const bids = s.liveBids || [];
    const asks = s.liveAsks || [];
    const maxVol = Math.max(1, ...bids.map(b => b.vol || 0), ...asks.map(a => a.vol || 0));
    const outer = s.liveOuterPct != null ? Number(s.liveOuterPct) : 50;
    const inner = s.liveInnerPct != null ? Number(s.liveInnerPct) : 50;
    const hasInnerOuter = ((s.liveOuterLots || 0) + (s.liveInnerLots || 0)) > 0;
    const hasOrderBook = (s.liveBidVolSum || 0) + (s.liveAskVolSum || 0) > 0;

    const fmtObPrice = (price, vol, isBid) => {
      if (!vol) return '<span style="color:var(--ink-muted)">—</span>';
      if (price == null || Number(price) === 0) return `<strong class="${isBid ? 'up' : 'down'}">市價</strong>`;
      const ref = Number(s.liveRefPrice || s.livePrevClose || s.close);
      const cls = price > ref ? 'up' : price < ref ? 'down' : 'flat';
      return `<strong class="${cls}">${fmtPrice(price)}</strong>`;
    };

    return `
      ${hasInnerOuter ? `
        <div style="margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:4px" class="num">
            <span class="up"><strong>外盤買進 ${(s.liveOuterLots || 0).toLocaleString()}張 (${outer.toFixed(1)}%)</strong></span>
            <span class="down"><strong>內盤賣出 ${(s.liveInnerLots || 0).toLocaleString()}張 (${inner.toFixed(1)}%)</strong></span>
          </div>
          <div class="tug-track" style="height:6px">
            <div class="tug-seg-bull" style="width:${outer}%"></div>
            <div class="tug-seg-bear" style="width:${inner}%"></div>
          </div>
        </div>
      ` : ''}

      ${hasOrderBook ? `
        <div class="orderbook-cols">
          <div class="ob-side">
            <div class="ob-head"><span>委買量</span><span>五檔買價</span></div>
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
            <div class="ob-head"><span>五檔賣價</span><span>委賣量</span></div>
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
      ` : `<div style="font-size:12px;color:var(--ink-muted);padding:4px 0">正在載入即時最佳五檔明細...</div>`}
    `;
  }

  function mountStockModal(ticker) {
    live.openModalTicker = ticker;
    const s = stockMap.get(ticker);
    const panel = document.getElementById('stock-modal-live-panel');
    if (!s || !panel) return;
    const st = s.liveStrength || calcStockStrength(s);

    panel.innerHTML = `
      <div class="live-modal-box">
        ${renderKlineWidgetShell('modal-kline-widget', live.modalTf, 225, `<span class="tag-pill accent num">多空 ${st.label} ${st.score}分</span>`)}
      </div>

      <div class="live-modal-box" id="stock-modal-orderbook-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <strong style="font-size:13px">⚡ 最佳五檔 &amp; 內外盤</strong>
          <span class="num" style="font-size:11px;color:var(--ink-muted)">開 ${fmtPrice(s.liveOpen || s.close)}｜高 <span class="up">${fmtPrice(s.liveHigh || s.close)}</span>｜低 <span class="down">${fmtPrice(s.liveLow || s.close)}</span>｜量 ${(s.liveVolLots || 0).toLocaleString()}張</span>
        </div>
        <div id="stock-modal-orderbook-inner">${buildModalOrderBookHtml(s)}</div>
      </div>
    `;

    mountKlineWidget('modal-kline-widget', `TWS:${ticker}:STOCK`, live.modalTf, 225, false, nextTf => {
      live.modalTf = nextTf;
    });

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
  }

  function patchLiveDom(changedMap) {
    renderTickerStrip();

    if (changedMap.has('TSE01')) triggerFlash(document.getElementById('strip-goto-tse'), changedMap.get('TSE01'));
    if (changedMap.has('OTC01')) triggerFlash(document.getElementById('strip-goto-otc'), changedMap.get('OTC01'));
    if (changedMap.has('TXF')) triggerFlash(document.getElementById('strip-goto-txf'), changedMap.get('TXF'));
    if (changedMap.has('TWN')) triggerFlash(document.getElementById('strip-goto-twn'), changedMap.get('TWN'));

    const benchSec = document.getElementById('live-bench-section');
    if (benchSec) {
      benchSec.innerHTML = buildLiveBenchmarkBarHtml();
      bindTipToggles(benchSec);
      bindChartSymSwitches(benchSec);
      ['TSE01', 'OTC01', 'TXF', 'TWN'].forEach(code => {
        if (changedMap.has(code)) triggerFlash(document.getElementById(`bench-card-${code}`), changedMap.get(code));
      });
    }

    if (document.getElementById('live-main-kwidget')) {
      const bbCard = document.getElementById('live-bullbear-card');
      if (bbCard) {
        bbCard.innerHTML = buildBullBearCardInner();
        bindTipToggles(bbCard);
      }

      const themesBoard = document.getElementById('live-themes-board');
      if (themesBoard) {
        themesBoard.innerHTML = buildLiveThemesInner();
        bindLiveThemeBoardEvents(themesBoard);
      }

      const idxObj = live.indices[live.activeIndexChart] || live.indices.TSE01;
      const heroHeader = document.getElementById('live-hero-header');
      if (heroHeader) {
        heroHeader.innerHTML = buildLiveHeroIdxHtml(idxObj);
        const heroP = heroHeader.querySelector(`[data-live-idx-hero-price="${idxObj.code}"]`);
        if (heroP && changedMap.has(idxObj.code)) triggerFlash(heroP, changedMap.get(idxObj.code));
      }
    }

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

    document.querySelectorAll('tr[data-open-stock]').forEach(row => {
      const ticker = row.dataset.openStock;
      const s = stockMap.get(ticker);
      if (!s) return;
      const dir = changedMap.get(ticker);

      const priceEl = row.querySelector(`[data-live-price="${ticker}"]`) || row.querySelector('td:nth-child(3) strong');
      if (priceEl) {
        priceEl.textContent = fmtPrice(s.close);
        if (priceEl.hasAttribute('data-live-price')) priceEl.className = dirCls(s.pct);
        if (dir) triggerFlash(priceEl, dir);
      }

      const chgEl = row.querySelector(`[data-live-chg="${ticker}"]`);
      if (chgEl) {
        const chg = s.liveChange != null ? Number(s.liveChange) : 0;
        chgEl.className = `sub-cell ${dirCls(s.pct)}`;
        chgEl.textContent = `${chg > 0 ? '▲+' : chg < 0 ? '▼' : ''}${Math.abs(chg) >= 100 ? chg.toFixed(1) : chg.toFixed(2)}`;
      }

      const pctCell = row.querySelector(`[data-live-pct="${ticker}"]`);
      if (pctCell) pctCell.innerHTML = pctBadgeHtml(s);
      else {
        const fallbackBadge = row.querySelector('td:nth-child(4) span');
        if (fallbackBadge) fallbackBadge.outerHTML = pctBadgeHtml(s);
      }

      const strCell = row.querySelector(`[data-live-strength="${ticker}"]`);
      if (strCell) strCell.innerHTML = renderStrengthCellHtml(s);

      const pwrCell = row.querySelector(`[data-live-power="${ticker}"]`);
      if (pwrCell) pwrCell.innerHTML = renderPowerCellHtml(s);

      const rngCell = row.querySelector(`[data-live-range="${ticker}"]`);
      if (rngCell) rngCell.innerHTML = renderDayRangeHtml(s);

      const turnCell = row.querySelector(`[data-live-turn="${ticker}"]`);
      if (turnCell) {
        const volTxt = s.liveVolLots ? `${s.liveVolLots.toLocaleString()}張` : `${s.volRatio?.toFixed(1) || '-'}x`;
        turnCell.innerHTML = `<strong>${s.turnoverB.toFixed(2)}億</strong><span class="sub-cell">${volTxt}</span>`;
      }

      if (dir) triggerFlash(row, dir);
    });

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

  function bindChartSymSwitches(root) {
    root.querySelectorAll('[data-live-chart-sym]').forEach(btn => {
      const activate = (e) => {
        if (e && e.target && e.target.closest('[data-tip-target]')) return;
        live.activeIndexChart = btn.dataset.liveChartSym;
        if (live.app) live.app.renderApp();
      };
      btn.onclick = activate;
      btn.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate(e);
        }
      };
    });
  }

  function afterRenderMain(root) {
    if (!root) return;
    renderTickerStrip();
    bindTipToggles(root);

    if (root.querySelector('#live-main-kwidget')) {
      bindChartSymSwitches(root);
      root.querySelectorAll('[data-live-tfilter]').forEach(btn => {
        btn.onclick = () => { live.themeBoardFilter = btn.dataset.liveTfilter; if (live.app) live.app.renderApp(); };
      });
      root.querySelectorAll('[data-live-qtab]').forEach(btn => {
        btn.onclick = () => { live.quoteTab = btn.dataset.liveQtab; if (live.app) live.app.renderApp(); };
      });
      const sel = root.querySelector('#live-theme-select');
      if (sel) sel.onchange = e => { live.selectedThemeSlug = e.target.value; if (live.app) live.app.renderApp(); };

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
            inp.placeholder = '查無代號（例 2330）';
          }
        };
      }
      const themesBoard = root.querySelector('#live-themes-board');
      if (themesBoard) bindLiveThemeBoardEvents(themesBoard);

      mountKlineWidget('live-main-kwidget', getIndexSymbol(live.activeIndexChart), live.liveTf, 245, false, nextTf => {
        live.liveTf = nextTf;
      });
    }

    // 焦點 -> 大盤總覽頁面的多週期 K 線掛載（不依賴 live.app 初始化順序）
    if (root.querySelector('#market-main-kwidget')) {
      bindChartSymSwitches(root);
      mountKlineWidget('market-main-kwidget', getIndexSymbol(live.activeIndexChart), live.marketTf, 255, false, nextTf => {
        live.marketTf = nextTf;
      });
    }

    let hasUnfetchedVisible = false;
    root.querySelectorAll('tr[data-open-stock]').forEach(tr => {
      const c = tr.dataset.openStock;
      if (c && !live.quotes.has(c)) hasUnfetchedVisible = true;
    });
    if (hasUnfetchedVisible && !live.fetching) pollQuotes(false);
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
      live.widgetStates.forEach((st, cid) => {
        if (document.getElementById(cid)) {
          mountKlineWidget(cid, st.symbol, st.tf, st.height, false, st.onTfChange);
        }
      });
    });
  }

  window.InvestDogLive = {
    init,
    renderLiveView,
    renderKlineWidgetShell,
    mountKlineWidget,
    afterRenderMain,
    mountStockModal,
    bindTipToggles,
    shortThemeName,
    getMarketTf: () => live.marketTf,
    getActiveIndexCode: () => live.activeIndexChart,
    renderStrengthCellHtml,
    pollQuotes
  };
})();
