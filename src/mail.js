const istTime = (value = new Date()) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'medium'
}).format(new Date(value));

const istDate = (value = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(new Date(value));

function esc(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseRecipients(value = '') {
  return String(value)
    .split(/[,;\n]+/)
    .map((v) => v.trim())
    .filter((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v));
}

export function renderReport({ leads = [], batch = 'manual', runAt = new Date().toISOString(), stats = {} }) {
  const title = batch === 'am' ? 'Morning' : batch === 'pm' ? 'Evening' : 'Manual';
  const subject = `TN Leads Report (${title}) - ${istDate(runAt)} - ${leads.length} companies`;
  const rows = leads.map((l, i) => {
    const contacts = [
      l.phone ? `Phone: ${esc(l.phone)}` : '',
      l.whatsapp ? `WhatsApp: ${esc(l.whatsapp)}` : '',
      l.email ? `Email: ${esc(l.email)}` : ''
    ].filter(Boolean).join('<br>');
    const reasons = JSON.parse(l.reasons_json || '[]').map(esc).join('; ');
    const web = l.website ? `<a href="${esc(l.website)}">${esc(l.website)}</a>` : '<strong>No website</strong>';
    return `<tr>
      <td>${i + 1}</td>
      <td><strong>${esc(l.name)}</strong><br><small>${esc(l.category || '')}</small></td>
      <td>${esc([l.city, l.district, 'Tamil Nadu'].filter(Boolean).join(', '))}<br><small>${esc(l.address || '')}</small></td>
      <td>${contacts || '<small>Not found</small>'}</td>
      <td>${web}<br><small>SEO: ${esc(String(l.seo_score ?? ''))} | UX: ${esc(String(l.ux_score ?? ''))}</small></td>
      <td>${l.no_website ? 'No website (top priority)' : (l.needs_work ? 'Needs work' : 'Review')}<br><small>${reasons || '-'}</small></td>
      <td>${esc(l.pitch || '')}</td>
    </tr>`;
  }).join('');

  const html = `
  <div style="font-family:Arial,sans-serif;color:#1a1a1a">
    <h2>Tamil Nadu Leads Report (${esc(title)})</h2>
    <p>Generated: ${esc(istTime(runAt))} (Asia/Kolkata / IST)</p>
    <p>New unique leads in this report: <strong>${leads.length}</strong> | Total reported all-time: <strong>${stats.reported ?? ''}</strong></p>
    ${leads.length === 0 ? '<p>No new unique leads found in this run. Dedupe prevented repeats.</p>' : ''}
    <table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px">
      <thead style="background:#f4f4f4">
        <tr><th>#</th><th>Company</th><th>Location</th><th>Contact</th><th>Website/Signals</th><th>Priority</th><th>Suggested pitch</th></tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="7">No leads</td></tr>'}</tbody>
    </table>
    <p style="font-size:12px;color:#666">Only business-public details. Companies already reported are stored in SQLite and excluded automatically.</p>
  </div>`;

  const text = [
    `Tamil Nadu Leads Report (${title})`,
    `Generated: ${istTime(runAt)} (Asia/Kolkata / IST)`,
    `New unique leads: ${leads.length}`,
    '',
    ...leads.map((l, i) => [
      `${i + 1}. ${l.name}`,
      `   Category: ${l.category || '-'}`,
      `   Location: ${[l.city, l.district, 'Tamil Nadu'].filter(Boolean).join(', ')}`,
      `   Address: ${l.address || '-'}`,
      `   Phone: ${l.phone || '-'} | WhatsApp: ${l.whatsapp || '-'} | Email: ${l.email || '-'}`,
      `   Website: ${l.website || 'NO WEBSITE'}`,
      `   SEO: ${l.seo_score ?? '-'} | UX: ${l.ux_score ?? '-'} | Priority score: ${l.priority_score}`,
      `   Reasons: ${(JSON.parse(l.reasons_json || '[]').join('; ') || '-')}`,
      `   Pitch: ${l.pitch || '-'}`,
      ''
    ].join('\n'))
  ].join('\n');

  return { subject, html, text };
}

function isDomainError(status, body) {
  return status === 403 && /not verified|only send testing emails/i.test(body);
}

async function sendOne({ apiKey, to, from, subject, html, text }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to: [to], subject, html, text })
  });
  const body = await res.text();
  if (res.ok) return { ok: true, id: JSON.parse(body).id };
  return { ok: false, status: res.status, error: body.slice(0, 300) };
}

// Sends individually so one rejected recipient does not block the others.
// Falls back to Resend's testing sender when the branded domain is unverified.
export async function sendResendEmail({ to, from, subject, html, text }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');

  const recipients = Array.isArray(to) ? to : parseRecipients(to);
  if (!recipients.length) throw new Error('No valid REPORT_TO recipients');

  const delivered = [];
  const failed = [];
  const fallbackFrom = process.env.RESEND_FALLBACK_FROM || 'onboarding@resend.dev';

  for (const recipient of recipients) {
    let result = await sendOne({ apiKey, to: recipient, from, subject, html, text });
    if (!result.ok && isDomainError(result.status, result.error) && from !== fallbackFrom) {
      const retry = await sendOne({ apiKey, to: recipient, from: fallbackFrom, subject, html, text });
      if (retry.ok) {
        delivered.push({ to: recipient, id: retry.id, from: fallbackFrom, note: 'used testing sender' });
        continue;
      }
      result = retry;
    }
    if (result.ok) delivered.push({ to: recipient, id: result.id, from });
    else failed.push({ to: recipient, status: result.status, error: result.error });
  }

  return { delivered, failed, id: delivered[0]?.id || null };
}
