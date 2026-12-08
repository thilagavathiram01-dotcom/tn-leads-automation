# TN Leads Automation

Single small Node.js service that:
- discovers Tamil Nadu business leads from **free, no-key sources**
- finds businesses with **no website** or weak SEO / structure / UX / content
- inspects each website with lightweight `fetch` (no Chrome/Puppeteer)
- scores leads with an OpenCode/OpenAI-compatible model (heuristic fallback)
- stores everything in SQLite so **a company is never reported twice**
- emails **10 new leads per report** through Resend
- runs **automatically at 08:00 and 20:00 IST**
- exposes an on-demand trigger endpoint

Runs with no native modules (Node built-in `node:sqlite`), comfortably on a 128–256 MB instance.

## IST is guaranteed

- Cron schedules use the explicit `timezone: 'Asia/Kolkata'`.
- Report timestamps are formatted with `Asia/Kolkata`.
- `.env` ships with `TZ=Asia/Kolkata`.

Automatic reports therefore fire at **8:00 AM and 8:00 PM Indian time** even on a foreign server.

## Setup

```bash
npm install
copy .env.example .env   # then edit
npm start
```

Then verify:

```bash
curl http://localhost:3000/health
```

### Fast start on slow/network drives

The project currently lives on `Z:` (network share), where `npm start` takes ~40 s to load modules. Build the single-file bundle once:

```bash
npm run build
npm run start:fast     # node dist/server.cjs, starts in ~1 s
```

Rebuild after code changes. On a normal local disk, `npm start` is fine.

## Environment (`.env`)

```ini
PORT=3000
TZ=Asia/Kolkata
REPORT_SECRET=change-this-secret

RESEND_API_KEY=re_...
REPORT_TO=you@example.com
REPORT_FROM=Leads Automation <leads@yourdomain.com>

SEARCH_PROVIDER=ddg          # ddg | brave
BRAVE_API_KEY=
USE_OVERPASS=false
PER_QUERY=6
WEB_QUERIES=4
OSM_AREAS=2

LLM_API_BASE_URL=https://opencode.ai/zen/v1
LLM_API_KEY=
LLM_MODEL=auto
GROQ_MODEL=auto
GEMINI_MODEL=auto
OPENROUTER_MODEL=auto

ENRICH_CONTACTS=true
ENRICH_LOOKUPS=8

DB_PATH=./data/leads.db
CACHE_DIR=./data/cache
DAILY_LEAD_COUNT=10
MAX_NEW_PER_RUN=30
CONCURRENCY=4

CRON_AM=0 8 * * *
CRON_PM=0 20 * * *
CRON_ENABLED=true
```

If `RESEND_*` is empty the run still works: it generates the report, returns a warning, and **does not** mark leads as reported, so they email on the first configured run. If `LLM_API_KEY` is empty, deterministic heuristics score the leads.

### LLM auto-pick (no hardcoded models)

OpenCode's API has no server-side `auto` model, so with `*_MODEL=auto` the app auto-picks like OpenCode's `/models` picker: it fetches the provider's live `GET /models` list hourly, ranks **free chat models first** (then structured-output support, fast/small tiers, context size), tries the top picks, and sticks to the first model that answers. Failed models cool down (429 → 15 min, 402/403 → 60 min) and quota resets are picked up automatically; if every model is unavailable it falls back to heuristics. Set a `*_MODEL` to a specific ID only to pin/override one — it is then tried first. The chosen model is logged as `[llm] auto-picked opencode:<model>`.

## Priority rules

1. **No website** (highest) — from OSM/Nominatim and from directory pages
2. Free-hosted-only site (`business.site`, `sites.google.com`, `wixsite`, `blogspot`, WordPress.com)
3. Unreachable / under-construction / parked
4. Missing HTTPS, title, meta description, H1
5. Thin content, no contact page, no CTA, no mobile viewport
6. Outdated copyright/template content
7. Decent site (lowest; usually not selected)

Score: `no_website*100 + unreachable*50 + needs_work*30 + (10-SEO)*3 + (10-UX)*2 + contact_bonus`.

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | status + counts |
| POST | `/trigger-report` | start a report run in background (202) |
| POST | `/trigger-report?sync=true` | run and wait (for testing) |
| GET | `/preview` | JSON preview of the next report |
| GET | `/preview?format=html` | HTML preview of the next report |
| GET | `/preview?run=true` | run discovery first, then preview |
| GET | `/leads?limit=50` | stored leads |
| GET | `/runs` | last 30 runs |
| POST | `/ingest` | push companies from any other free source |
| POST | `/sync-sheet` | backfill already-reported leads for an IST date (`{"date":"YYYY-MM-DD"}`) into SheetDB, skipping companies already in the sheet |
| POST | `/admin/reset` | **destructive:** clears all companies + run history (fresh start). Secret-protected |
| GET | `/` | clean dashboard UI: stats, leads, runs, and a Manual Trigger button (paste `REPORT_SECRET`) |

Trigger:

```bash
curl -X POST http://localhost:3000/trigger-report -H "x-report-key: change-this-secret"
```

Ingest:

```bash
curl -X POST http://localhost:3000/ingest \
  -H "x-report-key: change-this-secret" \
  -H "content-type: application/json" \
  -d '[{"name":"ABC Textiles","city":"Coimbatore","category":"Textile manufacturer","phone":"9876543210","website":""}]'
```

## Free sources used

| Source | Key | What it gives |
| --- | --- | --- |
| OpenStreetMap Nominatim | none | real businesses, addresses, some phone/website tags, many with **no website** — incl. schools, colleges, gyms, libraries & startups |
| OpenStreetMap Overpass | none | richer OSM tags when a mirror is healthy (optional) |
| DuckDuckGo HTML | none | company websites to inspect for SEO/UX issues |
| Company websites | none | phone/email/contact page + SEO/UX signals |
| Brave Search API | optional | more reliable web results if you add a key |

Responses are cached in `data/cache/` (daily for web, 14 days for OSM) so runs are cheap and polite. Directory/lead-gen/listicle domains are filtered out.

## Dedupe guarantee

`dedupe_key` (phone → domain → name+city) is `UNIQUE` in SQLite. Leads are marked `reported` **only after Resend accepts the email**. Every report selects only `status='new'`, so the same company is never emailed again, including across AM/PM and manual runs.

## SheetDB sync (date-wise spreadsheet)

Set `SHEETDB_URL=https://sheetdb.io/api/v1/<your-api-id>` and every emailed report is also appended to your spreadsheet:

- **One tab per IST date** (`YYYY-MM-DD`): the 08:00 and 20:00 runs on the same date **append rows to the same tab**; the next date opens a new tab — created automatically via `POST /sheet` with the lead columns as headers.
- **Free-plan fallback:** tab creation (`POST /sheet`) is a paid SheetDB feature (free returns `402`). Until you upgrade (or pre-create the date tab manually in Google Sheets), rows go to the default sheet instead — every row carries its `date`/`batch` (AM/PM), so data stays grouped date-wise in the single sheet. Once tabs are allowed, the same code switches to per-date tabs with no config change.
- **Columns:** `date, batch, time_ist, company, category, city, district, address, phone, whatsapp, email, website, no_website, seo_score, ux_score, needs_work, priority_score, reasons, pitch, source, source_url`
- Sync runs after the email is delivered; failures appear as a warning on the run (`/runs`, trigger response `sheetSync`) and never block or duplicate the email. Check a date tab with `GET <SHEETDB_URL>?sheet=YYYY-MM-DD`.
- If the sheet is completely empty (no header row), the first sync uses SheetDB's `/import/json` endpoint to write the header row plus rows automatically.
- Backfill a date whose sheet sync failed with `POST /sync-sheet {"date":"YYYY-MM-DD"}` (companies already in the sheet are skipped).

## Deployment on Render (live)

- **URL:** https://tn-leads-automation.onrender.com (`/health` is the health check)
- **Dashboard:** https://dashboard.render.com/web/srv-dcbu3jeq1p3s73bsi7n0
- **Repo:** https://github.com/thilagavathiram01-dotcom/tn-leads-automation (`main`, auto-deploys on push)
- **Plan/region:** free, Singapore (`api.render.com/v1/services/srv-dcbu3jeq1p3s73bsi7n0`)
- **Build/start:** `npm install --omit=dev --no-audit --no-fund` → `node src/server.js` (Node 22 via `.node-version` / `NODE_VERSION`)
- **Config:** all settings (incl. secrets) are Render env vars set via the API — never commit `.env` values. `render.yaml` is the equivalent Blueprint (`sync: false` = set in dashboard).
- **Redeploy:** `git push origin main` (auto-deploy), or `POST /v1/services/<id>/deploys` with the Render API key.

### Free-plan caveats (important)

1. **Spin-down:** free web services sleep after ~15 min without requests, so the internal 08:00/20:00 IST cron only fires while awake. To keep it truly 24/7 on free, point a free external pinger (e.g. UptimeRobot, every 5 min) at `https://tn-leads-automation.onrender.com/health`. Note free instances get 750 hours/month.
2. **Ephemeral disk:** SQLite (`data/leads.db`) lives on the instance filesystem and can reset on redeploy/restart, which resets dedupe history. For permanent dedupe, move to a paid plan with a persistent disk (set `DB_PATH` under the mount) or an external Postgres.

## Deployment (self-hosted, keep the process alive — required for cron)

**Docker**

```bash
docker build -t tn-leads .
docker run -d --name tn-leads --restart unless-stopped \
  --env-file .env -p 3000:3000 -v tn_leads_data:/app/data tn-leads
```

**systemd (Linux VPS)** — edit paths, then:

```bash
sudo cp deploy/tn-leads.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tn-leads
```

**PM2**

```bash
npm i -g pm2
pm2 start src/server.js --name tn-leads
pm2 save && pm2 startup
```

**Windows** — double-click `start.bat` (auto-restarts on crash), or register it in Task Scheduler / NSSM.

## Data files

- `data/leads.db` — companies, dedupe keys, run history
- `data/cache/` — search/OSM cache (safe to delete)

Back up `data/leads.db` if you want to keep the “never repeat” history.
