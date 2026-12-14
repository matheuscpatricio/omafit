import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { webhookAuthRejection } from "../app/webhook-auth.server.js";

test("assinatura ausente ou inválida responde 401", () => {
  assert.equal(webhookAuthRejection(new Response(null, { status: 400 })).status, 401);
  assert.equal(webhookAuthRejection(new Response(null, { status: 401 })).status, 401);
  assert.equal(webhookAuthRejection(new Error("invalid")).status, 401);
});

test("o webhook de pedidos não trata falha de assinatura como sucesso", () => {
  const source = readFileSync(
    new URL("../app/routes/webhooks.orders.jsx", import.meta.url),
    "utf8",
  );
  const action = source.slice(source.indexOf("export const action"));
  const authTry = action.indexOf("authenticate.webhook");
  const saveTry = action.indexOf("upsertOmafitOrder");
  assert.ok(authTry >= 0 && saveTry > authTry);
  assert.match(source, /webhookAuthRejection/);
  assert.doesNotMatch(
    source,
    /catch \(error\) \{\s*console\.error\("\[Webhook\]\[orders\] Erro ao processar webhook:", error\);\s*return new Response\(\);\s*\}/,
  );
});
