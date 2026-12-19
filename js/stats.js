/* InvestDog 訪客統計：首頁小卡片（線上 / 今日 / 累計）＋ 站長後台每日進站曲線 */
(function () {
  'use strict';

  const API = 'https://investdog.win/api/stats';
  const VID_KEY = 'investdog_vid_v1';
  const HEARTBEAT_MS = 60 * 1000;

  const st = { summary: null, days: null, range: 30, loadingDays: false, hoverIdx: -1 };

  function getVid() {
    let v = '';
    try { v = localStorage.getItem(VID_KEY) || ''; } catch (_) {}
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(v)) {
      v = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^a-zA-Z0-9]/g, '');
      try { localStorage.setItem(VID_KEY, v); } catch (_) {}
    }
    return v;
  }

  const fmt = n => (n == null ? '—' : Number(n).toLocaleString('en-US'));

  function cardInner() {
    const s = st.summary;
    return `
      <div class="vs-item vs-online"><span class="vs-dot" aria-hidden="true"></span><span class="vs-label">線上</span><strong class="num" data-vs="online">${fmt(s?.online)}</strong></div>
      <div class="vs-item"><span class="vs-label">今日進站</span><strong class="num" data-vs="today">${fmt(s?.today)}</strong></div>
      <div class="vs-item"><span class="vs-label">累計進站</span><strong class="num" data-vs="total">${fmt(s?.total)}</strong></div>
      <button type="button" class="tip-btn vs-tip" data-tip-target="tip-visitor-stats" aria-label="統計說明">ⓘ</button>`;
  }

  function cardHtml() {
    return `
      <section id="visitor-stats-card" class="visitor-card" aria-label="網站訪客統計">${cardInner()}</section>
      <div id="tip-visitor-stats" class="tip-drawer">自 2026/12/04 開站起累計。今日／累計以「每台裝置每天一次」計；線上＝最近 2 分鐘內開著本站的人數。12/10–12/18 為 Cloudflare 流量統計回補之每日不重複訪客（12/04–12/09 尚未接上 Cloudflare，無紀錄）。</div>`;
  }

  function paintCard() {
    const s = st.summary;
    if (!s) return;
    document.querySelectorAll('[data-vs]').forEach(el => {
      el.textContent = fmt(s[el.dataset.vs]);
    });
    const peak = document.querySelector('[data-vs-peak]');
    if (peak) peak.textContent = fmt(s.peakToday);
  }

  async function heartbeat() {
    if (document.visibilityState === 'hidden') return;
    try {
      const r = await fetch(`${API}/hit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vid: getVid() }),
        keepalive: true,
      });
      if (r.ok) { st.summary = await r.json(); paintCard(); }
    } catch (_) {}
  }

  async function loadDays(force) {
    if (st.loadingDays || (st.days && !force)) return;
    st.loadingDays = true;
    try {
      const r = await fetch(`${API}/daily`, { cache: 'no-store' });
      if (r.ok) st.days = fillGaps((await r.json()).days || []);
    } catch (_) {}
    st.loadingDays = false;
    const el = document.getElementById('owner-traffic-panel');
    if (el) mountOwnerPanel(el);
  }

  // 補齊開站日至今每天（無紀錄日為 null）
  function fillGaps(days) {
    const map = new Map(days.map(d => [d.date, d]));
    const out = [];
    const end = (st.summary?.date) || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    for (let t = Date.parse('2026-12-04T00:00:00Z'); ; t += 86400e3) {
      const date = new Date(t).toISOString().slice(0, 10);
      const d = map.get(date);
      out.push({ date, visitors: d ? d.visitors : null, peak: d ? d.peak : 0 });
      if (date >= end || out.length > 4000) break;
    }
    return out;
  }

  function ownerPanelHtml() {
    return `<div id="owner-traffic-panel" class="panel owner-traffic"><div class="vs-loading">載入流量資料中…</div></div>`;
  }

  function mountOwnerPanel(el) {
    if (!el) return;
    if (!st.days) { loadDays(); return; }
    const all = st.days;
    const list = st.range === 0 ? all : all.slice(-st.range);
    const valid = list.filter(d => d.visitors != null);
    const sum = valid.reduce((a, d) => a + d.visitors, 0);
    const avg = valid.length ? Math.round(sum / valid.length) : 0;
    const best = valid.reduce((a, d) => (d.visitors > (a?.visitors ?? -1) ? d : a), null);
    const s = st.summary || {};
    el.innerHTML = `
      <div class="owner-traffic-head">
        <div class="owner-traffic-kpis">
          <div><span>線上</span><strong class="num">${fmt(s.online)}</strong></div>
          <div><span>今日</span><strong class="num">${fmt(s.today)}</strong></div>
          <div><span>今日線上高峰</span><strong class="num" data-vs-peak="1">${fmt(s.peakToday)}</strong></div>
          <div><span>累計</span><strong class="num">${fmt(s.total)}</strong></div>
          <div><span>區間日均</span><strong class="num">${fmt(avg)}</strong></div>
          <div><span>單日最高</span><strong class="num">${best ? fmt(best.visitors) : '—'}</strong>${best ? `<em>${best.date.slice(5).replace('-', '/')}</em>` : ''}</div>
        </div>
        <div class="seg-group">
          ${[[7, '7天'], [30, '30天'], [90, '90天'], [0, '全部']].map(([v, l]) => `<button type="button" class="seg-btn ${st.range === v ? 'active' : ''}" data-traffic-range="${v}">${l}</button>`).join('')}
          <button type="button" class="seg-btn" data-traffic-refresh="1" aria-label="重新整理">↻</button>
        </div>
      </div>
      <div class="owner-traffic-chart"><canvas id="owner-traffic-canvas"></canvas><div id="owner-traffic-tip" class="owner-traffic-tip"></div></div>`;
    el.querySelectorAll('[data-traffic-range]').forEach(b => {
      b.onclick = () => { st.range = Number(b.dataset.trafficRange); mountOwnerPanel(el); };
    });
    const rf = el.querySelector('[data-traffic-refresh]');
    if (rf) rf.onclick = () => { heartbeat(); loadDays(true); };
    drawChart(el.querySelector('#owner-traffic-canvas'), list, el.querySelector('#owner-traffic-tip'));
  }

  function drawChart(cv, list, tipEl) {
    if (!cv) return;
    const css = getComputedStyle(document.documentElement);
    const c = k => css.getPropertyValue(k).trim();
    const accent = c('--accent') || '#3b82f6';
    const grid = c('--border-subtle') || 'rgba(128,128,128,.25)';
    const text = c('--ink-muted') || '#888';
    const W = cv.parentElement.clientWidth || 600;
    const H = W < 520 ? 220 : 280;
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const g = cv.getContext('2d');
    const pad = { l: 40, r: 22, t: 14, b: 26 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const n = list.length;
    const maxV = Math.max(10, ...list.map(d => d.visitors || 0));
    const raw = (maxV * 1.1) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const tick = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(m => m * mag).find(v => v >= raw);
    const top = tick * 4;
    const x = i => pad.l + (n <= 1 ? pw / 2 : (i * pw) / (n - 1));
    const y = v => pad.t + ph - (v / top) * ph;

    function render(hover) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.font = '10.5px system-ui, sans-serif';
      g.fillStyle = text; g.strokeStyle = grid; g.lineWidth = 1;
      for (let k = 0; k <= 4; k++) {
        const v = (top / 4) * k, yy = Math.round(y(v)) + 0.5;
        g.beginPath(); g.moveTo(pad.l, yy); g.lineTo(W - pad.r, yy); g.stroke();
        g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(fmt(Math.round(v)), pad.l - 6, yy);
      }
      const every = Math.max(1, Math.ceil(n / (W < 520 ? 5 : 9)));
      g.textAlign = 'center'; g.textBaseline = 'top';
      list.forEach((d, i) => { if (i % every === 0 || i === n - 1) g.fillText(d.date.slice(5).replace('-', '/'), x(i), H - pad.b + 7); });

      // 面積 + 折線（跳過無紀錄日）
      const segs = []; let cur = [];
      list.forEach((d, i) => { if (d.visitors == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(i); });
      if (cur.length) segs.push(cur);
      segs.forEach(seg => {
        const grad = g.createLinearGradient(0, pad.t, 0, pad.t + ph);
        grad.addColorStop(0, accent + '55'); grad.addColorStop(1, accent + '00');
        g.beginPath();
        seg.forEach((i, k) => (k ? g.lineTo(x(i), y(list[i].visitors)) : g.moveTo(x(i), y(list[i].visitors))));
        g.lineTo(x(seg[seg.length - 1]), y(0)); g.lineTo(x(seg[0]), y(0)); g.closePath();
        g.fillStyle = grad; g.fill();
        g.beginPath();
        seg.forEach((i, k) => (k ? g.lineTo(x(i), y(list[i].visitors)) : g.moveTo(x(i), y(list[i].visitors))));
        g.strokeStyle = accent; g.lineWidth = 2; g.stroke();
        if (n <= 45) seg.forEach(i => { g.beginPath(); g.arc(x(i), y(list[i].visitors), 2.6, 0, Math.PI * 2); g.fillStyle = accent; g.fill(); });
      });

      if (hover >= 0 && hover < n) {
        const d = list[hover], xx = x(hover);
        g.strokeStyle = text; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(xx, pad.t); g.lineTo(xx, pad.t + ph); g.stroke(); g.setLineDash([]);
        if (d.visitors != null) { g.beginPath(); g.arc(xx, y(d.visitors), 4.5, 0, Math.PI * 2); g.fillStyle = accent; g.fill(); }
        if (tipEl) {
          tipEl.innerHTML = `<strong>${d.date.replace(/-/g, '/')}</strong> 進站 <b class="num">${d.visitors == null ? '無紀錄' : fmt(d.visitors)}</b>${d.peak ? `<span>・線上高峰 ${fmt(d.peak)}</span>` : ''}`;
          tipEl.style.display = 'block';
          const tw = tipEl.offsetWidth;
          tipEl.style.left = Math.min(Math.max(4, xx - tw / 2), W - tw - 4) + 'px';
        }
      } else if (tipEl) tipEl.style.display = 'none';
    }
    render(-1);
    const pick = ev => {
      const r = cv.getBoundingClientRect();
      const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      return n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / pw) * (n - 1))));
    };
    cv.onmousemove = ev => render(pick(ev));
    cv.onmouseleave = () => render(-1);
    cv.ontouchstart = cv.ontouchmove = ev => render(pick(ev));
  }

  heartbeat();
  setInterval(heartbeat, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') heartbeat(); });

  window.InvestDogStats = { cardHtml, paintCard, ownerPanelHtml, mountOwnerPanel, loadDays };
})();
