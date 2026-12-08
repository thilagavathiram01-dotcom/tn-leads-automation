import fs from 'node:fs';
import path from 'node:path';

const CACHE_DIR = path.resolve(process.env.CACHE_DIR || './data/cache');

function ensureDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

export function cacheGet(key, maxAgeMs) {
  try {
    const file = path.join(CACHE_DIR, `${key}.json`);
    if (!fs.existsSync(file)) return null;
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > maxAgeMs) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function cacheSet(key, value) {
  try {
    ensureDir();
    fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(value));
  } catch { /* cache is best-effort */ }
}

export const DAY = 24 * 60 * 60 * 1000;
