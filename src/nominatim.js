import { cacheGet, cacheSet, DAY } from './cache.js';
import { CITY_AREAS } from './osm.js';

// Nominatim is a free OSM search API (no key). It is rate limited to roughly
// 1 request/second and is a useful fallback when Overpass mirrors are down.
const NOMINATIM = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org/search';

const CATEGORY_TERMS = [
  'school',
  'college',
  'gym',
  'library',
  'startup',
  'textile shop',
  'engineering company',
  'restaurant',
  'dental clinic',
  'hotel',
  'furniture store',
  'jewellery shop',
  'printing press',
  'co-working space'
];

export { CATEGORY_TERMS as NOMINATIM_TERMS };

function clean(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function toLead(item, area) {
  if (!item?.display_name) return null;
  const BUSINESS_CLASSES = /^(shop|amenity|office|tourism|craft|healthcare|leisure|building)$/i;
  if (item.class && !BUSINESS_CLASSES.test(item.class)) return null;
  // jsonv2 with class=1 may return `category` instead of `class`.
  const klass = item.class || item.category;
  if (klass && !BUSINESS_CLASSES.test(klass)) return null;
  const tags = item.extratags || {};
  const name = clean(item.name || item.display_name.split(',')[0]);
  if (!name) return null;
  const website = clean(tags.website || tags.url || tags['contact:website'] || '');
  const phone = clean(tags.phone || tags['contact:phone'] || tags['contact:mobile'] || '');
  const email = clean(tags.email || tags['contact:email'] || '');
  return {
    name,
    category: item.type ? clean(item.type.replace(/_/g, ' ')) : 'Local Business',
    city: area.city,
    district: area.district,
    address: clean(item.display_name),
    phone,
    email,
    website,
    source: 'openstreetmap-nominatim',
    sourceUrl: `https://www.openstreetmap.org/${item.osm_type}/${item.osm_id}`,
    contacts: { phones: phone ? [phone] : [], emails: email ? [email] : [], website }
  };
}

export async function searchNominatim({ areaCount = 2, offset = 0, perTerm = 10 } = {}) {
  const leads = [];
  const picked = [];
  for (let i = 0; i < areaCount; i += 1) picked.push(CITY_AREAS[(offset + i) % CITY_AREAS.length]);

  for (const area of picked) {
    for (const term of CATEGORY_TERMS) {
      const cacheKey = `nominatim-${area.city}-${term.replace(/\s+/g, '-')}`;
      const cached = cacheGet(cacheKey, 7 * DAY);
      if (cached?.length) {
        leads.push(...cached);
        continue;
      }
      try {
        const url = new URL(NOMINATIM);
        url.searchParams.set('q', `${term} ${area.city} Tamil Nadu`);
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('limit', String(perTerm));
        url.searchParams.set('layer', 'poi');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('extratags', '1');
        url.searchParams.set('class', '1');
        url.searchParams.set('countrycodes', 'in');
        const res = await fetch(url, {
          headers: { 'user-agent': 'tn-leads-automation/1.0 (single small instance)', accept: 'application/json' },
          signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const found = (data || []).map((item) => toLead(item, area)).filter(Boolean);
        cacheSet(cacheKey, found);
        leads.push(...found);
      } catch (err) {
        console.warn(`[nominatim] ${area.city}/${term}: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 1100)); // nominatim usage policy
    }
  }
  return leads;
}
