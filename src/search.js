import * as cheerio from 'cheerio';
import { cacheGet, cacheSet, DAY } from './cache.js';
import { extractPhones, extractEmails } from './extract.js';

const TN_LOCATIONS = [
  { city: 'Chennai', district: 'Chennai' },
  { city: 'Coimbatore', district: 'Coimbatore' },
  { city: 'Madurai', district: 'Madurai' },
  { city: 'Tiruppur', district: 'Tiruppur' },
  { city: 'Salem', district: 'Salem' },
  { city: 'Erode', district: 'Erode' },
  { city: 'Vellore', district: 'Vellore' },
  { city: 'Tiruchirappalli', district: 'Tiruchirappalli' },
  { city: 'Thanjavur', district: 'Thanjavur' },
  { city: 'Kanchipuram', district: 'Kanchipuram' },
  { city: 'Hosur', district: 'Krishnagiri' },
  { city: 'Karur', district: 'Karur' }
];

// Company-seeking queries. Directory pages are filtered out so results are
// usually real business websites (which may be weak, old, or non-SEO).
const CATEGORIES = [
  'school',
  'college',
  'gym',
  'library',
  'startup',
  'co-working space',
  'textile manufacturer',
  'engineering company',
  'interior designer',
  'architecture firm',
  'dental clinic',
  'restaurant',
  'boutique hotel',
  'auto service centre',
  'furniture showroom',
  'packaging company',
  'logistics company',
  'training institute',
  'real estate builder',
  'jewellery store',
  'web design agency',
  'printing press',
  'food processing company',
  'pharmaceutical company',
  'food startup',
  'incubation centre'
];

const WEBSITE_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'<>]*)?/gi;

const IGNORED_HOSTS = /(duckduckgo|google|bing|facebook|instagram|linkedin|youtube|twitter|justdial|indiamart|sulekha|magicpin|tripadvisor|practo|medindia|scribd|swiq|amazon|flipkart|wikipedia|yelp|zomato|swiggy|olx|quikr|aeroleads|ensun|ambitionbox|builtin|glassdoor|naukri|indeed|thecompanycheck|zaubacorp|tofler|tradeindia|exportersindia|fibre2fashion|textileinfomedia|textilesgarments|goodfirms|clutch|designrush|sortlist|trustpilot|crunchbase|apollo\.io|leadiq|signalhire|rocketreach|hunter\.io|cleartax|mca\.gov|revenuebase|leadsfactory|b2b|salesforge|uplead|zoominfo|6sense|magicbricks|99acres|housing\.com|nobroker|commonfloor|makemytrip|booking\.com|agoda|trivago|expedia|shiksha|collegedunia|careers360|getmyuni|schools\.org|icbse|schoolspedia|ezyschooling|topschools|targetstudy|myschoolscout|schoolscout)/i;

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:122.0) Gecko/20100101 Firefox/122.0'
];

function cleanText(value = '') {
  return value.replace(/\s+/g, ' ').trim();
}

function titleCase(value = '') {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

function isIgnoredUrl(url = '') {
  return IGNORED_HOSTS.test(url);
}

function looksLikeListicle(title = '') {
  return /\b(top\s*\d+|\d+\s*(best|top)|\d+\+)\b|companies in|list of|directory|near me|price list|reviews|for sale|buy online|india business directory|\b(best|top)\s+[a-z ]{2,30}\sin\b|schools in|colleges in/i.test(title);
}

function parseSearchEntry({ title, url, snippet, location }) {
  if (url && isIgnoredUrl(url)) return null;
  if (looksLikeListicle(title)) return null;
  const text = cleanText(`${title || ''} ${snippet || ''}`);
  const name = cleanText(title || '')
    .replace(/\s*[|\-–—]\s*(DuckDuckGo|Justdial|IndiaMART|Sulekha|Facebook|Instagram|YouTube|LinkedIn|Practo).*$/i, '')
    .replace(/\s*:\s*(Home|Official Website|Contact|About).*$/i, '')
    .slice(0, 140);
  if (!name) return null;

  const phones = extractPhones(text);
  const emails = extractEmails(text);
  const websites = (text.match(WEBSITE_RE) || [])
    .map((v) => v.replace(/^https?:\/\//i, '').replace(/^www\./i, ''))
    .filter((v) => /\.[a-z]{2,}/i.test(v) && !v.includes('@') && !isIgnoredUrl(v));

  let website = '';
  try {
    if (url && !isIgnoredUrl(url)) website = new URL(url).hostname.replace(/^www\./, '');
  } catch { /* ignore */ }
  if (!website && websites.length) website = websites[0];

  return {
    name: titleCase(name),
    category: '',
    city: location.city,
    district: location.district,
    address: snippet || '',
    phone: phones[0] || '',
    whatsapp: '',
    email: emails[0] || '',
    website: website ? `https://${website}` : '',
    source: 'duckduckgo-html',
    sourceUrl: url,
    contacts: { phones, emails }
  };
}

async function fetchDdg(query, attempt = 0) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=in-en`, {
    signal: AbortSignal.timeout(12000),
    redirect: 'follow',
    headers: {
      'user-agent': USER_AGENTS[attempt % USER_AGENTS.length],
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-IN,en;q=0.9',
      'referer': 'https://duckduckgo.com/',
      'cache-control': 'no-cache'
    }
  });
  return { status: res.status, html: await res.text() };
}

export async function searchDuckDuckGo(query, location, maxResults = 8, retries = 2) {
  let html = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchDdg(query, attempt);
      if (res.html.includes('result__a') && res.html.includes('result__snippet')) {
        html = res.html;
        break;
      }
    } catch { /* network hiccup - retry */ }
    await new Promise((r) => setTimeout(r, 1500 + attempt * 2000));
  }
  if (!html) return [];

  const $ = cheerio.load(html);
  const results = [];
  $('.result').each((_, el) => {
    if (results.length >= maxResults) return;
    const link = $(el).find('.result__a').first();
    const title = cleanText(link.text());
    let href = link.attr('href') || '';
    if (href.startsWith('//duckduckgo.com/l/?uddg=')) {
      try { href = decodeURIComponent(new URL(`https:${href}`).searchParams.get('uddg') || href); } catch { /* ignore */ }
    }
    const snippet = cleanText($(el).find('.result__snippet').first().text());
    const lead = parseSearchEntry({ title, url: href, snippet, location });
    if (lead) results.push(lead);
  });
  return results;
}

export async function searchBrave(query, location, maxResults = 8) {
  const apiKey = process.env.BRAVE_API_KEY;
  if (!apiKey) return [];
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(maxResults));
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'x-subscription-token': apiKey },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Brave ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return (data.web?.results || []).slice(0, maxResults).map((r) => parseSearchEntry({
    title: r.title,
    url: r.url,
    snippet: r.description,
    location
  })).filter(Boolean);
}

export async function discoverWeb({ perQuery = 6, queryCount = 6, offset = 0 } = {}) {
  const provider = (process.env.SEARCH_PROVIDER || 'ddg').toLowerCase();
  const hasBrave = provider === 'brave' && process.env.BRAVE_API_KEY;
  const search = hasBrave ? searchBrave : searchDuckDuckGo;

  const all = [];
  const failures = [];
  const total = TN_LOCATIONS.length * CATEGORIES.length;

  for (let i = 0; i < queryCount; i += 1) {
    // Stride by 7 (coprime with the category count) so consecutive queries
    // cover varied cities+categories (incl. schools/colleges/gyms/libraries/
    // startups) instead of cycling through one city/category pair.
    const idx = (offset + i * 7) % total;
    const loc = TN_LOCATIONS[Math.floor(idx / CATEGORIES.length)];
    const category = CATEGORIES[idx % CATEGORIES.length];
    const query = `${category} in ${loc.city} Tamil Nadu`;
    const cacheKey = `ddg-${provider}-${idx}`;
    try {
      let found = cacheGet(cacheKey, DAY);
      if (!found) {
        found = await search(query, loc, perQuery);
        if (found.length) cacheSet(cacheKey, found);
      }
      all.push(...found.map((lead) => ({ ...lead, category })));
      await new Promise((r) => setTimeout(r, 400));
    } catch (err) {
      failures.push(`${query}: ${err.message}`);
    }
  }

  return { leads: all, failures, provider: hasBrave ? 'brave' : 'ddg' };
}

function dedupeLeads(leads) {
  const seen = new Set();
  return leads.filter((lead) => {
    if (lead.website && isIgnoredUrl(lead.website)) return false;
    const key = `${lead.name.toLowerCase()}|${lead.phone}|${lead.website}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function discover({ perQuery = 6, queryCount = 4, offset = 0, osmAreas = 2, osmPerArea = 60 } = {}) {
  const { searchOverpass, cachedOsmLeads } = await import('./osm.js');
  const { searchNominatim } = await import('./nominatim.js');
  const useOverpass = process.env.USE_OVERPASS !== 'false';
  const [web, osm] = await Promise.allSettled([
    discoverWeb({ perQuery, queryCount, offset }),
    useOverpass
      ? searchOverpass({ areaCount: osmAreas, perArea: osmPerArea, offset: Math.floor(offset / 2) })
      : Promise.resolve([])
  ]);

  const webLeads = web.status === 'fulfilled' ? web.value.leads : [];
  let osmLeads = osm.status === 'fulfilled' ? osm.value : [];

  if (!osmLeads.length) {
    try {
      // Nominatim is the reliable free fallback; it also returns phone/website tags.
      osmLeads = await searchNominatim({ areaCount: osmAreas, offset: Math.floor(offset / 2) });
    } catch (err) {
      console.warn(`[nominatim] fallback failed: ${err.message}`);
    }
  }
  if (!osmLeads.length) osmLeads = cachedOsmLeads();

  const failures = [];
  if (web.status === 'rejected') failures.push(`web search: ${web.reason?.message || web.reason}`);
  if (web.status === 'fulfilled') failures.push(...web.value.failures);
  if (osm.status === 'rejected') failures.push(`osm: ${osm.reason?.message || osm.reason}`);

  const merged = [];
  // Nominatim/OSM leads first: they are real businesses and often have no website.
  const primary = osmLeads.length ? osmLeads : [];
  const secondary = webLeads;
  const maxLen = Math.max(primary.length, secondary.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (primary[i]) merged.push(primary[i]);
    if (secondary[i]) merged.push(secondary[i]);
  }

  return {
    leads: dedupeLeads(merged),
    failures,
    provider: (process.env.SEARCH_PROVIDER || 'ddg').toLowerCase(),
    webCount: webLeads.length,
    osmCount: osmLeads.length
  };
}

export { CATEGORIES, TN_LOCATIONS };
