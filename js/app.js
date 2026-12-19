/* ==========================================================================
   InvestDog v2 — 全市場 2,250+ 檔個股／ETF・20 大深度供應鏈・40 因子多空選股・即時新聞引擎
   ========================================================================== */

(function () {
  const D = window.INVESTDOG_DATA;
  const stockMap = new Map((D.stocks || []).map(s => [s.ticker, s]));
  const themeMap = new Map((D.themes || []).map(t => [t.slug, t]));

  // 預先快取各選股因子符合檔數，確保 2,250+ 檔切換毫秒級反應
  const ruleMatchCounts = {};
  (D.screenerRules || []).forEach(r => {
    ruleMatchCounts[r.id] = (D.stocks || []).filter(r.check).length;
  });

  const allSectors = ['全部產業', ...Array.from(new Set((D.stocks || []).map(s => s.sector))).sort()];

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
    // 全市場個股總表狀態
    allMarket: '全部',
    allAsset: '全部',
    allSector: '全部產業',
    allTrend: '全部趨勢',
    allQuery: '',
    allSort: 'turnover_desc',
    allPage: 1,
    // 強弱勢排行狀態
    moverSort: 'pct_desc',
    moverMarket: '全部',
    moverAsset: 'stock',
    moverPage: 1,
    // 行事曆
    calFilter: '全部',
    // 多空量化選股狀態
    screenerSelected: ['bull_align', 'vol_15', 'liq_1b'],
    screenerLogic: 'AND',
    screenerMarket: '全部',
    screenerAsset: '全部',
    screenerRuleTab: 'all',
    screenerQuery: '',
    screenerSort: 'turnover_desc',
    screenerCols: 'tech',
    screenerPage: 1,
    screenerMobileRulesOpen: false,
    // 即時新聞與重訊狀態
    newsKind: 'all',
    newsTheme: '全部',
    newsQuery: '',
    // 深度筆記狀態
    noteFilter: '全部',
    // 自選與主題偏好
    watchlistStocks: JSON.parse(localStorage.getItem('investdog_watch_stocks') || '["2330","2454","2383","6515","3017","1519"]'),
    watchlistThemes: JSON.parse(localStorage.getItem('investdog_watch_themes') || '["cowos","testing-interface","cpo-silicon-photonics","ai-cooling"]'),
    customNotes: JSON.parse(localStorage.getItem('investdog_custom_notes') || '[]'),
    theme: localStorage.getItem('investdog_theme') || 'dark'
  };

  const PAGE_SIZE = 50;

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtPct(val) {
    const num = Number(val || 0);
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

  function trendBadgeHtml(trendState) {
    if (trendState === '多頭排列') return `<span class="badge-up">▲ 多頭排列</span>`;
    if (trendState === '偏多整理') return `<span class="badge-up" style="opacity:0.85">↗ 偏多整理</span>`;
    if (trendState === '空頭排列') return `<span class="badge-down">▼ 空頭排列</span>`;
    if (trendState === '偏空弱勢') return `<span class="badge-down" style="opacity:0.85">↘ 偏空弱勢</span>`;
    return `<span class="badge-flat">↔ 區間盤整</span>`;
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
    return stockMap.get(ticker);
  }

  function getTheme(slug) {
    return themeMap.get(slug);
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

  function formatDeepNoteContent(rawText) {
    const lines = String(rawText || '').split('\n');
    return lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return '<div style="height:8px"></div>';
      if (/^【.+】$/.test(trimmed)) {
        return `<div class="note-sec-title">${escHtml(trimmed.replace(/^【|】$/g, ''))}</div>`;
      }
      return `<div style="margin-bottom:4px">${escHtml(trimmed)}</div>`;
    }).join('');
  }

  function renderPagination(totalItems, currentPage, pageAttr) {
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (totalPages <= 1) return '';
    const startIdx = (currentPage - 1) * PAGE_SIZE + 1;
    const endIdx = Math.min(totalItems, currentPage * PAGE_SIZE);

    const pages = [];
    const fromP = Math.max(1, currentPage - 2);
    const toP = Math.min(totalPages, currentPage + 2);
    if (fromP > 1) pages.push(1);
    if (fromP > 2) pages.push('...');
    for (let p = fromP; p <= toP; p++) pages.push(p);
    if (toP < totalPages - 1) pages.push('...');
    if (toP < totalPages) pages.push(totalPages);

    return `
      <div class="pagination-bar">
        <span class="num">顯示第 ${startIdx.toLocaleString()}–${endIdx.toLocaleString()} 檔（共 ${totalItems.toLocaleString()} 檔）</span>
        <div class="page-controls">
          <button class="page-btn" ${currentPage <= 1 ? 'disabled' : ''} data-${pageAttr}="${currentPage - 1}">‹ 上一頁</button>
          ${pages.map(p => p === '...'
            ? `<span style="padding:0 4px">…</span>`
            : `<button class="page-btn num ${p === currentPage ? 'active' : ''}" data-${pageAttr}="${p}">${p}</button>`
          ).join('')}
          <button class="page-btn" ${currentPage >= totalPages ? 'disabled' : ''} data-${pageAttr}="${currentPage + 1}">下一頁 ›</button>
        </div>
      </div>
    `;
  }

  function shortName(t) {
    if (!t) return '';
    return window.InvestDogLive ? window.InvestDogLive.shortThemeName(t) : (t.name || String(t));
  }

  let newsTipSeq = 0;
  function renderNewsCardHtml(n) {
    const badge = n.kind === 'mops'
      ? `<span class="news-badge-mops">重訊 MOPS</span>`
      : `<span class="news-badge-media">${escHtml(n.category || '快訊')}</span>`;
    const tickerBtns = (n.tickers || []).slice(0, 4).map(tk => {
      const st = getStock(tk);
      if (!st) return '';
      return `<button class="tag-pill" style="cursor:pointer" data-open-stock="${st.ticker}">
        <strong>${escHtml(st.name)}</strong> <span class="num">${st.ticker}</span>
        <span class="num ${dirClass(st.pct)}">${fmtPct(st.pct)}</span>
      </button>`;
    }).join('');
    const themeBtns = (n.themes || []).slice(0, 2).map(slug => {
      const th = getTheme(slug);
      if (!th) return '';
      return `<button class="tag-pill accent" style="cursor:pointer" data-open-theme="${th.slug}">${escHtml(shortName(th))} ›</button>`;
    }).join('');

    const cleanTitle = String(n.title || '').trim();
    const cleanSum = String(n.summary || '').trim();
    const hasExtraSum = cleanSum && cleanSum.length > cleanTitle.length + 14 && !cleanTitle.startsWith(cleanSum.slice(0, 14));
    const tipId = hasExtraSum ? `ntip-${++newsTipSeq}` : '';

    return `
      <article class="news-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${badge}
            <span style="font-size:11.5px;color:var(--ink-muted)">${escHtml(n.source)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            ${hasExtraSum ? `<button type="button" class="tip-btn" style="padding:1px 7px;font-size:11px" data-tip-target="${tipId}">ⓘ 摘要</button>` : ''}
            <span class="num" style="font-size:11.5px;color:var(--ink-muted)">${escHtml(n.time)}</span>
          </div>
        </div>
        <div style="font-weight:650;font-size:14px;line-height:1.45;margin-bottom:8px">
          ${n.url ? `<a href="${escHtml(n.url)}" target="_blank" rel="noopener noreferrer">${escHtml(cleanTitle)} ↗</a>` : escHtml(cleanTitle)}
        </div>
        ${hasExtraSum ? `<div id="${tipId}" class="tip-drawer" style="margin-bottom:8px">${escHtml(cleanSum)}</div>` : ''}
        ${(tickerBtns || themeBtns) ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${themeBtns}${tickerBtns}</div>` : ''}
      </article>
    `;
  }

  function applyTheme() {
    if (state.theme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
      meta.setAttribute('content', state.theme === 'light' ? '#f4f4f6' : '#141417');
    });
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.innerHTML = state.theme === 'light'
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
      btn.title = state.theme === 'light' ? '切換至夜晚模式' : '切換至日間模式';
    }
  }

  const navHistory = [];
  let suppressNextPop = false;
  const SECTION_LABELS = {
    live: '即時',
    focus: '大盤',
    themes: '產業',
    screener: '選股',
    quant: '回測',
    news: '新聞',
    notes: '筆記',
    watchlist: '自選'
  };
  const SUB_LABELS = {
    market: '大盤',
    allstocks: '全市場',
    heatmap: '熱力圖',
    movers: '強弱榜',
    calendar: '行事曆',
    list: '供應鏈',
    detail: '圖譜'
  };

  function describeSnap(snap) {
    if (!snap) return '上一頁';
    if (snap.section === 'themes' && snap.subView === 'detail') {
      const th = getTheme(snap.themeSlug);
      return th ? shortName(th) : '供應鏈';
    }
    if (snap.section === 'focus' && snap.subView && SUB_LABELS[snap.subView]) {
      return SUB_LABELS[snap.subView];
    }
    return SECTION_LABELS[snap.section] || '上一頁';
  }

  function hasOpenOverlay() {
    if (document.getElementById('owner-auth-modal')?.classList.contains('open')) return '關閉驗證';
    if (document.getElementById('stock-modal')?.classList.contains('open')) return '關閉個股';
    if (document.getElementById('search-modal')?.classList.contains('open')) return '關閉搜尋';
    if (document.getElementById('assistant-drawer')?.classList.contains('open')) return '關閉助教';
    return '';
  }

  function canGoBack() {
    if (hasOpenOverlay()) return true;
    if (navHistory.length > 0) return true;
    if (state.section === 'themes' && state.subView === 'detail') return true;
    if (state.section === 'focus' && state.subView !== 'market') return true;
    return false;
  }

  function getBackLabel() {
    const ov = hasOpenOverlay();
    if (ov) return ov;
    if (navHistory.length > 0) return `返回 ${describeSnap(navHistory[navHistory.length - 1])}`;
    if (state.section === 'themes' && state.subView === 'detail') return '返回 供應鏈';
    if (state.section === 'focus' && state.subView !== 'market') return '返回 大盤';
    return '上一頁';
  }

  function goBack(fromPopState = false) {
    const ownerModal = document.getElementById('owner-auth-modal');
    if (ownerModal?.classList.contains('open')) {
      ownerModal.classList.remove('open');
      return true;
    }
    const stockModal = document.getElementById('stock-modal');
    if (stockModal?.classList.contains('open')) {
      stockModal.classList.remove('open');
      return true;
    }
    const searchModal = document.getElementById('search-modal');
    if (searchModal?.classList.contains('open')) {
      searchModal.classList.remove('open');
      return true;
    }
    const drawer = document.getElementById('assistant-drawer');
    if (drawer?.classList.contains('open')) {
      drawer.classList.remove('open');
      return true;
    }

    if (navHistory.length > 0) {
      const prev = navHistory.pop();
      state.section = prev.section;
      state.subView = prev.subView;
      state.themeSlug = prev.themeSlug;
      if (prev.themeViewMode) state.themeViewMode = prev.themeViewMode;
      renderApp();
      window.scrollTo({ top: prev.scrollY || 0, behavior: 'auto' });
      if (!fromPopState && window.history.state && window.history.state.idx > 0) {
        suppressNextPop = true;
        try { window.history.back(); } catch (_) { suppressNextPop = false; }
      }
      return true;
    }

    if (state.section === 'themes' && state.subView === 'detail') {
      state.subView = 'list';
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    }
    if (state.section === 'focus' && state.subView !== 'market') {
      state.subView = 'market';
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    }
    return false;
  }

  function navigate(section, subView, slug) {
    const nextSection = section || state.section;
    const nextSub = subView || (nextSection === 'focus' && state.section !== 'focus' ? 'market' : nextSection === 'themes' && state.section !== 'themes' ? 'list' : state.subView);
    const nextSlug = slug || state.themeSlug;

    const changed = nextSection !== state.section || nextSub !== state.subView || (nextSub === 'detail' && nextSlug !== state.themeSlug);
    if (changed) {
      navHistory.push({
        section: state.section,
        subView: state.subView,
        themeSlug: state.themeSlug,
        themeViewMode: state.themeViewMode,
        scrollY: window.scrollY || 0
      });
      if (navHistory.length > 40) navHistory.shift();
      try {
        window.history.pushState({ idx: navHistory.length }, '');
      } catch (_) {}
    }

    state.section = nextSection;
    if (subView) state.subView = subView;
    else if (changed) state.subView = nextSub;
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
      stamp.textContent = `資料日 ${D.DATA_DATE}`;
    }

    const subWrap = document.getElementById('subnav-bar-wrap');
    const subEl = document.getElementById('subnav-pills');
    if (!subEl) return;

    const hasSubTabs = state.section === 'focus' || state.section === 'themes';
    if (subWrap) subWrap.classList.toggle('is-hidden', !hasSubTabs);
    if (!hasSubTabs) {
      subEl.innerHTML = '';
      return;
    }

    let pillsHtml = '';
    if (state.section === 'focus') {
      const tabs = [
        { id: 'market', label: '大盤' },
        { id: 'allstocks', label: `全市場 (${D.stocks.length.toLocaleString()})` },
        { id: 'heatmap', label: '熱力圖' },
        { id: 'movers', label: '強弱榜' },
        { id: 'calendar', label: '行事曆' }
      ];
      pillsHtml = tabs.map(t =>
        `<button class="sub-pill ${state.subView === t.id ? 'active' : ''}" data-sub="${t.id}">${t.label}</button>`
      ).join('');
    } else if (state.section === 'themes') {
      pillsHtml = `
        <button class="sub-pill ${state.subView !== 'detail' && state.themeViewMode === 'cards' ? 'active' : ''}" data-action="theme-cards">供應鏈圖譜</button>
        <button class="sub-pill ${state.subView !== 'detail' && state.themeViewMode === 'table' ? 'active' : ''}" data-action="theme-table">績效排行</button>
        ${state.subView === 'detail' ? `<span class="sub-pill active">${escHtml(shortName(getTheme(state.themeSlug)))}</span>` : ''}
      `;
    }
    subEl.innerHTML = pillsHtml;

    subEl.querySelectorAll('[data-sub]').forEach(b => {
      b.addEventListener('click', () => {
        navigate('focus', b.dataset.sub);
      });
    });
    const btnCards = subEl.querySelector('[data-action="theme-cards"]');
    if (btnCards) btnCards.addEventListener('click', () => { state.themeViewMode = 'cards'; if (state.subView === 'detail') navigate('themes', 'list'); else renderApp(); });
    const btnTable = subEl.querySelector('[data-action="theme-table"]');
    if (btnTable) btnTable.addEventListener('click', () => { state.themeViewMode = 'table'; if (state.subView === 'detail') navigate('themes', 'list'); else renderApp(); });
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
        const codes = [...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers];
        const leader = codes.map(getStock).filter(Boolean).sort((a, b) => b.pct - a.pct)[0];
        return `<tr class="clickable" data-open-theme="${t.slug}">
          <td><span class="stock-name">${escHtml(shortName(t))}</span><span class="sub-cell">${escHtml(t.category)}</span></td>
          <td class="right num ${dirClass(t[state.sectorPeriod])}">${fmtPct(t[state.sectorPeriod])}</td>
          <td class="right">${leader ? `${escHtml(leader.name)} <span class="num ${dirClass(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</td>
          <td class="right num">${t.turnoverB.toFixed(1)}億</td>
        </tr>`;
      }).join('');
      losersRows = [...sorted].reverse().slice(0, 6).map(t => {
        const codes = [...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers];
        const leader = codes.map(getStock).filter(Boolean).sort((a, b) => a.pct - b.pct)[0];
        return `<tr class="clickable" data-open-theme="${t.slug}">
          <td><span class="stock-name">${escHtml(shortName(t))}</span><span class="sub-cell">${escHtml(t.category)}</span></td>
          <td class="right num ${dirClass(t[state.sectorPeriod])}">${fmtPct(t[state.sectorPeriod])}</td>
          <td class="right">${leader ? `${escHtml(leader.name)} <span class="num ${dirClass(leader.pct)}">${fmtPct(leader.pct)}</span>` : '-'}</td>
          <td class="right num">${t.turnoverB.toFixed(1)}億</td>
        </tr>`;
      }).join('');
    } else {
      gainersRows = D.officialSectors.gainers.slice(0, 6).map(s => `
        <tr>
          <td><span class="stock-name">${escHtml(s.name)}</span><span class="sub-cell">${escHtml(s.upDown)}</span></td>
          <td class="right num ${dirClass(s[state.sectorPeriod])}">${fmtPct(s[state.sectorPeriod])}</td>
          <td class="right num ${dirClass(s.pct)}">${escHtml(s.leader)}</td>
          <td class="right num">類股指數</td>
        </tr>
      `).join('');
      losersRows = D.officialSectors.losers.map(s => `
        <tr>
          <td><span class="stock-name">${escHtml(s.name)}</span><span class="sub-cell">${escHtml(s.upDown)}</span></td>
          <td class="right num ${dirClass(s[state.sectorPeriod])}">${fmtPct(s[state.sectorPeriod])}</td>
          <td class="right num ${dirClass(s.pct)}">${escHtml(s.leader)}</td>
          <td class="right num">類股指數</td>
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

    const commonOnly = D.stocks.filter(s => s.assetType === 'stock');
    const topMcap = [...commonOnly].sort((a, b) => b.mcapB - a.mcapB).slice(0, 10);
    const topTurn = [...D.stocks].sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 10);
    const topNews = (D.dailyNews || []).slice(0, 4);
    const chgSign = m.change > 0 ? '+' : '';
    const activeIdxCode = window.InvestDogLive ? window.InvestDogLive.getActiveIndexCode() : 'TSE01';
    const marketTf = window.InvestDogLive ? window.InvestDogLive.getMarketTf() : '1D';
    const idxSwitchHtml = `
      <div class="seg-group kline-extra-slot" role="group" aria-label="指數與期貨切換">
        <button type="button" class="seg-btn ${activeIdxCode === 'TSE01' ? 'active' : ''}" data-live-chart-sym="TSE01">加權</button>
        <button type="button" class="seg-btn ${activeIdxCode === 'OTC01' ? 'active' : ''}" data-live-chart-sym="OTC01">櫃買</button>
        <button type="button" class="seg-btn ${activeIdxCode === 'TXF' ? 'active' : ''}" data-live-chart-sym="TXF">台指期</button>
        <button type="button" class="seg-btn ${activeIdxCode === 'TWN' ? 'active' : ''}" data-live-chart-sym="TWN">富台指</button>
      </div>
    `;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">大盤總覽</h1>
          <span class="tag-pill num">多頭 <strong class="up">${m.bullAlignedCount || 0}</strong> : 空頭 <strong class="down">${m.bearAlignedCount || 0}</strong></span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-market-summary">💡 盤勢摘要</button>
      </div>
      <div id="tip-market-summary" class="tip-drawer">
        資料日 ${escHtml(m.date)}（同步時間 ${escHtml(D.SYNCED_AT || D.DATA_DATE)}）：加權收 <strong>${m.index.toLocaleString()}</strong> 點（${chgSign}${m.change} / ${fmtPct(m.pct)}），上市櫃成交值 <strong>${m.turnoverTrillion} 兆元</strong>，共 ${m.upThemesCount}/${m.totalThemesCount} 條核心供應鏈收紅。
      </div>

      ${window.InvestDogStats ? window.InvestDogStats.cardHtml() : ''}

      <section class="kpi-grid" aria-label="大盤核心指標">
        <div class="kpi-tile">
          <div class="kpi-label"><span>加權指數</span><span class="${badgeClass(m.pct)} num" data-live-kpi-taiex-pct="1">${fmtPct(m.pct)}</span></div>
          <div class="kpi-value num ${dirClass(m.change)}" data-live-kpi-taiex="1">${m.index.toLocaleString()}</div>
          <div class="kpi-foot"><span><strong class="num ${dirClass(m.change)}">${chgSign}${m.change}</strong></span><span class="num">高 ${m.high.toLocaleString()} / 低 ${m.low.toLocaleString()}</span></div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>總成交值</span><span class="tag-pill accent num">量比 ${m.volRatio}x</span></div>
          <div class="kpi-value num">${m.turnoverTrillion} 兆</div>
          <div class="kpi-foot"><span>均量 <strong class="num">${m.avg20TurnoverTrillion}兆</strong></span><button class="seg-btn" style="padding:1px 8px" data-goto-allstocks="1">全市場 ›</button></div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>漲 / 平 / 跌</span><span class="num">停 ${m.limitUp} / ${m.limitDown}</span></div>
          <div class="kpi-value num"><span class="up">${m.upCount}</span> / <span class="flat">${m.flatCount}</span> / <span class="down">${m.downCount}</span></div>
          <div class="breadth-bar" title="上漲 ${upPct}% / 平盤 ${flatPct}% / 下跌 ${downPct}%">
            <div class="breadth-seg-up" style="width:${upPct}%"></div>
            <div class="breadth-seg-flat" style="width:${flatPct}%"></div>
            <div class="breadth-seg-down" style="width:${downPct}%"></div>
          </div>
        </div>
        <div class="kpi-tile">
          <div class="kpi-label"><span>領漲題材 &amp; 法人</span><span class="num ${dirClass(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0)}">${(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0) > 0 ? '+' : ''}${(D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0)}億</span></div>
          <div class="kpi-value" style="font-size:17.5px;line-height:1.25">${escHtml(shortName(m.strongestTheme))}</div>
          <div class="kpi-foot">
            <a href="#theme" data-open-theme="${m.strongestTheme.slug}" style="cursor:pointer"><strong class="${dirClass(m.strongestTheme.pct)}">${fmtPct(m.strongestTheme.pct)}</strong>・拆解 ›</a>
          </div>
        </div>
      </section>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header" style="margin-bottom:8px">
            <h2 class="card-title">大盤 K 線與四線均線趨勢</h2>
            <span class="card-meta num">昨收 ${m.prevClose.toLocaleString()}｜開 ${m.open.toLocaleString()}</span>
          </div>
          ${window.InvestDogLive
            ? window.InvestDogLive.renderKlineWidgetShell('market-main-kwidget', marketTf, 255, idxSwitchHtml)
            : `<canvas id="taiex-canvas" height="260" style="width:100%;height:260px;display:block"></canvas>`}
        </div>

        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px">
          <div>
            <div class="card-header" style="margin-bottom:6px">
              <h2 class="card-title">三大法人（億）</h2>
              <span class="card-meta">${escHtml(m.date)}</span>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr><th>身分別</th><th class="right">買進</th><th class="right">賣出</th><th class="right">買賣超</th></tr>
                </thead>
                <tbody>
                  ${D.institutionalFlows.map(r => `
                    <tr style="${r.isTotal ? 'font-weight:700;background:var(--bg-surface-2)' : ''}">
                      <td>${escHtml(r.role)}</td>
                      <td class="right num">${r.buy.toLocaleString()}</td>
                      <td class="right num">${r.sell.toLocaleString()}</td>
                      <td class="right num ${dirClass(r.net)}">${r.net > 0 ? '+' : ''}${r.net.toFixed(1)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div style="border-top:1px solid var(--border-subtle);padding-top:10px">
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--ink-muted);margin-bottom:5px">
              <span>外資近 20 日趨勢</span>
              <span class="num ${dirClass(D.institutionalFlows[0]?.net || 0)}">${(D.institutionalFlows[0]?.net || 0) > 0 ? '+' : ''}${D.institutionalFlows[0]?.net || 0}億</span>
            </div>
            <div style="display:flex;gap:3px;align-items:flex-end">${foreignBars}</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:12px">
              <div><span style="color:var(--ink-muted);display:block">融資餘額</span><strong class="num">${m.marginBalanceBillion.toLocaleString()}億</strong></div>
              <div><span style="color:var(--ink-muted);display:block">融券餘額</span><strong class="num">${m.shortLots.toLocaleString()}張</strong></div>
              <div><span style="color:var(--ink-muted);display:block">多空排列</span><strong class="num"><span class="up">${m.bullAlignedCount || 0}</span> : <span class="down">${m.bearAlignedCount || 0}</span></strong></div>
            </div>
          </div>
        </div>
      </section>

      ${topNews.length ? `
      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 class="card-title">重點新聞 &amp; 重訊</h2>
          <button class="seg-btn active" data-goto-news="1">全部 ${(D.dailyNews || []).length} 則 ›</button>
        </div>
        <div class="grid-2" style="margin-bottom:0">
          ${topNews.map(renderNewsCardHtml).join('')}
        </div>
      </section>
      ` : ''}

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h2 class="card-title">族群強弱輪動</h2>
            <div class="seg-group">
              <button class="seg-btn ${state.sectorMode === 'themes' ? 'active' : ''}" data-smode="themes">供應鏈</button>
              <button class="seg-btn ${state.sectorMode === 'official' ? 'active' : ''}" data-smode="official">官方類股</button>
            </div>
          </div>
          <div class="seg-group">
            <button class="seg-btn ${state.sectorPeriod === 'pct' ? 'active' : ''}" data-speriod="pct">今日</button>
            <button class="seg-btn ${state.sectorPeriod === 'pct5d' ? 'active' : ''}" data-speriod="pct5d">5日</button>
            <button class="seg-btn ${state.sectorPeriod === 'pct20d' ? 'active' : ''}" data-speriod="pct20d">20日</button>
          </div>
        </div>
        <div class="grid-2" style="margin-bottom:0">
          <div>
            <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;color:var(--up-text)">▲ 領漲前段班</div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>名稱</th><th class="right">漲跌幅</th><th class="right">領頭股</th><th class="right">成交</th></tr></thead>
                <tbody>${gainersRows}</tbody>
              </table>
            </div>
          </div>
          <div>
            <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;color:var(--down-text)">▼ 弱勢整理</div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>名稱</th><th class="right">漲跌幅</th><th class="right">指標股</th><th class="right">成交</th></tr></thead>
                <tbody>${losersRows}</tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <section class="grid-main-side">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">多空廣度指標</h2>
          </div>
          <div class="macro-grid">
            ${D.globalIndicators.map(g => `
              <div class="macro-card">
                <div style="font-size:12px;color:var(--ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(g.name)}</div>
                <div style="display:flex;align-items:baseline;justify-content:space-between;gap:4px">
                  <strong class="num" style="font-size:14.5px">${escHtml(g.value)}</strong>
                  <span class="num ${dirClass(g.pct)}" style="font-size:11.5px;font-weight:600">${escHtml(g.change)}</span>
                </div>
                <div>${renderSparkline(g.trend, g.pct, 100, 22)}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">漲跌分布</h2>
            <span class="card-meta num">${totalFirms.toLocaleString()} 檔普通股</span>
          </div>
          <div class="hist-bars" style="grid-template-columns:repeat(${m.returnBuckets.length}, minmax(0, 1fr))">${histHtml}</div>
          <div style="display:flex;justify-content:space-between;margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);font-size:12px;color:var(--ink-secondary)">
            <span>漲停 <strong class="num up">${m.limitUp}</strong></span>
            <span>跌停 <strong class="num down">${m.limitDown}</strong></span>
            <span>上漲比 <strong class="num">${upPct}%</strong></span>
          </div>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:0">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">台股前十大權值龍頭即時表現</h2>
            <button class="seg-btn" data-goto-allstocks="1">全市場總表 ›</button>
          </div>
          <div class="table-wrap">
            <table class="data-table sticky-stock">
              <thead><tr><th>#</th><th>個股</th><th class="right">收盤</th><th class="right">漲跌幅</th><th>均線趨勢</th><th class="right">真實20日走勢</th></tr></thead>
              <tbody>
                ${topMcap.map((s, idx) => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td class="num" style="color:var(--ink-muted)">${idx + 1}</td>
                    <td><div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                    <td class="right num">${s.close.toLocaleString()}</td>
                    <td class="right num ${dirClass(s.pct)}">${fmtPct(s.pct)}</td>
                    <td>${trendBadgeHtml(s.trendState)}</td>
                    <td class="right">${renderSparkline(s.spark20d, s.pct20d, 72, 22)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">今日全市場成交值人氣 Top 10</h2>
            <button class="seg-btn" data-goto-movers="1">多空強弱榜 ›</button>
          </div>
          <div class="table-wrap">
            <table class="data-table sticky-stock">
              <thead><tr><th>#</th><th>個股</th><th class="right">收盤</th><th class="right">漲跌幅</th><th class="right">成交值</th><th class="right">外資 / 投信</th></tr></thead>
              <tbody>
                ${topTurn.map((s, idx) => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td class="num" style="color:var(--ink-muted)">${idx + 1}</td>
                    <td><div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                    <td class="right num">${s.close.toLocaleString()}</td>
                    <td class="right num ${dirClass(s.pct)}">${fmtPct(s.pct)}</td>
                    <td class="right num">${s.turnoverB.toFixed(1)} 億</td>
                    <td class="right num"><span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span> / <span class="${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  function renderAllStocksView() {
    const kw = state.allQuery.trim().toLowerCase();
    const filtered = D.stocks.filter(s => {
      if (state.allMarket !== '全部' && s.market !== state.allMarket) return false;
      if (state.allAsset !== '全部' && s.assetType !== state.allAsset) return false;
      if (state.allSector !== '全部產業' && s.sector !== state.allSector) return false;
      if (state.allTrend !== '全部趨勢' && s.trendState !== state.allTrend) return false;
      if (kw) {
        const hit = s.ticker.toLowerCase().includes(kw)
          || s.name.toLowerCase().includes(kw)
          || s.sector.toLowerCase().includes(kw)
          || (s.signals || []).some(sig => sig.toLowerCase().includes(kw));
        if (!hit) return false;
      }
      return true;
    });

    const sorters = {
      turnover_desc: (a, b) => b.turnoverB - a.turnoverB,
      pct_desc: (a, b) => b.pct - a.pct,
      pct_asc: (a, b) => a.pct - b.pct,
      pct20_desc: (a, b) => b.pct20d - a.pct20d,
      pct20_asc: (a, b) => a.pct20d - b.pct20d,
      mcap_desc: (a, b) => b.mcapB - a.mcapB,
      foreign_desc: (a, b) => b.foreignNet - a.foreignNet,
      trust_desc: (a, b) => b.trustNet - a.trustNet,
      revyoy_desc: (a, b) => b.revYoY - a.revYoY,
      yield_desc: (a, b) => b.yield - a.yield,
      code_asc: (a, b) => a.ticker.localeCompare(b.ticker)
    };
    filtered.sort(sorters[state.allSort] || sorters.turnover_desc);

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.allPage > totalPages) state.allPage = 1;
    const pageSlice = filtered.slice((state.allPage - 1) * PAGE_SIZE, state.allPage * PAGE_SIZE);

    const trends = ['全部趨勢', '多頭排列', '偏多整理', '區間盤整', '偏空弱勢', '空頭排列'];

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">全市場報價總表</h1>
          <span class="tag-pill num">${D.stocks.length.toLocaleString()} 檔</span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-allstocks">ⓘ 說明</button>
      </div>
      <div id="tip-allstocks" class="tip-drawer">
        涵蓋上市與上櫃普通股及掛牌 ETF，整合 60 日均線趨勢、MOPS 月營收、三大法人與融資融券；盤中翻頁時會自動即時抓價跳動。
      </div>

      <div class="card">
        <div class="filter-toolbar" style="margin-bottom:12px">
          <div class="filter-row">
            <input id="allstocks-search-input" class="input-field" style="min-width:230px" type="search" placeholder="搜尋代號、名稱或訊號（例：2330、0050、漲停）..." value="${escHtml(state.allQuery)}" />
            <div class="seg-group">
              <button class="seg-btn ${state.allMarket === '全部' ? 'active' : ''}" data-amarket="全部">全市場</button>
              <button class="seg-btn ${state.allMarket === '上市' ? 'active' : ''}" data-amarket="上市">上市</button>
              <button class="seg-btn ${state.allMarket === '上櫃' ? 'active' : ''}" data-amarket="上櫃">上櫃</button>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.allAsset === '全部' ? 'active' : ''}" data-aasset="全部">全部標的</button>
              <button class="seg-btn ${state.allAsset === 'stock' ? 'active' : ''}" data-aasset="stock">普通股</button>
              <button class="seg-btn ${state.allAsset === 'etf' ? 'active' : ''}" data-aasset="etf">ETF</button>
            </div>
            <select id="allstocks-sector-select" class="input-field" style="padding:5px 12px">
              ${allSectors.map(sec => `<option value="${escHtml(sec)}" ${state.allSector === sec ? 'selected' : ''}>${escHtml(sec)}</option>`).join('')}
            </select>
          </div>
          <div class="filter-row">
            <span style="font-size:12px;color:var(--ink-muted)">排序：</span>
            <select id="allstocks-sort-select" class="input-field" style="padding:5px 12px">
              <option value="turnover_desc" ${state.allSort === 'turnover_desc' ? 'selected' : ''}>成交值（高 → 低）</option>
              <option value="pct_desc" ${state.allSort === 'pct_desc' ? 'selected' : ''}>今日漲幅（強 → 弱）</option>
              <option value="pct_asc" ${state.allSort === 'pct_asc' ? 'selected' : ''}>今日跌幅（弱 → 強）</option>
              <option value="pct20_desc" ${state.allSort === 'pct20_desc' ? 'selected' : ''}>近20日漲幅（強 → 弱）</option>
              <option value="pct20_asc" ${state.allSort === 'pct20_asc' ? 'selected' : ''}>近20日跌幅（空頭弱勢）</option>
              <option value="mcap_desc" ${state.allSort === 'mcap_desc' ? 'selected' : ''}>總市值（大 → 小）</option>
              <option value="foreign_desc" ${state.allSort === 'foreign_desc' ? 'selected' : ''}>外資買超張數</option>
              <option value="trust_desc" ${state.allSort === 'trust_desc' ? 'selected' : ''}>投信買超張數</option>
              <option value="revyoy_desc" ${state.allSort === 'revyoy_desc' ? 'selected' : ''}>月營收年增率 YoY</option>
              <option value="yield_desc" ${state.allSort === 'yield_desc' ? 'selected' : ''}>現金殖利率</option>
              <option value="code_asc" ${state.allSort === 'code_asc' ? 'selected' : ''}>股票代號（小 → 大）</option>
            </select>
          </div>
        </div>

        <div class="filter-row" style="margin-bottom:14px">
          <span style="font-size:12px;color:var(--ink-muted)">均線多空架構快篩：</span>
          <div class="seg-group" style="flex-wrap:wrap">
            ${trends.map(tr => `<button class="seg-btn ${state.allTrend === tr ? 'active' : ''}" data-atrend="${tr}">${tr}</button>`).join('')}
          </div>
          <span class="card-meta" style="margin-left:auto">篩選出 <strong class="num" style="color:var(--accent)">${filtered.length.toLocaleString()}</strong> 檔標的</span>
        </div>

        <div class="table-wrap">
          <table class="data-table sticky-stock">
            <thead>
              <tr>
                <th>自選</th>
                <th>代號 / 名稱</th>
                <th class="right">收盤價</th>
                <th class="right">今日漲跌</th>
                <th class="right">近20日</th>
                <th>均線趨勢 / RSI</th>
                <th class="right">成交值 / 量比</th>
                <th class="right">外資 / 投信(張)</th>
                <th class="right">月營收 YoY</th>
                <th class="right">PE / 殖利率</th>
                <th class="right">真實20日走勢</th>
              </tr>
            </thead>
            <tbody>
              ${pageSlice.map(s => `
                <tr class="clickable" data-open-stock="${s.ticker}">
                  <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                  <td>
                    <div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div>
                    <span class="sub-cell">${s.market}・${escHtml(s.sector)}</span>
                  </td>
                  <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                  <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                  <td class="right num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</td>
                  <td>
                    ${trendBadgeHtml(s.trendState)}
                    <span class="sub-cell num">RSI ${s.rsi14}・乖離 ${s.bias20 > 0 ? '+' : ''}${s.bias20}%</span>
                  </td>
                  <td class="right num">
                    <strong>${s.turnoverB.toFixed(2)} 億</strong>
                    <span class="sub-cell">量比 ${s.volRatio.toFixed(2)}x</span>
                  </td>
                  <td class="right num">
                    <span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span>
                    <span class="sub-cell ${dirClass(s.trustNet)}">投信 ${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span>
                  </td>
                  <td class="right num ${s.assetType === 'etf' ? 'flat' : dirClass(s.revYoY)}">
                    ${s.assetType === 'etf' ? '-' : `${s.revYoY > 0 ? '+' : ''}${s.revYoY.toFixed(1)}%`}
                    ${s.assetType === 'stock' ? `<span class="sub-cell num">EPS ${s.eps.toFixed(2)}</span>` : ''}
                  </td>
                  <td class="right num">
                    <span>${s.pe > 0 ? `${s.pe.toFixed(1)}x` : '-'}</span>
                    <span class="sub-cell">${s.yield > 0 ? `${s.yield.toFixed(2)}%` : '-'}</span>
                  </td>
                  <td class="right">${renderSparkline(s.spark20d, s.pct20d, 76, 22)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        ${renderPagination(filtered.length, state.allPage, 'allpage')}
      </div>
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
    const isTouch = window.matchMedia('(hover: none)').matches;
    const idleText = isTouch
      ? '手指點按或左右滑動圖表，可檢視證交所每日真實開高低收、MA5 / MA20 與成交值'
      : '移動滑鼠至圖表可檢視證交所每日真實開高低收、MA5 / MA20 與成交值';
    if (readout) readout.textContent = idleText;
    const showAt = (clientX) => {
      const r = canvas.getBoundingClientRect();
      const idx = Math.floor((clientX - r.left - padL) / xStep);
      if (idx >= 0 && idx < series.length) {
        renderFrame(idx);
        const d = series[idx];
        if (readout) {
          const cls = d.pct >= 0 ? 'up' : 'down';
          readout.innerHTML = `${d.date}｜開 <strong>${d.open.toLocaleString()}</strong> 高 <strong>${d.high.toLocaleString()}</strong> 低 <strong>${d.low.toLocaleString()}</strong> 收 <strong class="${cls}">${d.close.toLocaleString()} (${fmtPct(d.pct)})</strong>・大盤成交值 <strong>${d.turnover} 兆</strong>`;
        }
      }
    };
    canvas.onmousemove = (ev) => showAt(ev.clientX);
    canvas.onmouseleave = () => {
      renderFrame(-1);
      if (readout) readout.textContent = idleText;
    };
    canvas.style.touchAction = 'pan-y';
    canvas.ontouchstart = (ev) => { if (ev.touches[0]) showAt(ev.touches[0].clientX); };
    canvas.ontouchmove = (ev) => { if (ev.touches[0]) showAt(ev.touches[0].clientX); };
  }

  function renderHeatmapView() {
    const topTurnStocks = [...D.stocks].filter(s => s.assetType === 'stock').sort((a, b) => b.turnoverB - a.turnoverB).slice(0, 24);
    const items = state.heatGroup === 'themes'
      ? D.themes.map(t => ({
          id: t.slug,
          isTheme: true,
          title: shortName(t),
          sub: `${t.turnoverB.toFixed(0)}億`,
          pct: t[state.heatPeriod],
          weight: t.mcapWeight
        }))
      : topTurnStocks.map(s => ({
          id: s.ticker,
          isTheme: false,
          title: `${s.name} ${s.ticker}`,
          sub: `${s.turnoverB.toFixed(1)}億・${s.trendState}`,
          pct: s[state.heatPeriod],
          weight: Math.max(3, Math.min(18, Math.round(Math.sqrt(s.turnoverB) * 0.6)))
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
          <div style="font-weight:700;font-size:${rowSpan > 1 ? '16px' : '13px'};line-height:1.25">${escHtml(it.title)}</div>
          <div style="font-size:11px;opacity:0.84;margin-top:2px">${escHtml(it.sub)}</div>
        </div>
        <div class="num" style="font-size:${rowSpan > 1 ? '20px' : '14px'};font-weight:800">${fmtPct(it.pct)}</div>
      </div>`;
    }).join('');

    return `
      <div class="page-bar">
        <h1 class="page-bar-title">資金熱力圖</h1>
        <button type="button" class="tip-btn" data-tip-target="tip-heatmap">ⓘ 說明</button>
      </div>
      <div id="tip-heatmap" class="tip-drawer">
        方塊面積代表市值權重與成交規模，紅綠深淺反映漲跌強度；點擊任一方塊可檢視供應鏈圖譜或個股 K 線與五檔。
      </div>

      <div class="card">
        <div class="filter-toolbar">
          <div class="filter-row">
            <div class="seg-group">
              <button class="seg-btn ${state.heatGroup === 'themes' ? 'active' : ''}" data-hgroup="themes">20 大產業題材</button>
              <button class="seg-btn ${state.heatGroup === 'stocks' ? 'active' : ''}" data-hgroup="stocks">熱門成交權值股 Top 24</button>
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
    let list = D.stocks.filter(s => {
      if (state.moverMarket !== '全部' && s.market !== state.moverMarket) return false;
      if (state.moverAsset !== '全部' && s.assetType !== state.moverAsset) return false;
      return true;
    });

    if (state.moverSort === 'pct_desc') list.sort((a, b) => b.pct - a.pct);
    else if (state.moverSort === 'pct_asc') list.sort((a, b) => a.pct - b.pct);
    else if (state.moverSort === 'bull_trend') {
      list = list.filter(s => s.bullAligned);
      list.sort((a, b) => b.pct20d - a.pct20d);
    } else if (state.moverSort === 'bear_trend') {
      list = list.filter(s => s.bearAligned);
      list.sort((a, b) => a.pct20d - b.pct20d);
    } else if (state.moverSort === 'turnover') list.sort((a, b) => b.turnoverB - a.turnoverB);
    else if (state.moverSort === 'volRatio') {
      list = list.filter(s => s.turnoverB >= 0.5);
      list.sort((a, b) => b.volRatio - a.volRatio);
    } else if (state.moverSort === 'dualBuy') list.sort((a, b) => (b.foreignNet + b.trustNet * 2) - (a.foreignNet + a.trustNet * 2));
    else if (state.moverSort === 'dualSell') list.sort((a, b) => (a.foreignNet + a.trustNet * 2) - (b.foreignNet + b.trustNet * 2));

    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.moverPage > totalPages) state.moverPage = 1;
    const pageSlice = list.slice((state.moverPage - 1) * PAGE_SIZE, state.moverPage * PAGE_SIZE);

    return `
      <div class="page-bar">
        <h1 class="page-bar-title">多空強弱排行</h1>
        <button type="button" class="tip-btn" data-tip-target="tip-movers">ⓘ 說明</button>
      </div>
      <div id="tip-movers" class="tip-drawer">
        即時檢視全市場漲跌停、四線多頭強勢突破、四線空頭破底與外資投信買賣超排行。
      </div>

      <div class="card">
        <div class="filter-toolbar">
          <div class="filter-row">
            <div class="seg-group" style="flex-wrap:wrap">
              <button class="seg-btn ${state.moverSort === 'pct_desc' ? 'active' : ''}" data-msort="pct_desc">▲ 漲幅排行</button>
              <button class="seg-btn ${state.moverSort === 'pct_asc' ? 'active' : ''}" data-msort="pct_asc">▼ 跌幅排行</button>
              <button class="seg-btn ${state.moverSort === 'bull_trend' ? 'active' : ''}" data-msort="bull_trend">多頭排列強勢</button>
              <button class="seg-btn ${state.moverSort === 'bear_trend' ? 'active' : ''}" data-msort="bear_trend">空頭排列弱勢</button>
              <button class="seg-btn ${state.moverSort === 'turnover' ? 'active' : ''}" data-msort="turnover">成交值排行</button>
              <button class="seg-btn ${state.moverSort === 'volRatio' ? 'active' : ''}" data-msort="volRatio">爆量倍增</button>
              <button class="seg-btn ${state.moverSort === 'dualBuy' ? 'active' : ''}" data-msort="dualBuy">法人大買</button>
              <button class="seg-btn ${state.moverSort === 'dualSell' ? 'active' : ''}" data-msort="dualSell">法人提款</button>
            </div>
          </div>
          <div class="filter-row">
            <div class="seg-group">
              <button class="seg-btn ${state.moverMarket === '全部' ? 'active' : ''}" data-mmarket="全部">全部</button>
              <button class="seg-btn ${state.moverMarket === '上市' ? 'active' : ''}" data-mmarket="上市">上市</button>
              <button class="seg-btn ${state.moverMarket === '上櫃' ? 'active' : ''}" data-mmarket="上櫃">上櫃</button>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.moverAsset === 'stock' ? 'active' : ''}" data-masset="stock">普通股</button>
              <button class="seg-btn ${state.moverAsset === '全部' ? 'active' : ''}" data-masset="全部">含 ETF</button>
            </div>
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table sticky-stock">
            <thead>
              <tr>
                <th>關注</th>
                <th>個股 / 產業</th>
                <th class="right">收盤價 / PE</th>
                <th class="right">今日漲跌</th>
                <th class="right">近20日</th>
                <th>均線架構</th>
                <th class="right">成交值 / 量比</th>
                <th class="right">外資 / 投信(張)</th>
                <th>多空訊號</th>
                <th class="right">真實20日走勢</th>
              </tr>
            </thead>
            <tbody>
              ${pageSlice.map(s => `
                <tr class="clickable" data-open-stock="${s.ticker}">
                  <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                  <td>
                    <div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div>
                    <span class="sub-cell">${s.market}・${escHtml(s.sector)}</span>
                  </td>
                  <td class="right num">
                    <strong>${s.close.toLocaleString()}</strong>
                    <span class="sub-cell">${s.pe > 0 ? `PE ${s.pe.toFixed(1)}x` : '-'}</span>
                  </td>
                  <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                  <td class="right num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</td>
                  <td>${trendBadgeHtml(s.trendState)}</td>
                  <td class="right num">
                    <strong>${s.turnoverB.toFixed(2)} 億</strong>
                    <span class="sub-cell">量比 ${s.volRatio.toFixed(2)}x</span>
                  </td>
                  <td class="right num">
                    <span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span>
                    <span class="sub-cell ${dirClass(s.trustNet)}">投信 ${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap">
                      ${(s.signals || []).map(sig => `<span class="tag-pill">${escHtml(sig)}</span>`).join('')}
                    </div>
                  </td>
                  <td class="right">${renderSparkline(s.spark20d, s.pct20d, 76, 22)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        ${renderPagination(list.length, state.moverPage, 'moverpage')}
      </div>
    `;
  }

  function renderCalendarView() {
    const types = ['全部', '法說會', '除權息', '營收財報'];
    const events = D.calendarEvents.filter(e => state.calFilter === '全部' || e.type === state.calFilter);

    return `
      <div class="page-bar">
        <h1 class="page-bar-title">市場行事曆</h1>
        <button type="button" class="tip-btn" data-tip-target="tip-calendar">ⓘ 說明</button>
      </div>
      <div id="tip-calendar" class="tip-drawer">
        整理重量級法說會、除權息日與月營收公告截止節點。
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
                <div style="min-width:74px;text-align:center;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:6px 8px">
                  <div class="num" style="font-weight:700;font-size:13.5px">${escHtml(ev.date)}</div>
                  <div style="font-size:11px;color:var(--ink-muted)">${escHtml(ev.weekday)}</div>
                </div>
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
                    <span class="tag-pill accent">${escHtml(ev.type)}</span>
                    <strong style="font-size:14px">${escHtml(ev.name)} <span class="stock-ticker">${escHtml(ev.ticker)}</span></strong>
                  </div>
                  <div style="font-weight:600;margin-bottom:2px">${escHtml(ev.title)}</div>
                  <div style="font-size:12.5px;color:var(--ink-muted)">${escHtml(ev.detail)}</div>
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
            const count = t.constituentCount || new Set([...t.chain.up.tickers, ...t.chain.mid.tickers, ...t.chain.down.tickers]).size;
            const tipId = `th-tip-${t.slug}`;
            return `<article class="theme-card" data-open-theme="${t.slug}">
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
                  <span class="tag-pill">${escHtml(t.category)}</span>
                  <div style="display:flex;align-items:center;gap:5px">
                    <button type="button" class="tip-btn" style="padding:1px 7px;font-size:11px" data-tip-target="${tipId}">ⓘ 簡介</button>
                    <span class="${badgeClass(t.pct)} num">${fmtPct(t.pct)}</span>
                    <button class="star-btn ${isThemeStarred(t.slug) ? 'starred' : ''}" data-star-theme="${t.slug}" title="追蹤供應鏈">★</button>
                  </div>
                </div>
                <h2 style="margin:0 0 6px;font-size:16px;font-weight:700;line-height:1.3">${escHtml(shortName(t))}</h2>
                <div id="${tipId}" class="tip-drawer" style="margin:6px 0 4px">${escHtml(t.summary)}</div>
              </div>
              <div>
                <div class="chain-flow" style="margin-bottom:8px">
                  <span>上：${escHtml(t.chain.up.label.slice(0, 6))}</span>
                  <span class="chain-arrow">→</span>
                  <span>中：${escHtml(t.chain.mid.label.slice(0, 6))}</span>
                  <span class="chain-arrow">→</span>
                  <span>下：${escHtml(t.chain.down.label.slice(0, 6))}</span>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-muted)">
                  <span>${count} 檔（多頭 ${t.bullMemberCount || 0}）・${t.turnoverB.toFixed(0)}億</span>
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
                  <th>★</th>
                  <th>供應鏈題材</th>
                  <th class="right">今日</th>
                  <th class="right">5日</th>
                  <th class="right">20日</th>
                  <th class="right">多頭家數</th>
                  <th class="right">成交值</th>
                  <th>代表廠</th>
                </tr>
              </thead>
              <tbody>
                ${[...filtered].sort((a, b) => b.pct - a.pct).map(t => {
                  const sampleTickers = [...new Set([...t.chain.up.tickers.slice(0, 2), ...t.chain.mid.tickers.slice(0, 2)])];
                  return `<tr class="clickable" data-open-theme="${t.slug}">
                    <td><button class="star-btn ${isThemeStarred(t.slug) ? 'starred' : ''}" data-star-theme="${t.slug}">★</button></td>
                    <td><span class="stock-name">${escHtml(shortName(t))}</span><span class="sub-cell">${escHtml(t.category)}</span></td>
                    <td class="right num"><span class="${badgeClass(t.pct)}">${fmtPct(t.pct)}</span></td>
                    <td class="right num ${dirClass(t.pct5d)}">${fmtPct(t.pct5d)}</td>
                    <td class="right num ${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</td>
                    <td class="right num">${t.bullMemberCount || 0} / ${t.constituentCount || sampleTickers.length}</td>
                    <td class="right num">${t.turnoverB.toFixed(1)}億</td>
                    <td>${sampleTickers.map(tk => `<span class="tag-pill" style="margin-right:4px">${escHtml(getStock(tk)?.name || tk)}</span>`).join('')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>`;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">20 大產業供應鏈</h1>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-themes-main">ⓘ 說明</button>
      </div>
      <div id="tip-themes-main" class="tip-drawer">
        點擊卡片上的「ⓘ 簡介」可快速預覽產業重點，點擊卡片本身可進入上中下游圖譜、毛利率護城河與成分股報價。
      </div>

      <div class="filter-toolbar">
        <div class="filter-row">
          <div class="seg-group" style="flex-wrap:wrap">
            ${categories.map(c => `<button class="seg-btn ${state.themeCategory === c ? 'active' : ''}" data-tcat="${c}">${escHtml(c)}</button>`).join('')}
          </div>
        </div>
        <div class="filter-row">
          <input id="theme-filter-input" class="input-field" style="min-width:220px" type="search" placeholder="搜尋供應鏈或成分股..." value="${escHtml(state.themeSearch)}" />
          <div class="seg-group">
            <button class="seg-btn ${state.themeViewMode === 'cards' ? 'active' : ''}" data-tmode="cards">卡片</button>
            <button class="seg-btn ${state.themeViewMode === 'table' ? 'active' : ''}" data-tmode="table">排行表</button>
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
    const themeNews = (D.dailyNews || []).filter(n =>
      (n.themes || []).includes(t.slug) || (n.tickers || []).some(tk => allTickers.includes(tk))
    ).slice(0, 6);

    function renderStageCard(stageLabel, stageObj, idx) {
      const stks = stageObj.tickers.map(getStock).filter(Boolean);
      const moatId = `stage-moat-${idx}`;
      return `
        <div class="chain-stage-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <span class="tag-pill accent">${stageLabel}</span>
              <strong style="font-size:13.5px">${escHtml(stageObj.label)}</strong>
            </div>
            <div style="display:flex;align-items:center;gap:5px">
              ${stageObj.margin ? `<span class="tag-pill num">${escHtml(stageObj.margin)}</span>` : ''}
              ${stageObj.moat ? `<button type="button" class="tip-btn" style="padding:1px 7px;font-size:11px" data-tip-target="${moatId}">ⓘ 壁壘</button>` : ''}
            </div>
          </div>
          ${stageObj.moat ? `<div id="${moatId}" class="tip-drawer" style="margin-bottom:8px">${escHtml(stageObj.moat)}</div>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:7px">
            ${stks.map(s => `
              <button class="seg-btn active" style="display:inline-flex;align-items:center;gap:6px;padding:6px 11px" data-open-stock="${s.ticker}">
                <span>${escHtml(s.name)} <small class="stock-ticker">${s.ticker}</small></span>
                <span class="num ${dirClass(s.pct)}">${fmtPct(s.pct)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <button class="seg-btn active" data-back-themes="1">← 返回</button>
          <h1 class="page-bar-title">${escHtml(shortName(t))}</h1>
          <span class="${badgeClass(t.pct)} num">${fmtPct(t.pct)}</span>
          <span class="tag-pill num">20日 <strong class="${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</strong></span>
          <span class="tag-pill num">成交 ${t.turnoverB.toFixed(0)}億</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <button type="button" class="tip-btn" data-tip-target="td-thesis">💡 產業邏輯</button>
          ${(t.techRoadmap && t.techRoadmap.length) ? `<button type="button" class="tip-btn" data-tip-target="td-roadmap">🗺 技術路線</button>` : ''}
          <button type="button" class="tip-btn" data-tip-target="td-risks">⚠ 瓶頸與催化劑</button>
          <button class="seg-btn ${isThemeStarred(t.slug) ? 'active' : ''}" data-star-theme="${t.slug}">
            ${isThemeStarred(t.slug) ? '★ 已追蹤' : '☆ 追蹤'}
          </button>
        </div>
      </div>

      <div id="td-thesis" class="tip-drawer">
        <div style="font-weight:700;color:var(--ink-primary);margin-bottom:6px">${escHtml(t.name)}</div>
        <p style="margin:0 0 10px">${escHtml(t.intro)}</p>
        <ul style="margin:0;padding-left:18px">
          ${(t.drivers || []).map(d => `<li style="margin-bottom:4px">${escHtml(d)}</li>`).join('')}
        </ul>
      </div>

      ${(t.techRoadmap && t.techRoadmap.length) ? `
      <div id="td-roadmap" class="tip-drawer">
        <div class="roadmap-grid" style="margin-top:0">
          ${t.techRoadmap.map((rm, idx) => `
            <div class="roadmap-step">
              <div style="font-size:11px;color:var(--accent-ink);font-weight:700">STAGE ${idx + 1}・${escHtml(rm.gen)}</div>
              <div style="font-size:12px;color:var(--ink-muted)">${escHtml(rm.spec)}</div>
              <div style="font-size:12px;color:var(--ink-secondary)">${escHtml(rm.impact)}</div>
            </div>
          `).join('')}
        </div>
      </div>` : ''}

      <div id="td-risks" class="tip-drawer">
        <div class="grid-2" style="margin-bottom:0">
          ${(t.bottlenecks && t.bottlenecks.length) ? `
          <div>
            <div style="font-weight:700;color:var(--down-text);margin-bottom:6px">⚠ 瓶頸與風險</div>
            <ul style="margin:0;padding-left:16px">${t.bottlenecks.map(b => `<li style="margin-bottom:4px">${escHtml(b)}</li>`).join('')}</ul>
          </div>` : ''}
          ${(t.catalysts && t.catalysts.length) ? `
          <div>
            <div style="font-weight:700;color:var(--accent-ink);margin-bottom:6px">✦ 近期催化劑</div>
            <ul style="margin:0;padding-left:16px">${t.catalysts.map(c => `<li style="margin-bottom:4px">${escHtml(c)}</li>`).join('')}</ul>
          </div>` : ''}
        </div>
      </div>

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 class="card-title">上中下游供應鏈圖譜</h2>
          <span class="card-meta num">${constituents.length} 檔核心成分股（多頭 ${t.bullMemberCount || 0} 檔）</span>
        </div>
        <div class="grid-3">
          ${renderStageCard('上游', t.chain.up, 1)}
          ${renderStageCard('中游', t.chain.mid, 2)}
          ${renderStageCard('下游', t.chain.down, 3)}
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 class="card-title">成分股報價與籌碼</h2>
          <span class="card-meta">點擊個股查看 K 線與五檔</span>
        </div>
        <div class="table-wrap">
          <table class="data-table sticky-stock">
            <thead>
              <tr>
                <th>自選</th>
                <th>個股</th>
                <th class="right">收盤價</th>
                <th class="right">今日漲跌</th>
                <th class="right">近20日</th>
                <th>均線架構</th>
                <th class="right">成交值</th>
                <th class="right">月營收 YoY</th>
                <th class="right">PE / 營益率</th>
                <th class="right">外資 / 投信(張)</th>
                <th>定位</th>
              </tr>
            </thead>
            <tbody>
              ${constituents.map(s => `
                <tr class="clickable" data-open-stock="${s.ticker}">
                  <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                  <td><div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div></td>
                  <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                  <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                  <td class="right num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</td>
                  <td>${trendBadgeHtml(s.trendState)}</td>
                  <td class="right num">${s.turnoverB.toFixed(1)} 億</td>
                  <td class="right num ${dirClass(s.revYoY)}">${s.revYoY > 0 ? '+' : ''}${s.revYoY.toFixed(1)}%</td>
                  <td class="right num">${s.pe > 0 ? `${s.pe.toFixed(1)}x` : '-'} / ${s.opMargin.toFixed(1)}%</td>
                  <td class="right num">
                    <span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span> /
                    <span class="${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span>
                  </td>
                  <td style="max-width:210px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink-secondary)">${escHtml(s.memo)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${themeNews.length ? `
      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 class="card-title">關聯新聞 &amp; 重訊（${themeNews.length}）</h2>
          <button class="seg-btn" data-goto-theme-news="${t.slug}">全部 ›</button>
        </div>
        <div class="grid-2" style="margin-bottom:0">
          ${themeNews.map(renderNewsCardHtml).join('')}
        </div>
      </section>
      ` : ''}

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">投研報告（${allNotes.length}）</h2>
          <button class="seg-btn" data-goto-notes="${t.slug}">筆記中心 ›</button>
        </div>
        ${allNotes.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">尚無專屬筆記。</p>`
          : `<div style="display:flex;flex-direction:column;gap:10px">
              ${allNotes.map((n, idx) => {
                const raw = String(n.content || '').replace(/\s+/g, ' ').trim();
                const isLong = raw.length > 130;
                const drawerId = `td-note-body-${idx}`;
                return `
                <div class="chain-stage-box">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <div style="font-weight:700;font-size:15px">${escHtml(n.title)}</div>
                    <div style="display:flex;align-items:center;gap:6px">
                      <span class="num" style="font-size:11.5px;color:var(--ink-muted)">${escHtml(n.date)}</span>
                      ${isLong ? `<button type="button" class="tip-btn" data-tip-target="${drawerId}">📖 展開報告</button>` : ''}
                    </div>
                  </div>
                  ${isLong
                    ? `<div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(raw.slice(0, 95))}…</div>
                       <div id="${drawerId}" class="tip-drawer note-body-formatted" style="margin-top:8px;margin-bottom:0">${formatDeepNoteContent(n.content)}</div>`
                    : `<div class="note-body-formatted" style="margin-top:6px">${formatDeepNoteContent(n.content)}</div>`}
                </div>`;
              }).join('')}
            </div>`
        }
      </section>
    `;
  }

  function renderScreenerView() {
    const ruleObjs = D.screenerRules.filter(r => state.screenerSelected.includes(r.id));
    const kw = state.screenerQuery.trim().toLowerCase();

    const matched = D.stocks.filter(s => {
      if (state.screenerMarket !== '全部' && s.market !== state.screenerMarket) return false;
      if (state.screenerAsset !== '全部' && s.assetType !== state.screenerAsset) return false;
      if (kw && !(s.ticker.toLowerCase().includes(kw) || s.name.toLowerCase().includes(kw) || s.sector.toLowerCase().includes(kw))) {
        return false;
      }
      if (ruleObjs.length === 0) return true;
      if (state.screenerLogic === 'AND') return ruleObjs.every(r => r.check(s));
      return ruleObjs.some(r => r.check(s));
    });

    const sorters = {
      turnover_desc: (a, b) => b.turnoverB - a.turnoverB,
      pct_desc: (a, b) => b.pct - a.pct,
      pct_asc: (a, b) => a.pct - b.pct,
      pct20_desc: (a, b) => b.pct20d - a.pct20d,
      pct20_asc: (a, b) => a.pct20d - b.pct20d,
      inst_desc: (a, b) => b.instNet - a.instNet,
      inst_asc: (a, b) => a.instNet - b.instNet,
      revyoy_desc: (a, b) => b.revYoY - a.revYoY
    };
    matched.sort(sorters[state.screenerSort] || sorters.turnover_desc);

    const totalPages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    if (state.screenerPage > totalPages) state.screenerPage = 1;
    const pageSlice = matched.slice((state.screenerPage - 1) * PAGE_SIZE, state.screenerPage * PAGE_SIZE);

    const visibleRules = D.screenerRules.filter(r => {
      if (state.screenerRuleTab === 'bull') return r.dir === 'bull' || r.category.includes('多頭');
      if (state.screenerRuleTab === 'bear') return r.dir === 'bear' || r.category.includes('空頭');
      if (state.screenerRuleTab === 'chip_fund') return r.category.includes('法人') || r.category.includes('信用') || r.category.includes('基本面');
      return true;
    });

    const groupedRules = {};
    visibleRules.forEach(r => {
      if (!groupedRules[r.category]) groupedRules[r.category] = [];
      groupedRules[r.category].push(r);
    });

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">多因子量化選股</h1>
          <span class="tag-pill num">${D.screenerRules.length} 因子</span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-screener">ⓘ 因子說明</button>
      </div>
      <div id="tip-screener" class="tip-drawer">
        結合四線均線（多頭／空頭排列與糾結突破）、RSI14、月線乖離、三大法人、融資融券軋空／殺融資與 MOPS 月營收營益率進行交集／聯集篩選。
      </div>

      <div class="card" style="margin-bottom:14px;padding:12px 16px">
        <div style="display:flex;flex-direction:column;gap:8px">
          <div class="chip-scroll" style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--up-text);font-weight:700">▲ 多頭：</span>
            ${D.screenerPresets.map((p, idx) => p.group === 'bull'
              ? `<button class="preset-pill bull" data-preset="${idx}">${escHtml(p.name.replace(/^多頭\s*[｜|]\s*/, ''))}</button>` : ''
            ).join('')}
          </div>
          <div class="chip-scroll" style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--down-text);font-weight:700">▼ 空頭：</span>
            ${D.screenerPresets.map((p, idx) => p.group === 'bear'
              ? `<button class="preset-pill bear" data-preset="${idx}">${escHtml(p.name.replace(/^空頭\s*[｜|]\s*/, ''))}</button>` : ''
            ).join('')}
            <span style="font-size:12px;color:var(--accent-ink);font-weight:700;margin-left:6px">✦ 價值：</span>
            ${D.screenerPresets.map((p, idx) => p.group === 'value'
              ? `<button class="preset-pill value" data-preset="${idx}">${escHtml(p.name)}</button>` : ''
            ).join('')}
          </div>
        </div>
      </div>

      <button type="button" class="mobile-rules-toggle" data-toggle-mobile-rules="1" aria-expanded="${state.screenerMobileRulesOpen}">
        <span>⚙ 自訂 ${D.screenerRules.length} 項多空選股因子（已選 <strong class="num" style="color:var(--accent)">${state.screenerSelected.length}</strong> 項）</span>
        <span>${state.screenerMobileRulesOpen ? '收合 ▲' : '展開 ▾'}</span>
      </button>

      <div class="screener-layout">
        <aside class="card screener-rules-card ${state.screenerMobileRulesOpen ? 'mobile-open' : ''}">
          <div class="card-header" style="margin-bottom:8px">
            <h2 class="card-title">選股因子庫（${D.screenerRules.length}）</h2>
            <button class="seg-btn" data-clear-rules="1">清空條件</button>
          </div>
          <div class="seg-group" style="width:100%;display:grid;grid-template-columns:repeat(4,1fr);margin-bottom:12px;text-align:center">
            <button class="seg-btn ${state.screenerRuleTab === 'all' ? 'active' : ''}" style="padding:4px 2px" data-sruletab="all">全部</button>
            <button class="seg-btn ${state.screenerRuleTab === 'bull' ? 'active' : ''}" style="padding:4px 2px" data-sruletab="bull">多頭</button>
            <button class="seg-btn ${state.screenerRuleTab === 'bear' ? 'active' : ''}" style="padding:4px 2px" data-sruletab="bear">空頭</button>
            <button class="seg-btn ${state.screenerRuleTab === 'chip_fund' ? 'active' : ''}" style="padding:4px 2px" data-sruletab="chip_fund">籌碼財報</button>
          </div>
          <div style="max-height:760px;overflow-y:auto;padding-right:2px">
            ${Object.entries(groupedRules).map(([cat, rules]) => `
              <div style="margin-bottom:14px">
                <div style="font-size:12px;font-weight:700;color:${cat.includes('空頭') ? 'var(--down-text)' : cat.includes('多頭') ? 'var(--up-text)' : 'var(--ink-muted)'};margin-bottom:6px">${escHtml(cat)}</div>
                <div style="display:flex;flex-direction:column;gap:4px">
                  ${rules.map(r => {
                    const cnt = ruleMatchCounts[r.id] ?? 0;
                    const sel = state.screenerSelected.includes(r.id);
                    const selCls = sel ? (r.dir === 'bear' ? 'selected-bear' : r.dir === 'bull' ? 'selected-bull' : 'selected') : '';
                    return `<button class="rule-item ${selCls}" data-toggle-rule="${r.id}">
                      <span style="line-height:1.35">${sel ? '✓ ' : ''}${escHtml(r.label)}</span>
                      <span class="num" style="font-size:11px;opacity:0.78">${cnt}</span>
                    </button>`;
                  }).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </aside>

        <div class="card">
          <div class="filter-toolbar" style="margin-bottom:10px">
            <div class="filter-row">
              <div class="seg-group">
                <button class="seg-btn ${state.screenerLogic === 'AND' ? 'active' : ''}" data-slogic="AND">交集 (AND)</button>
                <button class="seg-btn ${state.screenerLogic === 'OR' ? 'active' : ''}" data-slogic="OR">聯集 (OR)</button>
              </div>
              <div class="seg-group">
                <button class="seg-btn ${state.screenerMarket === '全部' ? 'active' : ''}" data-smarket="全部">全市場</button>
                <button class="seg-btn ${state.screenerMarket === '上市' ? 'active' : ''}" data-smarket="上市">上市</button>
                <button class="seg-btn ${state.screenerMarket === '上櫃' ? 'active' : ''}" data-smarket="上櫃">上櫃</button>
              </div>
              <div class="seg-group">
                <button class="seg-btn ${state.screenerAsset === '全部' ? 'active' : ''}" data-sasset="全部">股+ETF</button>
                <button class="seg-btn ${state.screenerAsset === 'stock' ? 'active' : ''}" data-sasset="stock">僅普通股</button>
              </div>
              <input id="screener-search-input" class="input-field" style="width:165px" type="search" placeholder="篩選代號/產業..." value="${escHtml(state.screenerQuery)}" />
            </div>

            <div class="filter-row">
              <select id="screener-sort-select" class="input-field" style="padding:5px 10px">
                <option value="turnover_desc" ${state.screenerSort === 'turnover_desc' ? 'selected' : ''}>依成交值排序</option>
                <option value="pct_desc" ${state.screenerSort === 'pct_desc' ? 'selected' : ''}>依今日漲幅（強→弱）</option>
                <option value="pct_asc" ${state.screenerSort === 'pct_asc' ? 'selected' : ''}>依今日跌幅（弱→強）</option>
                <option value="pct20_desc" ${state.screenerSort === 'pct20_desc' ? 'selected' : ''}>依20日漲幅（多頭）</option>
                <option value="pct20_asc" ${state.screenerSort === 'pct20_asc' ? 'selected' : ''}>依20日跌幅（空頭）</option>
                <option value="inst_desc" ${state.screenerSort === 'inst_desc' ? 'selected' : ''}>依法人買超張數</option>
                <option value="inst_asc" ${state.screenerSort === 'inst_asc' ? 'selected' : ''}>依法人賣超張數</option>
                <option value="revyoy_desc" ${state.screenerSort === 'revyoy_desc' ? 'selected' : ''}>依月營收年增率</option>
              </select>
            </div>
          </div>

          <div class="card-header" style="margin-bottom:12px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2 class="card-title">命中標的：<span class="num" style="color:var(--accent)">${matched.length.toLocaleString()}</span> 檔</h2>
              ${ruleObjs.map(r => `
                <span class="active-chip">${escHtml(r.label)}<button class="chip-remove" data-toggle-rule="${r.id}" title="移除條件">×</button></span>
              `).join('')}
            </div>
            <div class="seg-group">
              <button class="seg-btn ${state.screenerCols === 'tech' ? 'active' : ''}" data-scols="tech">均線技術</button>
              <button class="seg-btn ${state.screenerCols === 'flow' ? 'active' : ''}" data-scols="flow">法人籌碼</button>
              <button class="seg-btn ${state.screenerCols === 'margin' ? 'active' : ''}" data-scols="margin">融資融券</button>
              <button class="seg-btn ${state.screenerCols === 'fund' ? 'active' : ''}" data-scols="fund">營收財報</button>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table sticky-stock">
              <thead>
                <tr>
                  <th>自選</th>
                  <th>個股 / 產業</th>
                  <th class="right">收盤價</th>
                  <th class="right">今日漲跌</th>
                  ${state.screenerCols === 'tech' ? `<th>多空架構</th><th class="right">近20日</th><th class="right">月線乖離 / RSI</th><th class="right">量比</th>` : ''}
                  ${state.screenerCols === 'flow' ? `<th class="right">外資(張)</th><th class="right">投信(張)</th><th class="right">法人合計</th><th class="right">成交值</th>` : ''}
                  ${state.screenerCols === 'margin' ? `<th>多空架構</th><th class="right">融資增減(張)</th><th class="right">融券增減(張)</th><th class="right">券資比</th>` : ''}
                  ${state.screenerCols === 'fund' ? `<th class="right">月營收 YoY</th><th class="right">月增 MoM</th><th class="right">營益率 / EPS</th><th class="right">PE / 殖利率</th>` : ''}
                  <th class="right">真實20日走勢</th>
                </tr>
              </thead>
              <tbody>
                ${pageSlice.map(s => `
                  <tr class="clickable" data-open-stock="${s.ticker}">
                    <td><button class="star-btn ${isStockStarred(s.ticker) ? 'starred' : ''}" data-star-stock="${s.ticker}">★</button></td>
                    <td><div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div><span class="sub-cell">${s.market}・${escHtml(s.sector)}</span></td>
                    <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                    <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                    ${state.screenerCols === 'tech' ? `
                      <td>${trendBadgeHtml(s.trendState)}</td>
                      <td class="right num ${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</td>
                      <td class="right num"><span class="${dirClass(s.bias20)}">${s.bias20 > 0 ? '+' : ''}${s.bias20}%</span> <span class="sub-cell">RSI ${s.rsi14}</span></td>
                      <td class="right num">${s.volRatio.toFixed(2)}x <span class="sub-cell">${s.turnoverB.toFixed(1)}億</span></td>
                    ` : ''}
                    ${state.screenerCols === 'flow' ? `
                      <td class="right num ${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</td>
                      <td class="right num ${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</td>
                      <td class="right num ${dirClass(s.instNet)}"><strong>${s.instNet > 0 ? '+' : ''}${s.instNet.toLocaleString()}</strong></td>
                      <td class="right num">${s.turnoverB.toFixed(2)} 億</td>
                    ` : ''}
                    ${state.screenerCols === 'margin' ? `
                      <td>${trendBadgeHtml(s.trendState)}</td>
                      <td class="right num ${dirClass(s.marginDiff)}">${s.marginDiff > 0 ? '+' : ''}${s.marginDiff.toLocaleString()} <span class="sub-cell">餘 ${s.marginBal.toLocaleString()}</span></td>
                      <td class="right num ${dirClass(s.shortDiff)}">${s.shortDiff > 0 ? '+' : ''}${s.shortDiff.toLocaleString()} <span class="sub-cell">餘 ${s.shortBal.toLocaleString()}</span></td>
                      <td class="right num"><strong>${s.shortMarginRatio.toFixed(1)}%</strong></td>
                    ` : ''}
                    ${state.screenerCols === 'fund' ? `
                      <td class="right num ${dirClass(s.revYoY)}">${s.revYoY > 0 ? '+' : ''}${s.revYoY.toFixed(1)}%</td>
                      <td class="right num ${dirClass(s.revMoM)}">${s.revMoM > 0 ? '+' : ''}${s.revMoM.toFixed(1)}%</td>
                      <td class="right num">${s.opMargin.toFixed(1)}% <span class="sub-cell">EPS ${s.eps.toFixed(2)}</span></td>
                      <td class="right num">${s.pe > 0 ? `${s.pe.toFixed(1)}x` : '-'} <span class="sub-cell">${s.yield.toFixed(2)}%</span></td>
                    ` : ''}
                    <td class="right">${renderSparkline(s.spark20d, s.pct20d, 74, 22)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          ${renderPagination(matched.length, state.screenerPage, 'scrpage')}
        </div>
      </div>
    `;
  }

  function renderNewsView() {
    const allNews = D.dailyNews || [];
    const kw = state.newsQuery.trim().toLowerCase();
    const filtered = allNews.filter(n => {
      if (state.newsKind !== 'all' && n.kind !== state.newsKind) return false;
      if (state.newsTheme !== '全部' && !(n.themes || []).includes(state.newsTheme)) return false;
      if (kw) {
        const hit = n.title.toLowerCase().includes(kw)
          || (n.summary || '').toLowerCase().includes(kw)
          || (n.source || '').toLowerCase().includes(kw)
          || (n.tickers || []).some(tk => tk.includes(kw) || (getStock(tk)?.name || '').toLowerCase().includes(kw));
        if (!hit) return false;
      }
      return true;
    });

    const mediaCnt = allNews.filter(n => n.kind === 'media').length;
    const mopsCnt = allNews.filter(n => n.kind === 'mops').length;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">新聞與重大訊息</h1>
          <span class="tag-pill num">${allNews.length} 則</span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-news">ⓘ 說明</button>
      </div>
      <div id="tip-news" class="tip-drawer">
        自動聚合台灣財經媒體與公開資訊觀測站（MOPS）重大訊息，並標註關聯供應鏈與個股即時行情。
      </div>

      <div class="card">
        <div class="filter-toolbar" style="margin-bottom:12px">
          <div class="filter-row">
            <div class="seg-group">
              <button class="seg-btn ${state.newsKind === 'all' ? 'active' : ''}" data-nkind="all">全部 (${allNews.length})</button>
              <button class="seg-btn ${state.newsKind === 'media' ? 'active' : ''}" data-nkind="media">財經媒體 (${mediaCnt})</button>
              <button class="seg-btn ${state.newsKind === 'mops' ? 'active' : ''}" data-nkind="mops">官方重訊 (${mopsCnt})</button>
            </div>
            <input id="news-search-input" class="input-field" style="min-width:220px" type="search" placeholder="搜尋關鍵字或代號..." value="${escHtml(state.newsQuery)}" />
          </div>
          <span class="card-meta num">${filtered.length} 則</span>
        </div>

        <div class="filter-row chip-scroll" style="margin-bottom:14px">
          <button class="seg-btn ${state.newsTheme === '全部' ? 'active' : ''}" data-ntheme="全部">全部題材</button>
          ${D.themes.map(t => `
            <button class="seg-btn ${state.newsTheme === t.slug ? 'active' : ''}" data-ntheme="${t.slug}">${escHtml(shortName(t))}</button>
          `).join('')}
        </div>

        ${filtered.length === 0
          ? `<p style="color:var(--ink-muted);padding:24px 0;text-align:center">無符合篩選條件之新聞或重訊。</p>`
          : `<div class="grid-2" style="margin-bottom:0">${filtered.map(renderNewsCardHtml).join('')}</div>`
        }
      </div>
    `;
  }

  function renderNotesView() {
    const allNotes = [...state.customNotes, ...D.initialNotes].filter(n =>
      state.noteFilter === '全部' || n.themeSlug === state.noteFilter
    );

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">投研筆記</h1>
          <span class="tag-pill num">${state.customNotes.length + D.initialNotes.length} 篇</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <button type="button" class="tip-btn" data-tip-target="note-editor-drawer">➕ 新增筆記</button>
        </div>
      </div>

      <div id="note-editor-drawer" class="tip-drawer">
        <form id="add-note-form" style="display:flex;flex-direction:column;gap:10px">
          <div class="grid-2" style="margin-bottom:0;gap:10px">
            <div>
              <label style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:4px">關聯供應鏈</label>
              <select id="note-theme-select" class="input-field" style="width:100%;border-radius:var(--radius-sm)">
                ${D.themes.map(t => `<option value="${t.slug}" ${state.noteFilter === t.slug ? 'selected' : ''}>${escHtml(shortName(t))}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:4px">標題</label>
              <input id="note-title-input" class="input-field" style="width:100%;border-radius:var(--radius-sm)" required placeholder="例：CoWoS 設備驗收與目標價追蹤" />
            </div>
          </div>
          <textarea id="note-body-input" rows="4" class="input-field" style="width:100%;border-radius:var(--radius-sm);resize:vertical" required placeholder="記錄催化劑、估值或進出紀律（自動保存於本機瀏覽器）..."></textarea>
          <div><button type="submit" class="btn-primary">儲存筆記</button></div>
        </form>
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
        <div class="filter-row chip-scroll">
          <button class="seg-btn ${state.noteFilter === '全部' ? 'active' : ''}" data-nfilter="全部">全部 (${state.customNotes.length + D.initialNotes.length})</button>
          ${D.themes.map(t => `
            <button class="seg-btn ${state.noteFilter === t.slug ? 'active' : ''}" data-nfilter="${t.slug}">${escHtml(shortName(t))}</button>
          `).join('')}
        </div>

        ${allNotes.map((n, idx) => {
          const th = getTheme(n.themeSlug);
          const isCustom = String(n.id).startsWith('custom-');
          const raw = String(n.content || '').replace(/\s+/g, ' ').trim();
          const isLong = raw.length > 140;
          const drawerId = `note-full-body-${idx}`;
          return `<article class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                ${th ? `<button class="tag-pill accent" style="cursor:pointer" data-open-theme="${th.slug}">${escHtml(shortName(th))} ›</button>` : ''}
                ${n.readMin ? `<span class="tag-pill">${escHtml(n.readMin)}</span>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <span class="num" style="font-size:12px;color:var(--ink-muted)">${escHtml(n.date)}</span>
                ${isLong ? `<button type="button" class="tip-btn" data-tip-target="${drawerId}">📖 展開報告</button>` : ''}
                ${isCustom ? `<button class="seg-btn" data-del-note="${n.id}">刪除</button>` : ''}
              </div>
            </div>
            <h2 style="margin:0;font-size:16.5px;line-height:1.38">${escHtml(n.title)}</h2>
            ${isLong
              ? `<div style="font-size:12.5px;color:var(--ink-muted);margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(raw.slice(0, 110))}…</div>
                 <div id="${drawerId}" class="tip-drawer note-body-formatted" style="margin-top:10px;margin-bottom:0">${formatDeepNoteContent(n.content)}</div>`
              : `<div class="note-body-formatted" style="margin-top:8px">${formatDeepNoteContent(n.content)}</div>`}
          </article>`;
        }).join('')}
      </div>
    `;
  }

  function renderWatchlistView() {
    const myStocks = state.watchlistStocks.map(getStock).filter(Boolean);
    const myThemes = state.watchlistThemes.map(getTheme).filter(Boolean);
    const avgPct = myStocks.length ? (myStocks.reduce((s, x) => s + x.pct, 0) / myStocks.length) : 0;

    return `
      <div class="page-bar">
        <div class="page-bar-left">
          <h1 class="page-bar-title">我的自選</h1>
          <span class="tag-pill num">今日平均 <strong class="${dirClass(avgPct)}">${fmtPct(avgPct)}</strong></span>
        </div>
        <button type="button" class="tip-btn" data-tip-target="tip-watch">ⓘ 說明</button>
      </div>
      <div id="tip-watch" class="tip-drawer">
        點擊全站任一表格或供應鏈的「★」即可加入或移除自選（清單自動保存於本機瀏覽器）。
      </div>

      <section class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 class="card-title">追蹤供應鏈（${myThemes.length}）</h2>
          <button class="seg-btn" data-goto-themes="1">全部供應鏈 ›</button>
        </div>
        ${myThemes.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">尚未追蹤題材，可至「產業」頁點擊 ★ 加入。</p>`
          : `<div class="grid-3">
              ${myThemes.map(t => `
                <div class="chain-stage-box" style="cursor:pointer" data-open-theme="${t.slug}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px">
                    <strong>${escHtml(shortName(t))}</strong>
                    <span class="${badgeClass(t.pct)} num">${fmtPct(t.pct)}</span>
                  </div>
                  <div style="font-size:12px;color:var(--ink-muted)">20日 <span class="num ${dirClass(t.pct20d)}">${fmtPct(t.pct20d)}</span>・多頭 ${t.bullMemberCount || 0}/${t.constituentCount || 0}</div>
                </div>
              `).join('')}
            </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">自選個股／ETF（${myStocks.length}）</h2>
        </div>
        ${myStocks.length === 0
          ? `<p style="color:var(--ink-muted);margin:0">尚未加入自選股，點擊任一表格的 ★ 即可加入。</p>`
          : `<div class="table-wrap">
              <table class="data-table sticky-stock">
                <thead>
                  <tr>
                    <th>★</th>
                    <th>個股</th>
                    <th class="right">成交價</th>
                    <th class="right">漲跌幅</th>
                    <th>均線架構</th>
                    <th class="right">月營收 YoY</th>
                    <th class="right">外資 / 投信</th>
                    <th class="right">融資 / 券資比</th>
                    <th class="right">20日走勢</th>
                  </tr>
                </thead>
                <tbody>
                  ${myStocks.map(s => `
                    <tr class="clickable" data-open-stock="${s.ticker}">
                      <td><button class="star-btn starred" data-star-stock="${s.ticker}" title="移除自選">★</button></td>
                      <td><div class="stock-cell"><span class="stock-name">${escHtml(s.name)}</span><span class="stock-ticker">${s.ticker}</span></div><span class="sub-cell">${s.market}・${escHtml(s.sector)}</span></td>
                      <td class="right num"><strong>${s.close.toLocaleString()}</strong></td>
                      <td class="right num"><span class="${badgeClass(s.pct)}">${fmtPct(s.pct)}</span></td>
                      <td>${trendBadgeHtml(s.trendState)}</td>
                      <td class="right num ${dirClass(s.revYoY)}">${s.assetType === 'etf' ? '-' : `${s.revYoY > 0 ? '+' : ''}${s.revYoY.toFixed(1)}%`}</td>
                      <td class="right num"><span class="${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</span> / <span class="${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</span></td>
                      <td class="right num"><span class="${dirClass(s.marginDiff)}">${s.marginDiff > 0 ? '+' : ''}${s.marginDiff.toLocaleString()}</span> / ${s.shortMarginRatio.toFixed(1)}%</td>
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

    const belongingThemes = (s.themes || []).map(getTheme).filter(Boolean);
    const stockNews = (D.dailyNews || []).filter(n =>
      (n.tickers || []).includes(s.ticker) || (s.themes || []).some(th => (n.themes || []).includes(th))
    ).slice(0, 4);

    body.innerHTML = `
      <div style="padding:18px 22px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
          <div>
            <div style="font-size:11.5px;color:var(--ink-muted)">${s.market}・${escHtml(s.sector)}・市值 ${s.mcapB.toLocaleString()}億</div>
            <h2 style="margin:3px 0;font-size:21px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span>${escHtml(s.name)}</span>
              <span class="stock-ticker" style="font-size:15.5px">${s.ticker}</span>
              <span id="modal-live-trend">${trendBadgeHtml(s.trendState)}</span>
            </h2>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <button class="seg-btn ${isStockStarred(s.ticker) ? 'active' : ''}" id="modal-star-btn">
              ${isStockStarred(s.ticker) ? '★ 自選' : '☆ 自選'}
            </button>
            <button class="icon-btn" id="close-stock-modal" aria-label="關閉">✕</button>
          </div>
        </div>

        <div style="display:flex;align-items:baseline;gap:12px;margin:8px 0 12px;flex-wrap:wrap">
          <span id="modal-live-price" class="num ${dirClass(s.pct)}" style="font-size:27px;font-weight:800">${s.close.toLocaleString()}</span>
          <span id="modal-live-pct"><span class="${badgeClass(s.pct)} num" style="font-size:13.5px">${fmtPct(s.pct)}</span></span>
          <span style="font-size:11.5px;color:var(--ink-muted)" class="num">
            5日 <strong class="${dirClass(s.pct5d)}">${fmtPct(s.pct5d)}</strong>｜20日 <strong class="${dirClass(s.pct20d)}">${fmtPct(s.pct20d)}</strong>｜60日 <strong class="${dirClass(s.pct60d)}">${fmtPct(s.pct60d)}</strong>｜RSI <strong>${s.rsi14}</strong>
          </span>
          <div style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="tip-btn" id="modal-backtest-btn">🧪 回測此股</button>
            ${s.memo ? `<button type="button" class="tip-btn" data-tip-target="modal-tip-memo">💡 產業評析</button>` : ''}
            ${stockNews.length ? `<button type="button" class="tip-btn" data-tip-target="modal-tip-news">📰 相關新聞 (${stockNews.length})</button>` : ''}
          </div>
        </div>

        ${s.memo ? `<div id="modal-tip-memo" class="tip-drawer">${escHtml(s.memo)}</div>` : ''}

        ${stockNews.length ? `
        <div id="modal-tip-news" class="tip-drawer">
          <div style="display:flex;flex-direction:column;gap:6px">
            ${stockNews.map(n => `
              <div style="font-size:12px;display:flex;justify-content:space-between;gap:8px">
                <a href="${escHtml(n.url || '#')}" target="_blank" rel="noopener noreferrer" style="color:var(--ink-primary)">${escHtml(n.title)} ↗</a>
                <span class="num" style="color:var(--ink-muted);white-space:nowrap">${escHtml(n.time)}</span>
              </div>
            `).join('')}
          </div>
        </div>` : ''}

        <div id="stock-modal-live-panel"></div>

        <div class="grid-3" style="margin-bottom:12px;gap:8px">
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">成交 / 量比</div><strong class="num">${s.turnoverB.toFixed(2)}億 (${s.volRatio}x)</strong></div>
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">PE / PB / 殖利率</div><strong class="num">${s.pe > 0 ? `${s.pe}x` : '-'} / ${s.pb > 0 ? `${s.pb}x` : '-'} / ${s.yield}%</strong></div>
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">月營收 YoY / MoM</div><strong class="num ${dirClass(s.revYoY)}">${s.revYoY > 0 ? '+' : ''}${s.revYoY}%</strong> / <strong class="num ${dirClass(s.revMoM)}">${s.revMoM > 0 ? '+' : ''}${s.revMoM}%</strong></div>
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">EPS / 營益率 / ROE</div><strong class="num">${s.eps}元 / ${s.opMargin}% / ${s.roe}%</strong></div>
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">外資 / 投信(張)</div><strong class="num ${dirClass(s.foreignNet)}">${s.foreignNet > 0 ? '+' : ''}${s.foreignNet.toLocaleString()}</strong> / <strong class="num ${dirClass(s.trustNet)}">${s.trustNet > 0 ? '+' : ''}${s.trustNet.toLocaleString()}</strong></div>
          <div class="chain-stage-box" style="padding:9px 11px"><div style="font-size:11px;color:var(--ink-muted)">融資增減 / 券資比</div><strong class="num ${dirClass(s.marginDiff)}">${s.marginDiff > 0 ? '+' : ''}${s.marginDiff.toLocaleString()}張</strong> / <strong class="num">${s.shortMarginRatio}%</strong></div>
        </div>

        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${belongingThemes.map(t => `<button class="tag-pill accent" style="cursor:pointer" data-modal-theme="${t.slug}">${escHtml(shortName(t))} ${fmtPct(t.pct)} ›</button>`).join('')}
          ${(s.signals || []).map(g => `<span class="tag-pill">${escHtml(g)}</span>`).join('')}
        </div>
      </div>
    `;

    modal.classList.add('open');
    if (window.InvestDogLive) {
      window.InvestDogLive.bindTipToggles(body);
      window.InvestDogLive.mountStockModal(s.ticker);
    }
    document.getElementById('close-stock-modal').onclick = () => modal.classList.remove('open');
    const btBtn = document.getElementById('modal-backtest-btn');
    if (btBtn) {
      btBtn.onclick = () => {
        modal.classList.remove('open');
        if (window.InvestDogQuant) window.InvestDogQuant.openWithTicker(s.ticker);
      };
    }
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
    if (kw === '/owner') {
      container.innerHTML = `
        <div class="search-item" id="trigger-owner-auth">
          <div><strong>🔑 站長私密交易專區</strong> <span style="font-size:12px;color:var(--ink-muted)">・點擊輸入站長專屬通行碼</span></div>
          <span class="tag-pill accent">驗證 ›</span>
        </div>
      `;
      const btn = container.querySelector('#trigger-owner-auth');
      if (btn) {
        btn.onclick = () => {
          document.getElementById('search-modal')?.classList.remove('open');
          if (window.InvestDogQuant) window.InvestDogQuant.openOwnerAuthModal();
        };
      }
      return;
    }
    const matchedThemes = D.themes.filter(t => !kw || t.name.toLowerCase().includes(kw) || t.category.toLowerCase().includes(kw) || t.slug.includes(kw)).slice(0, 6);
    const matchedStocks = D.stocks.filter(s => !kw || s.ticker.toLowerCase().includes(kw) || s.name.toLowerCase().includes(kw) || s.sector.toLowerCase().includes(kw)).slice(0, 20);

    container.innerHTML = `
      ${matchedThemes.length ? `<div style="font-size:11px;color:var(--ink-muted);padding:4px 10px">20 大產業供應鏈</div>` : ''}
      ${matchedThemes.map(t => `
        <div class="search-item" data-search-theme="${t.slug}">
          <div><strong>${escHtml(t.name)}</strong> <span style="font-size:12px;color:var(--ink-muted)">・${escHtml(t.category)}</span></div>
          <span class="num ${dirClass(t.pct)}">${fmtPct(t.pct)}</span>
        </div>
      `).join('')}
      ${matchedStocks.length ? `<div style="font-size:11px;color:var(--ink-muted);padding:8px 10px 4px">全市場上市櫃個股與 ETF（共 ${D.stocks.length.toLocaleString()} 檔可搜尋）</div>` : ''}
      ${matchedStocks.map(s => `
        <div class="search-item" data-search-stock="${s.ticker}">
          <div><strong>${escHtml(s.name)}</strong> <span class="stock-ticker">${s.ticker}</span> <span style="font-size:12px;color:var(--ink-muted)">・${s.market} ${escHtml(s.sector)}・${s.trendState}</span></div>
          <div class="num"><strong>${s.close.toLocaleString()}</strong> <span class="${dirClass(s.pct)}">${fmtPct(s.pct)}</span></div>
        </div>
      `).join('')}
      ${!matchedThemes.length && !matchedStocks.length ? `<div style="padding:18px;text-align:center;color:var(--ink-muted)">找不到符合「${escHtml(q)}」的個股、ETF 或題材</div>` : ''}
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

    if (state.section === 'live' && window.InvestDogLive) {
      main.innerHTML = window.InvestDogLive.renderLiveView();
    } else if (state.section === 'focus') {
      if (state.subView === 'allstocks') main.innerHTML = renderAllStocksView();
      else if (state.subView === 'heatmap') main.innerHTML = renderHeatmapView();
      else if (state.subView === 'movers') main.innerHTML = renderMoversView();
      else if (state.subView === 'calendar') main.innerHTML = renderCalendarView();
      else main.innerHTML = renderMarketOverview();
    } else if (state.section === 'themes') {
      if (state.subView === 'detail') main.innerHTML = renderThemeDetail();
      else main.innerHTML = renderThemesList();
    } else if (state.section === 'screener') {
      main.innerHTML = renderScreenerView();
    } else if (state.section === 'quant' && window.InvestDogQuant) {
      main.innerHTML = window.InvestDogQuant.renderQuantView();
    } else if (state.section === 'news') {
      main.innerHTML = renderNewsView();
    } else if (state.section === 'notes') {
      main.innerHTML = renderNotesView();
    } else if (state.section === 'watchlist') {
      main.innerHTML = renderWatchlistView();
    }

    bindDynamicEvents(main);
    if (state.section === 'focus' && state.subView === 'market') {
      drawTaiexCanvas();
    }
    if (window.InvestDogLive) {
      window.InvestDogLive.afterRenderMain(main);
    }
    if (window.InvestDogQuant) {
      window.InvestDogQuant.afterRenderQuant(main);
    }
  }

  function bindInputKeepFocus(root, selector, onUpdate) {
    const input = root.querySelector(selector);
    if (!input) return;
    input.addEventListener('input', (e) => {
      const pos = e.target.selectionStart || e.target.value.length;
      onUpdate(e.target.value);
      renderApp();
      const next = document.querySelector(selector);
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch (_) {}
      }
    });
  }

  function bindDynamicEvents(root) {
    root.querySelectorAll('[data-open-stock]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        openStockModal(el.dataset.openStock);
      });
    });
    root.querySelectorAll('[data-open-theme]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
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
    root.querySelectorAll('[data-goto-allstocks]').forEach(el => {
      el.addEventListener('click', () => navigate('focus', 'allstocks'));
    });
    root.querySelectorAll('[data-goto-movers]').forEach(el => {
      el.addEventListener('click', () => navigate('focus', 'movers'));
    });
    root.querySelectorAll('[data-goto-themes]').forEach(el => {
      el.addEventListener('click', () => navigate('themes', 'list'));
    });
    root.querySelectorAll('[data-goto-news]').forEach(el => {
      el.addEventListener('click', () => navigate('news'));
    });
    root.querySelectorAll('[data-goto-theme-news]').forEach(el => {
      el.addEventListener('click', () => {
        state.newsTheme = el.dataset.gotoThemeNews || '全部';
        navigate('news');
      });
    });
    root.querySelectorAll('[data-goto-notes]').forEach(el => {
      el.addEventListener('click', () => {
        state.noteFilter = el.dataset.gotoNotes || '全部';
        navigate('notes');
      });
    });

    // 全市場總表互動綁定
    bindInputKeepFocus(root, '#allstocks-search-input', val => { state.allQuery = val; state.allPage = 1; });
    root.querySelectorAll('[data-amarket]').forEach(el => {
      el.addEventListener('click', () => { state.allMarket = el.dataset.amarket; state.allPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-aasset]').forEach(el => {
      el.addEventListener('click', () => { state.allAsset = el.dataset.aasset; state.allPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-atrend]').forEach(el => {
      el.addEventListener('click', () => { state.allTrend = el.dataset.atrend; state.allPage = 1; renderApp(); });
    });
    root.querySelector('#allstocks-sector-select')?.addEventListener('change', (e) => {
      state.allSector = e.target.value; state.allPage = 1; renderApp();
    });
    root.querySelector('#allstocks-sort-select')?.addEventListener('change', (e) => {
      state.allSort = e.target.value; state.allPage = 1; renderApp();
    });
    root.querySelectorAll('[data-allpage]').forEach(el => {
      el.addEventListener('click', () => { state.allPage = Number(el.dataset.allpage); window.scrollTo({ top: 120, behavior: 'smooth' }); renderApp(); });
    });

    // 熱力圖與強弱排行
    root.querySelectorAll('[data-hgroup]').forEach(el => {
      el.addEventListener('click', () => { state.heatGroup = el.dataset.hgroup; renderApp(); });
    });
    root.querySelectorAll('[data-hperiod]').forEach(el => {
      el.addEventListener('click', () => { state.heatPeriod = el.dataset.hperiod; renderApp(); });
    });
    root.querySelectorAll('[data-msort]').forEach(el => {
      el.addEventListener('click', () => { state.moverSort = el.dataset.msort; state.moverPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-mmarket]').forEach(el => {
      el.addEventListener('click', () => { state.moverMarket = el.dataset.mmarket; state.moverPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-masset]').forEach(el => {
      el.addEventListener('click', () => { state.moverAsset = el.dataset.masset; state.moverPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-moverpage]').forEach(el => {
      el.addEventListener('click', () => { state.moverPage = Number(el.dataset.moverpage); window.scrollTo({ top: 120, behavior: 'smooth' }); renderApp(); });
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
    bindInputKeepFocus(root, '#theme-filter-input', val => { state.themeSearch = val; });

    // 多空量化選股綁定
    bindInputKeepFocus(root, '#screener-search-input', val => { state.screenerQuery = val; state.screenerPage = 1; });
    root.querySelectorAll('[data-toggle-mobile-rules]').forEach(el => {
      el.addEventListener('click', () => { state.screenerMobileRulesOpen = !state.screenerMobileRulesOpen; renderApp(); });
    });
    root.querySelectorAll('[data-sruletab]').forEach(el => {
      el.addEventListener('click', () => { state.screenerRuleTab = el.dataset.sruletab; renderApp(); });
    });
    root.querySelectorAll('[data-toggle-rule]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggleRule;
        const idx = state.screenerSelected.indexOf(id);
        if (idx >= 0) state.screenerSelected.splice(idx, 1);
        else state.screenerSelected.push(id);
        state.screenerPage = 1;
        renderApp();
      });
    });
    root.querySelectorAll('[data-preset]').forEach(el => {
      el.addEventListener('click', () => {
        const p = D.screenerPresets[Number(el.dataset.preset)];
        if (p) {
          state.screenerSelected = [...p.rules];
          state.screenerLogic = p.logic;
          state.screenerSort = p.group === 'bear' ? 'pct20_asc' : 'turnover_desc';
          state.screenerPage = 1;
          renderApp();
        }
      });
    });
    root.querySelectorAll('[data-slogic]').forEach(el => {
      el.addEventListener('click', () => { state.screenerLogic = el.dataset.slogic; state.screenerPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-smarket]').forEach(el => {
      el.addEventListener('click', () => { state.screenerMarket = el.dataset.smarket; state.screenerPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-sasset]').forEach(el => {
      el.addEventListener('click', () => { state.screenerAsset = el.dataset.sasset; state.screenerPage = 1; renderApp(); });
    });
    root.querySelectorAll('[data-scols]').forEach(el => {
      el.addEventListener('click', () => { state.screenerCols = el.dataset.scols; renderApp(); });
    });
    root.querySelector('#screener-sort-select')?.addEventListener('change', (e) => {
      state.screenerSort = e.target.value; state.screenerPage = 1; renderApp();
    });
    root.querySelectorAll('[data-scrpage]').forEach(el => {
      el.addEventListener('click', () => { state.screenerPage = Number(el.dataset.scrpage); window.scrollTo({ top: 140, behavior: 'smooth' }); renderApp(); });
    });
    const clearBtn = root.querySelector('[data-clear-rules]');
    if (clearBtn) clearBtn.addEventListener('click', () => { state.screenerSelected = []; state.screenerPage = 1; renderApp(); });

    // 新聞中心綁定
    bindInputKeepFocus(root, '#news-search-input', val => { state.newsQuery = val; });
    root.querySelectorAll('[data-nkind]').forEach(el => {
      el.addEventListener('click', () => { state.newsKind = el.dataset.nkind; renderApp(); });
    });
    root.querySelectorAll('[data-ntheme]').forEach(el => {
      el.addEventListener('click', () => { state.newsTheme = el.dataset.ntheme; renderApp(); });
    });

    // 筆記中心綁定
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
          readMin: '個人備忘',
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
      return `依 ${D.DATA_DATE} 全市場收盤數據，今日最強三大供應鏈為：1. ${top3[0].name}（${fmtPct(top3[0].pct)}）、2. ${top3[1].name}（${fmtPct(top3[1].pct)}）、3. ${top3[2].name}（${fmtPct(top3[2].pct)}）。`;
    }
    if (kw.includes('多頭')) {
      const bulls = D.stocks.filter(s => s.assetType === 'stock' && s.bullAligned && s.turnoverB >= 2).slice(0, 6);
      return `今日全市場站上四線多頭排列共 ${m.bullAlignedCount || 0} 家！高成交人氣多頭代表股：${bulls.map(s => `${s.name}(${s.ticker} ${fmtPct(s.pct)})`).join('、')}。`;
    }
    if (kw.includes('空頭') || kw.includes('破底') || kw.includes('警示')) {
      const bears = D.stocks.filter(s => s.assetType === 'stock' && s.bearAligned && s.turnoverB >= 2).slice(0, 6);
      return `今日全市場處於四線空頭排列共 ${m.bearAlignedCount || 0} 家。高成交弱勢空方警示股：${bears.map(s => `${s.name}(${s.ticker} ${fmtPct(s.pct)})`).join('、')}。建議至「選股」套用空頭避險策略檢視。`;
    }
    if (kw.includes('新聞') || kw.includes('重訊')) {
      const n3 = (D.dailyNews || []).slice(0, 3);
      return n3.length
        ? `今日重點新聞快訊：${n3.map((n, i) => `${i + 1}. ${n.title}（${n.source}）`).join('；')}`
        : '請切換至上方「新聞」分頁瀏覽最新產業新聞與 MOPS 重訊。';
    }
    if (kw.includes('法人') || kw.includes('外資') || kw.includes('投信')) {
      const dual = D.stocks.filter(s => s.foreignNet > 0 && s.trustNet > 0).slice(0, 5);
      const totNet = D.institutionalFlows[D.institutionalFlows.length - 1]?.net || 0;
      return `今日三大法人合計買賣超 ${totNet > 0 ? '+' : ''}${totNet} 億元。土洋同買高人氣股：${dual.map(s => `${s.name}(${s.ticker})`).join('、')}。`;
    }
    const foundStock = D.stocks.find(s => s.ticker.toLowerCase() === kw || kw.includes(s.ticker.toLowerCase()) || kw.includes(s.name.toLowerCase()));
    if (foundStock) {
      return `${foundStock.name}（${foundStock.ticker}，${foundStock.market}${foundStock.sector}）收 ${foundStock.close} 元（${fmtPct(foundStock.pct)}），均線呈「${foundStock.trendState}」（MA20 ${foundStock.ma20} / RSI ${foundStock.rsi14}），月營收 YoY ${foundStock.revYoY > 0 ? '+' : ''}${foundStock.revYoY}%、外資 ${foundStock.foreignNet > 0 ? '+' : ''}${foundStock.foreignNet} 張、投信 ${foundStock.trustNet > 0 ? '+' : ''}${foundStock.trustNet} 張。`;
    }
    const foundTheme = D.themes.find(t => kw.includes(t.name.toLowerCase().slice(0, 3)) || kw.includes(t.slug));
    if (foundTheme) {
      const ups = foundTheme.chain.up.tickers.slice(0, 4).map(tk => getStock(tk)?.name || tk).join('、');
      const mids = foundTheme.chain.mid.tickers.slice(0, 4).map(tk => getStock(tk)?.name || tk).join('、');
      return `【${foundTheme.name}】今日平均 ${fmtPct(foundTheme.pct)}。上游代表：${ups}；中游代表：${mids}。`;
    }
    return `${D.DATA_DATE} 加權收 ${m.index.toLocaleString()}（${fmtPct(m.pct)}），全市場已同步 ${D.stocks.length.toLocaleString()} 檔標的。您可輸入任一股票代號（如 2330、0050）、多頭、空頭或新聞查詢。`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = btn.dataset.section;
        const defaultSub = sec === 'focus' ? 'market' : sec === 'themes' ? 'list' : '';
        navigate(sec, defaultSub);
      });
    });

    let brandTapCount = 0;
    let brandTapTimer = null;
    document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      brandTapCount += 1;
      if (brandTapTimer) clearTimeout(brandTapTimer);
      brandTapTimer = setTimeout(() => { brandTapCount = 0; }, 2200);
      if (brandTapCount >= 5) {
        brandTapCount = 0;
        if (window.InvestDogQuant) window.InvestDogQuant.openOwnerAuthModal();
        return;
      }
      navigate('focus', 'market');
    });

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      localStorage.setItem('investdog_theme', state.theme);
      renderApp();
    });

    document.getElementById('open-search-btn')?.addEventListener('click', openSearchModal);
    const searchInputEl = document.getElementById('global-search-input');
    searchInputEl?.addEventListener('input', (e) => renderSearchResults(e.target.value));
    searchInputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && searchInputEl.value.trim().toLowerCase() === '/owner') {
        e.preventDefault();
        document.getElementById('search-modal')?.classList.remove('open');
        if (window.InvestDogQuant) window.InvestDogQuant.openOwnerAuthModal();
      }
    });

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

    window.addEventListener('popstate', () => {
      if (suppressNextPop) {
        suppressNextPop = false;
        return;
      }
      goBack(true);
    });

    // 手機／平板「螢幕左往右滑回上一頁」手勢引擎（附左側滑出動態提示膠囊）
    (function initSwipeBackGesture() {
      const pill = document.createElement('div');
      pill.id = 'swipe-back-pill';
      pill.className = 'swipe-back-pill';
      pill.setAttribute('aria-hidden', 'true');
      pill.innerHTML = `<span class="swipe-back-arrow">‹</span><span id="swipe-back-label">上一頁</span>`;
      document.body.appendChild(pill);
      const lblEl = pill.querySelector('#swipe-back-label');

      let active = false;
      let locked = ''; // '' | 'h' | 'v'
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let startTs = 0;
      const THRESHOLD = 66;

      function hasScrolledHorizAncestor(el, sx) {
        let cur = el;
        while (cur && cur !== document.body) {
          if (cur.tagName === 'CANVAS' || cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA' || cur.tagName === 'SELECT') {
            return sx > 30;
          }
          if (cur.scrollWidth > cur.clientWidth + 6) {
            const ov = getComputedStyle(cur).overflowX;
            if (ov === 'auto' || ov === 'scroll') {
              // 若橫向表格已往右捲動 (scrollLeft > 2)，優先讓使用者往左捲回表格起點
              if (cur.scrollLeft > 2) return true;
              // 若已在最左端 (scrollLeft <= 2)，在畫面左半側仍允許左往右滑返回上一頁
              if (sx > 140) return true;
            }
          }
          cur = cur.parentElement;
        }
        return false;
      }

      function hidePill() {
        pill.classList.remove('visible', 'ready');
        pill.style.transform = 'translate3d(0, -50%, 0)';
      }

      document.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1 || !canGoBack()) {
          active = false;
          return;
        }
        const t = e.touches[0];
        if (t.clientX > window.innerWidth * 0.75) {
          active = false;
          return;
        }
        if (hasScrolledHorizAncestor(e.target, t.clientX)) {
          active = false;
          return;
        }
        active = true;
        locked = '';
        startX = t.clientX;
        lastX = t.clientX;
        startY = t.clientY;
        startTs = Date.now();
        if (lblEl) lblEl.textContent = getBackLabel();
      }, { passive: true });

      document.addEventListener('touchmove', (e) => {
        if (!active || e.touches.length !== 1) return;
        const t = e.touches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        lastX = t.clientX;

        if (!locked) {
          if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
          if (dx > 0 && dx > Math.abs(dy) * 1.45) {
            locked = 'h';
          } else {
            locked = 'v';
            active = false;
            hidePill();
            return;
          }
        }

        if (locked === 'h') {
          if (dx <= 4) {
            hidePill();
            return;
          }
          const shift = Math.min(148, 118 + Math.min(30, (dx - 12) * 0.35));
          pill.classList.add('visible');
          pill.classList.toggle('ready', dx >= THRESHOLD);
          pill.style.transform = `translate3d(${shift}px, -50%, 0)`;
        }
      }, { passive: true });

      function finishGesture() {
        if (!active) return;
        const dx = lastX - startX;
        const dt = Math.max(1, Date.now() - startTs);
        const velocity = dx / dt;
        const shouldGoBack = locked === 'h' && (dx >= THRESHOLD || (dx >= 42 && velocity > 0.45));
        active = false;
        locked = '';
        hidePill();
        if (shouldGoBack) {
          goBack(false);
        }
      }

      document.addEventListener('touchend', finishGesture, { passive: true });
      document.addEventListener('touchcancel', () => {
        active = false;
        locked = '';
        hidePill();
      }, { passive: true });
    })();

    if (window.location.hash === '#live') {
      state.section = 'live';
    } else if (window.location.hash === '#quant') {
      state.section = 'quant';
    }
    if (window.InvestDogLive) {
      window.InvestDogLive.init({
        state,
        navigate,
        goBack,
        openStockModal,
        toggleStockStar,
        isStockStarred,
        renderApp
      });
    }
    if (window.InvestDogQuant) {
      window.InvestDogQuant.init({
        state,
        navigate,
        renderApp
      });
    }
    renderApp();
  });
})();
