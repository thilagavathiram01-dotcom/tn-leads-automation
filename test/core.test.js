import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeName, normalizePhone, normalizeDomain, dedupeKey } from '../src/db.js';
import { renderReport } from '../src/mail.js';
import { sheetTabForDate, buildSheetRows, SHEET_COLUMNS } from '../src/sheets.js';
import { renderDashboard } from '../src/dashboard.js';
import { CATEGORIES } from '../src/search.js';
import { NOMINATIM_TERMS } from '../src/nominatim.js';

test('normalizeName strips legal suffixes and punctuation', () => {
  assert.equal(normalizeName('ABC Textiles Pvt. Ltd.'), 'abc textiles');
});

test('normalizePhone keeps last 10 digits', () => {
  assert.equal(normalizePhone('+91 98765 43210'), '9876543210');
});

test('normalizeDomain strips protocol and www', () => {
  assert.equal(normalizeDomain('https://www.Example.com/path'), 'example.com');
});

test('dedupeKey prefers phone, then domain', () => {
  assert.equal(dedupeKey({ name: 'A', phone: '+91 98765 43210' }), 'phone:9876543210');
  assert.equal(dedupeKey({ name: 'A', website: 'https://www.foo.in' }), 'domain:foo.in');
  assert.equal(dedupeKey({ name: 'A B', city: 'Chennai' }), 'name:a b|city:chennai');
});

test('renderReport includes priority and no-website marker', () => {
  const report = renderReport({
    leads: [{
      id: 1, name: 'Test Co', category: 'clinic', city: 'Chennai', district: 'Chennai',
      address: 'Somewhere', phone: '9876543210', whatsapp: '', email: 'a@b.com',
      website: '', seo_score: 0, ux_score: 0, no_website: 1, needs_work: 1,
      reasons_json: '["No website found"]', priority_score: 130, pitch: 'New website'
    }],
    batch: 'am',
    runAt: '2026-01-01T02:30:00.000Z',
    stats: { reported: 1 }
  });
  assert.match(report.subject, /Morning/);
  assert.match(report.html, /No website/);
  assert.match(report.text, /Test Co/);
});

test('sheet tab uses IST date (AM/PM share one tab, new date = new tab)', () => {
  // 2026-12-08T19:00Z is 2026-12-09 00:30 IST -> next day's tab
  assert.equal(sheetTabForDate('2026-12-08T19:00:00Z'), '2026-12-09');
  // 2026-12-08T02:30Z is 08:00 IST same day
  assert.equal(sheetTabForDate('2026-12-08T02:30:00Z'), '2026-12-08');
});

test('buildSheetRows maps lead fields and marks NO WEBSITE', () => {
  const rows = buildSheetRows([{
    name: 'Test Co', category: 'clinic', city: 'Madurai', district: 'Madurai',
    address: 'Somewhere', phone: '9876543210', whatsapp: '', email: '',
    website: '', seo_score: 0, ux_score: 0, no_website: 1, needs_work: 1,
    reasons_json: '["No website found"]', priority_score: 235, pitch: 'New website',
    source: 'osm', source_url: 'https://example.com'
  }], { batch: 'pm', runAt: '2026-12-08T14:30:00Z' }); // 20:00 IST
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]), SHEET_COLUMNS);
  assert.equal(rows[0].date, '2026-12-08');
  assert.equal(rows[0].batch, 'PM');
  assert.equal(rows[0].company, 'Test Co');
  assert.equal(rows[0].website, 'NO WEBSITE');
  assert.equal(rows[0].reasons, 'No website found');
});

test('dashboard renders trigger UI and stat cards', () => {
  const html = renderDashboard();
  assert.match(html, /TN Leads Automation/);
  assert.match(html, /Trigger report now/);
  assert.match(html, /\/trigger-report/);
});

test('discovery includes schools, colleges, gyms, libraries, non-tech startups', () => {
  const ddg = CATEGORIES.join(' ').toLowerCase();
  const nom = NOMINATIM_TERMS.join(' ').toLowerCase();
  for (const term of ['school', 'college', 'gym', 'library', 'startup']) {
    assert.ok(ddg.includes(term), `DDG categories missing ${term}`);
    assert.ok(nom.includes(term), `Nominatim terms missing ${term}`);
  }
});
