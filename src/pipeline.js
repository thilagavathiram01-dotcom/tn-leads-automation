import { loadEnv } from './env.js';
loadEnv();
import { db, upsertCandidate, updateAnalysis, markReported, saveRun, stats } from './db.js';
import { discover } from './search.js';
import { inspectWebsite } from './site.js';
import { analyzeLead } from './llm.js';
import { renderReport, sendResendEmail } from './mail.js';
import { enrichContacts } from './enrich.js';
import { appendLeadsToSheet } from './sheets.js';

let rotation = Number(process.env.SEARCH_OFFSET || 0);
let running = false;

function shouldSend() {
  return process.env.SEND_EMAIL !== 'false';
}

function pool(items, size, worker) {
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  }
  return Promise.all(Array.from({ length: Math.min(size, items.length) }, next));
}

function patchContacts(id, contacts = {}) {
  const setters = [];
  const values = [];
  if (contacts.email) { setters.push('email = ?'); values.push(contacts.email); }
  if (contacts.whatsapp) { setters.push('whatsapp = ?'); values.push(contacts.whatsapp); }
  if (contacts.phones?.length) { setters.push("phone = COALESCE(NULLIF(phone, ''), ?)"); values.push(contacts.phones[0]); }
  if (!setters.length) return;
  db.prepare(`UPDATE companies SET ${setters.join(', ')} WHERE id = ?`).run(...values, id);
}

function selectBalanced(limit) {
  const pending = db.prepare(`
    SELECT * FROM companies
    WHERE status = 'new'
    ORDER BY priority_score DESC, last_seen_at ASC
  `).all();

  const noSiteCap = Math.max(0, Number(process.env.NO_WEBSITE_CAP || Math.min(limit, 7)));
  const picked = [];
  let noSite = 0;
  // Contactable leads first within each tier; contactless ones only fill gaps.
  const ordered = [
    ...pending.filter((l) => l.no_website && (l.phone || l.email)),
    ...pending.filter((l) => l.no_website && !l.phone && !l.email),
    ...pending.filter((l) => !l.no_website && (l.phone || l.email)),
    ...pending.filter((l) => !l.no_website && !l.phone && !l.email)
  ];
  for (const lead of ordered) {
    if (picked.length >= limit) break;
    if (lead.no_website) {
      if (noSite >= noSiteCap) continue;
      noSite += 1;
    }
    picked.push(lead);
  }
  return picked;
}

export async function runReport(trigger = 'manual') {
  if (running) return { ok: false, trigger, error: 'A report run is already in progress.' };
  running = true;
  const startedAt = new Date().toISOString();
  const batch = trigger === 'cron-am' ? 'am' : trigger === 'cron-pm' ? 'pm' : `manual-${Date.now()}`;
  const limit = Math.max(1, Number(process.env.DAILY_LEAD_COUNT || 10));
  const maxNew = Math.max(limit, Number(process.env.MAX_NEW_PER_RUN || 30));

  try {
    const discovery = await discover({
      perQuery: Number(process.env.PER_QUERY || 6),
      queryCount: Number(process.env.WEB_QUERIES || 4),
      offset: rotation,
      osmAreas: Number(process.env.OSM_AREAS || 2),
      osmPerArea: Number(process.env.OSM_PER_AREA || 60)
    });
    rotation += 2;

    // Round-robin across categories so the per-run analysis cap is shared
    // (schools/colleges/gyms/libraries/startups/...) instead of being filled
    // by whichever category discovery happened to return first.
    const fresh = [];
    const buckets = new Map();
    for (const raw of discovery.leads) {
      const key = String(raw.category || 'uncategorised').toLowerCase();
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(raw);
    }
    let progressed = true;
    while (fresh.length < maxNew && progressed) {
      progressed = false;
      for (const queue of buckets.values()) {
        if (fresh.length >= maxNew) break;
        while (queue.length) {
          const raw = queue.shift();
          progressed = true;
          const { lead, inserted } = upsertCandidate(raw);
          if (inserted && lead.status === 'new') { fresh.push(lead); break; }
        }
      }
    }

    let analyzed = 0;
    await pool(fresh, Number(process.env.CONCURRENCY || 4), async (lead) => {
      const inspection = await inspectWebsite(lead.website || '', lead);
      const analysis = await analyzeLead(lead, inspection);
      updateAnalysis(lead.id, { ...inspection, ...analysis });
      patchContacts(lead.id, inspection.contacts);
      analyzed += 1;
    });

    const leads = selectBalanced(limit);

    if (process.env.ENRICH_CONTACTS !== 'false') {
      const missing = leads.filter((l) => !l.phone && !l.email);
      if (missing.length) {
        const found = await enrichContacts(missing, Number(process.env.ENRICH_LOOKUPS || 8));
        for (const contact of found) {
          db.prepare('UPDATE companies SET phone = COALESCE(NULLIF(phone, \'\'), ?), email = COALESCE(NULLIF(email, \'\'), ?) WHERE id = ?')
            .run(contact.phone || '', contact.email || '', contact.id);
          const row = leads.find((l) => l.id === contact.id);
          if (row) {
            row.phone = row.phone || contact.phone || '';
            row.email = row.email || contact.email || '';
          }
        }
      }
    }

    let email = null;
    let sheetSync = null;
    let warning;

    if (shouldSend()) {
      if (!process.env.RESEND_API_KEY || !process.env.REPORT_TO || !process.env.REPORT_FROM) {
        warning = 'Resend is not configured; report generated but not emailed and leads stay pending.';
      } else {
        try {
          const report = renderReport({ leads, batch, runAt: startedAt, stats: stats() });
          email = await sendResendEmail({
            to: process.env.REPORT_TO,
            from: process.env.REPORT_FROM,
            subject: report.subject,
            html: report.html,
            text: report.text
          });
          if (email.delivered.length) {
            // Date-wise SheetDB sync: same IST date tab/sheet for AM+PM runs.
            try {
              sheetSync = await appendLeadsToSheet(leads, { batch, runAt: startedAt });
            } catch (err) {
              sheetSync = { ok: false, error: err.message.slice(0, 200) };
            }
            markReported(leads.map((l) => l.id), batch);
          }
          if (email.failed.length) {
            warning = `Delivered to ${email.delivered.length}; failed: ${email.failed.map((f) => `${f.to} (${f.error.slice(0, 120)})`).join(' | ')}`;
          }
          if (!email.delivered.length) {
            warning = `No email delivered: ${email.failed.map((f) => `${f.to} (${f.error.slice(0, 120)})`).join(' | ')}`;
          }
          if (sheetSync && !sheetSync.ok && !sheetSync.skipped) {
            warning = [warning, `SheetDB sync failed: ${sheetSync.error}`].filter(Boolean).join(' | ');
          }
        } catch (err) {
          warning = `Email failed: ${err.message}`;
        }
      }
    } else {
      warning = 'SEND_EMAIL=false; report generated without emailing.';
    }

    const delivered = email?.delivered?.length || 0;
    saveRun({
      runAt: startedAt,
      trigger,
      found: discovery.leads.length,
      newLeads: analyzed,
      reported: delivered ? leads.length : 0,
      status: warning ? 'warn' : 'ok',
      error: warning
    });

    return {
      ok: true,
      batch,
      trigger,
      warning,
      found: discovery.leads.length,
      webCount: discovery.webCount,
      osmCount: discovery.osmCount,
      newLeads: analyzed,
      reported: delivered ? leads.length : 0,
      emailId: email?.id || null,
      emailDelivered: email?.delivered || [],
      emailFailed: email?.failed || [],
      sheetSync,
      discoveryFailures: discovery.failures,
      leads: leads.map((l) => ({
        id: l.id,
        name: l.name,
        city: l.city,
        website: l.website || 'NO WEBSITE',
        phone: l.phone,
        email: l.email,
        priority: l.priority_score
      }))
    };
  } catch (err) {
    saveRun({ runAt: startedAt, trigger, status: 'error', error: err.message });
    return { ok: false, batch, trigger, error: err.message };
  } finally {
    running = false;
  }
}
