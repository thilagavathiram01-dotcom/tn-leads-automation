import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeName, normalizePhone, normalizeDomain, dedupeKey } from '../src/db.js';
import { renderReport } from '../src/mail.js';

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
