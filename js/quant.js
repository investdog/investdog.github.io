/* ==========================================================================
   InvestDog Quant Engine — 策略模擬回測 ＆ 永豐金 Shioaji 期貨程式交易中心
   - 支援台指期貨 (大台 TXF 200元/點、小台 MXF 50元/點、微台 TMF 10元/點) 與全市場 2,310 檔個股/ETF
   - 5 大經典量化策略 × 5 種週期 (5分K / 15分K / 60分K / 日K / 週K) 真實歷史回測
   - 買賣進出場 K 線標記、資金權益曲線、水下回撤圖 (Drawdown)、勝率/獲利因子/夏普值
   - 站內即時台指期模擬倉 (Paper Trading) ＋ 永豐金 Shioaji 本機橋接器連線 ＋ 一鍵匯出 Python 機器人
   ========================================================================== */

(function () {
  const CHART_API = 'https://ws.api.cnyes.com/ws/api/v1/charting/history';
  const PAPER_STORAGE_KEY = 'investdog_futures_paper_v1';
  const BRIDGE_STORAGE_KEY = 'investdog_shioaji_bridge_v1';

  // 站長專屬隱藏模式金鑰雜湊 (PBKDF2-HMAC-SHA256, 120,000 次迭代；原始碼不含明文密碼)
  const DEFAULT_OWNER_SALT = '4eccff4131ef652b073b7f3bd680f76c';
  const DEFAULT_OWNER_HASH = 'f9790745edb59ab68395262383e0cf21566501d85cf3cdea1bcdb5bcb3448115';
  const OWNER_PBKDF2_ITER = 120000;
  const OWNER_SESSION_KEY = 'investdog_owner_dk_v1';
  const OWNER_CUSTOM_LOCK_KEY = 'investdog_owner_custom_lock_v1';

  const D = window.INVESTDOG_DATA || { stocks: [], marketSummary: {} };
  const stockMap = new Map((D.stocks || []).map(s => [s.ticker, s]));

  function hexToBytes(hex) {
    const arr = new Uint8Array(hex.length / 2);
    for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.substr(i * 2, 2), 16);
    return arr;
  }

  function bytesToHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function deriveOwnerKeyHex(passcode, saltHex) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations: OWNER_PBKDF2_ITER, hash: 'SHA-256' },
      baseKey,
      256
    );
    return bytesToHex(bits);
  }

  function getActiveLockSpec() {
    try {
      const custom = JSON.parse(localStorage.getItem(OWNER_CUSTOM_LOCK_KEY) || 'null');
      if (custom && typeof custom.salt === 'string' && typeof custom.hash === 'string' && custom.hash.length === 64) {
        return custom;
      }
    } catch (_) {}
    return { salt: DEFAULT_OWNER_SALT, hash: DEFAULT_OWNER_HASH };
  }

  function isOwnerUnlocked() {
    try {
      const expected = getActiveLockSpec().hash;
      const tok = sessionStorage.getItem(OWNER_SESSION_KEY) || localStorage.getItem(OWNER_SESSION_KEY) || '';
      return tok.length === 64 && tok === expected;
    } catch (_) {
      return false;
    }
  }

  function lockOwnerMode() {
    try {
      sessionStorage.removeItem(OWNER_SESSION_KEY);
      localStorage.removeItem(OWNER_SESSION_KEY);
    } catch (_) {}
    qState.bridgeToken = '';
    qState.bridgeStatus = null;
    qState.execBackend = 'paper';
    qState.subMode = 'backtest';
    saveBridge();
    if (qState.app) qState.app.renderApp();
  }

  function openOwnerAuthModal() {
    if (isOwnerUnlocked()) {
      qState.subMode = 'shioaji';
      refreshLiveFuturesQuote().then(() => qState.app?.renderApp());
      if (qState.app) qState.app.navigate('quant');
      return;
    }
    let modal = document.getElementById('owner-auth-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'owner-auth-modal';
      modal.className = 'modal-backdrop';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.addEventListener('click', e => {
        if (e.target === modal) modal.classList.remove('open');
      });
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div class="modal-panel" style="max-width:400px;padding:18px 20px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <strong style="font-size:15.5px">🔑 站長私密交易專區解鎖</strong>
          <button type="button" id="owner-auth-close" class="icon-btn" style="width:28px;height:28px" aria-label="關閉">✕</button>
        </div>
        <form id="owner-auth-form" style="display:flex;flex-direction:column;gap:11px">
          <div>
            <label class="quant-lbl">站長專屬通行碼</label>
            <input id="owner-auth-pw" type="password" class="input-field" style="width:100%" placeholder="請輸入站長通行碼" autocomplete="current-password" required />
          </div>
          <label style="display:flex;align-items:center;gap:7px;font-size:12px;color:var(--ink-secondary);cursor:pointer">
            <input id="owner-auth-remember" type="checkbox" checked />
            <span>在此私人裝置記住我（公用裝置請取消勾選）</span>
          </label>
          <div id="owner-auth-err" style="font-size:12px;color:var(--up-text);display:none"></div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:2px">
            <button type="button" id="owner-auth-cancel" class="seg-btn">取消</button>
            <button type="submit" id="owner-auth-submit" class="btn-primary">解鎖開啟</button>
          </div>
        </form>
      </div>
    `;
    modal.classList.add('open');
    const pwInp = modal.querySelector('#owner-auth-pw');
    const errEl = modal.querySelector('#owner-auth-err');
    const subBtn = modal.querySelector('#owner-auth-submit');
    setTimeout(() => pwInp?.focus(), 40);

    const closeFn = () => modal.classList.remove('open');
    modal.querySelector('#owner-auth-close').onclick = closeFn;
    modal.querySelector('#owner-auth-cancel').onclick = closeFn;
    modal.querySelector('#owner-auth-form').onsubmit = async (e) => {
      e.preventDefault();
      const val = (pwInp?.value || '').trim();
      if (!val) return;
      subBtn.textContent = '驗證中...';
      subBtn.disabled = true;
      try {
        const spec = getActiveLockSpec();
        const dk = await deriveOwnerKeyHex(val, spec.salt);
        // 同時允許預設主通行碼解鎖（避免忘記本機自訂碼鎖死自己）
        const defaultDk = spec.salt === DEFAULT_OWNER_SALT ? dk : await deriveOwnerKeyHex(val, DEFAULT_OWNER_SALT);
        const matchedHash = (dk === spec.hash) ? spec.hash : (defaultDk === DEFAULT_OWNER_HASH ? DEFAULT_OWNER_HASH : '');
        if (matchedHash) {
          if (matchedHash === DEFAULT_OWNER_HASH && spec.hash !== DEFAULT_OWNER_HASH) {
            localStorage.removeItem(OWNER_CUSTOM_LOCK_KEY);
          }
          const remember = Boolean(modal.querySelector('#owner-auth-remember')?.checked);
          sessionStorage.setItem(OWNER_SESSION_KEY, matchedHash);
          if (remember) localStorage.setItem(OWNER_SESSION_KEY, matchedHash);
          else localStorage.removeItem(OWNER_SESSION_KEY);
          closeFn();
          qState.subMode = 'shioaji';
          refreshLiveFuturesQuote().then(() => qState.app?.renderApp());
          if (qState.app) qState.app.navigate('quant');
        } else {
          errEl.textContent = '通行碼錯誤，請重新確認。';
          errEl.style.display = 'block';
          subBtn.textContent = '解鎖開啟';
          subBtn.disabled = false;
        }
      } catch (_) {
        errEl.textContent = '瀏覽器加密驗證失敗，請確認使用 HTTPS 網址。';
        errEl.style.display = 'block';
        subBtn.textContent = '解鎖開啟';
        subBtn.disabled = false;
      }
    };
  }

  async function promptCustomOwnerPasscode() {
    if (!isOwnerUnlocked()) return;
    const nextPw = window.prompt('設定此裝置專屬的新站長通行碼（留空並按確定可恢復預設主通行碼）：');
    if (nextPw === null) return;
    const trimmed = nextPw.trim();
    if (!trimmed) {
      localStorage.removeItem(OWNER_CUSTOM_LOCK_KEY);
      sessionStorage.setItem(OWNER_SESSION_KEY, DEFAULT_OWNER_HASH);
      if (localStorage.getItem(OWNER_SESSION_KEY)) localStorage.setItem(OWNER_SESSION_KEY, DEFAULT_OWNER_HASH);
      qState.bridgeMsg = '✅ 已恢復使用預設站長主通行碼。';
      qState.app?.renderApp();
      return;
    }
    if (trimmed.length < 6) {
      window.alert('自訂通行碼長度請至少 6 碼以上。');
      return;
    }
    const randBytes = new Uint8Array(16);
    crypto.getRandomValues(randBytes);
    const newSalt = bytesToHex(randBytes);
    const newHash = await deriveOwnerKeyHex(trimmed, newSalt);
    localStorage.setItem(OWNER_CUSTOM_LOCK_KEY, JSON.stringify({ salt: newSalt, hash: newHash }));
    sessionStorage.setItem(OWNER_SESSION_KEY, newHash);
    if (localStorage.getItem(OWNER_SESSION_KEY)) localStorage.setItem(OWNER_SESSION_KEY, newHash);
    qState.bridgeMsg = '✅ 已更新此裝置的專屬通行碼（僅以 PBKDF2-SHA256 雜湊儲存）。';
    qState.app?.renderApp();
  }

  const FUTURES_SPECS = {
    TMF: {
      id: 'TMF',
      shioajiCode: 'TMFR1',
      name: '微台指近月',
      fullName: '微型臺指期貨 (TMFR1)',
      symbol: 'TWF:TXF:FUTURES',
      pointValue: 10,
      initMargin: 17500,
      maintMargin: 13400,
      feePerLot: 12,
      taxRate: 0.00002,
      defaultCapital: 150000
    },
    MXF: {
      id: 'MXF',
      shioajiCode: 'MXFR1',
      name: '小台指近月',
      fullName: '小型臺指期貨 (MXFR1)',
      symbol: 'TWF:MXF:FUTURES',
      pointValue: 50,
      initMargin: 87500,
      maintMargin: 67000,
      feePerLot: 22,
      taxRate: 0.00002,
      defaultCapital: 400000
    },
    TXF: {
      id: 'TXF',
      shioajiCode: 'TXFR1',
      name: '大台指近月',
      fullName: '臺股期貨近月 (TXFR1)',
      symbol: 'TWF:TXF:FUTURES',
      pointValue: 200,
      initMargin: 350000,
      maintMargin: 268000,
      feePerLot: 45,
      taxRate: 0.00002,
      defaultCapital: 1200000
    }
  };

  const BT_TIMEFRAMES = [
    { id: '5m',  label: '5分K',  res: '5c',  days: 30,   annFactor: Math.sqrt(252 * 54) },
    { id: '15m', label: '15分K', res: '15c', days: 60,   annFactor: Math.sqrt(252 * 18) },
    { id: '60m', label: '60分K', res: '60c', days: 150,  annFactor: Math.sqrt(252 * 5) },
    { id: '1D',  label: '日K',   res: 'D',   days: 500,  annFactor: Math.sqrt(252) },
    { id: '1W',  label: '週K',   res: 'W',   days: 1500, annFactor: Math.sqrt(52) }
  ];

  const STRATEGIES = {
    ma_cross: {
      id: 'ma_cross',
      name: '雙均線交叉 (MA Cross)',
      short: '雙均線交叉',
      p1Label: '快線週期', p1Default: 5,  p1Min: 2, p1Max: 60, p1Step: 1,
      p2Label: '慢線週期', p2Default: 20, p2Min: 5, p2Max: 120, p2Step: 1,
      desc: '快線向上突破慢線（黃金交叉）做多；快線向下跌破慢線（死亡交叉）平倉或反手做空。適合台指期日夜盤波段趨勢。'
    },
    macd: {
      id: 'macd',
      name: 'MACD 動能順勢',
      short: 'MACD 動能',
      p1Label: '快線 EMA', p1Default: 12, p1Min: 4, p1Max: 40, p1Step: 1,
      p2Label: '慢線 EMA', p2Default: 26, p2Min: 10, p2Max: 80, p2Step: 1,
      desc: 'DIF 向上突破 MACD 訊號線（柱狀體翻紅）進場做多；柱狀體翻綠平倉或反手做空，過濾短線雜訊。'
    },
    bollinger: {
      id: 'bollinger',
      name: '布林通道突破 (Bollinger)',
      short: '布林突破',
      p1Label: '均線週期', p1Default: 20, p1Min: 8, p1Max: 60, p1Step: 1,
      p2Label: '標準差倍數', p2Default: 2.0, p2Min: 1.0, p2Max: 3.5, p2Step: 0.1,
      desc: '收盤突破布林上軌順勢追多（跌破中軌出場）；跌破布林下軌順勢追空（站回中軌出場），專抓台指期壓縮後的大噴發。'
    },
    donchian: {
      id: 'donchian',
      name: '海龜唐奇安突破 (Donchian)',
      short: '海龜通道突破',
      p1Label: '進場突破N根', p1Default: 20, p1Min: 5, p1Max: 80, p1Step: 1,
      p2Label: '出場跌破M根', p2Default: 10, p2Min: 3, p2Max: 50, p2Step: 1,
      desc: '經典期貨順勢系統：突破過去 N 根 K 棒最高價做多、跌破過去 M 根最低價出場；跌破 N 根最低價做空。'
    },
    rsi_rev: {
      id: 'rsi_rev',
      name: 'RSI 均值回歸 (逆勢震盪)',
      short: 'RSI 均值回歸',
      p1Label: 'RSI 週期', p1Default: 14, p1Min: 5, p1Max: 30, p1Step: 1,
      p2Label: '超賣買進閾值', p2Default: 30, p2Min: 15, p2Max: 45, p2Step: 1,
      desc: '當 RSI 跌入超賣區後重新勾頭向上時逢低做多；當 RSI 進入超買區 (100 - 閾值) 後勾頭向下時獲利了結或反手做空，適合箱型盤整盤。'
    }
  };

  function loadSavedPaper() {
    try {
      const raw = JSON.parse(localStorage.getItem(PAPER_STORAGE_KEY) || 'null');
      if (raw && typeof raw.cash === 'number') return raw;
    } catch (_) {}
    return {
      initialCapital: 500000,
      cash: 500000,
      realizedPnl: 0,
      positions: {}, // code -> { code, qty (signed: >0 long, <0 short), avgPrice }
      orders: []
    };
  }

  function loadSavedBridge() {
    let url = 'http://127.0.0.1:8787';
    let token = '';
    try {
      const raw = JSON.parse(localStorage.getItem(BRIDGE_STORAGE_KEY) || 'null');
      if (raw && raw.url) url = raw.url;
      token = sessionStorage.getItem('investdog_shioaji_session_tok') || '';
    } catch (_) {}
    return { url, token };
  }

  const savedBridge = loadSavedBridge();

  const qState = {
    app: null,
    subMode: 'backtest',        // 'backtest' | 'shioaji'
    targetType: 'TMF',          // 'TMF' | 'MXF' | 'TXF' | 'STOCK'
    stockTicker: '2330',
    tf: '1D',
    strategyId: 'ma_cross',
    p1: 5,
    p2: 20,
    sideMode: 'both',           // 'both' | 'long' | 'short'
    lots: 1,
    capital: 150000,
    stopLossPct: 1.5,
    takeProfitPct: 3.5,
    trailingStopPct: 0,
    slippagePts: 1,
    loading: false,
    lastResult: null,
    seriesCache: new Map(),

    // Shioaji / Paper Trading Console state
    execBackend: 'paper',       // 'paper' | 'bridge'
    orderContract: 'TMF',       // 'TMF' | 'MXF' | 'TXF'
    orderPriceType: 'MKT',      // 'MKT' | 'MKP' | 'LMT'
    orderPrice: 0,
    orderLots: 1,
    orderOcType: 'Auto',
    liveQuotes: {
      TXF: { price: D.marketSummary?.index || 36814, change: 0, pct: 0, high: 0, low: 0, timeStr: '--:--' },
      MXF: { price: D.marketSummary?.index || 36814, change: 0, pct: 0, high: 0, low: 0, timeStr: '--:--' }
    },
    paper: loadSavedPaper(),
    bridgeUrl: savedBridge.url,
    bridgeToken: savedBridge.token,
    bridgeStatus: null,
    bridgeAccount: null,
    bridgeMsg: ''
  };

  function savePaper() {
    try { localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify(qState.paper)); } catch (_) {}
  }

  function saveBridge() {
    try {
      // 安全原則：localStorage 僅記住位址，連線金鑰僅存於當次分頁 sessionStorage，關閉分頁自動銷毀上鎖
      localStorage.setItem(BRIDGE_STORAGE_KEY, JSON.stringify({ url: qState.bridgeUrl }));
      if (qState.bridgeToken) sessionStorage.setItem('investdog_shioaji_session_tok', qState.bridgeToken);
      else sessionStorage.removeItem('investdog_shioaji_session_tok');
    } catch (_) {}
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(v, digits = 0) {
    const n = Number(v || 0);
    return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function fmtSignedMoney(v) {
    const n = Math.round(Number(v || 0));
    return (n > 0 ? '+' : '') + n.toLocaleString('en-US');
  }

  function fmtPct(v) {
    const n = Number(v || 0);
    return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
  }

  function dirCls(v) {
    return v > 0 ? 'up' : v < 0 ? 'down' : '';
  }

  function getActiveInstrument() {
    if (qState.targetType !== 'STOCK') {
      return { isFutures: true, ...FUTURES_SPECS[qState.targetType] };
    }
    const stk = stockMap.get(qState.stockTicker) || D.stocks?.[0] || { ticker: '2330', name: '台積電', assetType: '股票', close: 1000 };
    const isEtf = stk.assetType === 'ETF' || String(stk.ticker).startsWith('00');
    return {
      isFutures: false,
      id: stk.ticker,
      shioajiCode: stk.ticker,
      name: `${stk.name} (${stk.ticker})`,
      fullName: `${stk.name} (${stk.ticker}) 現貨`,
      symbol: `TWS:${stk.ticker}:STOCK`,
      pointValue: 1000, // 1 張 = 1,000 股
      feeDiscount: 0.28, // 永豐大戶投常見 2.8 折
      feeRate: 0.001425 * 0.28,
      taxRate: isEtf ? 0.001 : 0.003,
      defaultCapital: 1000000
    };
  }

  async function fetchJsonRetry(url, timeoutMs = 7500) {
    for (let i = 0; i < 2; i++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const tm = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const r = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
        if (tm) clearTimeout(tm);
        if (r.ok) return await r.json();
      } catch (_) {
        if (tm) clearTimeout(tm);
      }
      if (i === 0) await new Promise(res => setTimeout(res, 300));
    }
    return null;
  }

  async function loadBars(symbol, tfId, force = false) {
    const key = `${symbol}|${tfId}`;
    const nowMs = Date.now();
    const hit = qState.seriesCache.get(key);
    if (hit && !force && (nowMs - hit.fetchedAt < 45000)) return hit.bars;

    const tfObj = BT_TIMEFRAMES.find(t => t.id === tfId) || BT_TIMEFRAMES[0];
    const nowSec = Math.floor(nowMs / 1000) + 86400;
    const toSec = nowSec - tfObj.days * 86400;
    const url = `${CHART_API}?resolution=${tfObj.res}&symbol=${encodeURIComponent(symbol)}&from=${nowSec}&to=${toSec}&quote=1`;

    const j = await fetchJsonRetry(url);
    let bars = [];
    if (j && j.data && Array.isArray(j.data.t) && j.data.t.length) {
      const raw = j.data;
      const idxs = raw.t.map((_, idx) => idx).sort((a, b) => raw.t[a] - raw.t[b]);
      idxs.forEach(i => {
        const c = Number(raw.c?.[i]);
        if (!c) return;
        const o = Number(raw.o?.[i] || c);
        const h = Number(raw.h?.[i] || Math.max(o, c));
        const l = Number(raw.l?.[i] || Math.min(o, c));
        const v = Math.max(0, Number(raw.v?.[i] || 0));
        bars.push({ t: raw.t[i], o, h, l, c, v });
      });

      // 同步更新期貨即時價格快取
      if (symbol === 'TWF:TXF:FUTURES' || symbol === 'TWF:MXF:FUTURES') {
        const q = raw.quote || {};
        const lastBar = bars[bars.length - 1];
        const code = symbol.includes(':MXF:') ? 'MXF' : 'TXF';
        const price = Number(q['6'] || lastBar?.c || qState.liveQuotes[code].price);
        const chg = Number(q['11'] ?? 0);
        const pct = Number(q['56'] ?? 0);
        qState.liveQuotes[code] = {
          price,
          change: chg,
          pct,
          high: Number(q['12'] || lastBar?.h || price),
          low: Number(q['13'] || lastBar?.l || price),
          timeStr: formatTs(lastBar?.t || Math.floor(nowMs / 1000), '5m')
        };
        if (!qState.orderPrice) qState.orderPrice = Math.round(price);
      }
    }

    // 離線備援：若無外部網路，使用大盤 taiexSeries 作為回測資料
    if (!bars.length && Array.isArray(D.marketSummary?.taiexSeries)) {
      const yr = Number(String(D.DATA_DATE || '2026').slice(0, 4)) || 2026;
      bars = D.marketSummary.taiexSeries.map(it => {
        const [mm, dd] = String(it.date || '01/01').split('/').map(Number);
        const ts = Math.floor(Date.UTC(yr, Math.max(0, (mm || 1) - 1), dd || 1, 5, 30) / 1000);
        const c = Number(it.close || 0);
        return { t: ts, o: Number(it.open || c), h: Number(it.high || c), l: Number(it.low || c), c, v: Number(it.turnover || 0) * 1e4 };
      }).filter(b => b.c > 0);
    }

    if (bars.length) qState.seriesCache.set(key, { bars, fetchedAt: nowMs });
    return bars;
  }

  async function refreshLiveFuturesQuote() {
    await Promise.all([
      loadBars('TWF:TXF:FUTURES', '5m', true),
      loadBars('TWF:MXF:FUTURES', '5m', true)
    ]);
  }

  function formatTs(ts, tfId) {
    const d = new Date(ts * 1000);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d);
    const m = {};
    parts.forEach(p => { m[p.type] = p.value; });
    if (tfId === '5m' || tfId === '15m' || tfId === '60m') return `${m.month}/${m.day} ${m.hour}:${m.minute}`;
    return `${m.year.slice(2)}/${m.month}/${m.day}`;
  }

  /* ========================================================================
     技術指標與回測撮合核心引擎
     ======================================================================== */
  function calcSMA(arr, period) {
    const out = new Array(arr.length).fill(null);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= period) sum -= arr[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function calcEMA(arr, period) {
    const out = new Array(arr.length).fill(null);
    if (!arr.length) return out;
    const k = 2 / (period + 1);
    let ema = arr[0];
    out[0] = ema;
    for (let i = 1; i < arr.length; i++) {
      ema = arr[i] * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function calcRSI(closes, period) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let avgGain = 0, avgLoss = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d > 0) avgGain += d; else avgLoss -= d;
    }
    avgGain /= period;
    avgLoss /= period;
    out[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      const gain = d > 0 ? d : 0;
      const loss = d < 0 ? -d : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    }
    return out;
  }

  function runStrategyBacktest(bars) {
    const inst = getActiveInstrument();
    const tfObj = BT_TIMEFRAMES.find(t => t.id === qState.tf) || BT_TIMEFRAMES[0];
    const strat = STRATEGIES[qState.strategyId] || STRATEGIES.ma_cross;
    const p1 = Number(qState.p1) || strat.p1Default;
    const p2 = Number(qState.p2) || strat.p2Default;
    const lots = Math.max(1, Math.round(Number(qState.lots) || 1));
    const initCap = Math.max(10000, Number(qState.capital) || inst.defaultCapital);
    const slPct = Math.max(0, Number(qState.stopLossPct) || 0) / 100;
    const tpPct = Math.max(0, Number(qState.takeProfitPct) || 0) / 100;
    const trailPct = Math.max(0, Number(qState.trailingStopPct) || 0) / 100;
    const slip = Math.max(0, Number(qState.slippagePts) || 0);
    const allowLong = qState.sideMode === 'both' || qState.sideMode === 'long';
    const allowShort = qState.sideMode === 'both' || qState.sideMode === 'short';

    const closes = bars.map(b => b.c);
    const overlays = []; // [{ label, color, values }]
    const desiredSignal = new Array(bars.length).fill(null); // 1 = long, -1 = short, 0 = flat, null = hold
    let warmup = Math.max(10, Math.ceil(p1), Math.ceil(p2));

    if (strat.id === 'ma_cross') {
      const fastP = Math.max(2, Math.round(p1));
      const slowP = Math.max(fastP + 1, Math.round(p2));
      warmup = slowP + 1;
      const maFast = calcSMA(closes, fastP);
      const maSlow = calcSMA(closes, slowP);
      overlays.push({ label: `MA${fastP}`, color: '#eab308', values: maFast });
      overlays.push({ label: `MA${slowP}`, color: '#3b82f6', values: maSlow });
      for (let i = warmup; i < bars.length; i++) {
        if (maFast[i - 1] <= maSlow[i - 1] && maFast[i] > maSlow[i]) desiredSignal[i] = 1;
        else if (maFast[i - 1] >= maSlow[i - 1] && maFast[i] < maSlow[i]) desiredSignal[i] = -1;
      }
    } else if (strat.id === 'macd') {
      const fastP = Math.max(3, Math.round(p1));
      const slowP = Math.max(fastP + 2, Math.round(p2));
      const sigP = 9;
      warmup = slowP + sigP;
      const emaF = calcEMA(closes, fastP);
      const emaS = calcEMA(closes, slowP);
      const dif = closes.map((_, i) => emaF[i] - emaS[i]);
      const macdSig = calcEMA(dif, sigP);
      overlays.push({ label: `EMA${fastP}`, color: '#eab308', values: emaF });
      overlays.push({ label: `EMA${slowP}`, color: '#3b82f6', values: emaS });
      for (let i = warmup; i < bars.length; i++) {
        const prevHist = dif[i - 1] - macdSig[i - 1];
        const curHist = dif[i] - macdSig[i];
        if (prevHist <= 0 && curHist > 0) desiredSignal[i] = 1;
        else if (prevHist >= 0 && curHist < 0) desiredSignal[i] = -1;
      }
    } else if (strat.id === 'bollinger') {
      const per = Math.max(5, Math.round(p1));
      const mult = Math.max(0.8, Number(p2));
      warmup = per + 1;
      const mid = calcSMA(closes, per);
      const upper = new Array(bars.length).fill(null);
      const lower = new Array(bars.length).fill(null);
      for (let i = per - 1; i < bars.length; i++) {
        let sq = 0;
        for (let k = i - per + 1; k <= i; k++) sq += (closes[k] - mid[i]) ** 2;
        const sd = Math.sqrt(sq / per);
        upper[i] = mid[i] + mult * sd;
        lower[i] = mid[i] - mult * sd;
      }
      overlays.push({ label: `BB上軌`, color: '#fb923c', values: upper });
      overlays.push({ label: `BB中軌`, color: '#3b82f6', values: mid });
      overlays.push({ label: `BB下軌`, color: '#22d3ee', values: lower });
      for (let i = warmup; i < bars.length; i++) {
        if (closes[i - 1] <= upper[i - 1] && closes[i] > upper[i]) desiredSignal[i] = 1;
        else if (closes[i - 1] >= lower[i - 1] && closes[i] < lower[i]) desiredSignal[i] = -1;
        else if (closes[i] < mid[i] && closes[i - 1] >= mid[i - 1]) desiredSignal[i] = 'exit_long';
        else if (closes[i] > mid[i] && closes[i - 1] <= mid[i - 1]) desiredSignal[i] = 'exit_short';
      }
    } else if (strat.id === 'donchian') {
      const entryN = Math.max(5, Math.round(p1));
      const exitM = Math.max(2, Math.round(p2));
      warmup = Math.max(entryN, exitM) + 1;
      const hiN = new Array(bars.length).fill(null);
      const loN = new Array(bars.length).fill(null);
      const hiM = new Array(bars.length).fill(null);
      const loM = new Array(bars.length).fill(null);
      for (let i = warmup; i < bars.length; i++) {
        let hN = -Infinity, lN = Infinity, hM = -Infinity, lM = Infinity;
        for (let k = i - entryN; k < i; k++) { if (bars[k].h > hN) hN = bars[k].h; if (bars[k].l < lN) lN = bars[k].l; }
        for (let k = i - exitM; k < i; k++) { if (bars[k].h > hM) hM = bars[k].h; if (bars[k].l < lM) lM = bars[k].l; }
        hiN[i] = hN; loN[i] = lN; hiM[i] = hM; loM[i] = lM;
        if (bars[i].c > hN) desiredSignal[i] = 1;
        else if (bars[i].c < lN) desiredSignal[i] = -1;
        else if (bars[i].c < lM) desiredSignal[i] = 'exit_long';
        else if (bars[i].c > hM) desiredSignal[i] = 'exit_short';
      }
      overlays.push({ label: `${entryN}高通道`, color: '#eab308', values: hiN });
      overlays.push({ label: `${entryN}低通道`, color: '#22d3ee', values: loN });
    } else if (strat.id === 'rsi_rev') {
      const per = Math.max(4, Math.round(p1));
      const os = Math.min(48, Math.max(10, Number(p2)));
      const ob = 100 - os;
      warmup = per + 2;
      const rsi = calcRSI(closes, per);
      const ma20 = calcSMA(closes, 20);
      overlays.push({ label: 'MA20', color: '#3b82f6', values: ma20 });
      for (let i = warmup; i < bars.length; i++) {
        if (rsi[i - 1] != null && rsi[i] != null) {
          if (rsi[i - 1] <= os && rsi[i] > os) desiredSignal[i] = 1;
          else if (rsi[i - 1] >= ob && rsi[i] < ob) desiredSignal[i] = -1;
        }
      }
    }

    function calcCost(price, side) {
      if (inst.isFutures) {
        const tax = Math.round(price * inst.pointValue * lots * inst.taxRate);
        const fee = inst.feePerLot * lots;
        return tax + fee;
      }
      const notional = price * inst.pointValue * lots;
      const fee = Math.max(20, Math.round(notional * inst.feeRate));
      const tax = side === 'sell' ? Math.round(notional * inst.taxRate) : 0;
      return fee + tax;
    }

    const trades = [];
    const equitySeries = [];
    let realizedCash = initCap;
    let pos = null; // { dir: 1|-1, entryIdx, entryTs, entryPrice, entryCost, peakPrice }

    function closePosition(barIdx, rawExitPrice, reason) {
      if (!pos) return;
      const execPrice = pos.dir === 1 ? Math.max(0.01, rawExitPrice - slip) : (rawExitPrice + slip);
      const exitCost = calcCost(execPrice, pos.dir === 1 ? 'sell' : 'buy');
      const diffPts = (execPrice - pos.entryPrice) * pos.dir;
      const grossPnl = diffPts * inst.pointValue * lots;
      const totalCost = pos.entryCost + exitCost;
      const netPnl = Math.round(grossPnl - totalCost);
      realizedCash += netPnl;
      trades.push({
        dir: pos.dir,
        lots,
        entryIdx: pos.entryIdx,
        entryTs: pos.entryTs,
        entryPrice: Number(pos.entryPrice.toFixed(2)),
        exitIdx: barIdx,
        exitTs: bars[barIdx].t,
        exitPrice: Number(execPrice.toFixed(2)),
        diffPts: Number(diffPts.toFixed(2)),
        cost: totalCost,
        netPnl,
        retPct: Number(((diffPts / pos.entryPrice) * 100).toFixed(2)),
        reason,
        equityAfter: realizedCash
      });
      pos = null;
    }

    function openPosition(barIdx, dir, rawEntryPrice) {
      const execPrice = dir === 1 ? (rawEntryPrice + slip) : Math.max(0.01, rawEntryPrice - slip);
      const entryCost = calcCost(execPrice, dir === 1 ? 'buy' : 'sell');
      pos = {
        dir,
        entryIdx: barIdx,
        entryTs: bars[barIdx].t,
        entryPrice: execPrice,
        entryCost,
        peakPrice: execPrice
      };
    }

    const startIdx = Math.min(warmup, Math.max(0, bars.length - 1));
    const benchBase = bars[startIdx]?.c || bars[0]?.c || 1;

    for (let i = startIdx; i < bars.length; i++) {
      const b = bars[i];

      // 1. 先檢查持倉中之停損 / 停利 / 移動停利
      if (pos) {
        if (pos.dir === 1) {
          if (b.h > pos.peakPrice) pos.peakPrice = b.h;
          const slPrice = slPct > 0 ? pos.entryPrice * (1 - slPct) : -Infinity;
          const tpPrice = tpPct > 0 ? pos.entryPrice * (1 + tpPct) : Infinity;
          const trPrice = trailPct > 0 ? pos.peakPrice * (1 - trailPct) : -Infinity;
          if (b.l <= slPrice) closePosition(i, Math.min(b.o, slPrice), '停損出場');
          else if (trailPct > 0 && pos.peakPrice > pos.entryPrice * 1.003 && b.l <= trPrice) closePosition(i, Math.min(b.o, trPrice), '移動停利');
          else if (b.h >= tpPrice) closePosition(i, Math.max(b.o, tpPrice), '停利達標');
        } else {
          if (b.l < pos.peakPrice) pos.peakPrice = b.l;
          const slPrice = slPct > 0 ? pos.entryPrice * (1 + slPct) : Infinity;
          const tpPrice = tpPct > 0 ? pos.entryPrice * (1 - tpPct) : -Infinity;
          const trPrice = trailPct > 0 ? pos.peakPrice * (1 + trailPct) : Infinity;
          if (b.h >= slPrice) closePosition(i, Math.max(b.o, slPrice), '停損出場');
          else if (trailPct > 0 && pos.peakPrice < pos.entryPrice * 0.997 && b.h >= trPrice) closePosition(i, Math.max(b.o, trPrice), '移動停利');
          else if (b.l <= tpPrice) closePosition(i, Math.min(b.o, tpPrice), '停利達標');
        }
      }

      // 2. 檢查策略指標進出場訊號
      const sig = desiredSignal[i];
      if (sig === 'exit_long' && pos && pos.dir === 1) {
        closePosition(i, b.c, '跌破通道平倉');
      } else if (sig === 'exit_short' && pos && pos.dir === -1) {
        closePosition(i, b.c, '突破通道平倉');
      } else if (sig === 1) {
        if (pos && pos.dir === -1) closePosition(i, b.c, allowLong ? '訊號反手翻多' : '訊號平空');
        if (!pos && allowLong) openPosition(i, 1, b.c);
      } else if (sig === -1) {
        if (pos && pos.dir === 1) closePosition(i, b.c, allowShort ? '訊號反手翻空' : '訊號平多');
        if (!pos && allowShort) openPosition(i, -1, b.c);
      }

      // 3. 計算當根 K 棒收盤時之總權益 (含未平倉浮動損益)
      let unreal = 0;
      if (pos) {
        unreal = (b.c - pos.entryPrice) * pos.dir * inst.pointValue * lots - pos.entryCost;
      }
      const eq = Math.round(realizedCash + unreal);
      const bhPct = ((b.c - benchBase) / benchBase) * 100;
      const bhEq = Math.round(initCap * (1 + (bhPct / 100)));
      equitySeries.push({ idx: i, t: b.t, eq, bhEq });
    }

    // 計算最大回撤 (MDD)、夏普值、勝率、獲利因子
    let peakEq = initCap;
    let maxDdAmt = 0;
    let maxDdPct = 0;
    const barRets = [];
    equitySeries.forEach((pt, idx) => {
      if (pt.eq > peakEq) peakEq = pt.eq;
      const ddAmt = peakEq - pt.eq;
      const ddPct = peakEq > 0 ? (ddAmt / peakEq) * 100 : 0;
      pt.ddPct = -ddPct;
      if (ddAmt > maxDdAmt) maxDdAmt = ddAmt;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      const prevEq = idx > 0 ? equitySeries[idx - 1].eq : initCap;
      if (prevEq > 0) barRets.push((pt.eq - prevEq) / prevEq);
    });

    const finalEq = equitySeries.length ? equitySeries[equitySeries.length - 1].eq : initCap;
    const netProfit = finalEq - initCap;
    const totalRetPct = ((finalEq - initCap) / initCap) * 100;
    const lastClose = bars[bars.length - 1]?.c || benchBase;
    const bhRetPct = ((lastClose - benchBase) / benchBase) * 100;

    const wins = trades.filter(t => t.netPnl > 0);
    const losses = trades.filter(t => t.netPnl <= 0);
    const grossWin = wins.reduce((s, t) => s + t.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
    const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
    const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? 99.9 : 0);
    const avgWin = wins.length ? grossWin / wins.length : 0;
    const avgLoss = losses.length ? grossLoss / losses.length : 0;
    const payoffRatio = avgLoss > 0 ? (avgWin / avgLoss) : 0;

    let sharpe = 0;
    if (barRets.length > 5) {
      const mean = barRets.reduce((a, b) => a + b, 0) / barRets.length;
      const variance = barRets.reduce((a, b) => a + (b - mean) ** 2, 0) / barRets.length;
      const sd = Math.sqrt(variance);
      if (sd > 1e-9) sharpe = (mean / sd) * tfObj.annFactor;
    }

    return {
      inst,
      tfObj,
      strat,
      bars,
      startIdx,
      overlays,
      trades,
      openPos: pos,
      equitySeries,
      initCap,
      finalEq,
      netProfit,
      totalRetPct,
      bhRetPct,
      winRate,
      winCount: wins.length,
      lossCount: losses.length,
      profitFactor,
      payoffRatio,
      maxDdAmt,
      maxDdPct,
      sharpe
    };
  }

  /* ========================================================================
     雙畫布高解析繪圖：1. K線 + 指標 + 買賣進出場箭頭  2. 權益曲線 + 水下回撤圖
     ======================================================================== */
  function drawBacktestCharts(res) {
    drawSignalKlineCanvas(res);
    drawEquityDrawdownCanvas(res);
  }

  function drawSignalKlineCanvas(res) {
    const canvas = document.getElementById('bt-price-canvas');
    const readout = document.getElementById('bt-price-readout');
    if (!canvas || !res || !res.bars.length) return;

    // 截取最近 110 根 K 棒使買賣箭頭與 K 線清晰易讀
    const viewLen = Math.min(110, res.bars.length);
    const offset = res.bars.length - viewLen;
    const vBars = res.bars.slice(offset);

    const tradeByIdx = new Map();
    res.trades.forEach(tr => {
      if (tr.entryIdx >= offset) {
        const list = tradeByIdx.get(tr.entryIdx) || [];
        list.push({ kind: 'entry', dir: tr.dir, price: tr.entryPrice, tr });
        tradeByIdx.set(tr.entryIdx, list);
      }
      if (tr.exitIdx >= offset) {
        const list = tradeByIdx.get(tr.exitIdx) || [];
        list.push({ kind: 'exit', dir: tr.dir, price: tr.exitPrice, tr });
        tradeByIdx.set(tr.exitIdx, list);
      }
    });
    if (res.openPos && res.openPos.entryIdx >= offset) {
      const list = tradeByIdx.get(res.openPos.entryIdx) || [];
      list.push({ kind: 'entry', dir: res.openPos.dir, price: res.openPos.entryPrice, open: true });
      tradeByIdx.set(res.openPos.entryIdx, list);
    }

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(280, rect.width || 340);
    const H = 250;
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

    const padL = 8, padR = 58, padT = 16, padB = 22;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const allPrices = [];
    vBars.forEach((b, idx) => {
      allPrices.push(b.h, b.l);
      res.overlays.forEach(ov => {
        const v = ov.values[offset + idx];
        if (v != null && Number.isFinite(v)) allPrices.push(v);
      });
    });
    const rawMin = Math.min(...allPrices);
    const rawMax = Math.max(...allPrices);
    const span = Math.max(1, rawMax - rawMin);
    const minP = rawMin - span * 0.08;
    const maxP = rawMax + span * 0.09;

    const step = plotW / Math.max(1, vBars.length);
    const bodyW = Math.max(2, Math.min(10, step * 0.64));
    const xOf = i => padL + step * (i + 0.5);
    const yOf = p => padT + (1 - (p - minP) / Math.max(0.001, maxP - minP)) * plotH;

    function updateBarReadout(vIdx) {
      if (!readout) return;
      const idx = vIdx >= 0 && vIdx < vBars.length ? vIdx : vBars.length - 1;
      const b = vBars[idx];
      const gIdx = offset + idx;
      const evs = tradeByIdx.get(gIdx) || [];
      const ovTxt = res.overlays.map(ov => {
        const val = ov.values[gIdx];
        return val != null ? `<span style="color:${ov.color}">${esc(ov.label)} ${fmtNum(val, val >= 500 ? 0 : 1)}</span>` : '';
      }).filter(Boolean).join(' · ');
      const evTxt = evs.map(ev => {
        if (ev.kind === 'entry') {
          return ev.dir === 1
            ? `<strong class="up">▲ 進場做多 @ ${fmtNum(ev.price, ev.price >= 500 ? 0 : 1)}</strong>`
            : `<strong class="down">▼ 進場做空 @ ${fmtNum(ev.price, ev.price >= 500 ? 0 : 1)}</strong>`;
        }
        return `<strong style="color:var(--accent-ink)">✕ 平倉(${esc(ev.tr.reason)}) ${fmtSignedMoney(ev.tr.netPnl)}元</strong>`;
      }).join(' ');
      readout.innerHTML = `<span>${formatTs(b.t, res.tfObj.id)}</span><span>收 <strong>${fmtNum(b.c, b.c >= 500 ? 0 : 2)}</strong></span>${ovTxt ? `<span>${ovTxt}</span>` : ''}${evTxt ? `<span>${evTxt}</span>` : ''}`;
    }

    function render(hoverIdx = -1) {
      ctx.clearRect(0, 0, W, H);
      ctx.font = '10.5px monospace';

      for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH / 4) * i;
        const val = maxP - ((maxP - minP) / 4) * i;
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        ctx.fillStyle = mutedCol;
        ctx.fillText(val >= 500 ? Math.round(val).toLocaleString() : val.toFixed(1), W - padR + 5, y + 4);
      }

      // K 棒
      vBars.forEach((b, i) => {
        const cx = xOf(i);
        const col = b.c >= b.o ? upCol : downCol;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(cx, yOf(b.h)); ctx.lineTo(cx, yOf(b.l)); ctx.stroke();
        const yo = yOf(b.o), yc = yOf(b.c);
        ctx.fillStyle = col;
        ctx.fillRect(cx - bodyW / 2, Math.min(yo, yc), bodyW, Math.max(1.3, Math.abs(yc - yo)));
      });

      // 指標覆蓋線
      res.overlays.forEach(ov => {
        ctx.strokeStyle = ov.color;
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        let started = false;
        vBars.forEach((_, i) => {
          const val = ov.values[offset + i];
          if (val == null) return;
          const cx = xOf(i), cy = yOf(val);
          if (!started) { ctx.moveTo(cx, cy); started = true; }
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      });

      // 交易持倉連線 + 進出場買賣箭頭
      res.trades.forEach(tr => {
        if (tr.exitIdx < offset || tr.entryIdx >= offset + viewLen) return;
        const e1 = Math.max(0, tr.entryIdx - offset);
        const e2 = Math.min(viewLen - 1, tr.exitIdx - offset);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = tr.netPnl >= 0 ? 'rgba(242, 100, 100, 0.65)' : 'rgba(56, 184, 124, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(xOf(e1), yOf(tr.entryPrice));
        ctx.lineTo(xOf(e2), yOf(tr.exitPrice));
        ctx.stroke();
        ctx.restore();
      });

      vBars.forEach((b, i) => {
        const evs = tradeByIdx.get(offset + i);
        if (!evs) return;
        const cx = xOf(i);
        evs.forEach(ev => {
          if (ev.kind === 'entry' && ev.dir === 1) {
            const ay = Math.min(H - padB - 3, yOf(b.l) + 12);
            ctx.fillStyle = '#f26464';
            ctx.beginPath();
            ctx.moveTo(cx, ay - 8);
            ctx.lineTo(cx - 5, ay);
            ctx.lineTo(cx + 5, ay);
            ctx.closePath();
            ctx.fill();
          } else if (ev.kind === 'entry' && ev.dir === -1) {
            const ay = Math.max(padT + 3, yOf(b.h) - 12);
            ctx.fillStyle = '#22d3ee';
            ctx.beginPath();
            ctx.moveTo(cx, ay + 8);
            ctx.lineTo(cx - 5, ay);
            ctx.lineTo(cx + 5, ay);
            ctx.closePath();
            ctx.fill();
          } else if (ev.kind === 'exit') {
            const ey = yOf(ev.price);
            ctx.fillStyle = '#eab308';
            ctx.beginPath();
            ctx.arc(cx, ey, 3.3, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      });

      // X 軸時間標籤（零重疊）
      const tickSlots = plotW < 380 ? 3 : 5;
      let lastRight = -999;
      for (let t = 0; t <= tickSlots; t++) {
        const i = Math.min(vBars.length - 1, Math.round((t / tickSlots) * (vBars.length - 1)));
        const lbl = formatTs(vBars[i].t, res.tfObj.id).split(' ')[0];
        const tw = ctx.measureText(lbl).width;
        const lx = Math.max(padL, Math.min(W - padR - tw - 2, xOf(i) - tw / 2));
        if (lx >= lastRight + 10) {
          ctx.fillStyle = mutedCol;
          ctx.fillText(lbl, lx, H - 5);
          lastRight = lx + tw;
        }
      }

      if (hoverIdx >= 0 && hoverIdx < vBars.length) {
        const hx = xOf(hoverIdx);
        const hy = yOf(vBars[hoverIdx].c);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = mutedCol;
        ctx.beginPath();
        ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB);
        ctx.moveTo(padL, hy); ctx.lineTo(W - padR, hy);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = inkCol;
        ctx.beginPath(); ctx.arc(hx, hy, 3, 0, Math.PI * 2); ctx.fill();
      }
    }

    render(-1);
    updateBarReadout(-1);

    const onPointer = clientX => {
      const r = canvas.getBoundingClientRect();
      const idx = Math.max(0, Math.min(vBars.length - 1, Math.floor((clientX - r.left - padL) / step)));
      render(idx);
      updateBarReadout(idx);
    };
    canvas.onmousemove = e => onPointer(e.clientX);
    canvas.onmouseleave = () => { render(-1); updateBarReadout(-1); };
    canvas.ontouchmove = e => { if (e.touches[0]) onPointer(e.touches[0].clientX); };
    canvas.ontouchend = () => { render(-1); updateBarReadout(-1); };
  }

  function drawEquityDrawdownCanvas(res) {
    const canvas = document.getElementById('bt-equity-canvas');
    if (!canvas || !res || !res.equitySeries.length) return;

    const eqs = res.equitySeries;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(280, rect.width || 340);
    const H = 175;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const cs = getComputedStyle(document.documentElement);
    const upCol = cs.getPropertyValue('--up-text').trim() || '#f26464';
    const downCol = cs.getPropertyValue('--down-text').trim() || '#38b87c';
    const borderCol = cs.getPropertyValue('--border-subtle').trim() || '#2a2a31';
    const mutedCol = cs.getPropertyValue('--ink-muted').trim() || '#8b8b96';
    const accentCol = '#eab308';

    const padL = 8, padR = 70, padT = 12;
    const eqH = 104;
    const ddTop = padT + eqH + 10;
    const ddH = H - ddTop - 16;
    const plotW = W - padL - padR;

    const vals = [res.initCap, ...eqs.map(e => e.eq), ...eqs.map(e => e.bhEq)];
    const minEq = Math.min(...vals) * 0.992;
    const maxEq = Math.max(...vals) * 1.008;
    const minDd = Math.min(-2, ...eqs.map(e => e.ddPct));

    const xOf = i => padL + (i / Math.max(1, eqs.length - 1)) * plotW;
    const yOfEq = v => padT + (1 - (v - minEq) / Math.max(1, maxEq - minEq)) * eqH;
    const yOfDd = d => ddTop + (Math.abs(d) / Math.max(0.1, Math.abs(minDd))) * ddH;

    ctx.clearRect(0, 0, W, H);
    ctx.font = '10px monospace';

    // 權益格線
    for (let i = 0; i <= 2; i++) {
      const y = padT + (eqH / 2) * i;
      const val = maxEq - ((maxEq - minEq) / 2) * i;
      ctx.strokeStyle = borderCol;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillStyle = mutedCol;
      ctx.fillText(`${Math.round(val / 1000).toLocaleString()}k`, W - padR + 4, y + 3);
    }

    // 買進持有基準線 (虛線)
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = mutedCol;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    eqs.forEach((pt, i) => {
      const x = xOf(i), y = yOfEq(pt.bhEq);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // 策略淨值曲線
    const lineCol = res.netProfit >= 0 ? accentCol : downCol;
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    eqs.forEach((pt, i) => {
      const x = xOf(i), y = yOfEq(pt.eq);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 下方水下回撤陰影圖 (Drawdown)
    ctx.strokeStyle = borderCol;
    ctx.beginPath(); ctx.moveTo(padL, ddTop); ctx.lineTo(W - padR, ddTop); ctx.stroke();
    ctx.fillStyle = 'rgba(56, 184, 124, 0.24)';
    ctx.beginPath();
    ctx.moveTo(xOf(0), ddTop);
    eqs.forEach((pt, i) => ctx.lineTo(xOf(i), yOfDd(pt.ddPct)));
    ctx.lineTo(xOf(eqs.length - 1), ddTop);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = downCol;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    eqs.forEach((pt, i) => {
      const x = xOf(i), y = yOfDd(pt.ddPct);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = downCol;
    ctx.fillText(`MDD -${res.maxDdPct.toFixed(1)}%`, W - padR + 4, ddTop + ddH);
    ctx.fillStyle = upCol;
  }

  /* ========================================================================
     站內即時台指期模擬倉 (Paper Trading) ＆ 永豐 Shioaji 本機橋接器執行
     ======================================================================== */
  function getFuturesLivePrice(contractKey) {
    const code = contractKey === 'MXF' ? 'MXF' : 'TXF';
    return Number(qState.liveQuotes[code]?.price || D.marketSummary?.index || 36814);
  }

  function calcPaperSummary() {
    let usedInitMargin = 0;
    let usedMaintMargin = 0;
    let unrealPnl = 0;
    const posList = [];

    Object.values(qState.paper.positions).forEach(p => {
      if (!p || !p.qty) return;
      const spec = FUTURES_SPECS[p.code] || FUTURES_SPECS.TMF;
      const mkt = getFuturesLivePrice(p.code);
      const absLots = Math.abs(p.qty);
      const dir = p.qty > 0 ? 1 : -1;
      const diffPts = (mkt - p.avgPrice) * dir;
      const pnl = Math.round(diffPts * spec.pointValue * absLots);
      usedInitMargin += spec.initMargin * absLots;
      usedMaintMargin += spec.maintMargin * absLots;
      unrealPnl += pnl;
      posList.push({ ...p, spec, mkt, diffPts, pnl, absLots, dir });
    });

    const equity = Math.round(qState.paper.cash + unrealPnl);
    const availMargin = equity - usedInitMargin;
    const maintRatio = usedMaintMargin > 0 ? (equity / usedMaintMargin) * 100 : null;
    return { equity, availMargin, usedInitMargin, usedMaintMargin, maintRatio, unrealPnl, posList };
  }

  function executePaperFuturesOrder(contractKey, action, lots, priceType, limitPrice, note = '') {
    const spec = FUTURES_SPECS[contractKey] || FUTURES_SPECS.TMF;
    const mktPrice = getFuturesLivePrice(contractKey);
    const qty = Math.max(1, Math.round(Number(lots) || 1));
    const fillPrice = priceType === 'LMT' && limitPrice > 0
      ? Number(limitPrice)
      : (action === 'Buy' ? mktPrice + 1 : mktPrice - 1); // 市價模擬 1 點真實滑價

    const signedDelta = action === 'Buy' ? qty : -qty;
    const tax = Math.round(fillPrice * spec.pointValue * qty * spec.taxRate);
    const fee = spec.feePerLot * qty;
    const cost = tax + fee;

    const cur = qState.paper.positions[contractKey] || { code: contractKey, qty: 0, avgPrice: 0 };
    let realized = -cost;

    if (cur.qty === 0 || Math.sign(cur.qty) === Math.sign(signedDelta)) {
      // 新倉或同向加碼
      const totalLots = Math.abs(cur.qty) + qty;
      const newAvg = ((Math.abs(cur.qty) * cur.avgPrice) + (qty * fillPrice)) / totalLots;
      cur.qty += signedDelta;
      cur.avgPrice = Number(newAvg.toFixed(2));
    } else {
      // 反向平倉或反手
      const closeLots = Math.min(Math.abs(cur.qty), qty);
      const oldDir = cur.qty > 0 ? 1 : -1;
      const pnlPts = (fillPrice - cur.avgPrice) * oldDir;
      realized += Math.round(pnlPts * spec.pointValue * closeLots);
      const nextQty = cur.qty + signedDelta;
      if (nextQty === 0) {
        cur.qty = 0;
        cur.avgPrice = 0;
      } else if (Math.sign(nextQty) === Math.sign(cur.qty)) {
        cur.qty = nextQty;
      } else {
        cur.qty = nextQty;
        cur.avgPrice = fillPrice;
      }
    }

    if (cur.qty === 0) delete qState.paper.positions[contractKey];
    else qState.paper.positions[contractKey] = cur;

    qState.paper.cash = Math.round(qState.paper.cash + realized);
    qState.paper.realizedPnl = Math.round((qState.paper.realizedPnl || 0) + realized);
    const nowStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(new Date());

    qState.paper.orders.unshift({
      time: nowStr,
      code: spec.shioajiCode,
      name: spec.name,
      action,
      qty,
      fillPrice,
      priceType,
      cost,
      realized,
      note: note || '模擬成交'
    });
    if (qState.paper.orders.length > 30) qState.paper.orders.pop();
    savePaper();
  }

  async function callLocalBridge(path, method = 'GET', payload = null) {
    const base = qState.bridgeUrl.replace(/\/+$/, '');
    const headers = { 'Content-Type': 'application/json' };
    if (qState.bridgeToken) headers['X-Bridge-Token'] = qState.bridgeToken;
    const r = await fetch(`${base}${path}`, {
      method,
      headers,
      body: payload ? JSON.stringify(payload) : undefined
    });
    return await r.json();
  }

  /* ========================================================================
     動態生成「永豐金 Shioaji 期貨全自動程式交易 Python 機器人」
     ======================================================================== */
  function generateShioajiBotCode() {
    const futKey = qState.targetType === 'STOCK' ? qState.orderContract : qState.targetType;
    const spec = FUTURES_SPECS[futKey] || FUTURES_SPECS.TMF;
    const strat = STRATEGIES[qState.strategyId] || STRATEGIES.ma_cross;
    const p1 = Number(qState.p1) || strat.p1Default;
    const p2 = Number(qState.p2) || strat.p2Default;
    const lots = Math.max(1, Math.round(Number(qState.lots) || 1));
    const slPct = Number(qState.stopLossPct) || 1.5;
    const tpPct = Number(qState.takeProfitPct) || 3.5;

    return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
InvestDog 自動生成 — 永豐金 Shioaji 台指期貨量化自動交易機器人
==============================================================
交易合約 : ${spec.fullName} (代碼: ${spec.shioajiCode}, 每點 ${spec.pointValue} 元)
回測週期 : ${qState.tf} | 策略模型: ${strat.name} (參數: ${p1}, ${p2})
下單口數 : ${lots} 口 | 方向: ${qState.sideMode === 'both' ? '多空雙向' : qState.sideMode === 'long' ? '僅做多' : '僅做空'} | 停損: ${slPct}% / 停利: ${tpPct}%

執行前準備：
  1. pip install shioaji pandas
  2. 先以 simulation=True 執行完成永豐期貨 API 測試並確認 signed=True
  3. 設定環境變數 SINOPAC_API_KEY, SINOPAC_SECRET_KEY, SINOPAC_CA_PATH, SINOPAC_CA_PASSWD
"""

import os
import time
import shioaji as sj
import pandas as pd

CONTRACT_CODE = "${spec.shioajiCode}"   # TXFR1(大台) / MXFR1(小台) / TMFR1(微台)
LOTS = ${lots}
STOP_LOSS_PCT = ${(slPct / 100).toFixed(4)}
TAKE_PROFIT_PCT = ${(tpPct / 100).toFixed(4)}
SIMULATION_MODE = True  # 確認實盤無誤後再改為 False 並啟用憑證


def get_contract(api, code: str):
    """相容 Shioaji 1.7+ (api.contracts.get) 與 1.0~1.6"""
    if hasattr(api, "contracts") and hasattr(api.contracts, "get"):
        return api.contracts.get(code)
    root = code[:3]
    return getattr(api.Contracts.Futures, root)[code]


def compute_signal(df: pd.DataFrame) -> int:
    """回傳最新策略訊號: 1=做多, -1=做空, 0=觀望"""
    c = df["Close"]
${strat.id === 'ma_cross' ? `    fast = c.rolling(${Math.round(p1)}).mean()
    slow = c.rolling(${Math.round(p2)}).mean()
    if fast.iloc[-2] <= slow.iloc[-2] and fast.iloc[-1] > slow.iloc[-1]:
        return 1
    if fast.iloc[-2] >= slow.iloc[-2] and fast.iloc[-1] < slow.iloc[-1]:
        return -1` : strat.id === 'macd' ? `    dif = c.ewm(span=${Math.round(p1)}, adjust=False).mean() - c.ewm(span=${Math.round(p2)}, adjust=False).mean()
    sig = dif.ewm(span=9, adjust=False).mean()
    hist = dif - sig
    if hist.iloc[-2] <= 0 and hist.iloc[-1] > 0:
        return 1
    if hist.iloc[-2] >= 0 and hist.iloc[-1] < 0:
        return -1` : strat.id === 'bollinger' ? `    mid = c.rolling(${Math.round(p1)}).mean()
    std = c.rolling(${Math.round(p1)}).std()
    upper = mid + ${Number(p2)} * std
    lower = mid - ${Number(p2)} * std
    if c.iloc[-2] <= upper.iloc[-2] and c.iloc[-1] > upper.iloc[-1]:
        return 1
    if c.iloc[-2] >= lower.iloc[-2] and c.iloc[-1] < lower.iloc[-1]:
        return -1` : strat.id === 'donchian' ? `    hi_n = df["High"].iloc[-${Math.round(p1) + 1}:-1].max()
    lo_n = df["Low"].iloc[-${Math.round(p1) + 1}:-1].min()
    if c.iloc[-1] > hi_n:
        return 1
    if c.iloc[-1] < lo_n:
        return -1` : `    delta = c.diff()
    gain = delta.clip(lower=0).rolling(${Math.round(p1)}).mean()
    loss = (-delta.clip(upper=0)).rolling(${Math.round(p1)}).mean()
    rsi = 100 - (100 / (1 + gain / loss.replace(0, 1e-9)))
    if rsi.iloc[-2] <= ${Number(p2)} and rsi.iloc[-1] > ${Number(p2)}:
        return 1
    if rsi.iloc[-2] >= ${100 - Number(p2)} and rsi.iloc[-1] < ${100 - Number(p2)}:
        return -1`}
    return 0


def send_futures_mkt(api, contract, action_str: str, qty: int):
    act_enum = getattr(sj, "Action", None) or sj.constant.Action
    pt_enum = getattr(sj, "FuturesPriceType", None) or sj.constant.FuturesPriceType
    ot_enum = getattr(sj, "OrderType", None) or sj.constant.OrderType
    oc_enum = getattr(sj, "FuturesOCType", None) or sj.constant.FuturesOCType
    order_cls = getattr(sj, "FuturesOrder", None) or api.Order

    order = order_cls(
        action=act_enum.Buy if action_str == "Buy" else act_enum.Sell,
        price=0,
        quantity=qty,
        price_type=pt_enum.MKP,   # 範圍市價單保護滑價
        order_type=ot_enum.IOC,
        octype=oc_enum.Auto,
        account=api.futopt_account,
    )
    trade = api.place_order(contract, order)
    print(f"[委託送出] {CONTRACT_CODE} {action_str} {qty}口 -> {trade.status.status}")
    return trade


def main():
    api = sj.Shioaji(simulation=SIMULATION_MODE)
    api.login(
        api_key=os.environ["SINOPAC_API_KEY"],
        secret_key=os.environ["SINOPAC_SECRET_KEY"],
    )
    if not SIMULATION_MODE:
        api.activate_ca(
            ca_path=os.environ["SINOPAC_CA_PATH"],
            ca_passwd=os.environ["SINOPAC_CA_PASSWD"],
        )

    contract = get_contract(api, CONTRACT_CODE)
    print(f"已連線永豐 Shioaji | 合約: {contract.code} | 模擬模式: {SIMULATION_MODE}")

    # 取得歷史 K 線計算初始指標
    kbars = api.kbars(contract=contract, start="2026-11-01", end="2026-12-31")
    df = pd.DataFrame({**kbars})
    df["ts"] = pd.to_datetime(df["ts"])
    df = df.set_index("ts").resample("${qState.tf === '5m' ? '5min' : qState.tf === '15m' ? '15min' : qState.tf === '60m' ? '60min' : '1D'}").agg({
        "Open": "first", "High": "max", "Low": "min", "Close": "last", "Volume": "sum"
    }).dropna()

    sig = compute_signal(df)
    print(f"最新 K 棒收盤: {df['Close'].iloc[-1]} | 策略訊號: {sig}")
    if sig == 1:
        send_futures_mkt(api, contract, "Buy", LOTS)
    elif sig == -1:
        send_futures_mkt(api, contract, "Sell", LOTS)


if __name__ == "__main__":
    main()
`;
  }

  /* ========================================================================
     UI 渲染：極簡乾淨版面 ＋ 按鍵式提示詞抽屜
     ======================================================================== */
  function renderQuantView() {
    const owner = isOwnerUnlocked();
    if (!owner && qState.subMode !== 'backtest') {
      qState.subMode = 'backtest';
    }
    const inst = getActiveInstrument();
    const strat = STRATEGIES[qState.strategyId] || STRATEGIES.ma_cross;
    const txfQ = qState.liveQuotes.TXF;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">${owner ? '量化回測 &amp; 永豐期貨' : '量化策略回測'}</h1>
          ${owner ? `
            <div class="seg-group" role="tablist">
              <button type="button" class="seg-btn ${qState.subMode === 'backtest' ? 'active' : ''}" data-q-submode="backtest">🧪 策略模擬回測</button>
              <button type="button" class="seg-btn ${qState.subMode === 'shioaji' ? 'active' : ''}" data-q-submode="shioaji">⚡ 永豐期貨串接</button>
              <button type="button" class="seg-btn ${qState.subMode === 'traffic' ? 'active' : ''}" data-q-submode="traffic">📈 流量統計</button>
            </div>
          ` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span class="tag-pill num">台指期 <strong class="${dirCls(txfQ.change)}">${fmtNum(txfQ.price)}</strong></span>
          ${owner ? `
            <button type="button" id="quant-change-pw-btn" class="tip-btn">🔑 改通行碼</button>
            <button type="button" id="quant-lock-owner-btn" class="tip-btn active">👑 站長・🔒 隱藏專區</button>
          ` : ''}
          <button type="button" class="tip-btn" data-tip-target="quant-top-tip">ⓘ 說明</button>
        </div>
      </div>

      <div id="quant-top-tip" class="tip-drawer">
        ${!owner
          ? '以真實歷史／日夜盤 K 線（台指期最高 1,300+ 根 5分K，另支援全市場 2,310 檔個股與 ETF）模擬扣除期交稅／證交稅、手續費與滑價後之真實量化策略績效。'
          : (qState.subMode === 'backtest'
              ? '以真實歷史／日夜盤 K 線模擬扣除稅費與滑價後之真實績效。調好參數可一鍵匯出「永豐金 Shioaji 自動交易 Python 腳本」。'
              : qState.subMode === 'traffic'
                ? '【站長私密】每日進站人數（每台裝置每天計一次），12/10–12/18 為 Cloudflare 流量回補；滑鼠移到曲線上可看單日數字與線上高峰。'
                : '【站長私密專區】支援站內即時台指期模擬倉，或連線您電腦本機執行的永豐金 Shioaji 橋接器 (127.0.0.1:8787)。外人無法看見此專區，點擊右上「🔒 隱藏專區」即可隨時收合上鎖。')}
      </div>

      ${(!owner || qState.subMode === 'backtest')
        ? renderBacktestSubView(inst, strat, owner)
        : qState.subMode === 'traffic'
          ? (window.InvestDogStats ? window.InvestDogStats.ownerPanelHtml() : '')
          : renderShioajiSubView()}
    `;
  }

  function renderBacktestSubView(inst, strat, owner = false) {
    const res = qState.lastResult;

    return `
      <section class="card" style="margin-bottom:14px;padding:14px 16px">
        <div class="quant-ctrl-grid">
          <div>
            <label class="quant-lbl">回測標的</label>
            <div style="display:flex;gap:6px">
              <select id="bt-target-type" class="input-field" style="flex:1">
                <option value="TMF" ${qState.targetType === 'TMF' ? 'selected' : ''}>微台指 TMF (10元/點)</option>
                <option value="MXF" ${qState.targetType === 'MXF' ? 'selected' : ''}>小台指 MXF (50元/點)</option>
                <option value="TXF" ${qState.targetType === 'TXF' ? 'selected' : ''}>大台指 TXF (200元/點)</option>
                <option value="STOCK" ${qState.targetType === 'STOCK' ? 'selected' : ''}>個股 / ETF 現貨</option>
              </select>
              ${qState.targetType === 'STOCK' ? `
                <input id="bt-stock-input" class="input-field num" style="width:92px" value="${esc(qState.stockTicker)}" placeholder="代號 2330" />
              ` : ''}
            </div>
          </div>

          <div>
            <label class="quant-lbl">K 線週期</label>
            <div class="seg-group" style="width:100%;display:flex">
              ${BT_TIMEFRAMES.map(t => `<button type="button" class="seg-btn ${qState.tf === t.id ? 'active' : ''}" style="flex:1;padding:6px 4px" data-bt-tf="${t.id}">${t.label}</button>`).join('')}
            </div>
          </div>

          <div>
            <label class="quant-lbl">量化策略</label>
            <select id="bt-strategy-sel" class="input-field" style="width:100%">
              ${Object.values(STRATEGIES).map(s => `<option value="${s.id}" ${qState.strategyId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div>
              <label class="quant-lbl">${esc(strat.p1Label)}</label>
              <input id="bt-p1" type="number" class="input-field num" style="width:100%" min="${strat.p1Min}" max="${strat.p1Max}" step="${strat.p1Step}" value="${qState.p1}" />
            </div>
            <div>
              <label class="quant-lbl">${esc(strat.p2Label)}</label>
              <input id="bt-p2" type="number" class="input-field num" style="width:100%" min="${strat.p2Min}" max="${strat.p2Max}" step="${strat.p2Step}" value="${qState.p2}" />
            </div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:11px;padding-top:10px;border-top:1px solid var(--border-subtle)">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="seg-group">
              <button type="button" class="seg-btn ${qState.sideMode === 'both' ? 'active' : ''}" data-bt-side="both">多空雙向</button>
              <button type="button" class="seg-btn ${qState.sideMode === 'long' ? 'active' : ''}" data-bt-side="long">僅做多</button>
              <button type="button" class="seg-btn ${qState.sideMode === 'short' ? 'active' : ''}" data-bt-side="short">僅做空</button>
            </div>
            <label style="font-size:12px;color:var(--ink-secondary);display:inline-flex;align-items:center;gap:4px">
              數量
              <input id="bt-lots" type="number" min="1" max="50" class="input-field num" style="width:58px;padding:4px 7px" value="${qState.lots}" />
              <span>${inst.isFutures ? '口' : '張'}</span>
            </label>
            <button type="button" class="tip-btn" data-tip-target="bt-adv-drawer">⚙️ 風控與成本 (停損${qState.stopLossPct}% / 停利${qState.takeProfitPct}%)</button>
            <button type="button" class="tip-btn" data-tip-target="bt-strat-tip">💡 策略邏輯</button>
          </div>

          <div style="display:flex;align-items:center;gap:8px">
            <button type="button" id="bt-run-btn" class="btn-primary" style="padding:7px 16px">${qState.loading ? '運算中...' : '▶ 執行回測'}</button>
            ${owner ? `<button type="button" id="bt-goto-shioaji" class="seg-btn active" style="padding:7px 12px">🐍 轉永豐期貨程式 ›</button>` : ''}
          </div>
        </div>

        <div id="bt-strat-tip" class="tip-drawer" style="margin-top:10px;margin-bottom:0">
          <strong>${esc(strat.name)}</strong>：${esc(strat.desc)}
          ${inst.isFutures ? `（目前合約每點 <strong>${inst.pointValue} 元</strong>，建議起始保證金每口約 ${fmtNum(inst.initMargin)} 元，已自動計入期交稅 0.002% 與單邊手續費 ${inst.feePerLot} 元/口）` : `（已自動計入 2.8 折券商手續費與賣出證交稅 ${(inst.taxRate * 100).toFixed(1)}%）`}
        </div>

        <div id="bt-adv-drawer" class="tip-drawer" style="margin-top:10px;margin-bottom:0">
          <div class="quant-ctrl-grid">
            <div>
              <label class="quant-lbl">初始本金 (元)</label>
              <input id="bt-capital" type="number" step="10000" class="input-field num" style="width:100%" value="${qState.capital}" />
            </div>
            <div>
              <label class="quant-lbl">單筆停損 (% , 0=不設)</label>
              <input id="bt-sl" type="number" step="0.1" min="0" max="30" class="input-field num" style="width:100%" value="${qState.stopLossPct}" />
            </div>
            <div>
              <label class="quant-lbl">單筆停利 (% , 0=不設)</label>
              <input id="bt-tp" type="number" step="0.1" min="0" max="100" class="input-field num" style="width:100%" value="${qState.takeProfitPct}" />
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <div>
                <label class="quant-lbl">移動停利 (%)</label>
                <input id="bt-trail" type="number" step="0.1" min="0" max="30" class="input-field num" style="width:100%" value="${qState.trailingStopPct}" />
              </div>
              <div>
                <label class="quant-lbl">滑價 (點/元)</label>
                <input id="bt-slip" type="number" step="0.5" min="0" max="20" class="input-field num" style="width:100%" value="${qState.slippagePts}" />
              </div>
            </div>
          </div>
        </div>
      </section>

      ${!res ? `
        <section class="card" style="text-align:center;padding:36px 16px;color:var(--ink-muted)">
          正在載入 ${esc(inst.name)} 歷史 K 線並執行策略回測...
        </section>
      ` : renderBacktestReportHtml(res)}
    `;
  }

  function renderBacktestReportHtml(res) {
    const openBadge = res.openPos
      ? (res.openPos.dir === 1
          ? `<span class="badge-up num">持多 ${qState.lots}${res.inst.isFutures ? '口' : '張'} @ ${fmtNum(res.openPos.entryPrice, res.openPos.entryPrice >= 500 ? 0 : 1)}</span>`
          : `<span class="badge-down num">持空 ${qState.lots}${res.inst.isFutures ? '口' : '張'} @ ${fmtNum(res.openPos.entryPrice, res.openPos.entryPrice >= 500 ? 0 : 1)}</span>`)
      : `<span class="badge-flat">空手待命</span>`;

    return `
      <div class="quant-kpi-grid" style="margin-bottom:14px">
        <div class="kpi-card">
          <div class="kpi-label">總淨損益 (${ res.bars.length } 根${res.tfObj.label})</div>
          <div class="kpi-value num ${dirCls(res.netProfit)}">${fmtSignedMoney(res.netProfit)} <small style="font-size:12px">元</small></div>
          <div class="kpi-sub num">報酬 <strong class="${dirCls(res.totalRetPct)}">${fmtPct(res.totalRetPct)}</strong>｜買進持有 ${fmtPct(res.bhRetPct)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">勝率 / 交易次數</div>
          <div class="kpi-value num">${res.winRate.toFixed(1)}% <small style="font-size:12px;color:var(--ink-muted)">(${res.trades.length} 筆)</small></div>
          <div class="kpi-sub num"><span class="up">勝 ${res.winCount}</span> · <span class="down">敗 ${res.lossCount}</span>｜賺賠比 ${res.payoffRatio.toFixed(2)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">獲利因子 / 夏普值</div>
          <div class="kpi-value num ${res.profitFactor >= 1.2 ? 'up' : res.profitFactor < 1 ? 'down' : ''}">${res.profitFactor >= 90 ? '∞' : res.profitFactor.toFixed(2)}</div>
          <div class="kpi-sub num">年化 Sharpe <strong>${res.sharpe.toFixed(2)}</strong></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">最大回撤 (MDD) / 最新狀態</div>
          <div class="kpi-value num down">-${res.maxDdPct.toFixed(2)}%</div>
          <div class="kpi-sub num" style="display:flex;justify-content:space-between;align-items:center;gap:4px">
            <span>-${fmtNum(res.maxDdAmt)} 元</span>
            ${openBadge}
          </div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:14px">
        <section class="card">
          <div class="card-header" style="margin-bottom:6px">
            <h2 class="card-title">${esc(res.inst.name)}・買賣訊號 K 線圖</h2>
            <span class="card-meta num"><span class="up">▲做多</span> <span style="color:#22d3ee">▼做空</span> <span style="color:#eab308">●出場</span></span>
          </div>
          <div id="bt-price-readout" class="kline-ohlc-strip num">載入中...</div>
          <canvas id="bt-price-canvas" height="250" style="width:100%;height:250px;display:block;cursor:crosshair"></canvas>
        </section>

        <section class="card">
          <div class="card-header" style="margin-bottom:6px">
            <h2 class="card-title">資金權益曲線 &amp; 水下回撤 (MDD)</h2>
            <span class="card-meta num">期末權益 <strong>${fmtNum(res.finalEq)}</strong> 元</span>
          </div>
          <div class="kline-ohlc-strip num">
            <span style="color:#eab308">━ 策略淨值</span>
            <span>┄ 買進持有基準</span>
            <span class="down">■ 水下回撤幅度</span>
          </div>
          <canvas id="bt-equity-canvas" height="175" style="width:100%;height:175px;display:block"></canvas>
        </section>
      </div>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">回測交易明細（近 ${Math.min(25, res.trades.length)} / 共 ${res.trades.length} 筆）</h2>
          <span class="card-meta num">已扣除稅費與滑價</span>
        </div>
        ${res.trades.length === 0
          ? `<p style="color:var(--ink-muted);margin:0;padding:12px 0">此參數區間內無觸發進出場訊號，可縮短週期或調小指標參數再試。</p>`
          : `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>方向</th>
                    <th>進場時間</th>
                    <th class="right">進場價</th>
                    <th>出場時間</th>
                    <th class="right">出場價</th>
                    <th>出場原因</th>
                    <th class="right">點數/價差</th>
                    <th class="right">稅費</th>
                    <th class="right">淨損益 (元)</th>
                    <th class="right">累計權益</th>
                  </tr>
                </thead>
                <tbody>
                  ${[...res.trades].reverse().slice(0, 25).map((tr, idx) => `
                    <tr>
                      <td class="num" style="color:var(--ink-muted)">${res.trades.length - idx}</td>
                      <td>${tr.dir === 1 ? '<span class="badge-up">做多</span>' : '<span class="badge-down">做空</span>'}</td>
                      <td class="num">${formatTs(tr.entryTs, res.tfObj.id)}</td>
                      <td class="right num">${fmtNum(tr.entryPrice, tr.entryPrice >= 500 ? 0 : 2)}</td>
                      <td class="num">${formatTs(tr.exitTs, res.tfObj.id)}</td>
                      <td class="right num">${fmtNum(tr.exitPrice, tr.exitPrice >= 500 ? 0 : 2)}</td>
                      <td style="font-size:12px;color:var(--ink-secondary)">${esc(tr.reason)}</td>
                      <td class="right num ${dirCls(tr.diffPts)}">${tr.diffPts > 0 ? '+' : ''}${tr.diffPts}</td>
                      <td class="right num" style="color:var(--ink-muted)">${fmtNum(tr.cost)}</td>
                      <td class="right num"><strong class="${dirCls(tr.netPnl)}">${fmtSignedMoney(tr.netPnl)}</strong></td>
                      <td class="right num">${fmtNum(tr.equityAfter)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>`
        }
      </section>
    `;
  }

  function renderShioajiSubView() {
    if (!isOwnerUnlocked()) return '';
    const spec = FUTURES_SPECS[qState.orderContract] || FUTURES_SPECS.TMF;
    const liveP = getFuturesLivePrice(qState.orderContract);
    const txfQ = qState.liveQuotes.TXF;
    const mxfQ = qState.liveQuotes.MXF;
    const ps = calcPaperSummary();
    const strat = STRATEGIES[qState.strategyId] || STRATEGIES.ma_cross;
    const botCode = generateShioajiBotCode();

    const bSt = qState.bridgeStatus;
    const bridgeBadge = bSt?.ok
      ? `<span class="badge-up">${esc(bSt.mode)}｜signed=${String(bSt.signed)}</span>`
      : `<span class="badge-flat">未連線本機橋接器</span>`;

    return `
      <div class="quant-kpi-grid" style="margin-bottom:14px">
        <div class="kpi-card">
          <div class="kpi-label">台指期近月 (TXFR1 / TMFR1)</div>
          <div class="kpi-value num ${dirCls(txfQ.change)}">${fmtNum(txfQ.price)}</div>
          <div class="kpi-sub num">${txfQ.change > 0 ? '+' : ''}${fmtNum(txfQ.change)} (${fmtPct(txfQ.pct)})｜更新 ${esc(txfQ.timeStr)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">小台指近月 (MXFR1)</div>
          <div class="kpi-value num ${dirCls(mxfQ.change)}">${fmtNum(mxfQ.price)}</div>
          <div class="kpi-sub num">高 ${fmtNum(mxfQ.high)} / 低 ${fmtNum(mxfQ.low)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">模擬權益總值 / 可用保證金</div>
          <div class="kpi-value num">${fmtNum(ps.equity)} <small style="font-size:12px">元</small></div>
          <div class="kpi-sub num">可用 <strong>${fmtNum(ps.availMargin)}</strong>｜已用 ${fmtNum(ps.usedInitMargin)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">未實現浮動損益 / 保證金維持率</div>
          <div class="kpi-value num ${dirCls(ps.unrealPnl)}">${fmtSignedMoney(ps.unrealPnl)} <small style="font-size:12px">元</small></div>
          <div class="kpi-sub num">
            已實現 <span class="${dirCls(qState.paper.realizedPnl)}">${fmtSignedMoney(qState.paper.realizedPnl)}</span>｜維持率
            <strong>${ps.maintRatio == null ? '無部位' : `${ps.maintRatio.toFixed(0)}%`}</strong>
          </div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:14px">
        <!-- 左側：永豐期貨閃電下單與模擬演練匣 -->
        <section class="card">
          <div class="card-header" style="margin-bottom:10px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2 class="card-title">期貨委託下單匣</h2>
              <div class="seg-group">
                <button type="button" class="seg-btn ${qState.execBackend === 'paper' ? 'active' : ''}" data-sj-backend="paper">🧪 站內即時模擬倉</button>
                <button type="button" class="seg-btn ${qState.execBackend === 'bridge' ? 'active' : ''}" data-sj-backend="bridge">🔌 永豐 Shioaji 橋接</button>
              </div>
            </div>
            <button type="button" id="sj-refresh-quote" class="tip-btn">↻ 報價</button>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px">
            <div>
              <label class="quant-lbl">永豐 Shioaji 近月連續合約（微台 10 / 小台 50 / 大台 200 元/點）</label>
              <div class="seg-group" style="display:flex;width:100%">
                <button type="button" class="seg-btn ${qState.orderContract === 'TMF' ? 'active' : ''}" style="flex:1;padding:6px 4px" data-sj-contract="TMF">微台 TMFR1</button>
                <button type="button" class="seg-btn ${qState.orderContract === 'MXF' ? 'active' : ''}" style="flex:1;padding:6px 4px" data-sj-contract="MXF">小台 MXFR1</button>
                <button type="button" class="seg-btn ${qState.orderContract === 'TXF' ? 'active' : ''}" style="flex:1;padding:6px 4px" data-sj-contract="TXF">大台 TXFR1</button>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1.25fr 1fr 68px;gap:8px">
              <div>
                <label class="quant-lbl">價格別 / 條件</label>
                <select id="sj-price-type" class="input-field" style="width:100%;padding-left:8px;padding-right:8px">
                  <option value="MKT" ${qState.orderPriceType === 'MKT' ? 'selected' : ''}>市價 MKT</option>
                  <option value="MKP" ${qState.orderPriceType === 'MKP' ? 'selected' : ''}>範圍市價 MKP</option>
                  <option value="LMT" ${qState.orderPriceType === 'LMT' ? 'selected' : ''}>限價 LMT</option>
                </select>
              </div>
              <div>
                <label class="quant-lbl">委託價 ${qState.orderPriceType !== 'LMT' ? '(自動)' : ''}</label>
                <input id="sj-order-price" type="number" class="input-field num" style="width:100%" value="${qState.orderPrice || Math.round(liveP)}" ${qState.orderPriceType !== 'LMT' ? 'disabled' : ''} />
              </div>
              <div>
                <label class="quant-lbl">口數</label>
                <input id="sj-order-lots" type="number" min="1" max="20" class="input-field num" style="width:100%" value="${qState.orderLots}" />
              </div>
            </div>

            <div style="font-size:12px;color:var(--ink-muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px">
              <span>單口原始保證金 <strong class="num" style="color:var(--ink-primary)">${fmtNum(spec.initMargin * qState.orderLots)}</strong> 元</span>
              <span>跳動 1 點 = <strong class="num" style="color:var(--accent-ink)">${fmtNum(spec.pointValue * qState.orderLots)}</strong> 元</span>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:2px">
              <button type="button" id="sj-buy-btn" class="futures-buy-btn">▲ 買進做多 (${spec.shioajiCode})</button>
              <button type="button" id="sj-sell-btn" class="futures-sell-btn">▼ 賣出做空 (${spec.shioajiCode})</button>
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border-subtle)">
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" id="sj-reverse-btn" class="seg-btn active">⇄ 一鍵反手</button>
                <button type="button" id="sj-flatten-btn" class="seg-btn active">✕ 全部平倉</button>
              </div>
              <button type="button" id="sj-reset-paper" class="tip-btn">重置 50 萬模擬金</button>
            </div>

            ${qState.bridgeMsg ? `<div style="font-size:12px;padding:8px 10px;border-radius:8px;background:var(--bg-surface-2);color:var(--accent-ink)">${esc(qState.bridgeMsg)}</div>` : ''}
          </div>
        </section>

        <!-- 右側：永豐 Shioaji 本機連線與開通教學 -->
        <section class="card">
          <div class="card-header" style="margin-bottom:10px">
            <h2 class="card-title">永豐金 Shioaji 串接狀態</h2>
            ${bridgeBadge}
          </div>

          <div style="display:flex;flex-direction:column;gap:10px">
            <div style="display:grid;grid-template-columns:1fr 145px;gap:8px">
              <div>
                <label class="quant-lbl">本機橋接位址 (僅連您自己電腦)</label>
                <input id="sj-bridge-url" class="input-field num" style="width:100%" value="${esc(qState.bridgeUrl)}" placeholder="http://127.0.0.1:8787" />
              </div>
              <div>
                <label class="quant-lbl">連線金鑰 (必填・關分頁即清)</label>
                <input id="sj-bridge-token" type="password" class="input-field num" style="width:100%" value="${esc(qState.bridgeToken)}" placeholder="終端機 BRIDGE_TOKEN" />
              </div>
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" id="sj-ping-bridge" class="btn-primary" style="padding:6px 13px">🔌 驗證並連線</button>
              <button type="button" id="sj-run-apitest" class="seg-btn active" style="padding:6px 11px">✅ 送出永豐 API 開通測試單</button>
              ${(qState.bridgeToken || qState.bridgeStatus) ? `<button type="button" id="sj-lock-bridge" class="tip-btn">🔒 立即上鎖斷線</button>` : ''}
              <button type="button" id="sj-dl-bridge" class="tip-btn">⬇ 下載本機橋接器 (.py)</button>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border-subtle)">
              <button type="button" class="tip-btn" data-tip-target="sj-sec-drawer">🛡️ 帳號安全隔離說明</button>
              <button type="button" class="tip-btn" data-tip-target="sj-guide-drawer">🔑 永豐期貨 API 開通 4 步驟</button>
              <button type="button" class="tip-btn" data-tip-target="sj-code-drawer">🐍 匯出「${esc(strat.short)}」機器人 (.py)</button>
            </div>

            <div id="sj-sec-drawer" class="tip-drawer" style="margin-bottom:0">
              <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">
                <li><strong>100% 端點物理隔離</strong>：<code>investdog.win</code> 無後端資料庫、不儲存任何人的帳號或憑證。<code>127.0.0.1</code> 永遠只指向<strong>瀏覽者自己當下的裝置</strong>，別人進來網站只會連到他自己的瀏覽器模擬倉，絕對碰不到您的電腦與永豐帳戶！</li>
                <li><strong>強制一次性動態金鑰</strong>：本機橋接器啟動時會自動產生隨機 <code>BRIDGE_TOKEN</code>，所有委託皆須通過金鑰與網域白名單雙重驗證，防止任何其他網頁偽造請求。</li>
                <li><strong>關分頁自動上鎖 ＋ 二次確認</strong>：連線金鑰僅暫存於當次分頁記憶體（<code>sessionStorage</code>），關閉分頁即自動清除；送出實盤／橋接委託前皆須經過二次彈窗確認與單筆口數上限保護。</li>
              </ul>
            </div>

            <div id="sj-guide-drawer" class="tip-drawer" style="margin-bottom:0">
              <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px">
                <li><strong>簽署期貨 API 條款</strong>：登入永豐金證券／大戶投 API 管理中心，分別勾選「期貨 API 下單簽署」（簽署時間須早於測試時間）。</li>
                <li><strong>取得金鑰與憑證</strong>：新增一組勾選「交易權限」的 <code>API Key / Secret Key</code>，並由永豐 eLeader 匯出電腦版 <code>.pfx</code> 憑證。</li>
                <li><strong>完成模擬下單審核</strong>：在您電腦執行 <code>pip install shioaji</code> 並啟動上方下載的 <code>sinopac_shioaji_bridge.py</code>，將終端機印出的安全金鑰貼入上方「連線金鑰」，於週一至週五 08:00–20:00 點擊「✅ 送出永豐 API 開通測試單」，約 5 分鐘審核通過即開通 <code>signed=True</code>！</li>
                <li><strong>微台指小單實盤</strong>：加上 <code>--live --max-lots 1</code> 重啟橋接器，建議先以 <strong>微台 TMFR1（1 點 10 元）</strong> 1 口測試自動進出場。</li>
              </ol>
            </div>
          </div>
        </section>
      </div>

      <!-- 動態生成的 Shioaji Python 機器人抽屜 -->
      <div id="sj-code-drawer" class="tip-drawer" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <strong>🐍 永豐 Shioaji 自動交易腳本（已同步您的回測參數：${esc(spec.shioajiCode)}・${esc(qState.tf)}・${esc(strat.short)}）</strong>
          <div style="display:flex;gap:6px">
            <button type="button" id="sj-copy-code" class="tip-btn">📋 複製程式碼</button>
            <button type="button" id="sj-dl-code" class="tip-btn">⬇ 下載 bot_${spec.id.toLowerCase()}.py</button>
          </div>
        </div>
        <pre id="sj-bot-pre" class="quant-code-pre">${esc(botCode)}</pre>
      </div>

      <!-- 未平倉部位與委託成交明細 -->
      <div class="grid-2" style="margin-bottom:0">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">目前未平倉部位 (${ps.posList.length})</h2>
            <span class="card-meta">依即時台指期報價逐筆試算</span>
          </div>
          ${ps.posList.length === 0
            ? `<p style="color:var(--ink-muted);margin:0;padding:8px 0">目前無未平倉期貨部位，可由上方下單匣買進做多或賣出做空。</p>`
            : `<div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>合約</th>
                      <th>方向 / 口數</th>
                      <th class="right">成交均價</th>
                      <th class="right">目前市價</th>
                      <th class="right">浮動損益</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${ps.posList.map(p => `
                      <tr>
                        <td><strong>${esc(p.spec.shioajiCode)}</strong> <small style="color:var(--ink-muted)">${esc(p.spec.name)}</small></td>
                        <td>${p.dir === 1 ? `<span class="badge-up">多 ${p.absLots} 口</span>` : `<span class="badge-down">空 ${p.absLots} 口</span>`}</td>
                        <td class="right num">${fmtNum(p.avgPrice, 1)}</td>
                        <td class="right num">${fmtNum(p.mkt)}</td>
                        <td class="right num"><strong class="${dirCls(p.pnl)}">${fmtSignedMoney(p.pnl)} 元 (${p.diffPts > 0 ? '+' : ''}${p.diffPts.toFixed(0)}點)</strong></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>`
          }
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">近期委託與平倉紀錄 (${qState.paper.orders.length})</h2>
            <span class="card-meta">本機自動保存</span>
          </div>
          ${qState.paper.orders.length === 0
            ? `<p style="color:var(--ink-muted);margin:0;padding:8px 0">尚無委託紀錄。</p>`
            : `<div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>時間</th>
                      <th>合約</th>
                      <th>買賣</th>
                      <th class="right">成交價</th>
                      <th class="right">已實現損益</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${qState.paper.orders.slice(0, 12).map(o => `
                      <tr>
                        <td class="num" style="color:var(--ink-muted)">${esc(o.time)}</td>
                        <td class="num"><strong>${esc(o.code)}</strong></td>
                        <td>${o.action === 'Buy' ? `<span class="badge-up">買進 ${o.qty}口</span>` : `<span class="badge-down">賣出 ${o.qty}口</span>`}</td>
                        <td class="right num">${fmtNum(o.fillPrice)}</td>
                        <td class="right num ${dirCls(o.realized)}">${fmtSignedMoney(o.realized)} 元</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>`
          }
        </section>
      </div>
    `;
  }

  /* ========================================================================
     事件綁定與自動執行回測
     ======================================================================== */
  async function executeAndRenderBacktest(forceFetch = false) {
    const inst = getActiveInstrument();
    qState.loading = true;
    const runBtn = document.getElementById('bt-run-btn');
    if (runBtn) runBtn.textContent = '運算中...';

    const bars = await loadBars(inst.symbol, qState.tf, forceFetch);
    qState.loading = false;
    if (bars && bars.length >= 10) {
      qState.lastResult = runStrategyBacktest(bars);
    }
    if (qState.app && qState.app.state.section === 'quant') {
      qState.app.renderApp();
    }
  }

  function collectInputsFromDom(root) {
    const p1El = root.querySelector('#bt-p1');
    const p2El = root.querySelector('#bt-p2');
    const lotsEl = root.querySelector('#bt-lots');
    const capEl = root.querySelector('#bt-capital');
    const slEl = root.querySelector('#bt-sl');
    const tpEl = root.querySelector('#bt-tp');
    const trEl = root.querySelector('#bt-trail');
    const slipEl = root.querySelector('#bt-slip');
    const stkEl = root.querySelector('#bt-stock-input');

    if (p1El) qState.p1 = Number(p1El.value) || qState.p1;
    if (p2El) qState.p2 = Number(p2El.value) || qState.p2;
    if (lotsEl) qState.lots = Math.max(1, Number(lotsEl.value) || 1);
    if (capEl) qState.capital = Math.max(10000, Number(capEl.value) || qState.capital);
    if (slEl) qState.stopLossPct = Math.max(0, Number(slEl.value) || 0);
    if (tpEl) qState.takeProfitPct = Math.max(0, Number(tpEl.value) || 0);
    if (trEl) qState.trailingStopPct = Math.max(0, Number(trEl.value) || 0);
    if (slipEl) qState.slippagePts = Math.max(0, Number(slipEl.value) || 0);
    if (stkEl) {
      const q = stkEl.value.trim().toUpperCase();
      const hit = (D.stocks || []).find(s => s.ticker.toUpperCase() === q || s.name.includes(q));
      if (hit) qState.stockTicker = hit.ticker;
    }
  }

  function afterRenderQuant(root) {
    if (!root || qState.app?.state?.section !== 'quant') return;
    const owner = isOwnerUnlocked();
    if (!owner && qState.subMode !== 'backtest') {
      qState.subMode = 'backtest';
    }

    const lockOwnerBtn = root.querySelector('#quant-lock-owner-btn');
    if (lockOwnerBtn) lockOwnerBtn.onclick = () => lockOwnerMode();

    const chgPwBtn = root.querySelector('#quant-change-pw-btn');
    if (chgPwBtn) chgPwBtn.onclick = () => promptCustomOwnerPasscode();

    root.querySelectorAll('[data-q-submode]').forEach(btn => {
      btn.onclick = () => {
        if (!isOwnerUnlocked()) return;
        qState.subMode = btn.dataset.qSubmode;
        if (qState.subMode === 'shioaji') refreshLiveFuturesQuote().then(() => qState.app?.renderApp());
        qState.app?.renderApp();
      };
    });

    if (owner && qState.subMode === 'traffic') {
      window.InvestDogStats?.mountOwnerPanel(root.querySelector('#owner-traffic-panel'));
      return;
    }

    if (!owner || qState.subMode === 'backtest') {
      const targetSel = root.querySelector('#bt-target-type');
      if (targetSel) {
        targetSel.onchange = e => {
          qState.targetType = e.target.value;
          const inst = getActiveInstrument();
          qState.capital = inst.defaultCapital;
          qState.sideMode = inst.isFutures ? 'both' : 'long';
          qState.slippagePts = inst.isFutures ? 1 : 0.5;
          if (inst.isFutures) qState.orderContract = qState.targetType;
          executeAndRenderBacktest(false);
        };
      }

      const stratSel = root.querySelector('#bt-strategy-sel');
      if (stratSel) {
        stratSel.onchange = e => {
          qState.strategyId = e.target.value;
          const st = STRATEGIES[qState.strategyId] || STRATEGIES.ma_cross;
          qState.p1 = st.p1Default;
          qState.p2 = st.p2Default;
          executeAndRenderBacktest(false);
        };
      }

      root.querySelectorAll('[data-bt-tf]').forEach(btn => {
        btn.onclick = () => {
          collectInputsFromDom(root);
          qState.tf = btn.dataset.btTf;
          executeAndRenderBacktest(false);
        };
      });

      root.querySelectorAll('[data-bt-side]').forEach(btn => {
        btn.onclick = () => {
          collectInputsFromDom(root);
          qState.sideMode = btn.dataset.btSide;
          executeAndRenderBacktest(false);
        };
      });

      const runBtn = root.querySelector('#bt-run-btn');
      if (runBtn) {
        runBtn.onclick = () => {
          collectInputsFromDom(root);
          executeAndRenderBacktest(false);
        };
      }

      const stkInp = root.querySelector('#bt-stock-input');
      if (stkInp) {
        stkInp.onkeydown = e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            collectInputsFromDom(root);
            executeAndRenderBacktest(false);
          }
        };
      }

      const gotoSj = root.querySelector('#bt-goto-shioaji');
      if (gotoSj) {
        gotoSj.onclick = () => {
          collectInputsFromDom(root);
          if (qState.targetType !== 'STOCK') qState.orderContract = qState.targetType;
          qState.orderLots = qState.lots;
          qState.subMode = 'shioaji';
          refreshLiveFuturesQuote().then(() => qState.app?.renderApp());
          qState.app?.renderApp();
          setTimeout(() => {
            document.getElementById('sj-code-drawer')?.classList.add('open');
          }, 60);
        };
      }

      if (!qState.lastResult && !qState.loading) {
        executeAndRenderBacktest(false);
      } else if (qState.lastResult) {
        drawBacktestCharts(qState.lastResult);
      }
    } else {
      // Shioaji / Paper Futures Mode bindings
      root.querySelectorAll('[data-sj-backend]').forEach(btn => {
        btn.onclick = () => { qState.execBackend = btn.dataset.sjBackend; qState.app?.renderApp(); };
      });

      root.querySelectorAll('[data-sj-contract]').forEach(btn => {
        btn.onclick = () => {
          qState.orderContract = btn.dataset.sjContract;
          qState.orderPrice = Math.round(getFuturesLivePrice(qState.orderContract));
          qState.app?.renderApp();
        };
      });

      const ptSel = root.querySelector('#sj-price-type');
      if (ptSel) {
        ptSel.onchange = e => {
          qState.orderPriceType = e.target.value;
          qState.orderPrice = Math.round(getFuturesLivePrice(qState.orderContract));
          qState.app?.renderApp();
        };
      }

      const pInp = root.querySelector('#sj-order-price');
      if (pInp) pInp.onchange = e => { qState.orderPrice = Number(e.target.value) || 0; };
      const lInp = root.querySelector('#sj-order-lots');
      if (lInp) lInp.onchange = e => { qState.orderLots = Math.max(1, Number(e.target.value) || 1); qState.app?.renderApp(); };

      const refBtn = root.querySelector('#sj-refresh-quote');
      if (refBtn) {
        refBtn.onclick = async () => {
          refBtn.textContent = '更新中...';
          await refreshLiveFuturesQuote();
          qState.app?.renderApp();
        };
      }

      async function handleOrder(action) {
        const lots = Math.max(1, Number(root.querySelector('#sj-order-lots')?.value) || qState.orderLots);
        const price = Number(root.querySelector('#sj-order-price')?.value) || qState.orderPrice;
        qState.orderLots = lots;
        qState.orderPrice = price;
        const spec = FUTURES_SPECS[qState.orderContract] || FUTURES_SPECS.TMF;

        if (qState.execBackend === 'bridge') {
          const curTok = root.querySelector('#sj-bridge-token')?.value.trim() || qState.bridgeToken;
          qState.bridgeToken = curTok;
          saveBridge();
          if (!qState.bridgeToken) {
            qState.bridgeMsg = '🔒 安全保護：請先在右側填入您電腦終端機印出的「連線金鑰 (BRIDGE_TOKEN)」才能向永豐橋接器送單。';
            qState.app?.renderApp();
            return;
          }
          const modeLabel = qState.bridgeStatus?.simulation === false ? '【正式實盤下單】' : '【永豐官方模擬】';
          const sideLabel = action === 'Buy' ? '買進做多 (Buy)' : '賣出做空 (Sell)';
          const priceLabel = qState.orderPriceType === 'LMT' ? `限價 ${price} 點` : `${qState.orderPriceType} 市價`;
          const okConfirm = window.confirm(`${modeLabel} 二次安全確認：\n\n合約：${spec.fullName}\n方向：${sideLabel}\n數量：${lots} 口\n價格：${priceLabel}\n\n確定要送出委託至您本機的永豐 Shioaji 嗎？`);
          if (!okConfirm) return;

          try {
            qState.bridgeMsg = `正在送出永豐 Shioaji 委託 (${spec.shioajiCode} ${action} ${lots}口)...`;
            qState.app?.renderApp();
            const r = await callLocalBridge('/order', 'POST', {
              code: spec.shioajiCode,
              action,
              quantity: lots,
              price: qState.orderPriceType === 'LMT' ? price : 0,
              priceType: qState.orderPriceType,
              orderType: qState.orderPriceType === 'LMT' ? 'ROD' : 'IOC',
              octype: 'Auto'
            });
            qState.bridgeMsg = r.ok
              ? `✅ 永豐 Shioaji 委託已送出：${r.contract} ${action} ${lots}口｜狀態 ${r.status} (ID: ${r.orderId})`
              : `⚠ 永豐橋接回報：${r.error || '委託失敗'}`;
          } catch (_) {
            qState.bridgeMsg = '⚠ 無法連線至您本機橋接器 (127.0.0.1:8787)，請確認已在您自己電腦啟動 sinopac_shioaji_bridge.py。';
          }
          qState.app?.renderApp();
          return;
        }

        executePaperFuturesOrder(qState.orderContract, action, lots, qState.orderPriceType, price);
        qState.bridgeMsg = `✅ 模擬成交：${spec.shioajiCode} ${action === 'Buy' ? '買進做多' : '賣出做空'} ${lots} 口 @ ${fmtNum(qState.paper.orders[0]?.fillPrice)} 點`;
        qState.app?.renderApp();
      }

      const buyBtn = root.querySelector('#sj-buy-btn');
      if (buyBtn) buyBtn.onclick = () => handleOrder('Buy');
      const sellBtn = root.querySelector('#sj-sell-btn');
      if (sellBtn) sellBtn.onclick = () => handleOrder('Sell');

      const revBtn = root.querySelector('#sj-reverse-btn');
      if (revBtn) {
        revBtn.onclick = () => {
          const cur = qState.paper.positions[qState.orderContract];
          if (!cur || !cur.qty) {
            qState.bridgeMsg = '目前該合約無持倉可反手，請直接點買進或賣出。';
            qState.app?.renderApp();
            return;
          }
          const action = cur.qty > 0 ? 'Sell' : 'Buy';
          const doubleLots = Math.abs(cur.qty) * 2;
          executePaperFuturesOrder(qState.orderContract, action, doubleLots, 'MKT', 0, '一鍵反手');
          const nextPos = qState.paper.positions[qState.orderContract];
          qState.bridgeMsg = `⇄ 已完成一鍵反手：目前持${(nextPos?.qty || 0) > 0 ? '多' : '空'} ${Math.abs(nextPos?.qty || 0)} 口`;
          qState.app?.renderApp();
        };
      }

      const flatBtn = root.querySelector('#sj-flatten-btn');
      if (flatBtn) {
        flatBtn.onclick = () => {
          const keys = Object.keys(qState.paper.positions);
          if (!keys.length) {
            qState.bridgeMsg = '目前無未平倉部位。';
            qState.app?.renderApp();
            return;
          }
          keys.forEach(k => {
            const p = qState.paper.positions[k];
            if (p && p.qty) {
              executePaperFuturesOrder(k, p.qty > 0 ? 'Sell' : 'Buy', Math.abs(p.qty), 'MKT', 0, '全部平倉');
            }
          });
          qState.bridgeMsg = '✕ 已將所有未平倉期貨部位市價全數平倉。';
          qState.app?.renderApp();
        };
      }

      const resetBtn = root.querySelector('#sj-reset-paper');
      if (resetBtn) {
        resetBtn.onclick = () => {
          qState.paper = { initialCapital: 500000, cash: 500000, realizedPnl: 0, positions: {}, orders: [] };
          savePaper();
          qState.bridgeMsg = '已重置站內模擬期貨帳戶為 500,000 元。';
          qState.app?.renderApp();
        };
      }

      const urlInp = root.querySelector('#sj-bridge-url');
      const tokInp = root.querySelector('#sj-bridge-token');
      const lockBtn = root.querySelector('#sj-lock-bridge');
      if (lockBtn) {
        lockBtn.onclick = () => {
          qState.bridgeToken = '';
          qState.bridgeStatus = null;
          qState.execBackend = 'paper';
          saveBridge();
          qState.bridgeMsg = '🔒 已清除本機連線金鑰並鎖定實盤橋接，切回安全模擬倉。';
          qState.app?.renderApp();
        };
      }

      const pingBtn = root.querySelector('#sj-ping-bridge');
      if (pingBtn) {
        pingBtn.onclick = async () => {
          if (urlInp) qState.bridgeUrl = urlInp.value.trim() || 'http://127.0.0.1:8787';
          if (tokInp) qState.bridgeToken = tokInp.value.trim();
          saveBridge();
          if (!qState.bridgeToken) {
            qState.bridgeStatus = null;
            qState.bridgeMsg = '🔒 請先填入您電腦啟動 sinopac_shioaji_bridge.py 時印出的「安全金鑰 (BRIDGE_TOKEN)」。';
            qState.app?.renderApp();
            return;
          }
          pingBtn.textContent = '驗證中...';
          try {
            const st = await callLocalBridge('/health', 'GET');
            qState.bridgeStatus = st.ok !== undefined ? st : null;
            qState.bridgeMsg = st.ok
              ? `✅ 已安全驗證連線永豐 Shioaji (${st.shioajiVersion})｜模式：${st.mode}｜期貨簽署 signed=${st.signed}`
              : `⚠ 本機橋接器回應：${st.error}`;
          } catch (_) {
            qState.bridgeStatus = null;
            qState.bridgeMsg = '尚未偵測到您本機 127.0.0.1:8787 橋接服務（別人不會連到您的電腦，僅限您自己本機啟動時才可連線）。';
          }
          qState.app?.renderApp();
        };
      }

      const testBtn = root.querySelector('#sj-run-apitest');
      if (testBtn) {
        testBtn.onclick = async () => {
          if (urlInp) qState.bridgeUrl = urlInp.value.trim() || 'http://127.0.0.1:8787';
          if (tokInp) qState.bridgeToken = tokInp.value.trim();
          saveBridge();
          testBtn.textContent = '送出測試中...';
          try {
            const spec = FUTURES_SPECS[qState.orderContract] || FUTURES_SPECS.TMF;
            const r = await callLocalBridge('/verify-futures-test', 'POST', {
              code: spec.shioajiCode,
              refPrice: getFuturesLivePrice(qState.orderContract)
            });
            qState.bridgeMsg = r.ok ? `✅ ${r.note}` : `⚠ 測試單未成功：${r.error}`;
          } catch (_) {
            qState.bridgeMsg = '請先在您電腦啟動 python3 sinopac_shioaji_bridge.py（預設即為永豐官方模擬測試模式），再點此按鈕即可一鍵完成 API 下單審核！';
          }
          qState.app?.renderApp();
        };
      }

      const copyBtn = root.querySelector('#sj-copy-code');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(generateShioajiBotCode());
            copyBtn.textContent = '✅ 已複製！';
            setTimeout(() => { copyBtn.textContent = '📋 複製程式碼'; }, 1800);
          } catch (_) {}
        };
      }

      const dlBtn = root.querySelector('#sj-dl-code');
      if (dlBtn) {
        dlBtn.onclick = () => {
          const code = generateShioajiBotCode();
          const blob = new Blob([code], { type: 'text/x-python;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `sinopac_futures_bot_${qState.orderContract.toLowerCase()}.py`;
          a.click();
          URL.revokeObjectURL(a.href);
        };
      }

      const dlBridgeBtn = root.querySelector('#sj-dl-bridge');
      if (dlBridgeBtn) {
        dlBridgeBtn.onclick = () => {
          const blob = new Blob([getBridgePythonSource()], { type: 'text/x-python;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'sinopac_shioaji_bridge.py';
          a.click();
          URL.revokeObjectURL(a.href);
        };
      }
    }
  }

  function getBridgePythonSource() {
    return [
      '#!/usr/bin/env python3',
      '# -*- coding: utf-8 -*-',
      '"""InvestDog x 永豐金 Shioaji 期貨本機安全橋接伺服器 (預設僅監聽本機 127.0.0.1:8787)"""',
      'import argparse, hmac, json, os, secrets, time',
      'from http.server import BaseHTTPRequestHandler, HTTPServer',
      'try:',
      '    import shioaji as sj',
      'except ImportError:',
      '    sj = None',
      '',
      'ALLOWED_ORIGINS = {"https://investdog.win", "https://www.investdog.win", "http://localhost:8080", "http://127.0.0.1:8080"}',
      '',
      'class ShioajiGateway:',
      '    def __init__(self, live_mode=False, max_lots=3):',
      '        self.live_mode = live_mode',
      '        self.max_lots = max_lots',
      '        self.api = None',
      '        self.logged_in = False',
      '        self.ca_activated = False',
      '        self.last_error = ""',
      '',
      '    def connect(self):',
      '        if sj is None:',
      '            self.last_error = "請先執行: pip install shioaji"',
      '            return self.status()',
      '        ak = os.environ.get("SINOPAC_API_KEY", "").strip()',
      '        sk = os.environ.get("SINOPAC_SECRET_KEY", "").strip()',
      '        if not ak or not sk:',
      '            self.last_error = "請先設定環境變數 SINOPAC_API_KEY 與 SINOPAC_SECRET_KEY"',
      '            return self.status()',
      '        try:',
      '            self.api = sj.Shioaji(simulation=not self.live_mode)',
      '            self.api.login(api_key=ak, secret_key=sk)',
      '            self.logged_in = True',
      '            self.last_error = ""',
      '            if self.live_mode:',
      '                cp = os.environ.get("SINOPAC_CA_PATH", "").strip()',
      '                pw = os.environ.get("SINOPAC_CA_PASSWD", "").strip()',
      '                pid = os.environ.get("SINOPAC_PERSON_ID", "").strip()',
      '                if cp and pw:',
      '                    kw = {"ca_path": cp, "ca_passwd": pw}',
      '                    if pid: kw["person_id"] = pid',
      '                    self.api.activate_ca(**kw)',
      '                    self.ca_activated = True',
      '        except Exception as exc:',
      '            self.logged_in = False',
      '            self.last_error = str(exc)',
      '        return self.status()',
      '',
      '    def get_contract(self, code):',
      '        code = code.upper().strip()',
      '        if hasattr(self.api, "contracts") and hasattr(self.api.contracts, "get"):',
      '            c = self.api.contracts.get(code)',
      '            if c is not None: return c',
      '        return getattr(self.api.Contracts.Futures, code[:3])[code]',
      '',
      '    def status(self):',
      '        acc = getattr(self.api, "futopt_account", None) if self.logged_in else None',
      '        return {',
      '            "ok": self.logged_in,',
      '            "shioajiVersion": getattr(sj, "__version__", "not-installed"),',
      '            "mode": "LIVE (正式實盤)" if self.live_mode else "SIMULATION (永豐官方模擬)",',
      '            "simulation": not self.live_mode,',
      '            "caActivated": self.ca_activated,',
      '            "maxLots": self.max_lots,',
      '            "signed": getattr(acc, "signed", None) if acc else None,',
      '            "error": self.last_error,',
      '        }',
      '',
      '    def place_futures_order(self, code, action_str, quantity, price=0.0, price_type_str="MKT", order_type_str="IOC", octype_str="Auto"):',
      '        if not self.logged_in: self.connect()',
      '        if not self.logged_in: return {"ok": False, "error": self.last_error}',
      '        qty = int(quantity)',
      '        if qty <= 0 or qty > self.max_lots:',
      '            return {"ok": False, "error": f"委託口數 {qty} 超過本機安全上限 ({self.max_lots} 口)"}',
      '        if self.live_mode and not self.ca_activated:',
      '            return {"ok": False, "error": "正式環境下單前須設定 SINOPAC_CA_PATH 與 SINOPAC_CA_PASSWD"}',
      '        contract = self.get_contract(code)',
      '        act_enum = getattr(sj, "Action", None) or sj.constant.Action',
      '        pt_enum = getattr(sj, "FuturesPriceType", None) or sj.constant.FuturesPriceType',
      '        ot_enum = getattr(sj, "OrderType", None) or sj.constant.OrderType',
      '        oc_enum = getattr(sj, "FuturesOCType", None) or sj.constant.FuturesOCType',
      '        action = act_enum.Buy if action_str.lower() == "buy" else act_enum.Sell',
      '        pt = getattr(pt_enum, price_type_str.upper(), pt_enum.LMT)',
      '        ot = getattr(ot_enum, order_type_str.upper(), ot_enum.ROD)',
      '        if price_type_str.upper() in ("MKT", "MKP") and order_type_str.upper() == "ROD": ot = ot_enum.IOC',
      '        oc = getattr(oc_enum, octype_str, oc_enum.Auto)',
      '        order_cls = getattr(sj, "FuturesOrder", None) or self.api.Order',
      '        order = order_cls(action=action, price=float(price), quantity=qty, price_type=pt, order_type=ot, octype=oc, account=self.api.futopt_account)',
      '        trade = self.api.place_order(contract, order)',
      '        st = getattr(trade, "status", None)',
      '        return {"ok": True, "contract": getattr(contract, "code", code), "status": str(getattr(st, "status", "PendingSubmit")), "orderId": str(getattr(st, "id", ""))}',
      '',
      '    def run_api_test(self, code="TMFR1", ref_price=36000.0):',
      '        if self.live_mode: return {"ok": False, "error": "API 測試請於不加 --live 的模擬模式執行"}',
      '        self.connect()',
      '        if not self.logged_in: return {"ok": False, "error": self.last_error}',
      '        time.sleep(1.2)',
      '        res = self.place_futures_order(code, "Buy", 1, round(ref_price * 0.96), "LMT", "ROD", "Auto")',
      '        res["note"] = "已送出模擬期貨委託測試單！請等約 5 分鐘後確認 futopt_account.signed == True。"',
      '        return res',
      '',
      'GATEWAY = None',
      'BRIDGE_TOKEN = ""',
      '',
      'class BridgeHandler(BaseHTTPRequestHandler):',
      '    def _cors(self):',
      '        org = self.headers.get("Origin", "")',
      '        allow = org if org in ALLOWED_ORIGINS or org.startswith("http://localhost") else "https://investdog.win"',
      '        self.send_header("Access-Control-Allow-Origin", allow)',
      '        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")',
      '        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token")',
      '        self.send_header("Access-Control-Allow-Private-Network", "true")',
      '    def _reply(self, code, payload):',
      '        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")',
      '        self.send_response(code); self.send_header("Content-Type", "application/json; charset=utf-8"); self._cors(); self.end_headers(); self.wfile.write(body)',
      '    def _auth(self):',
      '        org = self.headers.get("Origin", "").strip()',
      '        if org and not (org in ALLOWED_ORIGINS or org.startswith("http://localhost:") or org.startswith("http://127.0.0.1:")):',
      '            self._reply(403, {"ok": False, "error": "拒絕未授權網域"}); return False',
      '        tok = self.headers.get("X-Bridge-Token", "").strip()',
      '        if not BRIDGE_TOKEN or not tok or not hmac.compare_digest(tok, BRIDGE_TOKEN):',
      '            self._reply(401, {"ok": False, "error": "連線金鑰驗證失敗，請填入終端機印出的 BRIDGE_TOKEN"}); return False',
      '        return True',
      '    def do_OPTIONS(self): self.send_response(204); self._cors(); self.end_headers()',
      '    def do_GET(self):',
      '        if not self._auth(): return',
      '        if self.path.startswith("/health"): self._reply(200, GATEWAY.status())',
      '        else: self._reply(404, {"ok": False})',
      '    def do_POST(self):',
      '        if not self._auth(): return',
      '        ln = int(self.headers.get("Content-Length", "0") or 0)',
      '        data = json.loads(self.rfile.read(ln).decode("utf-8")) if ln > 0 else {}',
      '        if self.path.startswith("/order"):',
      '            r = GATEWAY.place_futures_order(str(data.get("code", "TMFR1")), str(data.get("action", "Buy")), int(data.get("quantity", 1)), float(data.get("price", 0)), str(data.get("priceType", "MKT")), str(data.get("orderType", "IOC")), str(data.get("octype", "Auto")))',
      '            self._reply(200 if r.get("ok") else 400, r)',
      '        elif self.path.startswith("/verify-futures-test"):',
      '            r = GATEWAY.run_api_test(str(data.get("code", "TMFR1")), float(data.get("refPrice", 36000)))',
      '            self._reply(200 if r.get("ok") else 400, r)',
      '        else: self._reply(404, {"ok": False})',
      '',
      'if __name__ == "__main__":',
      '    p = argparse.ArgumentParser()',
      '    p.add_argument("--host", default="127.0.0.1")',
      '    p.add_argument("--port", type=int, default=8787)',
      '    p.add_argument("--live", action="store_true")',
      '    p.add_argument("--max-lots", type=int, default=3)',
      '    args = p.parse_args()',
      '    if args.host not in ("127.0.0.1", "localhost"): raise SystemExit("僅限綁定本機 127.0.0.1")',
      '    BRIDGE_TOKEN = os.environ.get("BRIDGE_TOKEN", "").strip() or secrets.token_urlsafe(18)',
      '    GATEWAY = ShioajiGateway(live_mode=args.live, max_lots=args.max_lots)',
      '    if os.environ.get("SINOPAC_API_KEY"): GATEWAY.connect()',
      '    print("=" * 68)',
      '    print(f"[InvestDog Shioaji Bridge] http://{args.host}:{args.port} | live={args.live} | max_lots={args.max_lots}")',
      '    print(f"[安全連線金鑰 BRIDGE_TOKEN] {BRIDGE_TOKEN}")',
      '    print("=" * 68)',
      '    HTTPServer((args.host, args.port), BridgeHandler).serve_forever()'
    ].join('\n');
  }

  function openWithTicker(ticker) {
    if (ticker && stockMap.has(ticker)) {
      qState.targetType = 'STOCK';
      qState.stockTicker = ticker;
      qState.tf = '1D';
      qState.sideMode = 'long';
      qState.capital = 1000000;
      qState.slippagePts = 0.5;
      qState.subMode = 'backtest';
      qState.lastResult = null;
    }
    if (qState.app) {
      qState.app.navigate('quant');
    }
  }

  function init(appHooks) {
    qState.app = appHooks;
    window.addEventListener('resize', () => {
      if (qState.app?.state?.section === 'quant' && qState.subMode === 'backtest' && qState.lastResult) {
        drawBacktestCharts(qState.lastResult);
      }
    });
  }

  window.InvestDogQuant = {
    init,
    renderQuantView,
    afterRenderQuant,
    openWithTicker,
    isOwnerUnlocked,
    openOwnerAuthModal,
    lockOwnerMode
  };
})();
