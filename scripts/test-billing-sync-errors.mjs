import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describeShopifyGraphqlError } from "../app/billing-sync.server.js";

// 1) Response with JSON errors string (Shopify 403)
{
  const res = new Response(JSON.stringify({ errors: "IP address not allowed" }), {
    status: 403,
    headers: { "Content-Type": "application/json" },
  });
  const info = await describeShopifyGraphqlError(res);
  assert.equal(info.status, 403);
  assert.equal(info.code, "graphql_http_403");
  assert.equal(info.summary, "HTTP 403: IP address not allowed");
}

// 2) Response with empty body
{
  const res = new Response("", { status: 403 });
  const info = await describeShopifyGraphqlError(res);
  assert.equal(info.status, 403);
  assert.equal(info.code, "graphql_http_403");
  assert.equal(info.summary, "HTTP 403");
}

// 3) Response with JSON errors array
{
  const res = new Response(JSON.stringify({ errors: [{ message: "Access denied" }] }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
  const info = await describeShopifyGraphqlError(res);
  assert.equal(info.status, 401);
  assert.equal(info.code, "graphql_http_401");
  assert.equal(info.summary, "HTTP 401: Access denied");
}

// 4) Standard Error
{
  const info = await describeShopifyGraphqlError(new Error("network timeout"));
  assert.equal(info.status, null);
  assert.equal(info.code, "graphql_check_failed");
  assert.equal(info.summary, "network timeout");
}

// 5) Bootstrap in api.billing.sync.jsx must use ignore-duplicates (never merge-duplicates)
{
  const routeSrc = fs.readFileSync(
    path.resolve("app/routes/api.billing.sync.jsx"),
    "utf8",
  );
  assert.ok(
    routeSrc.includes("resolution=ignore-duplicates,return=representation"),
    "Bootstrap upsert must use resolution=ignore-duplicates",
  );
  assert.ok(
    routeSrc.includes("!hasShopifyHttpError"),
    "Bootstrap must be skipped when Shopify Admin API returned an HTTP error",
  );
}

console.log("All 5 billing-sync error & safe-bootstrap tests passed.");
