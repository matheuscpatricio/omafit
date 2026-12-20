const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const SHOPIFY_FRAME_ANCESTORS =
  "frame-ancestors https://admin.shopify.com https://*.myshopify.com";

/**
 * Cabeçalhos para qualquer resposta. O admin Shopify precisa poder embutir o app.
 * /partners não entra em iframe.
 * @param {string} pathname
 */
export function securityHeadersForPath(pathname) {
  const path = String(pathname || "");
  if (path === "/partners" || path.startsWith("/partners/")) {
    return {
      ...BASE_HEADERS,
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
    };
  }
  return {
    ...BASE_HEADERS,
    "Content-Security-Policy": SHOPIFY_FRAME_ANCESTORS,
  };
}

/** Export de rota (React Router). Não conhece o path; o entry.server ajusta /partners. */
export function headers() {
  return securityHeadersForPath("/");
}

/**
 * @param {Headers} responseHeaders
 * @param {Request} request
 */
export function applyDocumentSecurityHeaders(responseHeaders, request) {
  let pathname = "/";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = "/";
  }
  const values = securityHeadersForPath(pathname);
  for (const [name, value] of Object.entries(values)) {
    if (name === "Content-Security-Policy" && pathname !== "/partners" && !pathname.startsWith("/partners/")) {
      const existing = responseHeaders.get("Content-Security-Policy") || "";
      if (existing.includes("frame-ancestors")) {
        responseHeaders.set(name, existing);
        continue;
      }
    }
    responseHeaders.set(name, value);
  }
}
