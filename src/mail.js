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
    const priorityBadge = l.no_website
      ? '<span style="display:inline-block;padding:2px 9px;border-radius:999px;background:#fef3f2;color:#b42318;font-weight:700;font-size:12px">NO WEBSITE · Top priority</span>'
      : l.needs_work
        ? '<span style="display:inline-block;padding:2px 9px;border-radius:999px;background:#fffaeb;color:#b54708;font-weight:700;font-size:12px">Needs work</span>'
        : '<span style="display:inline-block;padding:2px 9px;border-radius:999px;background:#ecfdf3;color:#067647;font-size:12px">Review</span>';
    const rowBg = i % 2 ? 'background:#f9fafb;' : '';
    const cell = 'padding:10px 12px;vertical-align:top;border-bottom:1px solid #eaecf0;';
    return `<tr style="${rowBg}">
      <td style="${cell}color:#68707a">${i + 1}</td>
      <td style="${cell}"><strong>${esc(l.name)}</strong><br><span style="color:#68707a;font-size:12px">${esc(l.category || '')}</span></td>
      <td style="${cell}">${esc([l.city, l.district, 'Tamil Nadu'].filter(Boolean).join(', '))}<br><span style="color:#68707a;font-size:12px">${esc(l.address || '')}</span></td>
      <td style="${cell}">${contacts || '<span style="color:#98a2b3">Not found</span>'}</td>
      <td style="${cell}">${web}<br><span style="color:#68707a;font-size:12px">SEO: ${esc(String(l.seo_score ?? ''))} · UX: ${esc(String(l.ux_score ?? ''))}</span></td>
      <td style="${cell}">${priorityBadge}${reasons ? '<br><span style="color:#68707a;font-size:12px">' + reasons + '</span>' : ''}</td>
      <td style="${cell}">${esc(l.pitch || '')}</td>
    </tr>`;
  }).join('');

  const noWebsiteCount = leads.filter((l) => l.no_website).length;
  const html = `
  <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#17202b;max-width:980px;margin:0 auto;background:#f6f7f9;padding:16px">
    <div style="background:#0b4f3a;border-radius:16px;padding:22px 24px;color:#ffffff">
      <div style="font-size:21px;font-weight:700">🎯 Tamil Nadu Leads Report (${esc(title)})</div>
      <div style="opacity:.85;font-size:13px;margin-top:4px">Generated ${esc(istTime(runAt))} (Asia/Kolkata / IST) · No-website &amp; weak-site priority · Never repeats a company</div>
    </div>
    <div style="margin:14px 0;display:flex;gap:10px;flex-wrap:wrap">
      <span style="background:#ffffff;border:1px solid #eaecf0;border-radius:999px;padding:6px 14px;font-size:13px">New leads: <strong>${leads.length}</strong></span>
      <span style="background:#ffffff;border:1px solid #eaecf0;border-radius:999px;padding:6px 14px;font-size:13px">No website: <strong>${noWebsiteCount}</strong></span>
      <span style="background:#ffffff;border:1px solid #eaecf0;border-radius:999px;padding:6px 14px;font-size:13px">Reported all-time: <strong>${stats.reported ?? ''}</strong></span>
    </div>
    <div style="background:#ffffff;border:1px solid #eaecf0;border-radius:16px;overflow:hidden">
    ${leads.length === 0 ? '<p style="padding:18px 20px;margin:0">No new unique leads found in this run. Dedupe prevented repeats.</p>' : ''}
    <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px">
      <thead>
        <tr style="background:#f2f4f7;text-align:left">
          <th style="padding:10px 12px;font-size:12px;color:#68707a">#</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Company</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Location</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Contact</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Website / Signals</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Priority</th><th style="padding:10px 12px;font-size:12px;color:#68707a">Suggested pitch</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="7" style="padding:16px 20px">No leads</td></tr>'}</tbody>
    </table>
    </div>
    <p style="font-size:12px;color:#98a2b3;margin:12px 4px 0">Only business-public details. Companies already reported are stored in the database and excluded automatically. Same leads are also appended date-wise in SheetDB.</p>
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
