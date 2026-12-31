/**
 * App Proxy: https://{loja}/apps/omafit/<rota> chega aqui com a assinatura da Shopify.
 * As rotas de widget tratam a assinatura; este arquivo só entrega o caminho certo.
 */
import { action as catalogAction, loader as catalogLoader } from "./api.widget.catalog-search";
import { action as eventsAction, loader as eventsLoader } from "./api.widget.suggestion-events";
import { loader as productLoader } from "./api.widget.product-by-handle";
import { action as emailAction, loader as emailLoader } from "./api.widget.email-capture";
import { loader as openerOriginLoader } from "./api.widget.shopper-opener-origin";

const routes = {
  "api/widget/catalog-search": { action: catalogAction, loader: catalogLoader },
  "api/widget/suggestion-events": { action: eventsAction, loader: eventsLoader },
  "api/widget/product-by-handle": { loader: productLoader },
  "api/widget/email-capture": { action: emailAction, loader: emailLoader },
  "api/widget/shopper-opener-origin": { loader: openerOriginLoader },
};

function routeFor(params) {
  const splat = String(params["*"] || "").replace(/^\/+|\/+$/g, "");
  return routes[splat] || null;
}

export function loader({ request, params }) {
  const route = routeFor(params);
  if (!route?.loader) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return route.loader({ request, params });
}

export function action({ request, params }) {
  const route = routeFor(params);
  if (!route?.action) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return route.action({ request, params });
}
