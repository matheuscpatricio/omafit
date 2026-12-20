import { createClient } from "jsr:@supabase/supabase-js@2";

function normalizeDomain(raw: string | undefined | null): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

export async function bindRequestToActiveWidget(params: {
  publicId?: string | null;
  shopDomain?: string | null;
  supabaseUrl: string;
  serviceKey: string;
}): Promise<{ ok: boolean; shopDomain?: string }> {
  const publicId = String(params.publicId || "").trim();
  const requestedDomain = normalizeDomain(params.shopDomain);
  if (!params.supabaseUrl || !params.serviceKey) return { ok: false };
  if (!publicId && !requestedDomain) return { ok: false };

  try {
    const supabase = createClient(params.supabaseUrl, params.serviceKey);

    if (publicId) {
      const { data: widget, error } = await supabase
        .from("widget_keys")
        .select("status, shop_domain, domain")
        .eq("public_id", publicId)
        .maybeSingle();
      if (error || !widget || widget.status !== "active") {
        return { ok: false };
      }
      const canonicalDomain = normalizeDomain(widget.shop_domain || widget.domain);
      return { ok: true, shopDomain: canonicalDomain || requestedDomain || undefined };
    }

    // Backwards-compatible binding when a deployed storefront bundle omits public_id:
    // require shop_domain to match an active widget_keys row.
    const { data: widgetByDomain, error: domainError } = await supabase
      .from("widget_keys")
      .select("status, shop_domain, domain")
      .eq("status", "active")
      .or(`shop_domain.eq.${requestedDomain},domain.eq.${requestedDomain}`)
      .limit(1)
      .maybeSingle();

    if (domainError || !widgetByDomain) {
      return { ok: false };
    }
    const canonicalDomain = normalizeDomain(
      widgetByDomain.shop_domain || widgetByDomain.domain || requestedDomain
    );
    return { ok: true, shopDomain: canonicalDomain || requestedDomain };
  } catch (e) {
    console.warn("[widget-binding] active widget lookup failed:", e);
    return { ok: false };
  }
}
