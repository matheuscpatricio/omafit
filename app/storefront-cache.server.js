const DEFAULT_FRESH_TTL_MS = 120_000;
const DEFAULT_STALE_TTL_MS = 300_000;
const DEFAULT_MAX_ENTRIES = 2000;

export const STOREFRONT_CACHE_CONTROL =
  "public, max-age=120, stale-while-revalidate=180";

export function createStorefrontCache({
  freshTtlMs = DEFAULT_FRESH_TTL_MS,
  staleTtlMs = DEFAULT_STALE_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  const keysByShop = new Map();
  const inFlight = new Map();

  function normalizeShop(shopDomain) {
    return String(shopDomain || "").trim().toLowerCase();
  }

  function trackShopKey(shopDomain, key) {
    const shop = normalizeShop(shopDomain);
    if (!shop) return;
    let set = keysByShop.get(shop);
    if (!set) {
      set = new Set();
      keysByShop.set(shop, set);
    }
    set.add(key);
  }

  function deleteKey(key) {
    const existing = entries.get(key);
    entries.delete(key);
    inFlight.delete(key);
    if (existing?.shop) {
      const set = keysByShop.get(existing.shop);
      if (set) {
        set.delete(key);
        if (set.size === 0) keysByShop.delete(existing.shop);
      }
    }
  }

  function enforceLimit() {
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      deleteKey(oldestKey);
    }
  }

  function setEntry(shopDomain, key, value) {
    const shop = normalizeShop(shopDomain);
    const t = now();
    entries.delete(key);
    entries.set(key, {
      shop,
      value,
      freshUntil: t + freshTtlMs,
      staleUntil: t + Math.max(freshTtlMs, staleTtlMs),
    });
    trackShopKey(shop, key);
    enforceLimit();
    return value;
  }

  async function runLoader(shopDomain, key, loader, shouldCache) {
    let promise = inFlight.get(key);
    if (!promise) {
      promise = Promise.resolve()
        .then(() => loader())
        .then((value) => {
          if (!shouldCache || shouldCache(value)) {
            setEntry(shopDomain, key, value);
          }
          return value;
        })
        .finally(() => {
          if (inFlight.get(key) === promise) {
            inFlight.delete(key);
          }
        });
      inFlight.set(key, promise);
    }
    return promise;
  }

  async function getOrLoad(shopDomain, key, loader, { shouldCache } = {}) {
    const t = now();
    const cached = entries.get(key);
    if (cached && t < cached.freshUntil) {
      return { value: cached.value, status: "HIT" };
    }
    if (cached && t < cached.staleUntil) {
      void runLoader(shopDomain, key, loader, shouldCache).catch(() => {});
      return { value: cached.value, status: "STALE" };
    }
    const value = await runLoader(shopDomain, key, loader, shouldCache);
    return { value, status: "MISS" };
  }

  function invalidateShop(shopDomain) {
    const shop = normalizeShop(shopDomain);
    if (!shop) return 0;
    const set = keysByShop.get(shop);
    if (!set) return 0;
    const keys = Array.from(set);
    for (const key of keys) {
      deleteKey(key);
    }
    return keys.length;
  }

  function clear() {
    entries.clear();
    keysByShop.clear();
    inFlight.clear();
  }

  function size() {
    return entries.size;
  }

  return {
    getOrLoad,
    invalidateShop,
    clear,
    size,
  };
}

export const storefrontCache = createStorefrontCache();
