// InvestDog visitor counter — Cloudflare Worker + SQLite-backed Durable Object.
// Routes: investdog.win/api/stats*
//   POST /api/stats/hit   {vid}  -> register heartbeat/visit, returns summary
//   GET  /api/stats              -> summary {online, today, total, peakToday, since}
//   GET  /api/stats/daily        -> [{date, visitors, peak}] full history (owner chart)
import { DurableObject } from 'cloudflare:workers';

const SITE_START = '2026-12-04';
const ONLINE_WINDOW_MS = 120 * 1000;

// Cloudflare Zone Analytics daily unique visitors (domain proxied via Cloudflare since 12/10;
// 12/04–12/09 the site ran on github.io only, no analytics recorded).
const BACKFILL = {
  '2026-12-10': 183, '2026-12-11': 203, '2026-12-12': 126, '2026-12-13': 120,
  '2026-12-14': 120, '2026-12-15': 77, '2026-12-16': 79, '2026-12-17': 90,
  '2026-12-18': 109, '2026-12-19': 11,
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });
}

function taipeiDate(ts = Date.now()) {
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export class Counter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS daily (date TEXT PRIMARY KEY, base INTEGER NOT NULL DEFAULT 0, visitors INTEGER NOT NULL DEFAULT 0, peak INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS seen (date TEXT NOT NULL, vid TEXT NOT NULL, PRIMARY KEY (date, vid));
      CREATE TABLE IF NOT EXISTS online (vid TEXT PRIMARY KEY, ts INTEGER NOT NULL);
    `);
    for (const [date, n] of Object.entries(BACKFILL)) {
      this.sql.exec('INSERT OR IGNORE INTO daily (date, base) VALUES (?, ?)', date, n);
    }
    this.lastCleanup = 0;
  }

  summary(now = Date.now()) {
    const today = taipeiDate(now);
    const online = this.sql.exec('SELECT COUNT(*) AS n FROM online WHERE ts > ?', now - ONLINE_WINDOW_MS).one().n;
    const row = this.sql.exec('SELECT base + visitors AS n, peak FROM daily WHERE date = ?', today).toArray()[0];
    const total = this.sql.exec('SELECT COALESCE(SUM(base + visitors), 0) AS n FROM daily').one().n;
    return { online, today: row ? row.n : 0, peakToday: Math.max(row ? row.peak : 0, online), total, since: SITE_START, date: today };
  }

  hit(vid) {
    const now = Date.now();
    const today = taipeiDate(now);
    this.sql.exec('INSERT OR REPLACE INTO online (vid, ts) VALUES (?, ?)', vid, now);
    this.sql.exec('INSERT OR IGNORE INTO daily (date) VALUES (?)', today);
    const fresh = this.sql.exec('INSERT OR IGNORE INTO seen (date, vid) VALUES (?, ?)', today, vid).rowsWritten > 0;
    if (fresh) this.sql.exec('UPDATE daily SET visitors = visitors + 1 WHERE date = ?', today);
    const s = this.summary(now);
    this.sql.exec('UPDATE daily SET peak = MAX(peak, ?) WHERE date = ?', s.online, today);
    if (now - this.lastCleanup > 10 * 60 * 1000) {
      this.lastCleanup = now;
      this.sql.exec('DELETE FROM online WHERE ts < ?', now - ONLINE_WINDOW_MS * 5);
      this.sql.exec('DELETE FROM seen WHERE date < ?', taipeiDate(now - 2 * 86400 * 1000));
    }
    return s;
  }

  daily() {
    return this.sql.exec('SELECT date, base + visitors AS visitors, peak FROM daily WHERE date >= ? ORDER BY date', SITE_START).toArray();
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    const stub = env.COUNTER.get(env.COUNTER.idFromName('global'));
    const path = url.pathname.replace(/\/+$/, '');

    if (path === '/api/stats/hit' && request.method === 'POST') {
      let vid = '';
      try { vid = String((await request.json()).vid || ''); } catch (_) {}
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(vid)) return json({ error: 'bad vid' }, 400);
      return json(await stub.hit(vid));
    }
    if (path === '/api/stats/daily') return json({ since: SITE_START, days: await stub.daily() });
    if (path === '/api/stats') return json(await stub.summary());
    return json({ error: 'not found' }, 404);
  },
};
