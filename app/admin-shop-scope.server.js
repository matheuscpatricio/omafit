/**
 * Compara lojas pelo host, sem correspondência por trecho.
 * "fit.myshopify.com" não pode cair em "omafit.myshopify.com".
 */

export function normalizeShopHost(value) {
  let host = String(value || "").trim().toLowerCase();
  if (!host) return "";
  host = host.replace(/^https?:\/\//, "");
  host = host.split("/")[0].split("?")[0].split("#")[0];
  if (host.endsWith(".")) host = host.slice(0, -1);
  return host;
}

export function shopsReferToSameStore(sessionShop, requested) {
  const sessionHost = normalizeShopHost(sessionShop);
  const requestedHost = normalizeShopHost(requested);
  if (!sessionHost || !requestedHost) return false;
  return sessionHost === requestedHost;
}

export function shopRowMatchesStore(row, shop) {
  const target = normalizeShopHost(shop);
  if (!target || !row || typeof row !== "object") return false;
  return [row.shop_domain, row.shop, row.domain, row.store_url].some(
    (value) => normalizeShopHost(value) === target,
  );
}

/** Ids usados em filtro `in.(...)` do PostgREST. Rejeita vírgula, ponto e parêntese. */
export function postgrestIdList(ids) {
  const clean = [];
  for (const id of ids || []) {
    const value = String(id ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) continue;
    clean.push(value);
  }
  return clean;
}
