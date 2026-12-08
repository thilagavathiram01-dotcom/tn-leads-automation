// Shared extractors for phones and emails found in public page text.

export function normalizePhone(raw = '') {
  let digits = String(raw).replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (digits.startsWith('91') && digits.length > 10) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits;
  if (/^[6-9]\d{9}$/.test(digits.slice(-10)) && digits.length >= 10) return digits.slice(-10);
  return '';
}

export function extractPhones(text = '') {
  const raw = String(text).match(/(?:\+?91[\s-]*)?(?:0)?[6-9]\d{2}[\s-]?\d{3}[\s-]?\d{4}/g) || [];
  return [...new Set(raw.map(normalizePhone).filter(Boolean))];
}

export function isValidEmail(value = '') {
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,10}$/i.test(value)
    && !/\d{8,}/.test(value.split('@')[0]);
}

export function extractEmails(text = '') {
  const raw = String(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  return [...new Set(raw.map((e) => e.toLowerCase()).filter(isValidEmail))];
}

export function extractWhatsapp(html = '') {
  return String(html).match(/(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?(\+?\d{10,15})/i)?.[1] || '';
}
