import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  normalizeShopHost,
  postgrestIdList,
  shopRowMatchesStore,
  shopsReferToSameStore,
} from "../app/admin-shop-scope.server.js";

test("host da sessão não casa com outra loja que só contém o mesmo sufixo", () => {
  assert.equal(
    shopsReferToSameStore("fit.myshopify.com", "omafit.myshopify.com"),
    false,
  );
  assert.equal(
    shopRowMatchesStore(
      { shop_domain: "omafit.myshopify.com" },
      "fit.myshopify.com",
    ),
    false,
  );
});

test("o mesmo host casa com URL, caixa e barra", () => {
  assert.equal(
    shopsReferToSameStore(
      "Loja.myshopify.com",
      "https://loja.myshopify.com/admin",
    ),
    true,
  );
  assert.equal(normalizeShopHost("https://Loja.myshopify.com/"), "loja.myshopify.com");
  assert.equal(
    shopRowMatchesStore(
      { store_url: "https://loja.myshopify.com" },
      "loja.myshopify.com",
    ),
    true,
  );
});

test("lista de ids do PostgREST descarta separadores de filtro", () => {
  assert.deepEqual(
    postgrestIdList(["abc-1", "bad,id", "x.y", "ok_2", ""]),
    ["abc-1", "ok_2"],
  );
});

test("rotas do admin não usam mais a loja pedida pelo cliente nem a varredura ampla", () => {
  const analytics = readFileSync(
    new URL("../app/routes/api.analytics.sessions.jsx", import.meta.url),
    "utf8",
  );
  const shop = readFileSync(
    new URL("../app/routes/api.shopify-shop.jsx", import.meta.url),
    "utf8",
  );
  const reactivate = readFileSync(
    new URL("../app/routes/api.widget-keys.reactivate.jsx", import.meta.url),
    "utf8",
  );
  const page = readFileSync(
    new URL("../app/routes/app.analytics.jsx", import.meta.url),
    "utf8",
  );

  assert.match(analytics, /session\.shop/);
  assert.doesNotMatch(analytics, /user_measurements\?select=\*&/);
  assert.doesNotMatch(analytics, /searchParams\.get\("user_id"\)/);
  assert.doesNotMatch(shop, /limit=200/);
  assert.doesNotMatch(shop, /\.includes\(shop/);
  assert.match(reactivate, /session\?\.shop/);
  assert.doesNotMatch(reactivate, /body\?\.shop/);
  assert.doesNotMatch(page, /Using all /);
  assert.doesNotMatch(page, /tryon_sessions\?select=\*&order=session_start_time/);
  assert.doesNotMatch(page, /session_analytics\?select=\*&order=created_at\.desc&limit=100/);
});
