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

export async function appendLeadsToSheet(leads = [], { batch = 'manual', runAt = new Date() } = {}) {
  const base = sheetdbBase();
  if (!base || process.env.SHEETDB_ENABLED === 'false') return { skipped: true, reason: 'SHEETDB_URL not set' };
  if (!leads.length) return { skipped: true, reason: 'no leads', created: 0 };

  const tab = sheetTabForDate(runAt);
  const resolved = await resolveSheet(base, tab);
  const url = resolved.sheetParam ? `${base}?sheet=${encodeURIComponent(resolved.sheetParam)}` : base;
  const rows = buildSheetRows(leads, { batch, runAt });

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: rows }),
    signal: AbortSignal.timeout(30000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`SheetDB ${res.status}: ${text.slice(0, 200)}`);

  let created = rows.length;
  try { created = JSON.parse(text).created ?? created; } catch { /* keep rows.length */ }
  return {
    ok: true,
    created,
    tab,
    sheet: resolved.sheetParam || '(default sheet)',
    tabCreated: resolved.tabCreated,
    fallback: resolved.fallback
  };
}
