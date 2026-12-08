import { searchDuckDuckGo } from './search.js';
import { extractPhones, extractEmails } from './extract.js';

// Best-effort contact enrichment for public businesses. At most a few lookups
// per run to stay polite to DuckDuckGo.
export async function findContact(lead) {
  if (lead.phone && lead.email) return {};
  const query = `"${lead.name}" ${lead.city || ''} Tamil Nadu contact phone`;
  try {
    const results = await searchDuckDuckGo(query, { city: lead.city, district: lead.district }, 5, 1);
    const blob = results.map((r) => `${r.address} ${r.phone} ${r.email}`).join(' ');
    const phones = extractPhones(blob);
    const emails = extractEmails(blob);
    const sameDomain = results.find((r) => r.website && lead.website && r.website.includes(new URL(lead.website).hostname));
    return {
      phone: lead.phone || phones[0] || '',
      email: lead.email || sameDomain?.email || emails[0] || ''
    };
  } catch {
    return {};
  }
}

export async function enrichContacts(leads, maxLookups = 6) {
  let used = 0;
  const out = [];
  for (const lead of leads) {
    if (used >= maxLookups) break;
    if (lead.phone || lead.email) continue;
    const contact = await findContact(lead);
    if (contact.phone || contact.email) {
      out.push({ id: lead.id, ...contact });
      used += 1;
    }
  }
  return out;
}
