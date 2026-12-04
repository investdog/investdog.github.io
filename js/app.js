/* ==========================================================================
   InvestDog — 互動應用邏輯與視圖渲染引擎（串接 TWSE / TPEx 自動同步資料）
   ========================================================================== */

(function () {
  const D = window.INVESTDOG_DATA;

  const state = {
    section: 'focus',
    subView: 'market',
    themeSlug: 'cowos',
    themeViewMode: 'cards',
    themeCategory: '全部',
    themeSearch: '',
    klineRange: 30,
    sectorMode: 'themes',
    sectorPeriod: 'pct',
    heatGroup: 'themes',
    heatPeriod: 'pct',
    moverSort: 'pct_desc',
    moverMarket: '全部',
    calFilter: '全部',
    screenerSelected: ['ma20_up', 'vol_15', 'rev_25'],
    screenerLogic: 'AND',
    screenerMarket: '全部',
    screenerCols: 'quote',
    noteFilter: '全部',
    watchlistStocks: JSON.parse(localStorage.getItem('investdog_watch_stocks') || '["2330","2454","2383","6515","6223"]'),
    watchlistThemes: JSON.parse(localStorage.getItem('investdog_watch_themes') || '["cowos","testing-interface","cpo-silicon-photonics"]'),
    customNotes: JSON.parse(localStorage.getItem('investdog_custom_notes') || '[]'),
    theme: localStorage.getItem('investdog_theme') || 'dark'
  };

  function fmtPct(val) {
    const num = Number(val);
    const sign = num > 0 ? '+' : '';
    return `${sign}${num.toFixed(2)}%`;
  }

  function dirClass(val) {
    if (val > 0) return 'up';
    if (val < 0) return 'down';
    return 'flat';
  }

  function badgeClass(val) {
    if (val > 0) return 'badge-up';
    if (val < 0) return 'badge-down';
    return 'badge-flat';
  }

  function heatColor(pct) {
    if (pct >= 6) return { bg: 'var(--heat-up-4)', lightInk: false };
    if (pct >= 3.5) return { bg: 'var(--heat-up-3)', lightInk: false };
    if (pct >= 1.5) return { bg: 'var(--heat-up-2)', lightInk: false };
    if (pct > 0) return { bg: 'var(--heat-up-1)', lightInk: true };
    if (pct === 0) return { bg: 'var(--heat-flat)', lightInk: true };
    if (pct > -1.5) return { bg: 'var(--heat-down-1)', lightInk: true };
    if (pct > -3.5) return { bg: 'var(--heat-down-2)', lightInk: false };
    if (pct > -6) return { bg: 'var(--heat-down-3)', lightInk: false };
    return { bg: 'var(--heat-down-4)', lightInk: false };
  }

  function getStock(ticker) {
    return D.stocks.find(s => s.ticker === ticker);
  }

  function getTheme(slug) {
    return D.themes.find(t => t.slug === slug);
  }

  function isStockStarred(ticker) {
    return state.watchlistStocks.includes(ticker);
  }

  function toggleStockStar(ticker, ev) {
    if (ev) ev.stopPropagation();
    const idx = state.watchlistStocks.indexOf(ticker);
    if (idx >= 0) state.watchlistStocks.splice(idx, 1);
    else state.watchlistStocks.push(ticker);
    localStorage.setItem('investdog_watch_stocks', JSON.stringify(state.watchlistStocks));
    renderApp();
  }

  function isThemeStarred(slug) {
    return state.watchlistThemes.includes(slug);
  }

  function toggleThemeStar(slug, ev) {
    if (ev) ev.stopPropagation();
    const idx = state.watchlistThemes.indexOf(slug);
    if (idx >= 0) state.watchlistThemes.splice(idx, 1);
    else state.watchlistThemes.push(slug);
    localStorage.setItem('investdog_watch_themes', JSON.stringify(state.watchlistThemes));
    renderApp();
  }

  function renderSparkline(arr, pctChange, width = 84, height = 26) {
    if (!arr || arr.length < 2) return '';
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const span = max - min || 1;
    const pts = arr.map((v, i) => {
      const x = ((i / (arr.length - 1)) * (width - 4) + 2).toFixed(1);
      const y = (height - 3 - ((v - min) / span) * (height - 6)).toFixed(1);
      return `${x},${y}`;
    }).join(' ');
    const stroke = pctChange > 0 ? 'var(--up-text)' : pctChange < 0 ? 'var(--down-text)' : 'var(--flat-text)';
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <polyline fill="none" stroke="${stroke}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
    </svg>`;
  }

  function applyTheme() {
    if (state.theme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.innerHTML = state.theme === 'light'
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
      btn.title = state.theme === 'light' ? '切換至夜晚模式' : '切換至日間模式';
    }
  }

  function navigate(section, subView, slug) {
    state.section = section;
    if (subView) state.subView = subView;
    if (slug) state.themeSlug = slug;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderApp();
  }

  function renderNav() {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.section === state.section);
    });

    const stamp = document.getElementById('header-data-stamp');
    if (stamp) {
      stamp.textContent = `資料日 ${D.DATA_DATE} 盤後（官方自動同步）`;
    }

    const subEl = document.getElementById('subnav-pills');
    if (!subEl) return;

    let pillsHtml = '';
    if (state.section === 'focus') {
      const tabs = [
        { id: 'market', label: '大盤總覽' },
        { id: 'heatmap', label: '題材熱力圖' },
        { id: 'movers', label: '強勢股排行' },
        { id: 'calendar', label: '市場行事曆' }
      ];
      pillsHtml = tabs.map(t =>
        `<button class="sub-pill ${state.subView === t.id ? 'active' : ''}" data-sub="${t.id}">${t.label}</button>`
      ).join('');
    } else if (state.section === 'themes') {
      pillsHtml = `
        <button class="sub-pill ${state.subView !== 'detail' && state.themeViewMode === 'cards' ? 'active' : ''}" data-action="theme-cards">依產業與供應鏈瀏覽</button>
        <button class="sub-pill ${state.subView !== 'detail' && state.themeViewMode === 'table' ? 'active' : ''}" data-action="theme-table">題材市場表現排行</button>
        ${state.subView === 'detail' ? `<span class="sub-pill active">題材深度：${getTheme(state.themeSlug)?.name || ''}</span>` : ''}
      `;
    } else if (state.section === 'screener') {
      pillsHtml = `<span class="sub-pill active">多因子量化條件選股</span>`;
    } else if (state.section === 'notes') {
      pillsHtml = `<span class="sub-pill active">InvestDog 投研筆記與個人備忘</span>`;
    } else if (state.section === 'watchlist') {
      pillsHtml = `<span class="sub-pill active">我的自選股與追蹤題材（${state.watchlistStocks.length} 檔個股・${state.watchlistThemes.length} 項題材）</span>`;
    }
    subEl.innerHTML = pillsHtml;

    subEl.querySelectorAll('[data-sub]').forEach(b => {
      b.addEventListener('click', () => {
        state.subView = b.dataset.sub;
        renderApp();
      });
    });
    const btnCards = subEl.querySelector('[data-action="theme-cards"]');
    if (btnCards) btnCards.addEventListener('click', () => { state.subView = 'list'; state.themeViewMode = 'cards'; renderApp(); });
    const btnTable = subEl.querySelector('[data-action="theme-table"]');
    if (btnTable) btnTable.addEventListener('click', () => { state.subView = 'list'; state.themeViewMode = 'table'; renderApp(); });
  }

  function renderMarketOverview() {
    const m = D.marketSummary;
    const totalFirms = m.upCount + m.flatCount + m.downCount;
    const upPct = ((m.upCount / Math.max(1, totalFirms)) * 100).toFixed(1);
    const flatPct = ((m.flatCount / Math.max(1, totalFirms)) * 100).toFixed(1);
    const downPct = ((m.downCount / Math.max(1, totalFirms)) * 100).toFixed(1);

    let gainersRows = '';
    let losersRows = '';
    if (state.sectorMode === 'themes') {
      const sorted = [...D.themes].sort((a, b) => b[state.sectorPeriod] - a[state.sectorPeriod]);
      gainersRows = sorted.slice(0, 6).map(t => {
        const codes = [...t.chain.up.tickers, ...t.chain.mid.tickers];
        const leader = codes.map(getStock).filter(Boolean).sort((a, b) => b.pct - a.pct)[0];
        return `<tr class="clickable" data-open-theme="${t.slug}">
          <td><span class="stock-name">${t.name}</span><span class="sub-cell">${t.category}</span></td>
          <td class="right num ${dirClass(t[state.sectorPeriod])}">${fmtPct(t[state.sectorPeriod])}</td>
          <td class="right">${leader ? `${leader.name} <span class="num ${dirClass(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</td>
          <td class="right num">${t.turnoverB.toFixed(1)} 億</td>
        </tr>`;
      }).join('');
      losersRows = [...sorted].reverse().slice(0, 5).map(t => {
        const codes = [...t.chain.up.tickers, ...t.chain.mid.tickers];
        const leader = codes.map(getStock).filter(Boolean).sort((a, b) => a.pct - b.pct)[0];
        return `<tr class="clickable" data-open-theme="${t.slug}">
          <td><span class="stock-name">${t.name}</span><span class="sub-cell">${t.category}</span></td>
          <td class="right num ${dirClass(t[state.sectorPeriod])}">${fmtPct(t[state.sectorPeriod])}</td>
          <td class="right">${leader ? `${leader.name} <span class="num ${dirClass(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</td>
          <td class="right num">${t.turnoverB.toFixed(1)} 億</td>
        </tr>`;
      }).join('');
    } else {
      gainersRows = D.officialSectors.gainers.slice(0, 6).map(s => `
        <tr>
          <td><span class="stock-name">${s.name}</span><span class="sub-cell">${s.upDown}</span></td>
          <td class="right num ${dirClass(s[state.sectorPeriod])}">${fmtPct(s[state.sectorPeriod])}</td>
          <td class="right num ${dirClass(s.pct)}">${s.leader}</td>
          <td class="right num">證交所類股指數</td>
        </tr>
      `).join('');
      losersRows = D.officialSectors.losers.map(s => `
        <tr>
          <td><span class="stock-name">${s.name}</span><span class="sub-cell">${s.upDown}</span></td>
          <td class="right num ${dirClass(s[state.sectorPeriod])}">${fmtPct(s[state.sectorPeriod])}</td>
          <td class="right num ${dirClass(s.pct)}">${s.leader}</td>
          <td class="right num">證交所類股指數</td>
        </tr>
      `).join('');
    }

    const maxBucket = Math.max(1, ...m.returnBuckets.map(b => b.count));
    const histHtml = m.returnBuckets.map(b => {
      const h = Math.max(6, Math.round((b.count / maxBucket) * 92));
      const color = b.type === 'up' ? 'var(--up-text)' : b.type === 'down' ? 'var(--down-text)' : 'var(--flat-text)';
      return `<div class="hist-col">
        <span class="num" style="font-size:11px;color:var(--ink-muted)">${b.count}</span>
        <div class="hist-bar" style="height:${h}px;background:${color};opacity:0.85"></div>
        <span class="num" style="font-size:11px;color:var(--ink-secondary)">${b.label}</span>
      </div>`;
    }).join('');

    const maxF = Math.max(1, ...m.foreign20D.map(v => Math.abs(v)));
    const foreignBars = m.foreign20D.map((v, idx) => {
      const h = Math.max(4, Math.round((Math.abs(v) / maxF) * 44));
      const col = v >= 0 ? 'var(--up-text)' : 'var(--down-text)';
      return `<div title="第 ${idx + 1} 日：${v > 0 ? '+' : ''}${v} 億" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:52px">
        <div style="width:100%;height:${h}px;background:${col};border-radius:2px"></div>
      </div>`;
    }).join('');

    const topMcap = [...D.stocks].sort((a, b) => b.mcapB - a.mcapB).slice(0, 8);
    const topTurn = [...D.stocks].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 8);
    const chgSign = m.change > 0 ? '+' : '';

    return `
      <div class="page-header">
        <div class="page-eyebrow">
          <span>InvestDog・TWSE / TPEx 官方盤後數據直連</span>
          <span>｜</span>
          <span>最後同步：${D.SYNCED_AT || D.DATA_DATE}</span>
        </div>
        <h1 class="page-title">${m.date.slice(5).replace('-', '/')} 盤後：加權指數 <span class="num ${dirClass(m.pct)}">${fmtPct(m.pct)}</span>，共 ${m.upThemesCount} 個核心題材收紅</h1>
        <p class="page-subtitle">加權指數收在 <strong class="num">${m.index.toLocaleString()}</strong> 點（<span class="num ${dirClass(m.change)}">${chgSign}${m.change}</span> 點）；上市櫃總成交值 <strong class="num">${m.turnoverTrillion} 兆元</strong>，量比 <strong class="num">${m.volRatio} 倍</strong>。</p>
      </div>

      <section class="kpi-grid" aria-label="大盤核心指標">
        <div class="kpi-tile">
          <div class="kpi-label"><span>加權指數 TAIEX</span><span class="${badgeClass(m.pct)} num">${fmtPct(m.pct)}</span></div>
          <div class="kpi-value num ${dirClass(m.change)}">${m.index.toLocaleString()}</div>
          <div class="kpi-foot"><span>漲跌 <strong class="num ${dirClass(m.change)}">${chgSign}${m.change}</strong></span><span class="num">高 ${m.high.toLocaleString()} / 低 ${m.low.toLocaleString()}</span></div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>上市櫃總成交值</span><span class="tag-pill accent num">量比 ${m.volRatio}x</span></div>
          <div class="kpi-value num">${m.turnoverTrillion} 兆</div>
          <div class="kpi-foot"><span>20 日均量基準 <strong class="num">${m.avg20TurnoverTrillion} 兆</strong></span><span>官方盤後彙整</span></div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>普通股上漲／平盤／下跌</span><span class="num">漲停 ${m.limitUp} 家</span></div>
          <div class="kpi-value num"><span class="up">${m.upCount}</span> / <span class="flat">${m.flatCount}</span> / <span class="down">${m.downCount}</span></div>
          <div>
            <div class="breadth-bar" title="上漲 ${upPct}% / 平盤 ${flatPct}% / 下跌 ${downPct}%">
              <div class="breadth-seg-up" style="width:${upPct}%"></div>
              <div class="breadth-seg-flat" style="width:${flatPct}%"></div>
              <div class="breadth-seg-down" style="width:${downPct}%"></div>
            </div>
          </div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>三大法人合計 & 領頭題材</span><span class="num ${dirClass(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0)}">${(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0) > 0 ? '+' : ''}${(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0)} 億</span></div>
          <div class="kpi-value num">${m.strongestTheme.name}</div>
          <div class="kpi-foot">
            <a href="#theme" data-open-theme="${m.strongestTheme.slug}" style="cursor:pointer">平均漲幅 <strong class="${dirClass(m.strongestTheme.pct)}">${fmtPct(m.strongestTheme.pct)}</strong>・查看供應鏈 ›</a>
          </div>
        </div>
      </section>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">加權指數真實歷史 K 線與量能結構</h2>
              <div id="kline-readout" class="card-meta num" style="margin-top:3px">移動滑鼠至圖表可檢視證交所每日真實開高低收、MA5 / MA20 與成交值</div>
            </div>
            <div class="seg-group" role="group" aria-label="K線區間切換">
              <button class="seg-btn ${state.klineRange === 15 ? 'active' : ''}" data-krange="15">近 15 日</button>
              <button class="seg-btn ${state.klineRange === 30 ? 'active' : ''}" data-krange="30">近 30 日</button>
              <button class="seg-btn ${state.klineRange === 60 ? 'active' : ''}" data-krange="60">近 60 日</button>
            </div>
          </div>
          <div style="width:100%;position:relative">
            <canvas id="taiex-canvas" height="275" style="width:100%;height:275px;display:block;cursor:crosshair"></canvas>
          </div>
          <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--ink-muted)">
            <span><i style="display:inline-block;width:10px;height:3px;background:var(--ma-5);vertical-align:middle;margin-right:4px"></i>5 日均線 (MA5)</span>
            <span><i style="display:inline-block;width:10px;height:3px;background:var(--ma-20);vertical-align:middle;margin-right:4px"></i>20 日月線 (MA20)</span>
            <span>昨收 <strong class="num">${m.prevClose.toLocaleString()}</strong></span>
            <span>開盤 <strong class="num">${m.open.toLocaleString()}</strong></span>
          </div>
        </div>

        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px">
          <div>
            <div class="card-header" style="margin-bottom:8px">
              <h2 class="card-title">三大法人買賣金額（證交所 BFI82U）</h2>
              <span class="card-meta">單位：億元</span>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr><th>身分別</th><th class="right">買進</th><th class="right">賣出</th><th class="right">買賣超</th></tr>
                </thead>
                <tbody>
                  ${D.institutionalFlows.map(r => `
                    <tr style="${r.isTotal ? 'font-weight:700;background:var(--bg-surface-2)' : ''}">
                      <td>${r.role}</td>
                      <td class="right num">${r.buy.toLocaleString()}</td>
                      <td class="right num">${r.sell.toLocaleString()}</td>
                      <td class="right num ${dirClass(r.net)}">${r.net > 0 ? '+' : ''}${r.net.toFixed(1)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div style="border-top:1px solid var(--border-subtle);padding-top:12px">
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-muted);margin-bottom:6px">
              <span>外資近 20 個交易日買賣超趨勢</span>
              <span class="num ${dirClass(D.institutionalFlows[0]?.net || 0)}">最新 ${(D.institutionalFlows[0]?.net || 0) > 0 ? '+' : ''}${D.institutionalFlows[0]?.net || 0} 億</span>
            </div>
            <div style="display:flex;gap:3px;align-items:flex-end">${foreignBars}</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);font-size:12px">
              <div><span style="color:var(--ink-muted);display:block">融資餘額</span><strong class="num">${m.marginBalanceBillion.toLocaleString()} 億</strong></div>
              <div><span style="color:var(--ink-muted);display:block">融券餘額</span><strong class="num">${m.shortLots.toLocaleString()} 張</strong></div>
              <div><span style="color:var(--ink-muted);display:block">大盤券資比</span><strong class="num">${m.shortMarginRatio}%</strong></div>
            </div>
          </div>
        </div>
      </section>

      <section class="card" style="margin-bottom:18px">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <h2 class="card-title">強弱題材與官方類股輪動</h2>
            <div class="seg-group">
              <button class="seg-btn ${state.sectorMode === 'themes' ? 'active' : ''}" data-smode="themes">產業題材</button>
              <button class="seg-btn ${state.sectorMode === 'official' ? 'active' : ''}" data-smode="official">證交所官方類股</button>
            </div>
          </div>
          <div class="seg-group">
            <button class="seg-btn ${state.sectorPeriod === 'pct' ? 'active' : ''}" data-speriod="pct">今日</button>
            <button class="seg-btn ${state.sectorPeriod === 'pct5d' ? 'active' : ''}" data-speriod="pct5d">近 5 日</button>
            <button class="seg-btn ${state.sectorPeriod === 'pct20d' ? 'active' : ''}" data-speriod="pct20d">近 20 日</button>
          </div>
        </div>
        <div class="grid-2" style="margin-bottom:0">
          <div>
            <div style="font-size:13px;font-weight:600;margin-bottom:8px;color:var(--up-text)">▲ 領漲排行</div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>名稱</th><th class="right">漲跌幅</th><th class="right">指標表現</th><th class="right">成交規模</th></tr></thead>
                <tbody>${gainersRows}</tbody>
              </table>
            </div>
          </div>
          <div>
            <div style="font-size:13px;font-weight:600;margin-bottom:8px;color:var(--down-text)">▼ 相對弱勢／整理</div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>名稱</th><th class="right">漲跌幅</th><th class="right">指標表現</th><th class="right">成交規模</th></tr></thead>
                <tbody>${losersRows}</tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">櫃買、臺灣 50 與國際關聯指標</h2>
            <span class="card-meta">跨市場脈動速覽</span>
          </div>
          <div class="macro-grid">
            ${D.globalIndicators.map(g => `
              <div class="macro-card">
                <div style="font-size:12px;color:var(--ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${g.name}</div>
                <div style="display:flex;align-items:baseline;justify-content:space-between;gap:4px">
                  <strong class="num" style="font-size:15px">${g.value}</strong>
                  <span class="num ${dirClass(g.pct)}" style="font-size:12px;font-weight:600">${fmtPct(g.pct)}</span>
                </div>
                <div>${renderSparkline(g.trend, g.pct, 100, 22)}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">上市櫃普通股漲跌幅真實分布</h2>
            <span class="card-meta">共 ${totalFirms.toLocaleString()} 檔普通股</span>
          </div>
          <div class="hist-bars" style="grid-template-columns:repeat(${m.returnBuckets.length}, minmax(0, 1fr))">${histHtml}</div>
          <div style="display:flex;justify-content:space-between;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);font-size:12px;color:var(--ink-secondary)">
            <span>漲停家數：<strong class="num up">${m.limitUp} 家</strong></span>
            <span>跌停家數：<strong class="num down">${m.limitDown} 家</strong></span>
            <span>上漲占比：<strong class="num">${upPct}%</strong></span>
          </div>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:0">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">權值與高市值核心股</h2>
            <button class="seg-btn" data-goto-movers="1">看完整排行 ›</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>#</th><th>個股</th><th class="right">收盤</th><th class="right">漲跌幅</th><th class="right">本益比</th><th class="right">20日走勢</th></tr></thead>
              <tbody>
                ${topMcap.map((s, idx) => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td class="num" style="color:var(--ink-muted)">${idx + 1}</td>
                    <td><div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                    <td class="right num">${s.close.toLocaleString()}</td>
                    <td class="right num ${dirClass(s.pct)}">${fmtPct(s.pct)}</td>
                    <td class="right num">${s.pe.toFixed(1)}x</td>
                    <td class="right">${renderSparkline(s.spark20d, s.pct20d, 72, 22)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">今日全市場成交值人氣排行</h2>
            <button class="seg-btn" data-goto-movers="1">看強勢股 ›</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>#</th><th>個股</th><th class="right">收盤</th><th class="right">漲跌幅</th><th class="right">成交值</th><th class="right">外資(張)</th></tr></thead>
              <tbody>
                ${topTurn.map((s, idx) => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td class="num" style="color:var(--ink-muted)">${idx + 1}</td>
                    <td><div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                    <td class="right num">${s.close.toLocaleString()}</td>
                    <td class="right num ${dirClass(s.pct)}">${fmtPct(s.pct)}</td>
                    <td class="right num">${s.turnoverB.toFixed(1)} 億</td>
                    <td class="right num ${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  function drawTaiexCanvas() {
    const canvas = document.getElementById('taiex-canvas');
    if (!canvas) return;
    const series = D.marketSummary.taiexSeries.slice(-state.klineRange);
    const full = D.marketSummary.taiexSeries;
    const offset = full.length - series.length;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(300, rect.width);
    const H = 275;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const cs = getComputedStyle(document.documentElement);
    const upCol = cs.getPropertyValue('--up-text').trim() || '#f26464';
    const downCol = cs.getPropertyValue('--down-text').trim() || '#38b87c';
    const borderCol = cs.getPropertyValue('--border-subtle').trim() || '#2a2a31';
    const mutedCol = cs.getPropertyValue('--ink-muted').trim() || '#8b8b96';
    const ma5Col = cs.getPropertyValue('--ma-5').trim() || '#eab308';
    const ma20Col = cs.getPropertyValue('--ma-20').trim() || '#38bdf8';

    const padL = 8, padR = 56, padT = 12, priceH = 186, volTop = 212, volH = 42;
    const plotW = W - padL - padR;
    const minP = Math.min(...series.map(d => d.low)) * 0.996;
    const maxP = Math.max(...series.map(d => d.high)) * 1.004;
    const maxV = Math.max(0.1, ...series.map(d => d.turnover)) * 1.15;

    const yOf = p => padT + (1 - (p - minP) / (maxP - minP)) * priceH;
    const xStep = plotW / Math.max(1, series.length);

    function renderFrame(hoverIdx = -1) {
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.fillStyle = mutedCol;
      ctx.font = '11px monospace';
      for (let i = 0; i <= 4; i++) {
        const y = padT + (priceH / 4) * i;
        const val = Math.round(maxP - ((maxP - minP) / 4) * i);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();
        ctx.fillText(val.toLocaleString(), W - padR + 6, y + 4);
      }

      const candleW = Math.max(4, Math.min(14, xStep * 0.64));
      series.forEach((d, i) => {
        const cx = padL + xStep * (i + 0.5);
        const isUp = d.close >= d.open;
        const col = isUp ? upCol : downCol;

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(cx, yOf(d.high));
        ctx.lineTo(cx, yOf(d.low));
        ctx.stroke();

        const yOpen = yOf(d.open), yClose = yOf(d.close);
        ctx.fillStyle = col;
        ctx.fillRect(cx - candleW / 2, Math.min(yOpen, yClose), candleW, Math.max(2, Math.abs(yClose - yOpen)));

        const vh = (d.turnover / maxV) * volH;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(cx - candleW / 2, volTop + volH - vh, candleW, vh);
        ctx.globalAlpha = 1;

        const stride = Math.max(3, Math.floor(series.length / 6));
        if (i % stride === 0 || i === series.length - 1) {
          ctx.fillStyle = mutedCol;
          ctx.fillText(d.date, cx - 14, H - 5);
        }
      });

      function drawMA(period, color) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let started = false;
        series.forEach((_, i) => {
          const gIdx = offset + i;
          if (gIdx < period - 1) return;
          let sum = 0;
          for (let k = 0; k < period; k++) sum += full[gIdx - k].close;
          const cx = padL + xStep * (i + 0.5), cy = yOf(sum / period);
          if (!started) { ctx.moveTo(cx, cy); started = true; }
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      }
      drawMA(5, ma5Col);
      drawMA(20, ma20Col);

      if (hoverIdx >= 0 && hoverIdx < series.length) {
        const cx = padL + xStep * (hoverIdx + 0.5);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = mutedCol;
        ctx.beginPath();
        ctx.moveTo(cx, padT);
        ctx.lineTo(cx, volTop + volH);
        ctx.stroke();
        ctx.restore();
      }
    }

    renderFrame();

    const readout = document.getElementById('kline-readout');
    canvas.onmousemove = (ev) => {
      const r = canvas.getBoundingClientRect();
      const idx = Math.floor((ev.clientX - r.left - padL) / xStep);
      if (idx >= 0 && idx < series.length) {
        renderFrame(idx);
        const d = series[idx];
        if (readout) {
          const cls = d.pct >= 0 ? 'up' : 'down';
          readout.innerHTML = `${d.date}｜開 <strong>${d.open.toLocaleString()}</strong> 高 <strong>${d.high.toLocaleString()}</strong> 低 <strong>${d.low.toLocaleString()}</strong> 收 <strong class="${cls}">${d.close.toLocaleString()} (${fmtPct(d.pct)})</strong>・大盤成交值 <strong>${d.turnover} 兆</strong>`;
        }
      }
    };
    canvas.onmouseleave = () => {
      renderFrame(-1);
      if (readout) readout.textContent = '移動滑鼠至圖表可檢視證交所每日真實開高低收、MA5 / MA20 與成交值';
    };
  }

  function renderHeatmapView() {
    const items = state.heatGroup === 'themes'
      ? D.themes.map(t => ({
          id: t.slug,
          isTheme: true,
          title: t.name,
          sub: `${t.category}・${t.turnoverB.toFixed(0)} 億`,
          pct: t[state.heatPeriod],
          weight: t.mcapWeight
        }))
      : D.stocks.slice(0, 18).map(s => ({
          id: s.ticker,
          isTheme: false,
          title: `${s.name} ${s.ticker}`,
          sub: `成交 ${s.turnoverB.toFixed(0)} 億`,
          pct: s[state.heatPeriod],
          weight: Math.max(3, Math.min(18, Math.round(Math.sqrt(s.turnoverB) * 0.55)))
        }));

    const sorted = [...items].sort((a, b) => b.weight - a.weight);
    const tilesHtml = sorted.map((it, i) => {
      const colSpan = i < 2 ? 4 : i < 6 ? 3 : 2;
      const rowSpan = i < 2 ? 2 : 1;
      const c = heatColor(it.pct);
      return `<div class="heat-tile ${c.lightInk ? 'light-ink' : ''}"
                   style="grid-column: span ${colSpan}; grid-row: span ${rowSpan}; background: ${c.bg}"
                   ${it.isTheme ? `data-open-theme="${it.id}"` : `data-open-stock="${it.id}"`}>
        <div>
          <div style="font-weight:700;font-size:${rowSpan > 1 ? '16px' : '13px'};line-height:1.25">${it.title}</div>
          <div style="font-size:11px;opacity:0.82;margin-top:2px">${it.sub}</div>
        </div>
        <div class="num" style="font-size:${rowSpan > 1 ? '20px' : '14px'};font-weight:800">${fmtPct(it.pct)}</div>
      </div>`;
    }).join('');

    return `
      <div class="page-header">
        <div class="page-eyebrow">焦點總覽 / 題材與權值熱力圖</div>
        <h1 class="page-title">InvestDog 市場資金熱力圖</h1>
        <p class="page-subtitle">方塊面積代表權重與資金規模，顏色深淺反映台股紅漲綠跌強度；點擊任一方塊可深入檢視供應鏈或個股。</p>
      </div>

      <div class="card">
        <div class="filter-toolbar">
          <div class="filter-row">
            <div class="seg-group">
              <button class="seg-btn ${state.heatGroup === 'themes' ? 'active' : ''}" data-hgroup="themes">產業題材分組</button>
              <button class="seg-btn ${state.heatGroup === 'stocks' ? 'active' : ''}" data-hgroup="stocks">核心個股熱力</button>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.heatPeriod === 'pct' ? 'active' : ''}" data-hperiod="pct">單日漲跌</button>
              <button class="seg-btn ${state.heatPeriod === 'pct5d' ? 'active' : ''}" data-hperiod="pct5d">近 5 日</button>
              <button class="seg-btn ${state.heatPeriod === 'pct20d' ? 'active' : ''}" data-hperiod="pct20d">近 20 日</button>
            </div>
          </div>

          <div class="heat-legend">
            <span>跌 ≥6%</span>
            <span class="heat-swatch" style="background:var(--heat-down-4)"></span>
            <span class="heat-swatch" style="background:var(--heat-down-2)"></span>
            <span class="heat-swatch" style="background:var(--heat-flat)"></span>
            <span class="heat-swatch" style="background:var(--heat-up-2)"></span>
            <span class="heat-swatch" style="background:var(--heat-up-4)"></span>
            <span>漲 ≥6%</span>
          </div>
        </div>

        <div class="heatmap-grid">${tilesHtml}</div>
      </div>
    `;
  }

  function renderMoversView() {
    let list = D.stocks.filter(s => state.moverMarket === '全部' || s.market === state.moverMarket);
    if (state.moverSort === 'pct_desc') list.sort((a, b) => b.pct - a.pct);
    else if (state.moverSort === 'pct_asc') list.sort((a, b) => a.pct - b.pct);
    else if (state.moverSort === 'turnover') list.sort((a, b) => b.turnoverB - a.turnoverB);
    else if (state.moverSort === 'volRatio') list.sort((a, b) => b.volRatio - a.volRatio);
    else if (state.moverSort === 'dualBuy') list.sort((a, b) => (b.foreignNet + b.trustNet * 2) - (a.foreignNet + a.trustNet * 2));

    const top12 = list.slice(0, 12);
    const themeFreq = {};
    top12.forEach(s => s.themes.forEach(slug => { themeFreq[slug] = (themeFreq[slug] || 0) + 1; }));
    const hotThemes = Object.entries(themeFreq).sort((a, b) => b[1] - a[1]).slice(0, 5);

    return `
      <div class="page-header">
        <div class="page-eyebrow">焦點總覽 / 強勢與動能排行（${D.DATA_DATE} 實盤收盤）</div>
        <h1 class="page-title">強勢股與法人籌碼突破排行</h1>
        <p class="page-subtitle">整合證交所／櫃買中心最新漲跌幅、成交值、外資與投信實際買賣超張數。</p>
      </div>

      ${hotThemes.length ? `<div class="card" style="margin-bottom:16px;padding:14px 18px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px">
          <span style="color:var(--ink-muted);font-weight:600">榜內高頻題材：</span>
          ${hotThemes.map(([slug, cnt]) => {
            const t = getTheme(slug);
            return t ? `<button class="tag-pill accent" style="cursor:pointer" data-open-theme="${slug}">${t.name} (${cnt} 檔) <span class="num">${fmtPct(t.pct)}</span></button>` : '';
          }).join('')}
        </div>
      </div>` : ''}

      <div class="card">
        <div class="filter-toolbar">
          <div class="filter-row">
            <div class="seg-group">
              <button class="seg-btn ${state.moverSort === 'pct_desc' ? 'active' : ''}" data-msort="pct_desc">漲幅排行</button>
              <button class="seg-btn ${state.moverSort === 'pct_asc' ? 'active' : ''}" data-msort="pct_asc">跌幅排行</button>
              <button class="seg-btn ${state.moverSort === 'turnover' ? 'active' : ''}" data-msort="turnover">成交值排行</button>
              <button class="seg-btn ${state.moverSort === 'volRatio' ? 'active' : ''}" data-msort="volRatio">量比放大</button>
              <button class="seg-btn ${state.moverSort === 'dualBuy' ? 'active' : ''}" data-msort="dualBuy">法人買超</button>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.moverMarket === '全部' ? 'active' : ''}" data-mmarket="全部">全部</button>
              <button class="seg-btn ${state.moverMarket === '上市' ? 'active' : ''}" data-mmarket="上市">上市</button>
              <button class="seg-btn ${state.moverMarket === '上櫃' ? 'active' : ''}" data-mmarket="上櫃">上櫃</button>
            </div>
          </div>
          <span class="card-meta">點擊任一列開啟個股深度速覽</span>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>關注</th>
                <th>個股 / 市場</th>
                <th class="right">收盤價 / PE</th>
                <th class="right">今日漲跌</th>
                <th class="right">成交值 / 量比</th>
                <th class="right">外資 / 投信(張)</th>
                <th>動能訊號</th>
                <th class="right">近20日走勢</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(s => `
                <tr class="clickable" data-open-stock="${s.ticker}">
                  <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}" title="加入/移除自選">★</button></td>
                  <td>
                    <div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div>
                    <span class="sub-cell">${s.market}・${s.sector}</span>
                  </td>
                  <td class="right num">
                    <strong>${s.close.toLocaleString()}</strong>
                    <span class="sub-cell">PE ${s.pe.toFixed(1)}x</span>
                  </td>
                  <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                  <td class="right num">
                    <strong>${s.turnoverB.toFixed(1)} 億</strong>
                    <span class="sub-cell">量比 ${s.volRatio.toFixed(2)}x</span>
                  </td>
                  <td class="right num">
                    <span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span>
                    <span class="sub-cell ${dirClass(s.trustNet)}">投信 ${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap">
                      ${s.signals.map(sig => `<span class="tag-pill">${sig}</span>`).join('')}
                    </div>
                  </td>
                  <td class="right">${renderSparkline(s.spark20d, s.pct20d, 80, 24)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderCalendarView() {
    const types = ['全部', '法說會', '除權息', '營收財報'];
    const events = D.calendarEvents.filter(e => state.calFilter === '全部' || e.type === state.calFilter);

    return `
      <div class="page-header">
        <div class="page-eyebrow">焦點總覽 / 關鍵事件行事曆</div>
        <h1 class="page-title">台股法說會・除權息・營收行事曆</h1>
        <p class="page-subtitle">提前掌握重量級公司法說會釋出之產能展望、季配息除息日與月營收截止節點。</p>
      </div>

      <div class="card">
        <div class="filter-toolbar">
          <div class="seg-group">
            ${types.map(t => `<button class="seg-btn ${state.calFilter === t ? 'active' : ''}" data-caltype="${t}">${t}</button>`).join('')}
          </div>
          <span class="card-meta">近期重要追蹤日程</span>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px">
          ${events.map(ev => `
            <div class="chain-stage-box" style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap">
              <div style="display:flex;gap:14px;align-items:flex-start">
                <div style="min-width:64px;text-align:center;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:6px 8px">
                  <div class="num" style="font-weight:700;font-size:14px">${ev.date}</div>
                  <div style="font-size:11px;color:var(--ink-muted)">${ev.weekday}</div>
                </div>
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
                    <span class="tag-pill accent">${ev.type}</span>
                    <strong style="font-size:14px">${ev.name} <span class="stock-ticker">${ev.ticker}</span></strong>
                  </div>
                  <div style="font-weight:600;margin-bottom:2px">${ev.title}</div>
                  <div style="font-size:12px;color:var(--ink-muted)">${ev.detail}</div>
                </div>
              </div>
              ${getStock(ev.ticker) ? `<button class="seg-btn" data-open-stock="${ev.ticker}">查看個股 ›</button>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderThemesList() {
    const categories = ['全部', ...Array.from(new Set(D.themes.map(t => t.category)))];
    const filtered = D.themes.filter(t => {
      const matchCat = state.themeCategory === '全部' || t.category === state.themeCategory;
      const q = state.themeSearch.trim().toLowerCase();
      if (!q) return matchCat;
      const inStocks = [...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers]
        .some(tk => {
          const st = getStock(tk);
          return tk.includes(q) || (st && st.name.toLowerCase().includes(q));
        });
      return matchCat && (t.name.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q) || inStocks);
    });

    const contentHtml = state.themeViewMode === 'cards'
      ? `<div class="grid-3">
          ${filtered.map(t => {
            const count = new Set([...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers]).size;
            return `<article class="theme-card" data-open-theme="${t.slug}">
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
                  <span class="tag-pill">${t.category}</span>
                  <div style="display:flex;align-items:center;gap:6px">
                    <span class="${badgeClass(t.pct)} num">${fmtPct(t.pct)}</span>
                    <button class="star-btn ${isThemeStarred(t.slug) ? 'starred' : ''}" data-star-theme="${t.slug}" title="追蹤題材">★</button>
                  </div>
                </div>
                <h2 style="margin:0 0 6px;font-size:17px;font-weight:700">${t.name}</h2>
                <p style="margin:0;font-size:13px;color:var(--ink-secondary);line-height:1.5">${t.summary}</p>
              </div>
              <div>
                <div class="chain-flow" style="margin-bottom:10px">
                  <span>上：${t.chain.up.label.slice(0, 6)}</span>
                  <span class="chain-arrow">→</span>
                  <span>中：${t.chain.mid.label.slice(0, 6)}</span>
                  <span class="chain-arrow">→</span>
                  <span>下：${t.chain.down.label.slice(0, 6)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-muted)">
                  <span>代表公司 ${count} 家・成交 ${t.turnoverB.toFixed(0)} 億</span>
                  <span class="num">20日 <strong class="${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</strong></span>
                </div>
              </div>
            </article>`;
          }).join('')}
        </div>`
      : `<div class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>追蹤</th>
                  <th>題材名稱 / 分類</th>
                  <th class="right">今日平均漲跌</th>
                  <th class="right">近 5 日</th>
                  <th class="right">近 20 日</th>
                  <th class="right">成分股成交值</th>
                  <th class="right">量比</th>
                  <th>供應鏈核心個股</th>
                </tr>
              </thead>
              <tbody>
                ${[...filtered].sort((a, b) => b.pct - a.pct).map(t => {
                  const sampleTickers = [...new Set([...t.chain.up.tickers, ...t.chain.mid.tickers])].slice(0, 3);
                  return `<tr class="clickable" data-open-theme="${t.slug}">
                    <td><button class="star-btn ${isThemeStarred(t.slug) ? 'starred' : ''}" data-star-theme="${t.slug}">★</button></td>
                    <td><span class="stock-name">${t.name}</span><span class="sub-cell">${t.category}</span></td>
                    <td class="right num"><span class="${badgeClass(t.pct)}">${fmtPct(t.pct)}</span></td>
                    <td class="right num ${dirClass(t.pct5d)}">${fmtPct(t.pct5d)}</td>
                    <td class="right num ${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</td>
                    <td class="right num">${t.turnoverB.toFixed(1)} 億</td>
                    <td class="right num">${t.volRatio.toFixed(2)}x</td>
                    <td>${sampleTickers.map(tk => `<span class="tag-pill" style="margin-right:4px">${getStock(tk)?.name || tk}</span>`).join('')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>`;

    return `
      <div class="page-header">
        <div class="page-eyebrow">產業資料庫 / 題材與上下游供應鏈</div>
        <h1 class="page-title">InvestDog 台股核心產業題材總覽</h1>
        <p class="page-subtitle">將複雜的科技與傳產供應鏈拆解為「上游設備材料 → 中游製造封測 → 下游系統應用」，題材漲跌依成分股每日實際收盤自動結算。</p>
      </div>

      <div class="filter-toolbar">
        <div class="filter-row">
          <div class="seg-group" style="flex-wrap:wrap">
            ${categories.map(c => `<button class="seg-btn ${state.themeCategory === c ? 'active' : ''}" data-tcat="${c}">${c}</button>`).join('')}
          </div>
        </div>
        <div class="filter-row">
          <input id="theme-filter-input" class="input-field" type="search" placeholder="搜尋題材或成分股（如 CoWoS、旺矽）" value="${state.themeSearch}" />
          <div class="seg-group">
            <button class="seg-btn ${state.themeViewMode === 'cards' ? 'active' : ''}" data-tmode="cards">產業卡片</button>
            <button class="seg-btn ${state.themeViewMode === 'table' ? 'active' : ''}" data-tmode="table">績效表格</button>
          </div>
        </div>
      </div>

      ${contentHtml}
    `;
  }

  function renderThemeDetail() {
    const t = getTheme(state.themeSlug) || D.themes[0];
    const allTickers = [...new Set([...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers])];
    const constituents = allTickers.map(getStock).filter(Boolean);
    const allNotes = [...state.customNotes, ...D.initialNotes].filter(n => n.themeSlug === t.slug);

    function renderStageCard(stageLabel, stageObj) {
      const stks = stageObj.tickers.map(getStock).filter(Boolean);
      return `
        <div class="chain-stage-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <span class="tag-pill accent">${stageLabel}</span>
            <span style="font-size:12px;color:var(--ink-muted)">${stageObj.label}（${stks.length} 家）</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            ${stks.map(s => `
              <button class="seg-btn active" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px" data-open-stock="${s.ticker}">
                <span>${s.name} <small class="stock-ticker">${s.ticker}</small></span>
                <span class="num ${dirClass(s.pct)}">${fmtPct(s.pct)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="page-header">
        <div class="page-eyebrow">
          <button class="seg-btn" data-back-themes="1" style="padding:2px 8px">← 返回題材總覽</button>
          <span>/</span>
          <span>${t.category}</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:8px">
          <h1 class="page-title" style="font-size:28px;margin:0">${t.name}</h1>
          <button class="seg-btn ${isThemeStarred(t.slug) ? 'active' : ''}" data-star-theme="${t.slug}">
            ${isThemeStarred(t.slug) ? '★ 已加入追蹤題材' : '☆ 追蹤此題材'}
          </button>
        </div>
        <p class="page-subtitle" style="margin-top:6px">${t.summary}</p>
        <div style="display:flex;align-items:center;gap:16px;margin-top:10px;font-size:13px;flex-wrap:wrap">
          <span>題材平均：今日 <strong class="num ${dirClass(t.pct)}">${fmtPct(t.pct)}</strong></span>
          <span>近 5 日 <strong class="num ${dirClass(t.pct5d)}">${fmtPct(t.pct5d)}</strong></span>
          <span>近 20 日 <strong class="num ${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</strong></span>
          <span>成分股成交合計 <strong class="num">${t.turnoverB.toFixed(1)} 億</strong>（量比 <strong class="num">${t.volRatio}x</strong>）</span>
        </div>
      </div>

      <section class="grid-main-side">
        <div class="card">
          <h2 class="card-title" style="margin-bottom:10px">產業介紹</h2>
          <p style="margin:0 0 18px;color:var(--ink-secondary);line-height:1.75;font-size:14.5px">${t.intro}</p>

          <h3 style="font-size:14px;margin:0 0 10px;color:var(--ink-primary)">需求從哪裡來</h3>
          <ul style="margin:0 0 18px;padding-left:18px;color:var(--ink-secondary);line-height:1.7">
            ${t.drivers.map(d => `<li style="margin-bottom:6px">${d}</li>`).join('')}
          </ul>

          <div style="border-top:1px solid var(--border-subtle);padding-top:14px">
            <div style="font-size:13px;font-weight:600;margin-bottom:8px">題材表現與大盤基準對照</div>
            <div class="grid-3">
              <div class="chain-stage-box">
                <div style="font-size:11px;color:var(--ink-muted)">近 5 日表現</div>
                <div class="num ${dirClass(t.vs0050.d5[0])}" style="font-size:17px;font-weight:700">${fmtPct(t.vs0050.d5[0])}</div>
                <div class="num" style="font-size:11px;color:var(--ink-muted)">大盤基準：${fmtPct(t.vs0050.d5[1])}</div>
              </div>
              <div class="chain-stage-box">
                <div style="font-size:11px;color:var(--ink-muted)">近 20 日表現</div>
                <div class="num ${dirClass(t.vs0050.d20[0])}" style="font-size:17px;font-weight:700">${fmtPct(t.vs0050.d20[0])}</div>
                <div class="num" style="font-size:11px;color:var(--ink-muted)">大盤基準：${fmtPct(t.vs0050.d20[1])}</div>
              </div>
              <div class="chain-stage-box">
                <div style="font-size:11px;color:var(--ink-muted)">近 60 日表現</div>
                <div class="num ${dirClass(t.vs0050.d60[0])}" style="font-size:17px;font-weight:700">${fmtPct(t.vs0050.d60[0])}</div>
                <div class="num" style="font-size:11px;color:var(--ink-muted)">大盤基準：${fmtPct(t.vs0050.d60[1])}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">產業鏈速覽</h2>
            <span class="card-meta">${constituents.length} 家核心台股公司</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px">
            ${renderStageCard('上游', t.chain.up)}
            <div style="text-align:center;color:var(--ink-muted);font-size:12px">↓ 關鍵設備材料交付</div>
            ${renderStageCard('中游', t.chain.mid)}
            <div style="text-align:center;color:var(--ink-muted);font-size:12px">↓ 封裝測試與模組整合</div>
            ${renderStageCard('下游', t.chain.down)}
          </div>
        </div>
      </section>

      <section class="card" style="margin-bottom:18px">
        <div class="card-header">
          <h2 class="card-title">成分股實盤行情・基本面與法人籌碼</h2>
          <span class="card-meta">點擊個股查看完整財務與技術筆記</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>自選</th>
                <th>個股</th>
                <th class="right">收盤價</th>
                <th class="right">今日漲跌</th>
                <th class="right">成交值</th>
                <th class="right">本益比 PE</th>
                <th class="right">殖利率</th>
                <th class="right">外資 / 投信(張)</th>
                <th>供應鏈定位備註</th>
              </tr>
            </thead>
            <tbody>
              ${constituents.map(s => `
                <tr class="clickable" data-open-stock="${s.ticker}">
                  <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                  <td><div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                  <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                  <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                  <td class="right num">${s.turnoverB.toFixed(1)} 億</td>
                  <td class="right num">${s.pe.toFixed(1)}x</td>
                  <td class="right num">${s.yield.toFixed(2)}%</td>
                  <td class="right num">
                    <span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet}</span> /
                    <span class="${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet}</span>
                  </td>
                  <td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;color:var(--ink-secondary)">${s.memo}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">題材研究筆記（${allNotes.length}）</h2>
          <button class="seg-btn" data-goto-notes="${t.slug}">前往筆記中心撰寫 ›</button>
        </div>
        ${allNotes.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">目前尚無此題材專屬筆記，可點擊右上角新增您的研究觀點。</p>`
          : `<div style="display:flex;flex-direction:column;gap:12px">
              ${allNotes.map(n => `
                <div class="chain-stage-box">
                  <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-muted);margin-bottom:4px">
                    <span>${n.author}</span><span class="num">${n.date}</span>
                  </div>
                  <div style="font-weight:700;margin-bottom:4px">${n.title}</div>
                  <div style="font-size:13px;color:var(--ink-secondary);line-height:1.65">${n.content}</div>
                </div>
              `).join('')}
            </div>`
        }
      </section>
    `;
  }

  function renderScreenerView() {
    const ruleObjs = D.screenerRules.filter(r => state.screenerSelected.includes(r.id));
    const matched = D.stocks.filter(s => {
      if (state.screenerMarket !== '全部' && s.market !== state.screenerMarket) return false;
      if (ruleObjs.length === 0) return true;
      if (state.screenerLogic === 'AND') return ruleObjs.every(r => r.check(s));
      return ruleObjs.some(r => r.check(s));
    });

    const groupedRules = {};
    D.screenerRules.forEach(r => {
      if (!groupedRules[r.category]) groupedRules[r.category] = [];
      groupedRules[r.category].push(r);
    });

    return `
      <div class="page-header">
        <div class="page-eyebrow">量化選股 / 多因子條件篩選器</div>
        <h1 class="page-title">InvestDog 多因子量化選股</h1>
        <p class="page-subtitle">結合均線結構、攻擊量比、三大法人實際買賣超與本益比估值，即時篩選符合條件之上市櫃標的。</p>
      </div>

      <div class="card" style="margin-bottom:16px;padding:14px 18px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--ink-muted);font-weight:600">快篩策略範本：</span>
            ${D.screenerPresets.map((p, idx) => `
              <button class="seg-btn active" data-preset="${idx}">${p.name}</button>
            `).join('')}
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <div class="seg-group">
              <button class="seg-btn ${state.screenerLogic === 'AND' ? 'active' : ''}" data-slogic="AND">全部符合 (AND)</button>
              <button class="seg-btn ${state.screenerLogic === 'OR' ? 'active' : ''}" data-slogic="OR">符合任一 (OR)</button>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.screenerMarket === '全部' ? 'active' : ''}" data-smarket="全部">全市場</button>
              <button class="seg-btn ${state.screenerMarket === '上市' ? 'active' : ''}" data-smarket="上市">上市</button>
              <button class="seg-btn ${state.screenerMarket === '上櫃' ? 'active' : ''}" data-smarket="上櫃">上櫃</button>
            </div>
          </div>
        </div>
      </div>

      <div class="screener-layout">
        <aside class="card">
          <div class="card-header" style="margin-bottom:10px">
            <h2 class="card-title">選股條件樹</h2>
            <button class="seg-btn" data-clear-rules="1">清空</button>
          </div>
          ${Object.entries(groupedRules).map(([cat, rules]) => `
            <div style="margin-bottom:14px">
              <div style="font-size:12px;font-weight:600;color:var(--ink-muted);margin-bottom:6px">${cat}</div>
              <div style="display:flex;flex-direction:column;gap:4px">
                ${rules.map(r => {
                  const cnt = D.stocks.filter(r.check).length;
                  const sel = state.screenerSelected.includes(r.id);
                  return `<button class="rule-item ${sel ? 'selected' : ''}" data-toggle-rule="${r.id}">
                    <span>${sel ? '✓ ' : ''}${r.label}</span>
                    <span class="num" style="font-size:11px;opacity:0.75">${cnt}</span>
                  </button>`;
                }).join('')}
              </div>
            </div>
          `).join('')}
        </aside>

        <div class="card">
          <div class="card-header">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2 class="card-title">篩選結果：<span class="num" style="color:var(--accent)">${matched.length}</span> 檔符合</h2>
              ${ruleObjs.map(r => `
                <span class="active-chip">${r.label}<button class="chip-remove" data-toggle-rule="${r.id}" title="移除條件">×</button></span>
              `).join('')}
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.screenerCols === 'quote' ? 'active' : ''}" data-scols="quote">行情動能</button>
              <button class="seg-btn ${state.screenerCols === 'flow' ? 'active' : ''}" data-scols="flow">法人籌碼</button>
              <button class="seg-btn ${state.screenerCols === 'fund' ? 'active' : ''}" data-scols="fund">基本面估值</button>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>自選</th>
                  <th>個股</th>
                  <th class="right">收盤價</th>
                  <th class="right">今日漲跌</th>
                  ${state.screenerCols === 'quote' ? `<th class="right">近20日漲跌</th><th class="right">成交值</th><th class="right">量比</th>` : ''}
                  ${state.screenerCols === 'flow' ? `<th class="right">外資買賣超</th><th class="right">投信買賣超</th><th class="right">週轉率</th>` : ''}
                  ${state.screenerCols === 'fund' ? `<th class="right">月營收 YoY</th><th class="right">本益比 PE</th><th class="right">ROE / 殖利率</th>` : ''}
                  <th class="right">20日走勢</th>
                </tr>
              </thead>
              <tbody>
                ${matched.map(s => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                    <td><div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div><span class="sub-cell">${s.sector}</span></td>
                    <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                    <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                    ${state.screenerCols === 'quote' ? `
                      <td class="right num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</td>
                      <td class="right num">${s.turnoverB.toFixed(1)} 億</td>
                      <td class="right num">${s.volRatio.toFixed(2)}x</td>
                    ` : ''}
                    ${state.screenerCols === 'flow' ? `
                      <td class="right num ${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()} 張</td>
                      <td class="right num ${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()} 張</td>
                      <td class="right num">${s.turnoverRate.toFixed(2)}%</td>
                    ` : ''}
                    ${state.screenerCols === 'fund' ? `
                      <td class="right num ${dirClass(s.revYoY)}">+${s.revYoY.toFixed(1)}%</td>
                      <td class="right num">${s.pe.toFixed(1)}x</td>
                      <td class="right num">${s.roe.toFixed(1)}% / ${s.yield.toFixed(2)}%</td>
                    ` : ''}
                    <td class="right">${renderSparkline(s.spark20d, s.pct20d, 76, 22)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderNotesView() {
    const allNotes = [...state.customNotes, ...D.initialNotes].filter(n =>
      state.noteFilter === '全部' || n.themeSlug === state.noteFilter
    );

    return `
      <div class="page-header">
        <div class="page-eyebrow">InvestDog 智庫 / 產業與個股研究筆記</div>
        <h1 class="page-title">InvestDog 投研筆記</h1>
        <p class="page-subtitle">彙整每日盤後自動快訊與核心供應鏈拆解，並支援新增您的專屬投資備忘（自動儲存於瀏覽器本機）。</p>
      </div>

      <div class="grid-main-side">
        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="filter-row">
            <button class="seg-btn ${state.noteFilter === '全部' ? 'active' : ''}" data-nfilter="全部">全部筆記</button>
            ${D.themes.slice(0, 6).map(t => `
              <button class="seg-btn ${state.noteFilter === t.slug ? 'active' : ''}" data-nfilter="${t.slug}">${t.name}</button>
            `).join('')}
          </div>

          ${allNotes.map(n => {
            const th = getTheme(n.themeSlug);
            const isCustom = String(n.id).startsWith('custom-');
            return `<article class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
                <div style="display:flex;align-items:center;gap:8px">
                  ${th ? `<button class="tag-pill accent" style="cursor:pointer" data-open-theme="${th.slug}">${th.name}</button>` : ''}
                  <span style="font-size:12px;color:var(--ink-muted)">${n.author}</span>
                </div>
                <div style="display:flex;align-items:center;gap:8px">
                  <span class="num" style="font-size:12px;color:var(--ink-muted)">${n.date}</span>
                  ${isCustom ? `<button class="seg-btn" data-del-note="${n.id}">刪除</button>` : ''}
                </div>
              </div>
              <h2 style="margin:0 0 8px;font-size:17px">${n.title}</h2>
              <p style="margin:0;color:var(--ink-secondary);line-height:1.72;white-space:pre-line">${n.content}</p>
            </article>`;
          }).join('')}
        </div>

        <aside class="card" style="height:fit-content">
          <h2 class="card-title" style="margin-bottom:12px">撰寫新研究筆記</h2>
          <form id="add-note-form" style="display:flex;flex-direction:column;gap:10px">
            <div>
              <label style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:4px">關聯題材</label>
              <select id="note-theme-select" class="input-field" style="width:100%;border-radius:var(--radius-sm)">
                ${D.themes.map(t => `<option value="${t.slug}" ${state.noteFilter === t.slug ? 'selected' : ''}>${t.name}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:4px">筆記標題</label>
              <input id="note-title-input" class="input-field" style="width:100%;border-radius:var(--radius-sm)" required placeholder="例如：CoWoS 設備廠 Q4 營收認列追蹤" />
            </div>
            <div>
              <label style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:4px">研究觀點與進出紀律</label>
              <textarea id="note-body-input" rows="5" class="input-field" style="width:100%;border-radius:var(--radius-sm);resize:vertical" required placeholder="記錄基本面催化劑、目標本益比區間或關鍵支撐價位..."></textarea>
            </div>
            <button type="submit" class="btn-primary">儲存至 InvestDog 筆記</button>
          </form>
        </aside>
      </div>
    `;
  }

  function renderWatchlistView() {
    const myStocks = state.watchlistStocks.map(getStock).filter(Boolean);
    const myThemes = state.watchlistThemes.map(getTheme).filter(Boolean);
    const avgPct = myStocks.length ? (myStocks.reduce((s, x) => s + x.pct, 0) / myStocks.length) : 0;

    return `
      <div class="page-header">
        <div class="page-eyebrow">個人中心 / InvestDog 自選投資組合追蹤</div>
        <h1 class="page-title">我的觀察清單</h1>
        <p class="page-subtitle">集中檢視您標記星號（★）的核心個股與追蹤產業題材；自選股今日平均表現 <strong class="num ${dirClass(avgPct)}">${fmtPct(avgPct)}</strong>。</p>
      </div>

      <section class="card" style="margin-bottom:18px">
        <div class="card-header">
          <h2 class="card-title">追蹤中的產業題材（${myThemes.length}）</h2>
          <button class="seg-btn" data-goto-themes="1">探索更多題材 ›</button>
        </div>
        ${myThemes.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">尚未追蹤任何題材，請至「產業」頁面點擊星號加入。</p>`
          : `<div class="grid-3">
              ${myThemes.map(t => `
                <div class="chain-stage-box" style="cursor:pointer" data-open-theme="${t.slug}">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
                    <strong>${t.name}</strong>
                    <span class="${badgeClass(t.pct)} num">${fmtPct(t.pct)}</span>
                  </div>
                  <div style="font-size:12px;color:var(--ink-muted)">20日 <span class="num ${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</span>・量比 <span class="num">${t.volRatio}x</span></div>
                </div>
              `).join('')}
            </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">自選個股即時監控（${myStocks.length}）</h2>
          <span class="card-meta">資料自動保存於本機</span>
        </div>
        ${myStocks.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">尚未加入自選股，點擊任一表格的「★」即可加入追蹤。</p>`
          : `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>移除</th>
                    <th>個股</th>
                    <th class="right">收盤價</th>
                    <th class="right">今日漲跌</th>
                    <th class="right">本益比 / 殖利率</th>
                    <th class="right">外資 / 投信(張)</th>
                    <th class="right">走勢</th>
                  </tr>
                </thead>
                <tbody>
                  ${myStocks.map(s => `
                    <tr class="clickable" data-open-stock="${s.ticker}">
                      <td><button class="star-btn starred" data-star-stock="${s.ticker}" title="移除自選">★</button></td>
                      <td><div class="stock-cell"><span class="stock-name">${s.name}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                      <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                      <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                      <td class="right num">${s.pe.toFixed(1)}x / ${s.yield.toFixed(2)}%</td>
                      <td class="right num"><span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet}</span> / <span class="${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet}</span></td>
                      <td class="right">${renderSparkline(s.spark20d, s.pct20d, 76, 22)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>`
        }
      </section>
    `;
  }

  function openStockModal(ticker) {
    const s = getStock(ticker);
    if (!s) return;
    const modal = document.getElementById('stock-modal');
    const body = document.getElementById('stock-modal-body');
    if (!modal || !body) return;

    const belongingThemes = s.themes.map(getTheme).filter(Boolean);
    body.innerHTML = `
      <div style="padding:20px 24px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
          <div>
            <div style="font-size:12px;color:var(--ink-muted)">${s.market}・${s.sector}（資料日 ${D.DATA_DATE}）</div>
            <h2 style="margin:4px 0;font-size:22px;display:flex;align-items:baseline;gap:8px">
              <span>${s.name}</span>
              <span class="stock-ticker" style="font-size:16px">${s.ticker}</span>
            </h2>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <button class="seg-btn ${isStockStarred(s.ticker) ? 'active' : ''}" id="modal-star-btn">
              ${isStockStarred(s.ticker) ? '★ 已自選' : '☆ 加入自選'}
            </button>
            <button class="icon-btn" id="close-stock-modal" aria-label="關閉">✕</button>
          </div>
        </div>

        <div style="display:flex;align-items:baseline;gap:14px;margin:12px 0 16px;flex-wrap:wrap">
          <span class="num ${dirClass(s.pct)}" style="font-size:28px;font-weight:800">${s.close.toLocaleString()}</span>
          <span class="${badgeClass(s.pct)} num" style="font-size:14px">${fmtPct(s.pct)}</span>
          <span style="font-size:12px;color:var(--ink-muted)">近 5 日 <strong class="num ${dirClass(s.pct5d)}">${fmtPct(s.pct5d)}</strong>｜近 20 日 <strong class="num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</strong></span>
          <div style="margin-left:auto">${renderSparkline(s.spark20d, s.pct20d, 140, 36)}</div>
        </div>

        <p style="margin:0 0 16px;padding:12px 14px;background:var(--bg-surface-2);border-radius:var(--radius-md);color:var(--ink-secondary);font-size:13.5px;line-height:1.65">
          <strong style="color:var(--ink-primary)">InvestDog 投研速評：</strong>${s.memo}
        </p>

        <div class="grid-3" style="margin-bottom:16px">
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">成交值 / 量比</div><strong class="num">${s.turnoverB.toFixed(1)} 億 (${s.volRatio}x)</strong></div>
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">本益比 / ROE</div><strong class="num">${s.pe}x / ${s.roe}%</strong></div>
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">月營收年增 / 殖利率</div><strong class="num up">+${s.revYoY}%</strong> / <strong class="num">${s.yield}%</strong></div>
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">外資今日買賣超</div><strong class="num ${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()} 張</strong></div>
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">投信今日買賣超</div><strong class="num ${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()} 張</strong></div>
          <div class="chain-stage-box"><div style="font-size:11px;color:var(--ink-muted)">均線結構</div><strong>${s.ma20Above ? '站上月線' : '月線下整理'}・${s.ma60Above ? '季線多頭' : '季線下'}</strong></div>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:12px;color:var(--ink-muted)">所屬產業題材：</span>
          ${belongingThemes.length ? belongingThemes.map(t => `<button class="tag-pill accent" style="cursor:pointer" data-modal-theme="${t.slug}">${t.name} ${fmtPct(t.pct)} ›</button>`).join('') : '<span class="tag-pill">全市場高成交人氣股</span>'}
        </div>
      </div>
    `;

    modal.classList.add('open');
    document.getElementById('close-stock-modal').onclick = () => modal.classList.remove('open');
    document.getElementById('modal-star-btn').onclick = () => {
      toggleStockStar(s.ticker);
      openStockModal(s.ticker);
    };
    body.querySelectorAll('[data-modal-theme]').forEach(btn => {
      btn.onclick = () => {
        modal.classList.remove('open');
        navigate('themes', 'detail', btn.dataset.modalTheme);
      };
    });
  }

  function openSearchModal() {
    const modal = document.getElementById('search-modal');
    const input = document.getElementById('global-search-input');
    if (!modal || !input) return;
    modal.classList.add('open');
    input.value = '';
    renderSearchResults('');
    setTimeout(() => input.focus(), 30);
  }

  function renderSearchResults(q) {
    const container = document.getElementById('global-search-results');
    if (!container) return;
    const kw = q.trim().toLowerCase();
    const matchedThemes = D.themes.filter(t => !kw || t.name.toLowerCase().includes(kw) || t.category.toLowerCase().includes(kw)).slice(0, 5);
    const matchedStocks = D.stocks.filter(s => !kw || s.ticker.includes(kw) || s.name.toLowerCase().includes(kw) || s.sector.toLowerCase().includes(kw)).slice(0, 8);

    container.innerHTML = `
      ${matchedThemes.length ? `<div style="font-size:11px;color:var(--ink-muted);padding:4px 10px">產業題材</div>` : ''}
      ${matchedThemes.map(t => `
        <div class="search-item" data-search-theme="${t.slug}">
          <div><strong>${t.name}</strong> <span style="font-size:12px;color:var(--ink-muted)">・${t.category}</span></div>
          <span class="num ${dirClass(t.pct)}">${fmtPct(t.pct)}</span>
        </div>
      `).join('')}
      ${matchedStocks.length ? `<div style="font-size:11px;color:var(--ink-muted);padding:8px 10px 4px">上市櫃個股</div>` : ''}
      ${matchedStocks.map(s => `
        <div class="search-item" data-search-stock="${s.ticker}">
          <div><strong>${s.name}</strong> <span class="stock-ticker">${s.ticker}</span> <span style="font-size:12px;color:var(--ink-muted)">・${s.sector}</span></div>
          <div class="num"><strong>${s.close.toLocaleString()}</strong> <span class="${dirClass(s.pct)}">${fmtPct(s.pct)}</span></div>
        </div>
      `).join('')}
      ${!matchedThemes.length && !matchedStocks.length ? `<div style="padding:18px;text-align:center;color:var(--ink-muted)">找不到符合「${q}」的個股或題材</div>` : ''}
    `;

    container.querySelectorAll('[data-search-theme]').forEach(el => {
      el.onclick = () => {
        document.getElementById('search-modal').classList.remove('open');
        navigate('themes', 'detail', el.dataset.searchTheme);
      };
    });
    container.querySelectorAll('[data-search-stock]').forEach(el => {
      el.onclick = () => {
        document.getElementById('search-modal').classList.remove('open');
        openStockModal(el.dataset.searchStock);
      };
    });
  }

  function renderApp() {
    applyTheme();
    renderNav();
    const main = document.getElementById('app-main');
    if (!main) return;

    if (state.section === 'focus') {
      if (state.subView === 'heatmap') main.innerHTML = renderHeatmapView();
      else if (state.subView === 'movers') main.innerHTML = renderMoversView();
      else if (state.subView === 'calendar') main.innerHTML = renderCalendarView();
      else main.innerHTML = renderMarketOverview();
    } else if (state.section === 'themes') {
      if (state.subView === 'detail') main.innerHTML = renderThemeDetail();
      else main.innerHTML = renderThemesList();
    } else if (state.section === 'screener') {
      main.innerHTML = renderScreenerView();
    } else if (state.section === 'notes') {
      main.innerHTML = renderNotesView();
    } else if (state.section === 'watchlist') {
      main.innerHTML = renderWatchlistView();
    }

    bindDynamicEvents(main);
    if (state.section === 'focus' && state.subView === 'market') {
      drawTaiexCanvas();
    }
  }

  function bindDynamicEvents(root) {
    root.querySelectorAll('[data-open-stock]').forEach(el => {
      el.addEventListener('click', () => openStockModal(el.dataset.openStock));
    });
    root.querySelectorAll('[data-open-theme]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate('themes', 'detail', el.dataset.openTheme);
      });
    });
    root.querySelectorAll('[data-star-stock]').forEach(el => {
      el.addEventListener('click', (e) => toggleStockStar(el.dataset.starStock, e));
    });
    root.querySelectorAll('[data-star-theme]').forEach(el => {
      el.addEventListener('click', (e) => toggleThemeStar(el.dataset.starTheme, e));
    });
    root.querySelectorAll('[data-krange]').forEach(el => {
      el.addEventListener('click', () => { state.klineRange = Number(el.dataset.krange); renderApp(); });
    });
    root.querySelectorAll('[data-smode]').forEach(el => {
      el.addEventListener('click', () => { state.sectorMode = el.dataset.smode; renderApp(); });
    });
    root.querySelectorAll('[data-speriod]').forEach(el => {
      el.addEventListener('click', () => { state.sectorPeriod = el.dataset.speriod; renderApp(); });
    });
    root.querySelectorAll('[data-goto-movers]').forEach(el => {
      el.addEventListener('click', () => navigate('focus', 'movers'));
    });
    root.querySelectorAll('[data-goto-themes]').forEach(el => {
      el.addEventListener('click', () => navigate('themes', 'list'));
    });
    root.querySelectorAll('[data-goto-notes]').forEach(el => {
      el.addEventListener('click', () => {
        state.noteFilter = el.dataset.gotoNotes || '全部';
        navigate('notes');
      });
    });
    root.querySelectorAll('[data-hgroup]').forEach(el => {
      el.addEventListener('click', () => { state.heatGroup = el.dataset.hgroup; renderApp(); });
    });
    root.querySelectorAll('[data-hperiod]').forEach(el => {
      el.addEventListener('click', () => { state.heatPeriod = el.dataset.hperiod; renderApp(); });
    });
    root.querySelectorAll('[data-msort]').forEach(el => {
      el.addEventListener('click', () => { state.moverSort = el.dataset.msort; renderApp(); });
    });
    root.querySelectorAll('[data-mmarket]').forEach(el => {
      el.addEventListener('click', () => { state.moverMarket = el.dataset.mmarket; renderApp(); });
    });
    root.querySelectorAll('[data-caltype]').forEach(el => {
      el.addEventListener('click', () => { state.calFilter = el.dataset.caltype; renderApp(); });
    });
    root.querySelectorAll('[data-tcat]').forEach(el => {
      el.addEventListener('click', () => { state.themeCategory = el.dataset.tcat; renderApp(); });
    });
    root.querySelectorAll('[data-tmode]').forEach(el => {
      el.addEventListener('click', () => { state.themeViewMode = el.dataset.tmode; renderApp(); });
    });
    root.querySelectorAll('[data-back-themes]').forEach(el => {
      el.addEventListener('click', () => navigate('themes', 'list'));
    });

    const themeInput = root.querySelector('#theme-filter-input');
    if (themeInput) {
      themeInput.addEventListener('input', (e) => {
        state.themeSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderApp();
        const nextInput = document.getElementById('theme-filter-input');
        if (nextInput) { nextInput.focus(); nextInput.setSelectionRange(pos, pos); }
      });
    }

    root.querySelectorAll('[data-toggle-rule]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggleRule;
        const idx = state.screenerSelected.indexOf(id);
        if (idx >= 0) state.screenerSelected.splice(idx, 1);
        else state.screenerSelected.push(id);
        renderApp();
      });
    });
    root.querySelectorAll('[data-preset]').forEach(el => {
      el.addEventListener('click', () => {
        const p = D.screenerPresets[Number(el.dataset.preset)];
        if (p) {
          state.screenerSelected = [...p.rules];
          state.screenerLogic = p.logic;
          renderApp();
        }
      });
    });
    root.querySelectorAll('[data-slogic]').forEach(el => {
      el.addEventListener('click', () => { state.screenerLogic = el.dataset.slogic; renderApp(); });
    });
    root.querySelectorAll('[data-smarket]').forEach(el => {
      el.addEventListener('click', () => { state.screenerMarket = el.dataset.smarket; renderApp(); });
    });
    root.querySelectorAll('[data-scols]').forEach(el => {
      el.addEventListener('click', () => { state.screenerCols = el.dataset.scols; renderApp(); });
    });
    const clearBtn = root.querySelector('[data-clear-rules]');
    if (clearBtn) clearBtn.addEventListener('click', () => { state.screenerSelected = []; renderApp(); });

    root.querySelectorAll('[data-nfilter]').forEach(el => {
      el.addEventListener('click', () => { state.noteFilter = el.dataset.nfilter; renderApp(); });
    });
    root.querySelectorAll('[data-del-note]').forEach(el => {
      el.addEventListener('click', () => {
        state.customNotes = state.customNotes.filter(n => n.id !== el.dataset.delNote);
        localStorage.setItem('investdog_custom_notes', JSON.stringify(state.customNotes));
        renderApp();
      });
    });
    const noteForm = root.querySelector('#add-note-form');
    if (noteForm) {
      noteForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const slug = document.getElementById('note-theme-select').value;
        const title = document.getElementById('note-title-input').value.trim();
        const content = document.getElementById('note-body-input').value.trim();
        if (!title || !content) return;
        state.customNotes.unshift({
          id: 'custom-' + Date.now(),
          date: D.DATA_DATE,
          themeSlug: slug,
          author: 'InvestDog 用戶自訂筆記',
          title,
          content
        });
        localStorage.setItem('investdog_custom_notes', JSON.stringify(state.customNotes));
        renderApp();
      });
    }
  }

  function answerAssistantQuery(q) {
    const kw = q.trim().toLowerCase();
    const m = D.marketSummary;
    if (kw.includes('最強') || kw.includes('領漲') || kw.includes('熱門')) {
      const top3 = [...D.themes].sort((a, b) => b.pct - a.pct).slice(0, 3);
      return `依 ${D.DATA_DATE} 證交所與櫃買中心收盤數據，今日最強三大題材為：1. ${top3[0].name}（${fmtPct(top3[0].pct)}）、2. ${top3[1].name}（${fmtPct(top3[1].pct)}）、3. ${top3[2].name}（${fmtPct(top3[2].pct)}）。`;
    }
    if (kw.includes('法人') || kw.includes('外資') || kw.includes('投信')) {
      const dual = D.stocks.filter(s => s.foreignNet > 0 && s.trustNet > 0).slice(0, 5);
      const totNet = D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0;
      return `今日三大法人合計買賣超 ${totNet > 0 ? '+' : ''}${totNet} 億元。土洋同步買超代表股包含：${dual.map(s => `${s.name}(${s.ticker})`).join('、')}。`;
    }
    const foundTheme = D.themes.find(t => kw.includes(t.name.toLowerCase().slice(0, 3)) || kw.includes(t.slug));
    if (foundTheme) {
      const ups = foundTheme.chain.up.tickers.map(tk => getStock(tk)?.name || tk).join('、');
      const mids = foundTheme.chain.mid.tickers.map(tk => getStock(tk)?.name || tk).join('、');
      return `【${foundTheme.name}】今日平均 ${fmtPct(foundTheme.pct)}。上游核心：${ups}；中游關鍵：${mids}。`;
    }
    const foundStock = D.stocks.find(s => kw.includes(s.ticker) || kw.includes(s.name.toLowerCase()));
    if (foundStock) {
      return `${foundStock.name}（${foundStock.ticker}）收 ${foundStock.close} 元（${fmtPct(foundStock.pct)}），PE ${foundStock.pe} 倍、外資 ${foundStock.foreignNet > 0 ? '+' : ''}${foundStock.foreignNet} 張、投信 ${foundStock.trustNet > 0 ? '+' : ''}${foundStock.trustNet} 張。${foundStock.memo}`;
    }
    return `${D.DATA_DATE} 加權指數收 ${m.index.toLocaleString()}（${fmtPct(m.pct)}）。您可輸入「今日最強題材」、「三大法人買超」、「CoWoS」或任一個股代號查詢。`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = btn.dataset.section;
        const defaultSub = sec === 'focus' ? 'market' : sec === 'themes' ? 'list' : '';
        navigate(sec, defaultSub);
      });
    });

    document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      navigate('focus', 'market');
    });

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      localStorage.setItem('investdog_theme', state.theme);
      renderApp();
    });

    document.getElementById('open-search-btn')?.addEventListener('click', openSearchModal);
    document.getElementById('global-search-input')?.addEventListener('input', (e) => renderSearchResults(e.target.value));

    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearchModal();
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop.open').forEach(m => m.classList.remove('open'));
        document.getElementById('assistant-drawer')?.classList.remove('open');
      }
    });

    const fab = document.getElementById('assistant-fab');
    const drawer = document.getElementById('assistant-drawer');
    const chatLog = document.getElementById('assistant-messages');
    const chatForm = document.getElementById('assistant-form');
    const chatInput = document.getElementById('assistant-input');

    fab?.addEventListener('click', () => drawer?.classList.toggle('open'));
    document.getElementById('close-assistant-btn')?.addEventListener('click', () => drawer?.classList.remove('open'));

    document.querySelectorAll('[data-quick-ask]').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.quickAsk;
        appendMsg('user', q);
        appendMsg('bot', answerAssistantQuery(q));
      });
    });

    function appendMsg(role, text) {
      if (!chatLog) return;
      const div = document.createElement('div');
      div.style.cssText = role === 'user'
        ? 'align-self:flex-end;background:var(--accent-soft);color:var(--accent-ink);padding:7px 11px;border-radius:12px;font-size:12.5px;max-width:85%'
        : 'align-self:flex-start;background:var(--bg-surface-2);color:var(--ink-primary);padding:9px 12px;border-radius:12px;font-size:12.5px;line-height:1.55;max-width:92%';
      div.textContent = text;
      chatLog.appendChild(div);
      chatLog.scrollTop = chatLog.scrollHeight;
    }

    chatForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = chatInput.value.trim();
      if (!q) return;
      appendMsg('user', q);
      appendMsg('bot', answerAssistantQuery(q));
      chatInput.value = '';
    });

    window.addEventListener('resize', () => {
      if (state.section === 'focus' && state.subView === 'market') drawTaiexCanvas();
    });

    renderApp();
  });
})();
