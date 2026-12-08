import http from 'node:http';
import cron from 'node-cron';
import { loadEnv } from './env.js';
loadEnv();
import { stats, db } from './db.js';
import { runReport } from './pipeline.js';
import { renderDashboard } from './dashboard.js';

const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.REPORT_SECRET || '';
const CRON_ENABLED = process.env.CRON_ENABLED !== 'false';

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function authorized(req) {
  if (!SECRET) return true;
  const token = req.headers['x-report-key'] || req.headers.authorization?.replace(/^Bearer\s+/i, '');
  return token === SECRET;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(renderDashboard());
    }

    if (url.pathname === '/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, now: new Date().toISOString(), tz: process.env.TZ || 'Asia/Kolkata', ...stats(), db: db.open });
    }

    if (url.pathname === '/trigger-report' && req.method === 'POST') {
      if (!authorized(req)) return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      const body = await readBody(req);
      const trigger = body.trigger || 'manual';
      if (url.searchParams.get('sync') === 'true') {
        const result = await runReport(trigger);
        return sendJson(res, result.ok ? 200 : 500, result);
      }
      // Long discovery is run in the background so the HTTP call returns quickly.
      runReport(trigger).then((result) => console.log('[trigger-report]', JSON.stringify({ ok: result.ok, warning: result.warning, reported: result.reported })))
        .catch((err) => console.error('[trigger-report]', err.message));
      return sendJson(res, 202, { ok: true, queued: true, trigger, message: 'Report run started. Check /runs or your email.' });
    }

    if (url.pathname === '/preview' && req.method === 'GET') {
      const rerun = url.searchParams.get('run') === 'true';
      if (rerun) {
        const previous = process.env.SEND_EMAIL;
        process.env.SEND_EMAIL = 'false';
        try { await runReport('preview'); } finally {
          if (previous === undefined) delete process.env.SEND_EMAIL;
          else process.env.SEND_EMAIL = previous;
        }
      }
      const rows = db.prepare("SELECT * FROM companies WHERE status = 'new' ORDER BY priority_score DESC LIMIT ?").all(Number(process.env.DAILY_LEAD_COUNT || 10));
      const { renderReport } = await import('./mail.js');
      const report = renderReport({ leads: rows, batch: 'preview', stats: stats() });
      if (url.searchParams.get('format') === 'html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(report.html);
      }
      return sendJson(res, 200, { ok: true, count: rows.length, subject: report.subject, text: report.text });
    }

    if (url.pathname === '/runs' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 30').all();
      return sendJson(res, 200, { runs: rows });
    }

    if (url.pathname === '/leads' && req.method === 'GET') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200);
      const rows = db.prepare('SELECT id, name, category, city, district, phone, email, whatsapp, website, status, priority_score, reported_at, report_batch FROM companies ORDER BY priority_score DESC, id DESC LIMIT ?').all(limit);
      return sendJson(res, 200, { leads: rows });
    }

    if (url.pathname === '/sync-sheet' && req.method === 'POST') {
      if (!authorized(req)) return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      const body = await readBody(req).catch(() => ({}));
      const { istDateString, syncReportedLeads } = await import('./sheets.js');
      const date = body.date || url.searchParams.get('date') || istDateString();
      const rows = db.prepare(`
        SELECT * FROM companies
        WHERE status = 'reported'
          AND date(reported_at, '+5 hours', '+30 minutes') = ?
        ORDER BY reported_at ASC
      `).all(date);
      const results = await syncReportedLeads(rows, { runAt: new Date() });
      return sendJson(res, 200, { ok: true, date, reportedCompanies: rows.length, results });
    }

    if (url.pathname === '/admin/reset' && req.method === 'POST') {
      if (!authorized(req)) return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      const before = stats();
      db.exec('DELETE FROM companies');
      db.exec('DELETE FROM runs');
      db.exec("DELETE FROM sqlite_sequence WHERE name IN ('companies', 'runs')");
      return sendJson(res, 200, { ok: true, cleared: before, now: stats() });
    }

    if (url.pathname === '/ingest' && req.method === 'POST') {
      if (!authorized(req)) return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      const body = await readBody(req);
      const rows = Array.isArray(body) ? body : Array.isArray(body.companies) ? body.companies : [body];
      const { upsertCandidate } = await import('./db.js');
      const results = { inserted: 0, duplicates: 0, skipped: 0 };
      for (const row of rows) {
        if (!row || !row.name) { results.skipped += 1; continue; }
        const { inserted } = upsertCandidate({
          name: row.name,
          category: row.category || '',
          city: row.city || '',
          district: row.district || row.city || '',
          address: row.address || '',
          phone: row.phone || '',
          email: row.email || '',
          whatsapp: row.whatsapp || '',
          website: row.website || '',
          source: row.source || 'manual-ingest',
          sourceUrl: row.sourceUrl || '',
          contacts: row.contacts || {}
        });
        if (inserted) results.inserted += 1;
        else results.duplicates += 1;
      }
      return sendJson(res, 200, { ok: true, ...results, pending: stats().pending });
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message });
  }
});

function nextIstRun() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short'
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  console.log(`Current IST time: ${parts.weekday} ${parts.hour}:${parts.minute}`);
  console.log('Next automatic reports: 08:00 IST and 20:00 IST daily');
}

if (CRON_ENABLED) {
  cron.schedule(process.env.CRON_AM || '0 8 * * *', async () => {
    console.log(`[${new Date().toISOString()}] Running AM report...`);
    const result = await runReport('cron-am');
    console.log('[AM report]', JSON.stringify(result));
  }, { timezone: process.env.TZ || 'Asia/Kolkata' });

  cron.schedule(process.env.CRON_PM || '0 20 * * *', async () => {
    console.log(`[${new Date().toISOString()}] Running PM report...`);
    const result = await runReport('cron-pm');
    console.log('[PM report]', JSON.stringify(result));
  }, { timezone: process.env.TZ || 'Asia/Kolkata' });

  console.log('Cron enabled: 08:00 and 20:00 Asia/Kolkata');
  nextIstRun();
} else {
  console.log('Cron disabled (CRON_ENABLED=false)');
}

if (process.argv.includes('--once')) {
  runReport('cli').then((result) => {
    console.log(JSON.stringify(result, null, 2));
    server.close();
    process.exit(result.ok ? 0 : 1);
  });
} else {
  server.listen(PORT, () => console.log(`TN Leads service listening on http://localhost:${PORT}`));
}
