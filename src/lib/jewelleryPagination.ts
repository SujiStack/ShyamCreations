// =============================================================
// Shyam Creations — Jewellery Catalogue Pagination & Page Cache
// =============================================================

import { Product } from '../types';

/** Number of catalogue images fetched per page when paginating. */
export const JEWELLERY_PAGE_SIZE = 8;

// v2: catalogue is now ordered newest-first in the DB — bumped so a stale
// cached page 0 (old ordering) is not served on the Overview preview.
const JEWELLERY_PAGES_CACHE_KEY = 'shyam_creations_jewellery_pages_v2';

type JewelleryPageCache = Record<string, Product[]>;

function readRawCache(): JewelleryPageCache {
  try {
    const raw = window.localStorage.getItem(JEWELLERY_PAGES_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: JewelleryPageCache = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const page = Number(key);
      if (Number.isFinite(page) && Array.isArray(value) && (value as Product[]).length > 0) {
        result[key] = value as Product[];
      }
    }
    return result;
  } catch {
    // Corrupted / unavailable localStorage — start clean.
    return {};
  }
}

function writeRawCache(cache: JewelleryPageCache) {
  try {
    window.localStorage.setItem(JEWELLERY_PAGES_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Quota exceeded (e.g. large base64 uploads) — fail soft and reset cache.
    try {
      window.localStorage.removeItem(JEWELLERY_PAGES_CACHE_KEY);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Read a single cached catalogue page. Returns null when that page has not
 * been loaded (yet) so callers can decide to fetch from Supabase instead.
 */
export function readCachedJewelleryPage(page: number): Product[] | null {
  const cache = readRawCache();
  const items = cache[String(page)];
  return Array.isArray(items) ? items : null;
}

/** Persist a freshly loaded catalogue page so refresh / revisit can reuse it. */
export function writeCachedJewelleryPage(page: number, products: Product[]) {
  const cache = readRawCache();
  cache[String(page)] = products;
  writeRawCache(cache);
}

/** Clear all cached catalogue pages (e.g. before a hard refresh of data). */
export function clearCachedJewelleryPages() {
  try {
    window.localStorage.removeItem(JEWELLERY_PAGES_CACHE_KEY);
  } catch {
    /* ignore */
  }
}
