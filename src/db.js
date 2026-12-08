import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { isValidEmail } from './extract.js';

const DB_PATH = path.resolve(process.env.DB_PATH || './data/leads.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

// small compatibility helpers so the rest of the code stays simple
db.pragma = (statement) => db.prepare(`PRAGMA ${statement}`).all();
db.transaction = (fn) => (...args) => {
  db.exec('BEGIN');
  try {
    const out = fn(...args);
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  city TEXT,
  district TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  whatsapp TEXT,
  website TEXT,
  domain TEXT,
  source TEXT,
  source_url TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  no_website INTEGER NOT NULL DEFAULT 0,
  site_reachable INTEGER,
  https INTEGER,
  title TEXT,
  meta_description TEXT,
  h1 TEXT,
  word_count INTEGER,
  has_contact INTEGER,
  has_cta INTEGER,
  mobile_hint INTEGER,
  seo_score INTEGER,
  ux_score INTEGER,
  needs_work INTEGER,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  contacts_json TEXT NOT NULL DEFAULT '{}',
  priority_score REAL NOT NULL DEFAULT 0,
  pitch TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  reported_at TEXT,
  report_batch TEXT
);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_at TEXT NOT NULL,
  trigger TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 0,
  new_leads INTEGER NOT NULL DEFAULT 0,
  reported INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_companies_status ON companies(status);
CREATE INDEX IF NOT EXISTS idx_companies_reported_at ON companies(reported_at);
CREATE INDEX IF NOT EXISTS idx_runs_run_at ON runs(run_at);
`;

db.exec(SCHEMA);

export function normalizeName(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u0B80-\u0BFF ]+/g, ' ')
    .replace(/\b(pvt|private|ltd|limited|llp|inc|co|company|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhone(value = '') {
  const digits = String(value || '').replace(/\D+/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

export function normalizeDomain(value = '') {
  if (!value) return '';
  try {
    const u = value.startsWith('http') ? new URL(value) : new URL(`https://${value}`);
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return String(value).replace(/^www\./, '').toLowerCase();
  }
}

export function dedupeKey(lead = {}) {
  const name = normalizeName(lead.name);
  const phone = normalizePhone(lead.phone || lead.whatsapp);
  const domain = normalizeDomain(lead.website);
  if (phone) return `phone:${phone}`;
  if (domain) return `domain:${domain}`;
  return `name:${name}|city:${String(lead.city || '').toLowerCase().trim()}`;
}

export function saveRun(run) {
  const info = db.prepare(`
    INSERT INTO runs (run_at, trigger, found, new_leads, reported, status, error)
    VALUES (@run_at, @trigger, @found, @new_leads, @reported, @status, @error)
  `).run({
    run_at: run.runAt || new Date().toISOString(),
    trigger: run.trigger || 'manual',
    found: run.found || 0,
    new_leads: run.newLeads || 0,
    reported: run.reported || 0,
    status: run.status || 'ok',
    error: run.error || null
  });
  return Number(info.lastInsertRowid);
}

export function upsertCandidate(lead) {
  const key = dedupeKey(lead);
  const existing = db.prepare('SELECT * FROM companies WHERE dedupe_key = ?').get(key);
  const now = new Date().toISOString();
  const phone = normalizePhone(lead.phone || lead.whatsapp);
  const email = isValidEmail(lead.email) ? String(lead.email).toLowerCase() : '';

  if (existing) {
    db.prepare(`
      UPDATE companies SET
        phone = COALESCE(NULLIF(@phone, ''), phone),
        email = COALESCE(NULLIF(@email, ''), email),
        whatsapp = COALESCE(NULLIF(@whatsapp, ''), whatsapp),
        website = COALESCE(NULLIF(@website, ''), website),
        domain = COALESCE(NULLIF(@domain, ''), domain),
        address = COALESCE(NULLIF(@address, ''), address),
        source = COALESCE(NULLIF(@source, ''), source),
        source_url = COALESCE(NULLIF(@source_url, ''), source_url),
        contacts_json = CASE WHEN @contacts_json != '{}' THEN @contacts_json ELSE contacts_json END,
        last_seen_at = @now
      WHERE id = @id
    `).run({
      id: existing.id,
      phone,
      email,
      whatsapp: normalizePhone(lead.whatsapp || ''),
      website: lead.website || '',
      domain: normalizeDomain(lead.website),
      address: lead.address || '',
      source: lead.source || '',
      source_url: lead.sourceUrl || '',
      contacts_json: JSON.stringify(lead.contacts || {}),
      now
    });
    return { lead: db.prepare('SELECT * FROM companies WHERE id = ?').get(existing.id), inserted: false };
  }

  const info = db.prepare(`
    INSERT INTO companies (
      dedupe_key, name, category, city, district, address, phone, email, whatsapp,
      website, domain, source, source_url, contacts_json, status, first_seen_at, last_seen_at
    ) VALUES (
      @dedupe_key, @name, @category, @city, @district, @address, @phone, @email, @whatsapp,
      @website, @domain, @source, @source_url, @contacts_json, 'new', @now, @now
    )
  `).run({
    dedupe_key: key,
    name: lead.name,
    category: lead.category || '',
    city: lead.city || '',
    district: lead.district || '',
    address: lead.address || '',
    phone,
    email,
    whatsapp: normalizePhone(lead.whatsapp || ''),
    website: lead.website || '',
    domain: normalizeDomain(lead.website),
    source: lead.source || '',
    source_url: lead.sourceUrl || '',
    contacts_json: JSON.stringify(lead.contacts || {}),
    now
  });

  return { lead: db.prepare('SELECT * FROM companies WHERE id = ?').get(Number(info.lastInsertRowid)), inserted: true };
}

export function updateAnalysis(id, analysis) {
  db.prepare(`
    UPDATE companies SET
      no_website = @no_website,
      site_reachable = @site_reachable,
      https = @https,
      title = @title,
      meta_description = @meta_description,
      h1 = @h1,
      word_count = @word_count,
      has_contact = @has_contact,
      has_cta = @has_cta,
      mobile_hint = @mobile_hint,
      seo_score = @seo_score,
      ux_score = @ux_score,
      needs_work = @needs_work,
      reasons_json = @reasons_json,
      priority_score = @priority_score,
      pitch = @pitch
    WHERE id = @id
  `).run({
    id,
    no_website: analysis.noWebsite ? 1 : 0,
    site_reachable: analysis.site?.reachable == null ? null : (analysis.site.reachable ? 1 : 0),
    https: analysis.site?.https == null ? null : (analysis.site.https ? 1 : 0),
    title: analysis.site?.title || '',
    meta_description: analysis.site?.metaDescription || '',
    h1: analysis.site?.h1 || '',
    word_count: analysis.site?.wordCount || 0,
    has_contact: analysis.site?.hasContactPage ? 1 : 0,
    has_cta: analysis.site?.hasCta ? 1 : 0,
    mobile_hint: analysis.site?.mobileHint == null ? null : (analysis.site.mobileHint ? 1 : 0),
    seo_score: analysis.seoScore,
    ux_score: analysis.uxScore,
    needs_work: analysis.needsWork ? 1 : 0,
    reasons_json: JSON.stringify(analysis.reasons || []),
    priority_score: analysis.priorityScore,
    pitch: analysis.pitch || ''
  });
}

export function candidatesForReport(limit = 10) {
  return db.prepare(`
    SELECT * FROM companies
    WHERE status = 'new'
    ORDER BY priority_score DESC, no_website DESC, last_seen_at ASC
    LIMIT ?
  `).all(limit);
}

export function markReported(ids, batch) {
  if (!ids.length) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    UPDATE companies SET status = 'reported', reported_at = ?, report_batch = ? WHERE id = ?
  `);
  const tx = db.transaction((rows) => rows.forEach(([id]) => stmt.run(now, batch, id)));
  tx(ids.map((id) => [id]));
}

export function countReported() {
  return db.prepare("SELECT COUNT(*) AS n FROM companies WHERE status = 'reported'").get().n;
}

export function stats() {
  return db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM companies) AS total,
      (SELECT COUNT(*) FROM companies WHERE status = 'new') AS pending,
      (SELECT COUNT(*) FROM companies WHERE status = 'reported') AS reported
  `).get();
}

if (process.argv.includes('--init')) {
  console.log(`Database ready at ${DB_PATH}`);
}
