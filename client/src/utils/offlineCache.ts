/**
 * Persistent Offline Read Cache for Financial Telemetry & Data
 * Allows the PWA to display latest balances, transactions, and metrics even with zero cellular signal.
 */

const CACHE_PREFIX = 'faisaa_offline_cache_';
const CACHE_INDEX_KEY = 'faisaa_offline_cache_index';

// Whitelist of safe idempotent GET routes to cache offline
const CACHEABLE_PATTERNS = [
  /^\/?api\/analytics\/dashboard/,
  /^\/?api\/accounts/,
  /^\/?api\/transactions/,
  /^\/?api\/categories/,
  /^\/?api\/goals/,
  /^\/?api\/budgets/,
  /^\/?api\/bills/,
  /^\/?api\/shopping-lists/,
  /^\/?api\/auth\/me/,
];

function isCacheableUrl(url?: string): boolean {
  if (!url) return false;
  return CACHEABLE_PATTERNS.some((pattern) => pattern.test(url));
}

function getCacheKey(url: string): string {
  // Normalize key by stripping host if present
  const cleanUrl = url.replace(/^https?:\/\/[^/]+/, '');
  return `${CACHE_PREFIX}${cleanUrl}`;
}

export function saveOfflineCache(url: string | undefined, data: any): void {
  if (!url || !isCacheableUrl(url) || typeof window === 'undefined') return;
  try {
    const key = getCacheKey(url);
    const payload = JSON.stringify({
      timestamp: Date.now(),
      data,
    });
    localStorage.setItem(key, payload);

    // Track index of cached keys to manage storage
    const indexStr = localStorage.getItem(CACHE_INDEX_KEY);
    const index: string[] = indexStr ? JSON.parse(indexStr) : [];
    if (!index.includes(key)) {
      index.push(key);
      localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(index.slice(-50)));
    }
  } catch {
    // Ignore storage quota limits silently
  }
}

export function getOfflineCache<T = any>(url: string | undefined): T | null {
  if (!url || typeof window === 'undefined') return null;
  try {
    const key = getCacheKey(url);
    const item = localStorage.getItem(key);
    if (!item) return null;
    const parsed = JSON.parse(item);
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function clearOfflineCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const indexStr = localStorage.getItem(CACHE_INDEX_KEY);
    if (indexStr) {
      const index: string[] = JSON.parse(indexStr);
      index.forEach((k) => localStorage.removeItem(k));
      localStorage.removeItem(CACHE_INDEX_KEY);
    }
  } catch {}
}
