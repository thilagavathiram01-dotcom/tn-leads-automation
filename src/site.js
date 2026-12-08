import * as cheerio from 'cheerio';
import { extractPhones, extractEmails, extractWhatsapp } from './extract.js';

const GENERIC_EMAILS = /^(info|contact|admin|support|sales|hello)@/i;

function clean(v = '') {
  return String(v).replace(/\s+/g, ' ').trim();
}

async function fetchPage(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; TNLeadsBot/1.0; +https://example.com/bot)', accept: 'text/html,application/xhtml+xml' }
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, url: res.url, contentType: res.headers.get('content-type') || '', html: text.slice(0, 500000) };
  } catch (err) {
    return { ok: false, status: 0, url, contentType: '', html: '', error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function parseContacts(text = '', html = '') {
  const emails = extractEmails(text);
  const phones = extractPhones(text).slice(0, 5);
  const wa = extractWhatsapp(html);
  const nonGeneric = emails.find((e) => !GENERIC_EMAILS.test(e)) || emails[0] || '';
  return { email: nonGeneric, emails, phones, whatsapp: wa };
}

function isWeakHost(website = '') {
  return /(^|\.)business\.site$|(^|\.)sites\.google\.com$|(^|\.)wixsite\.com$|(^|\.)blogspot\.com$|(^|\.)wordpress\.com$/i.test(
    website.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  );
}

export async function inspectWebsite(website, baseLead = {}) {
  if (!website) {
    return {
      noWebsite: true,
      prioritySignals: ['No website found'],
      site: { reachable: false, https: false, title: '', metaDescription: '', h1: '', wordCount: 0, hasContactPage: false, hasCta: false, mobileHint: null },
      contacts: {}
    };
  }

  const weakHost = isWeakHost(website);

  const normalized = website.startsWith('http') ? website : `https://${website}`;
  const page = await fetchPage(normalized);
  if (!page.ok || !/html/i.test(page.contentType)) {
    return {
      noWebsite: false,
      site: { reachable: false, https: normalized.startsWith('https://'), title: '', metaDescription: '', h1: '', wordCount: 0, hasContactPage: false, hasCta: false, mobileHint: null, status: page.status, error: page.error },
      contacts: {},
      prioritySignals: ['Website unreachable or not HTML']
    };
  }

  const $ = cheerio.load(page.html);
  $('script,style,noscript,svg').remove();
  const title = clean($('title').first().text());
  const metaDescription = clean($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '');
  const h1 = clean($('h1').first().text());
  const bodyText = clean($('body').text());
  const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;
  const links = $('a[href]').map((_, a) => $(a).attr('href') || '').get();
  const linkText = clean($('a').text().toLowerCase());
  const hasContactPage = links.some((h) => /contact|enquir|support/i.test(h)) || /contact|enquiry|support/.test(linkText);
  const hasCta = /call now|get quote|book|enquire|contact us|whatsapp|buy now|request/.test(linkText);
  const viewport = $('meta[name="viewport"]').attr('content') || '';
  const mobileHint = viewport ? /width\s*=\s*device-width/i.test(viewport) : null;
  const https = page.url.startsWith('https://');
  const contacts = parseContacts(bodyText, page.html);

  // light second-page fetch for contact info when missing
  let extraContacts = {};
  if ((!contacts.email || contacts.phones.length === 0) && hasContactPage) {
    const href = links.find((h) => /contact|enquir/i.test(h));
    if (href) {
      try {
        const contactUrl = new URL(href, page.url).toString();
        if (new URL(contactUrl).hostname === new URL(page.url).hostname) {
          const contactPage = await fetchPage(contactUrl);
          if (contactPage.ok) {
            const $$ = cheerio.load(contactPage.html);
            $$('script,style,noscript,svg').remove();
            extraContacts = parseContacts(clean($$('body').text()), contactPage.html);
          }
        }
      } catch { /* ignore */ }
    }
  }

  const merged = {
    email: contacts.email || extraContacts.email || '',
    phones: [...new Set([...(contacts.phones || []), ...(extraContacts.phones || [])])].slice(0, 5),
    whatsapp: contacts.whatsapp || extraContacts.whatsapp || ''
  };

  const signals = [];
  if (weakHost) signals.push('Only a free hosted page (weak web presence)');
  if (!https) signals.push('No HTTPS');
  if (!title) signals.push('Missing title tag');
  if (!metaDescription) signals.push('Missing meta description');
  if (!h1) signals.push('Missing H1');
  if (wordCount < 120) signals.push('Very thin content');
  if (!hasContactPage) signals.push('No clear contact page/link');
  if (!hasCta) signals.push('Weak/no clear CTA');
  if (mobileHint === false) signals.push('No mobile viewport hint');
  if (/under construction|coming soon|lorem ipsum|parked domain/i.test(bodyText)) signals.push('Under construction/parked/template content');
  if (/copyright\s*(20(0\d|1\d|20|21))/i.test(bodyText)) signals.push('Possibly outdated site');

  return {
    noWebsite: false,
    site: { reachable: true, https, title, metaDescription, h1, wordCount, hasContactPage, hasCta, mobileHint, status: page.status, finalUrl: page.url },
    contacts: merged,
    prioritySignals: signals
  };
}
