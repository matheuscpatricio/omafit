import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export function normalizeShopDomainForWidget(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value
    .toString()
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (trimmed.startsWith("nuvemshop/")) {
    const storeId = trimmed.slice("nuvemshop/".length).split("/")[0]?.trim();
    return storeId ? `nuvemshop/${storeId}` : "nuvemshop";
  }
  if (trimmed.startsWith("wix/")) {
    const siteId = trimmed.slice("wix/".length).split("/")[0]?.trim();
    return siteId ? `wix/${siteId}` : "wix";
  }
  return trimmed.replace(/\/.*$/, "");
}

function collectDomainCandidates(...values: Array<string | null | undefined>): Set<string> {
  const out = new Set<string>();
  for (const value of values) {
    const normalized = normalizeShopDomainForWidget(value);
    if (normalized) out.add(normalized);
  }
  return out;
}

async function widgetDomainsMatchRequest(
  supabase: SupabaseClient,
  requestDomain: string,
  widgetRow: { shop_domain: string | null; domain: string | null },
): Promise<boolean> {
  const request = normalizeShopDomainForWidget(requestDomain);
  if (!request) return false;

  const widgetDomains = collectDomainCandidates(widgetRow.shop_domain, widgetRow.domain);
  if (widgetDomains.has(request)) return true;

  // Nuvemshop: provador usa nuvemshop/{id}, widget_keys pode estar no hostname legado.
  if (request.startsWith("nuvemshop/")) {
    const { count } = await supabase
      .from("widget_configurations")
      .select("id", { count: "exact", head: true })
      .eq("shop_domain", request);
    if ((count ?? 0) > 0 && widgetDomains.size > 0) {
      return true;
    }
  }

  // Configuração canônica bate com algum alias do widget.
  const { data: configs } = await supabase
    .from("widget_configurations")
    .select("shop_domain")
    .eq("shop_domain", request)
    .limit(1);
  if (configs?.length) {
    const cfgDomain = normalizeShopDomainForWidget(configs[0].shop_domain);
    if (cfgDomain && widgetDomains.has(cfgDomain)) return true;
  }

  return false;
}

export async function validateWidgetKey(
  supabase: SupabaseClient,
  publicId: string,
  shopDomain: string,
  options?: { requireDomainMatch?: boolean },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const normalizedDomain = normalizeShopDomainForWidget(shopDomain);
  if (!publicId?.trim()) {
    return { ok: false, status: 400, error: "public_id is required" };
  }
  if (!normalizedDomain) {
    return { ok: false, status: 400, error: "shop_domain is required" };
  }

  const { data, error } = await supabase
    .from("widget_keys")
    .select("id, status, shop_domain, domain")
    .eq("public_id", publicId.trim())
    .maybeSingle();

  if (error) {
    console.error("[widget-key-auth] widget_keys lookup failed:", error);
    return { ok: false, status: 500, error: "Error validating widget" };
  }
  if (!data) {
    return { ok: false, status: 403, error: "Invalid widget" };
  }
  if (data.status !== "active") {
    return { ok: false, status: 403, error: "Widget deactivated" };
  }

  if (options?.requireDomainMatch) {
    const matches = await widgetDomainsMatchRequest(supabase, shopDomain, data);
    if (!matches) {
      return { ok: false, status: 403, error: "shop_domain mismatch" };
    }
  } else {
    const widgetDomain =
      normalizeShopDomainForWidget(data.shop_domain) || normalizeShopDomainForWidget(data.domain);
    if (widgetDomain && widgetDomain !== normalizedDomain) {
      const matches = await widgetDomainsMatchRequest(supabase, shopDomain, data);
      if (!matches) {
        return { ok: false, status: 403, error: "shop_domain mismatch" };
      }
    }
  }

  return { ok: true };
}
