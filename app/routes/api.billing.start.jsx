export { headers } from "../security-headers.js";
/**
 * POST /api/billing/start  ou  GET /api/billing/start?plan=growth|pro|scale|enterprise&redirect=1
 *
 * Cria assinatura via Shopify Billing API e redireciona para aprovação.
 * Em app embutido: 302 para /auth/exit-iframe. Preferir navegação para /app/billing/start (rota de página).
 */
import { authenticate } from "../shopify.server";
 
function managedPricingDisabledResponse(shop = "") {
  return Response.json(
    {
      error:
        "Direct Billing API flow is disabled. Use Shopify Managed Pricing only.",
      redirectTo: `/app/billing${shop ? `?shop=${encodeURIComponent(shop)}` : ""}`,
    },
    { status: 410 },
  );
}

export async function loader({ request }) {
  try {
    const { session } = await authenticate.admin(request);
    return managedPricingDisabledResponse(session?.shop || "");
  } catch (err) {
    if (err instanceof Response) {
      return err.status >= 300 && err.status < 400
        ? err
        : new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    return managedPricingDisabledResponse("");
  }
}

export const action = async ({ request }) => {
  try {
    const { session } = await authenticate.admin(request);
    return managedPricingDisabledResponse(session?.shop || "");
  } catch (err) {
    if (err instanceof Response) {
      return err.status >= 300 && err.status < 400
        ? err
        : new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    return managedPricingDisabledResponse("");
  }
};

