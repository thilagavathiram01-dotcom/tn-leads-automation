// Clean single-page dashboard served at GET / (inline CSS/JS, no dependencies).
export function renderDashboard() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TN Leads Automation</title>
<style>
  :root{--bg:#f6f7f9;--card:#fff;--ink:#17202b;--muted:#68707a;--line:#e5e8ec;--brand:#0f6b4f;--brand2:#0b4f3a;--red:#b42318;--redbg:#fef3f2;--amber:#b54708;--amberbg:#fffaeb;--radius:14px}
  *{box-sizing:border-box}
  body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}
  header{background:linear-gradient(120deg,var(--brand2),var(--brand));color:#fff;padding:28px 20px 22px}
  .wrap{max-width:1080px;margin:0 auto;padding:0 16px}
  header h1{margin:0;font-size:24px;letter-spacing:-.02em}
  header p{margin:4px 0 0;opacity:.85;font-size:13.5px}
  main.wrap{padding-top:18px;padding-bottom:40px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px}
  .card .label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
  .card .value{font-size:26px;font-weight:700;margin-top:2px}
  .card .sub{font-size:12.5px;color:var(--muted)}
  section{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:18px;margin-bottom:16px}
  section h2{margin:0 0 12px;font-size:17px}
  .tblwrap{overflow-x:auto}
  table{border-collapse:collapse;width:100%;font-size:13.5px;min-width:640px}
  th{text-align:left;color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.05em;padding:8px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}
  tr:last-child td{border-bottom:none}
  a{color:var(--brand);text-decoration:none}
  a:hover{text-decoration:underline}
  .badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
  .b-red{background:var(--redbg);color:var(--red)}
  .b-amber{background:var(--amberbg);color:var(--amber)}
  .b-ok{background:#ecfdf3;color:#067647}
  .muted{color:var(--muted)} .small{font-size:12.5px}
  .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
  input[type=password]{flex:1;min-width:220px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:14px}
  button{background:var(--brand);color:#fff;border:none;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer}
  button:hover{background:var(--brand2)}
  button:disabled{opacity:.6;cursor:wait}
  .status{margin-top:10px;font-size:13.5px;white-space:pre-wrap}
  .links a{margin-right:14px;font-size:13.5px}
  .empty{color:var(--muted);padding:14px 0}
  footer{color:var(--muted);font-size:12.5px;text-align:center;padding:0 16px 28px}
</style>
</head>
<body>
<header><div class="wrap">
  <h1>🎯 TN Leads Automation</h1>
  <p>Tamil Nadu company leads · no-website &amp; weak-site priority · reports at 08:00 &amp; 20:00 IST · <span id="clock">…</span></p>
</div></header>
<main class="wrap">
  <div class="cards">
    <div class="card"><div class="label">Total companies</div><div class="value" id="s-total">–</div><div class="sub">in database</div></div>
    <div class="card"><div class="label">Pending</div><div class="value" id="s-pending">–</div><div class="sub">ready for next report</div></div>
    <div class="card"><div class="label">Reported</div><div class="value" id="s-reported">–</div><div class="sub">already emailed (never repeated)</div></div>
    <div class="card"><div class="label">Next auto reports</div><div class="value" style="font-size:18px;line-height:1.35">08:00 &amp; 20:00</div><div class="sub">daily, Asia/Kolkata (IST)</div></div>
  </div>

  <section>
    <h2>🚀 Manual trigger</h2>
    <p class="muted small" style="margin-top:0">Run a report now (discovery → scoring → email + SheetDB). Paste your <code>REPORT_SECRET</code> from <code>.env</code> — it stays in your browser tab only. Endpoint: <code>POST /trigger-report</code></p>
    <div class="row">
      <input type="password" id="secret" placeholder="REPORT_SECRET" autocomplete="current-password">
      <button id="triggerBtn" type="button">Trigger report now</button>
    </div>
    <div class="status" id="triggerStatus" aria-live="polite"></div>
  </section>

  <section>
    <h2>📋 Latest leads</h2>
    <div class="tblwrap"><table>
      <thead><tr><th>Company</th><th>Location</th><th>Contact</th><th>Website</th><th>Status</th><th>Priority</th></tr></thead>
      <tbody id="leadsBody"><tr><td colspan="6" class="empty">Loading…</td></tr></tbody>
    </table></div>
  </section>

  <section>
    <h2>🕘 Recent runs</h2>
    <div class="tblwrap"><table>
      <thead><tr><th>When (IST)</th><th>Trigger</th><th>Found</th><th>New</th><th>Reported</th><th>Status</th></tr></thead>
      <tbody id="runsBody"><tr><td colspan="6" class="empty">Loading…</td></tr></tbody>
    </table></div>
  </section>

  <section>
    <h2>🔗 Quick links</h2>
    <p class="links" style="margin:0">
      <a href="/preview?format=html" target="_blank">Report preview</a>
      <a href="/health" target="_blank">/health</a>
      <a href="/leads?limit=100" target="_blank">/leads (JSON)</a>
      <a href="/runs" target="_blank">/runs (JSON)</a>
    </p>
  </section>
</main>
<footer>TN Leads Automation · Free sources: OpenStreetMap + DuckDuckGo + company sites · LLM auto-pick · Resend · SheetDB</footer>
<script>
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ist = (v) => v ? new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(v)) : '–';

  function tickClock(){
    $('clock').textContent = 'Now: ' + new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(new Date()) + ' IST';
  }
  tickClock(); setInterval(tickClock, 1000);

  async function load(){
    try {
      const h = await (await fetch('/health')).json();
      $('s-total').textContent = h.total; $('s-pending').textContent = h.pending; $('s-reported').textContent = h.reported;
    } catch(e){ $('s-total').textContent = '!'; }

    try {
      const data = await (await fetch('/leads?limit=100')).json();
      const rows = (data.leads || []);
      $('leadsBody').innerHTML = rows.length ? rows.map((l) => {
        const web = l.website ? '<a href="' + esc(l.website) + '" target="_blank" rel="noopener">' + esc(l.website.replace(/^https?:\\/\\//,'')) + '</a>' : '<span class="badge b-red">NO WEBSITE</span>';
        const contact = [l.phone, l.email].filter(Boolean).map(esc).join('<br>') || '<span class="muted">—</span>';
        const status = l.status === 'reported' ? '<span class="badge b-ok">Reported</span>' : '<span class="badge b-amber">Pending</span>';
        return '<tr><td><strong>' + esc(l.name) + '</strong>' + (l.category ? '<br><span class="muted small">' + esc(l.category) + '</span>' : '') + '</td>'
          + '<td>' + esc([l.city, l.district].filter(Boolean).join(', ')) + '</td><td>' + contact + '</td><td>' + web + '</td><td>' + status + '</td><td>' + esc(l.priority_score ?? '–') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">No companies yet — trigger a report to discover leads.</td></tr>';
    } catch(e){ $('leadsBody').innerHTML = '<tr><td colspan="6" class="empty">Could not load leads.</td></tr>'; }

    try {
      const data = await (await fetch('/runs')).json();
      const rows = (data.runs || []);
      $('runsBody').innerHTML = rows.length ? rows.map((r) =>
        '<tr><td>' + esc(ist(r.run_at)) + '</td><td>' + esc(r.trigger) + '</td><td>' + esc(r.found) + '</td><td>' + esc(r.new_leads) + '</td><td>' + esc(r.reported) + '</td><td>' + esc(r.status) + '</td></tr>'
      ).join('') : '<tr><td colspan="6" class="empty">No runs yet.</td></tr>';
    } catch(e){ $('runsBody').innerHTML = '<tr><td colspan="6" class="empty">Could not load runs.</td></tr>'; }
  }
  load();

  $('triggerBtn').addEventListener('click', async () => {
    const secret = $('secret').value.trim();
    const status = $('triggerStatus');
    if (!secret) { status.textContent = 'Enter your REPORT_SECRET first.'; return; }
    const btn = $('triggerBtn');
    btn.disabled = true; status.textContent = 'Triggering… discovery + scoring can take 1–3 minutes.';
    try {
      const res = await fetch('/trigger-report', { method:'POST', headers:{'content-type':'application/json','x-report-key':secret}, body:'{}' });
      const data = await res.json().catch(() => ({}));
      status.textContent = res.status === 202
        ? '✅ Report queued. It runs in the background — watch Recent runs below and check your inbox (and SheetDB) in a few minutes.'
        : '❌ ' + (data.error || ('HTTP ' + res.status));
      if (res.status === 202) setTimeout(load, 15000);
    } catch(e) {
      status.textContent = '❌ Network error: ' + e.message + ' (free service may be waking up — try again in ~30s)';
    } finally { btn.disabled = false; }
  });
</script>
</body>
</html>`;
}
