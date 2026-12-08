// SheetDB sync: one tab per IST date in the same spreadsheet.
// AM and PM runs on the same date append to the same tab; a new date
// opens a new tab. Creating tabs via the API needs a paid SheetDB plan
// (free plan returns 402), so when the date tab cannot be created we
// fall back to the default sheet — every row carries its `date`, so the
// data stays grouped date-wise in a single sheet either way.

export const SHEET_COLUMNS = [
  'date', 'batch', 'time_ist', 'company', 'category', 'city', 'district',
  'address', 'phone', 'whatsapp', 'email', 'website', 'no_website',
  'seo_score', 'ux_score', 'needs_work', 'priority_score', 'reasons',
  'pitch', 'source', 'source_url'
];

const ensuredTabs = new Map(); // tab -> 'tab' | 'default'

export function istDateString(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(value));
}

export function istTimeString(value = new Date()) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).format(new Date(value));
}

export function sheetTabForDate(value = new Date()) {
  return istDateString(value);
}

function parseReasons(json = '[]') {
  try { return (JSON.parse(json || '[]') || []).join('; '); } catch { return ''; }
}

export function buildSheetRows(leads = [], { batch = 'manual', runAt = new Date() } = {}) {
  const date = istDateString(runAt);
  const timeIst = istTimeString(runAt);
  const batchLabel = batch === 'am' ? 'AM' : batch === 'pm' ? 'PM' : 'MANUAL';
  return leads.map((l) => ({
    date,
    batch: batchLabel,
    time_ist: timeIst,
    company: l.name || '',
    category: l.category || '',
    city: l.city || '',
    district: l.district || '',
    address: l.address || '',
    phone: l.phone || '',
    whatsapp: l.whatsapp || '',
    email: l.email || '',
    website: l.website || 'NO WEBSITE',
    no_website: l.no_website ? 'YES' : 'NO',
    seo_score: l.seo_score ?? '',
    ux_score: l.ux_score ?? '',
    needs_work: l.needs_work ? 'YES' : 'NO',
    priority_score: l.priority_score ?? '',
    reasons: parseReasons(l.reasons_json),
    pitch: l.pitch || '',
    source: l.source || '',
    source_url: l.source_url || ''
  }));
}

function sheetdbBase() {
  return String(process.env.SHEETDB_URL || '').trim().replace(/\/$/, '');
}

async function listSheets(base) {
  const res = await fetch(`${base}/sheets`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.sheets) ? data.sheets : null;
}

async function createSheet(base, tab) {
  const res = await fetch(`${base}/sheet`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: tab, first_row: SHEET_COLUMNS }),
    signal: AbortSignal.timeout(20000)
  });
  return res.ok;
}

// Returns { sheetParam: string|null, tabCreated: boolean, fallback: boolean }
async function resolveSheet(base, tab) {
  if (ensuredTabs.has(tab)) return ensuredTabs.get(tab);

  let resolved = { sheetParam: null, tabCreated: false, fallback: true };
  try {
    const sheets = await listSheets(base);
    if (sheets?.includes(tab)) {
      resolved = { sheetParam: tab, tabCreated: false, fallback: false };
    } else if (await createSheet(base, tab)) {
      resolved = { sheetParam: tab, tabCreated: true, fallback: false };
    }
    // else: plan limitation (402) or missing sheet -> default sheet fallback
  } catch { /* network error: fall through to default-sheet attempt */ }

  ensuredTabs.set(tab, resolved);
  return resolved;
}

async function postRows(base, sheetParam, rows) {
  const query = sheetParam ? `?sheet=${encodeURIComponent(sheetParam)}` : '';
  const res = await fetch(`${base}${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: rows }),
    signal: AbortSignal.timeout(30000)
  });
  const text = await res.text();
  if (res.ok) {
    let created = rows.length;
    try { created = JSON.parse(text).created ?? created; } catch { /* keep rows.length */ }
    if (created === 0) throw new Error('SheetDB created 0 rows');
    return created;
  }
  if (res.status === 400 && /Spreadsheet is empty/i.test(text)) {
    // No header row yet: /import/json writes headers (from row keys) + rows.
    const importRes = await fetch(`${base}/import/json${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ json: rows }),
      signal: AbortSignal.timeout(30000)
    });
    const importText = await importRes.text();
    if (!importRes.ok) throw new Error(`SheetDB import ${importRes.status}: ${importText.slice(0, 200)}`);
    return rows.length;
  }
  throw new Error(`SheetDB ${res.status}: ${text.slice(0, 200)}`);
}

export async function appendLeadsToSheet(leads = [], { batch = 'manual', runAt = new Date() } = {}) {
  const base = sheetdbBase();
  if (!base || process.env.SHEETDB_ENABLED === 'false') return { skipped: true, reason: 'SHEETDB_URL not set' };
  if (!leads.length) return { skipped: true, reason: 'no leads', created: 0 };

  const tab = sheetTabForDate(runAt);
  const resolved = await resolveSheet(base, tab);
  const rows = buildSheetRows(leads, { batch, runAt });

  const created = await postRows(base, resolved.sheetParam, rows);
  return {
    ok: true,
    created,
    tab,
    sheet: resolved.sheetParam || '(default sheet)',
    tabCreated: resolved.tabCreated,
    fallback: resolved.fallback
  };
}

// Companies already present in the target sheet (for idempotent manual resync).
export async function existingSheetCompanies(runAt = new Date()) {
  const base = sheetdbBase();
  if (!base) return new Set();
  const tab = sheetTabForDate(runAt);
  const resolved = await resolveSheet(base, tab);
  const url = resolved.sheetParam ? `${base}?sheet=${encodeURIComponent(resolved.sheetParam)}` : base;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return new Set();
    const rows = await res.json().catch(() => []);
    return new Set((Array.isArray(rows) ? rows : []).map((r) => String(r.company || '')).filter(Boolean));
  } catch {
    return new Set();
  }
}

// Backfill: append already-reported leads grouped by their original batch,
// skipping companies already in the sheet. Used by POST /sync-sheet.
export async function syncReportedLeads(leads = [], { runAt = new Date() } = {}) {
  const groups = new Map();
  for (const lead of leads) {
    const key = lead.report_batch || 'manual';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(lead);
  }
  const results = [];
  for (const [batch, group] of groups) {
    const groupRunAt = group[0]?.reported_at || runAt;
    const existing = await existingSheetCompanies(groupRunAt);
    const fresh = group.filter((l) => !existing.has(l.name));
    if (!fresh.length) {
      results.push({ batch, skipped: fresh.length, alreadyInSheet: group.length, created: 0 });
      continue;
    }
    const r = await appendLeadsToSheet(fresh, { batch, runAt: groupRunAt });
    results.push({ batch, created: r.created || 0, sheet: r.sheet, tab: r.tab, fallback: r.fallback });
  }
  return results;
}
