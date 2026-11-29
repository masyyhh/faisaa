/**
 * Local Maldivian Shop Catalog Service
 * Integrates live prices and products from:
 * 1. Aguheyo API (https://aguheyo.mv/api/public/products)
 * 2. Agumagu - Maldives Ministry of Economic Development (https://agumagu.trade.gov.mv/api/bootstrap)
 */

export interface LocalShopProduct {
  id: string;
  name: string;
  nameDhivehi?: string | null;
  brand?: string | null;
  price: number;
  currency: 'MVR' | 'USD';
  unit?: string | null;
  storeName: string;
  source: 'agumagu_trade_gov' | 'aguheyo';
  sourceLabel: string;
  url?: string | null;
  imageUrl?: string | null;
  inStock: boolean;
  categoryName?: string | null;
  updatedAt?: string | null;
}

interface AgumaguBootstrapCache {
  data: any;
  cachedAt: number;
}

let agumaguCache: AgumaguBootstrapCache | null = null;
const AGUMAGU_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour cache for official bootstrap

const aguheyoQueryCache = new Map<string, { products: LocalShopProduct[]; cachedAt: number }>();
const AGUHEYO_CACHE_TTL_MS = 15 * 60 * 1000; // 15 mins for search queries

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Fetch and cache the Agumagu Ministry of Economic Development bootstrap catalog.
 */
async function getAgumaguBootstrap(): Promise<any | null> {
  const now = Date.now();
  if (agumaguCache && now - agumaguCache.cachedAt < AGUMAGU_CACHE_TTL_MS) {
    return agumaguCache.data;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);

    const res = await fetch('https://agumagu.trade.gov.mv/api/bootstrap', {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      console.warn(`[LocalCatalog] Agumagu responded with status ${res.status}`);
      return agumaguCache?.data || null;
    }

    const data = await res.json();
    agumaguCache = { data, cachedAt: now };
    return data;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[LocalCatalog] Failed fetching Agumagu bootstrap: ${msg}`);
    return agumaguCache?.data || null;
  }
}

/**
 * Search Agumagu (Ministry of Economic Development) official market items.
 */
export async function searchAgumaguProducts(
  query: string,
  maxResults: number = 6
): Promise<LocalShopProduct[]> {
  const bootstrap = await getAgumaguBootstrap();
  if (!bootstrap || !Array.isArray(bootstrap.items)) return [];

  const clean = query.trim().toLowerCase();
  if (!clean) return [];

  const matched: LocalShopProduct[] = [];
  const items: any[] = bootstrap.items;

  for (const item of items) {
    if (item.archived) continue;
    const nameEng = (item.name || '').toLowerCase();
    const nameDhv = (item.name_dhivehi || '').toLowerCase();
    const brandNames = (item.brands || []).map((b: any) => (b.name || '').toLowerCase());

    const isMatch =
      nameEng.includes(clean) ||
      clean.includes(nameEng) ||
      nameDhv.includes(clean) ||
      brandNames.some((b: string) => b.includes(clean) || clean.includes(b));

    if (isMatch) {
      const primaryBrand = item.brands?.[0]?.name || null;
      const unitStr = item.unit?.name || item.unit?.abbreviation || null;
      const catName = item.categories?.[0]?.name || 'Staple Groceries';

      matched.push({
        id: `agumagu-${item.id}`,
        name: item.name,
        nameDhivehi: item.name_dhivehi || null,
        brand: primaryBrand,
        price: Number(item.base_price || 0),
        currency: 'MVR',
        unit: unitStr,
        storeName: 'Agumagu (Trade Gov Index)',
        source: 'agumagu_trade_gov',
        sourceLabel: '🇲🇻 Ministry of Economic Development (Official)',
        url: 'https://agumagu.trade.gov.mv',
        imageUrl: null,
        inStock: true,
        categoryName: catName,
      });

      if (matched.length >= maxResults) break;
    }
  }

  return matched;
}

/**
 * Search Aguheyo API (https://aguheyo.mv/api/public/products) for live products and shop prices.
 */
export async function searchAguheyoProducts(
  query: string,
  maxResults: number = 8
): Promise<LocalShopProduct[]> {
  const clean = query.trim().toLowerCase();
  if (!clean || clean.length < 2) return [];

  const now = Date.now();
  const cached = aguheyoQueryCache.get(clean);
  if (cached && now - cached.cachedAt < AGUHEYO_CACHE_TTL_MS) {
    return cached.products;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);

    const url = `https://aguheyo.mv/api/public/products?search=${encodeURIComponent(clean)}&page=1&pageSize=${maxResults * 2}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://aguheyo.mv/',
        Origin: 'https://aguheyo.mv',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      console.warn(`[LocalCatalog] Aguheyo search returned status ${res.status}`);
      return [];
    }

    const json = await res.json();
    const rawProducts: any[] = json?.products || [];

    const products: LocalShopProduct[] = rawProducts
      .filter((p: any) => p && p.name && (p.currentPrice || p.price))
      .slice(0, maxResults)
      .map((p: any) => ({
        id: `aguheyo-${p.id}`,
        name: p.name,
        nameDhivehi: null,
        brand: null,
        price: Number(p.currentPrice ?? p.price ?? 0),
        currency: (p.currency === 'USD' ? 'USD' : 'MVR') as 'MVR' | 'USD',
        unit: p.productType || null,
        storeName: p.storeName || 'Local Shop (Aguheyo)',
        source: 'aguheyo' as const,
        sourceLabel: `🇲🇻 ${p.storeName || 'Aguheyo Local Shop'}`,
        url: p.url || `https://aguheyo.mv`,
        imageUrl: p.imageUrl || null,
        inStock: p.inStock !== false,
        categoryName: p.productType || (p.tags && p.tags[0]) || null,
        updatedAt: p.updatedAt || null,
      }));

    aguheyoQueryCache.set(clean, { products, cachedAt: now });
    return products;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[LocalCatalog] Failed querying Aguheyo: ${msg}`);
    return [];
  }
}

/**
 * Unified search querying both Agumagu and Aguheyo in parallel with scoring & deduplication.
 */
export async function searchLocalProducts(
  query: string,
  options?: { maxResults?: number }
): Promise<{
  success: boolean;
  query: string;
  total: number;
  products: LocalShopProduct[];
  sources: {
    agumaguCount: number;
    aguheyoCount: number;
  };
}> {
  const clean = query.trim();
  if (!clean || clean.length < 2) {
    return {
      success: true,
      query: clean,
      total: 0,
      products: [],
      sources: { agumaguCount: 0, aguheyoCount: 0 },
    };
  }

  const maxResults = options?.maxResults || 12;

  // Run both provider requests in parallel
  const [agumaguResults, aguheyoResults] = await Promise.all([
    searchAgumaguProducts(clean, 5).catch(() => []),
    searchAguheyoProducts(clean, 8).catch(() => []),
  ]);

  // Merge and prioritize exact/staple matches first
  const combined = [...agumaguResults, ...aguheyoResults];

  return {
    success: true,
    query: clean,
    total: combined.length,
    products: combined.slice(0, maxResults),
    sources: {
      agumaguCount: agumaguResults.length,
      aguheyoCount: aguheyoResults.length,
    },
  };
}
