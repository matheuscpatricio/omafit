export { headers } from "../security-headers.js";
/**
 * GET /api/collections
 * Retorna as coleções da loja (handle e title) para uso na página de tabelas de medidas.
 */
import { authenticate } from '../shopify.server';
import { ensureShopHasActiveBilling } from "../billing-access.server";

const GET_COLLECTIONS_QUERY = `#graphql
  query GetCollections {
    collections(first: 250) {
      edges {
        node {
          id
          handle
          title
        }
      }
    }
  }
`;

export const loader = async ({ request }) => {
  try {
    const { admin, session } = await authenticate.admin(request);
    const check = await ensureShopHasActiveBilling(admin, session.shop);
    if (!check.active) {
      return Response.json({ error: "billing_inactive" }, { status: 402 });
    }
    const response = await admin.graphql(GET_COLLECTIONS_QUERY);
    const json = await response.json();
    const edges = json?.data?.collections?.edges ?? [];
    const collections = edges.map(({ node }) => ({
      id: node.id,
      handle: node.handle ?? '',
      title: node.title ?? node.handle ?? ''
    }));
    return Response.json({ collections });
  } catch (err) {
    if (err instanceof Response) {
      return err.status >= 300 && err.status < 400
        ? err
        : new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    console.error('[api.collections] Erro:', err);
    return Response.json({ collections: [] }, { status: 200 });
  }
};
