export { headers } from "../security-headers.js";
/**
 * GET /api/storage/signed-url?bucket=self-hosted-results&path=<loja>/<arquivo>
 * A URL só sai para um objeto dentro do domínio da loja da sessão, por no máximo 5 minutos.
 */
import { authenticate } from "../shopify.server";
import { ensureShopHasActiveBilling } from "../billing-access.server";
import { storageCreateSignedUrl } from "../ar-eyewear.server.js";
import { adminAuthFailureResponse } from "../admin-auth-response.server.js";
import {
  clampSignedUrlExpiry,
  objectPathForSessionShop,
} from "../storage-signed-path.server.js";

const ALLOWED_BUCKETS = new Set(["self-hosted-results"]);

export async function loader({ request }) {
  try {
    const { admin, session } = await authenticate.admin(request);
    const billing = await ensureShopHasActiveBilling(admin, session.shop);
    if (!billing.active) {
      return Response.json({ error: "billing_inactive" }, { status: 402 });
    }

    const url = new URL(request.url);
    const bucket = String(url.searchParams.get("bucket") || "").trim();
    const objectPath = objectPathForSessionShop(url.searchParams.get("path") || "", session.shop);
    const expiresIn = clampSignedUrlExpiry(url.searchParams.get("expiresIn"));

    if (!ALLOWED_BUCKETS.has(bucket)) {
      return Response.json({ error: "bucket_not_allowed" }, { status: 400 });
    }
    if (!objectPath) {
      return Response.json({ error: "invalid_path" }, { status: 400 });
    }

    const signedUrl = await storageCreateSignedUrl(bucket, objectPath, expiresIn);
    return Response.json({
      ok: true,
      signedUrl,
      bucket,
      path: objectPath,
      expiresIn,
    });
  } catch (error) {
    const authResponse = adminAuthFailureResponse(error);
    if (authResponse) return authResponse;
    console.error("[api.storage.signed-url]", error);
    return Response.json({ ok: false, error: "signed_url_failed" }, { status: 500 });
  }
}
