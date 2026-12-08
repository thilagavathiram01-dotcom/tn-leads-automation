// Free discovery source: OpenStreetMap Overpass API.
// Returns businesses with public contact tags; missing "website" is a strong
// "no website" signal, which matches the highest-priority lead profile.

import { cacheGet, cacheSet, DAY } from './cache.js';

const OVERPASS_URLS = [
  process.env.OVERPASS_URL,
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
].filter(Boolean);

const CITY_AREAS = [
  { city: 'Chennai', district: 'Chennai', area: 'Chennai', bbox: [12.90, 80.10, 13.24, 80.33] },
  { city: 'Coimbatore', district: 'Coimbatore', area: 'Coimbatore', bbox: [10.90, 76.85, 11.12, 77.10] },
  { city: 'Madurai', district: 'Madurai', area: 'Madurai', bbox: [9.85, 78.05, 9.99, 78.20] },
  { city: 'Tiruppur', district: 'Tiruppur', area: 'Tiruppur', bbox: [11.05, 77.30, 11.15, 77.42] },
  { city: 'Salem', district: 'Salem', area: 'Salem', bbox: [11.58, 78.08, 11.72, 78.20] },
  { city: 'Erode', district: 'Erode', area: 'Erode', bbox: [11.28, 77.68, 11.38, 77.78] },
  { city: 'Vellore', district: 'Vellore', area: 'Vellore', bbox: [12.87, 79.08, 12.96, 79.18] },
  { city: 'Tiruchirappalli', district: 'Tiruchirappalli', area: 'Tiruchirappalli', bbox: [10.75, 78.63, 10.87, 78.75] },
  { city: 'Thanjavur', district: 'Thanjavur', area: 'Thanjavur', bbox: [10.73, 79.08, 10.83, 79.18] },
  { city: 'Hosur', district: 'Krishnagiri', area: 'Hosur', bbox: [12.70, 77.78, 12.78, 77.88] }
];

const CATEGORY_MAP = [
  [/library/i, 'Library'],
  [/startup|incubat/i, 'Startup'],
  [/clinic|hospital|doctor|dentist|pharmacy/i, 'Healthcare'],
  [/restaurant|cafe|food|bakery|hotel|lodging/i, 'Hospitality'],
  [/textile|tailor|clothes|fabric|garment/i, 'Textiles'],
  [/car|automobile|tyre|workshop|motorcycle/i, 'Automotive'],
  [/school|college|university|institute|training|tuition/i, 'Education'],
  [/fitness_centre|gym|fitness/i, 'Fitness'],
  [/real_estate|estate_agent|builder|construction/i, 'Real Estate'],
  [/jewel|gold|silver/i, 'Jewellery'],
  [/furniture|interior|hardware|electronics/i, 'Retail'],
  [/logistics|transport|courier|warehouse/i, 'Logistics'],
  [/office|company|industrial|factory|manufactur/i, 'Business Services'],
  [/beauty|salon|spa/i, 'Lifestyle']
];

function categoryOf(tags = {}) {
  const blob = [tags.shop, tags.amenity, tags.office, tags.craft, tags.tourism, tags.healthcare, tags.landuse, tags.leisure].filter(Boolean).join(' ');
  for (const [re, label] of CATEGORY_MAP) if (re.test(blob)) return label;
  return tags.shop || tags.amenity || tags.office || tags.craft || 'Local Business';
}

function clean(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function buildAddress(tags = {}) {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'],
    tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
    tags['addr:postcode']
  ].filter(Boolean);
  return clean(parts.join(', '));
}

function toLead(element, area) {
  const tags = element.tags || {};
  const name = clean(tags.name || tags['name:en'] || tags.brand || '');
  if (!name) return null;

  const website = clean(tags.website || tags['contact:website'] || tags.url || '');
  const phone = clean(tags.phone || tags['contact:phone'] || tags['contact:mobile'] || tags.mobile || '');
  const email = clean(tags.email || tags['contact:email'] || '');
  const whatsapp = clean(tags['contact:whatsapp'] || '');
  const social = [tags['contact:facebook'], tags['contact:instagram'], tags.facebook].filter(Boolean);

  return {
    name,
    category: categoryOf(tags),
    city: area.city,
    district: area.district,
    address: buildAddress(tags) || clean(tags['addr:full'] || ''),
    phone,
    whatsapp,
    email,
    website,
    source: 'openstreetmap-overpass',
    sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    contacts: {
      phones: phone ? [phone] : [],
      emails: email ? [email] : [],
      website,
      social,
      openingHours: clean(tags.opening_hours || ''),
      osmType: element.type,
      osmId: element.id
    }
  };
}

function queryFor(area, limit) {
  const bbox = area.bbox.join(',');
  return `[out:json][timeout:25];
(
  nwr(${bbox})["name"]["shop"];
  nwr(${bbox})["name"]["amenity"~"^(restaurant|cafe|clinic|pharmacy|bank|fuel|hospital|dentist|driving_school|car_repair|marketplace|school|college|university|library|training)$"];
  nwr(${bbox})["name"]["leisure"="fitness_centre"];
  nwr(${bbox})["name"]["office"];
  nwr(${bbox})["name"]["craft"];
  nwr(${bbox})["name"]["tourism"~"^(hotel|guest_house)$"];
);
out tags center ${limit};`;
}

export async function searchOverpass({ perArea = 120, areaCount = 3, offset = 0 } = {}) {
  const leads = [];
  const picked = [];
  for (let i = 0; i < areaCount; i += 1) picked.push(CITY_AREAS[(offset + i) % CITY_AREAS.length]);

  for (const area of picked) {
    const cacheKey = `osm-${area.city}-${perArea}`;
    const cached = cacheGet(cacheKey, 14 * DAY);
    if (cached?.length) {
      leads.push(...cached);
      continue;
    }

    const query = queryFor(area, perArea);
    let areaLeads = [];
    let ok = false;
    for (const endpoint of OVERPASS_URLS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'user-agent': 'tn-leads-automation/1.0 (contact: local)'
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(20000)
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!text.trim().startsWith('{')) throw new Error('Non-JSON Overpass response');
        const data = JSON.parse(text);
        areaLeads = (data.elements || []).map((el) => toLead(el, area)).filter(Boolean);
        ok = true;
        break;
      } catch (err) {
        console.warn(`[overpass] ${area.city} via ${new URL(endpoint).host}: ${err.message}`);
      }
    }
    if (ok) {
      cacheSet(cacheKey, areaLeads);
      leads.push(...areaLeads);
    } else {
      console.warn(`[overpass] ${area.city}: all mirrors failed, trying stale cache`);
      const stale = cacheGet(cacheKey, 365 * DAY);
      if (stale?.length) leads.push(...stale);
    }

    await new Promise((r) => setTimeout(r, 1500)); // respect public API usage
  }

  return leads;
}

// Lets the pipeline keep working when every Overpass mirror is down.
export function cachedOsmLeads() {
  const all = [];
  for (const area of CITY_AREAS) {
    for (const perArea of [60, 80, 120, 150]) {
      const cached = cacheGet(`osm-${area.city}-${perArea}`, 365 * DAY);
      if (cached?.length) all.push(...cached);
    }
  }
  return all;
}

export { CITY_AREAS };
