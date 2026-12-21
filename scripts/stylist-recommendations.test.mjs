import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import {
  classifyGarmentSlot,
  classifyFormality,
  normalizeStyleIntent,
  rankStylistCandidatesWithStatus,
} from "../app/widget-outfit-score.server.js";
import { buildCatalogSearchQueries } from "../app/widget-catalog-search.server.js";
import { verifyCatalogSearchSignature } from "../app/widget-catalog-auth.server.js";

const SAMPLE_CATALOG = [
  { handle: "calca-alfaiataria-preta", title: "Calça Alfaiataria Social Preta", product_type: "Calça", tags: ["social", "alfaiataria"], in_stock: true },
  { handle: "blazer-estruturado-marinho", title: "Blazer Estruturado Azul Marinho", product_type: "Blazer", tags: ["formal", "alfaiataria"], in_stock: true },
  { handle: "calca-jeans-reta", title: "Calça Jeans Reta Azul", product_type: "Jeans", tags: ["casual", "denim"], in_stock: true },
  { handle: "bermuda-moletom-cinza", title: "Bermuda Moletom Cinza", product_type: "Bermuda", tags: ["casual", "moletom"], in_stock: true },
  { handle: "jaqueta-jeans-casual", title: "Jaqueta Jeans Casual", product_type: "Jaqueta", tags: ["casual"], in_stock: true },
  { handle: "camiseta-basica-branca", title: "Camiseta Básica Branca", product_type: "Camiseta", tags: ["basica", "casual"], in_stock: true },
  { handle: "camisa-social-branca", title: "Camisa Social Branca Algodão", product_type: "Camisa", tags: ["social", "formal"], in_stock: true },
  { handle: "moletom-hoodie-preto", title: "Moletom Hoodie Preto", product_type: "Moletom", tags: ["casual", "street"], in_stock: true },
  { handle: "saia-midi-alfaiataria", title: "Saia Midi Alfaiataria Bege", product_type: "Saia", tags: ["feminino", "formal"], in_stock: true },
  { handle: "tenis-couro-branco", title: "Tênis Couro Branco", product_type: "Calçado", tags: ["tenis"], in_stock: true },
  { handle: "bolsa-couro-preta", title: "Bolsa de Couro Preta", product_type: "Acessório", tags: ["bolsa"], in_stock: true },
];

test("classifyGarmentSlot identifies top, bottom, outerwear, one-piece and non-garment", () => {
  assert.equal(classifyGarmentSlot({ title: "Camisa Linho Branca" }), "top");
  assert.equal(classifyGarmentSlot({ title: "Calça Alfaiataria Preta" }), "bottom");
  assert.equal(classifyGarmentSlot({ title: "Blazer Estruturado" }), "outerwear");
  assert.equal(classifyGarmentSlot({ title: "Vestido Midi Seda" }), "one-piece");
  assert.equal(classifyGarmentSlot({ title: "Tênis Couro Branco" }), "non-garment");
  assert.equal(classifyGarmentSlot({ title: "Bolsa Couro Preta" }), "non-garment");
});

test("complementary pairing for top recommends bottoms/outerwear, respects male gender and drops non-garments", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Camisa Linho Branca",
    collection_type: "upper",
    effective_search_gender: "male",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.anchor_slot, "top");
  assert.ok(handles.includes("calca-alfaiataria-preta"));
  assert.ok(handles.includes("blazer-estruturado-marinho"));
  // Same-slot tops, female-only skirt, and footwear/accessories must be excluded
  assert.ok(!handles.includes("camiseta-basica-branca"));
  assert.ok(!handles.includes("camisa-social-branca"));
  assert.ok(!handles.includes("saia-midi-alfaiataria"));
  assert.ok(!handles.includes("tenis-couro-branco"));
  assert.ok(!handles.includes("bolsa-couro-preta"));
});

test("complementary pairing for bottom recommends tops/outerwear and excludes other bottoms", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Calça Jeans Reta",
    collection_type: "lower",
    effective_search_gender: "male",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.anchor_slot, "bottom");
  assert.ok(handles.includes("camisa-social-branca"));
  assert.ok(handles.includes("blazer-estruturado-marinho"));
  assert.ok(!handles.includes("calca-alfaiataria-preta"));
  assert.ok(!handles.includes("bermuda-moletom-cinza"));
});

test("complementary pairing for one-piece dress recommends outerwear only", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Vestido Midi Preto",
    collection_type: "full",
    effective_search_gender: "female",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.anchor_slot, "one-piece");
  assert.ok(handles.includes("blazer-estruturado-marinho"));
  assert.ok(handles.includes("jaqueta-jeans-casual"));
  assert.ok(!handles.includes("calca-jeans-reta"));
  assert.ok(!handles.includes("camiseta-basica-branca"));
});

test("style_intent=more_formal scores formal high and bars heavy casual with zero leakage", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Camisa Branca",
    collection_type: "upper",
    effective_search_gender: "male",
    style_intent: "more_formal",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.style_match_status, "exact");
  assert.equal(res.effective_style_intent, "more_formal");
  assert.deepEqual(handles, ["calca-alfaiataria-preta", "blazer-estruturado-marinho"]);
  assert.ok(!handles.includes("bermuda-moletom-cinza"));
  assert.ok(!handles.includes("calca-jeans-reta"));
  assert.ok(!handles.includes("jaqueta-jeans-casual"));
});

test("style_intent=more_casual scores casual high and bars formal/gala with zero leakage", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Camisa Branca",
    collection_type: "upper",
    effective_search_gender: "male",
    style_intent: "more_casual",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.style_match_status, "exact");
  assert.equal(res.effective_style_intent, "more_casual");
  assert.ok(handles.includes("calca-jeans-reta"));
  assert.ok(handles.includes("bermuda-moletom-cinza"));
  assert.ok(handles.includes("jaqueta-jeans-casual"));
  assert.ok(!handles.includes("calca-alfaiataria-preta"));
  assert.ok(!handles.includes("blazer-estruturado-marinho"));
});

test("style_intent=other_style excludes previously suggested handles and diversifies silhouette/color", () => {
  const res = rankStylistCandidatesWithStatus(SAMPLE_CATALOG, {
    product_name: "Camisa Branca",
    collection_type: "upper",
    effective_search_gender: "male",
    style_intent: "other_style",
    exclude_handles: "calca-alfaiataria-preta,calca-jeans-reta",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.style_match_status, "exact");
  assert.ok(!handles.includes("calca-alfaiataria-preta"));
  assert.ok(!handles.includes("calca-jeans-reta"));
  assert.ok(handles.length > 0);
});

test("catalog without formal pieces returns honest no_match instead of pushing hoodies/shorts", () => {
  const casualOnlyCatalog = [
    { handle: "bermuda-moletom-cinza", title: "Bermuda Moletom Cinza", product_type: "Bermuda", tags: ["casual", "moletom"], in_stock: true },
    { handle: "calca-jogger-esportiva", title: "Calça Jogger Esportiva", product_type: "Calça", tags: ["esportivo"], in_stock: true },
  ];
  const res = rankStylistCandidatesWithStatus(casualOnlyCatalog, {
    product_name: "Camiseta Preta",
    collection_type: "upper",
    effective_search_gender: "male",
    style_intent: "more_formal",
  });
  assert.equal(res.style_match_status, "no_match");
  assert.deepEqual(res.candidates, []);
});

test("catalog without formal pieces but with neutral complementary item returns closest_available", () => {
  const neutralCatalog = [
    { handle: "calca-reta-bege", title: "Calça Reta Bege", product_type: "Calça", tags: ["bege"], in_stock: true },
    { handle: "bermuda-moletom-cinza", title: "Bermuda Moletom Cinza", product_type: "Bermuda", tags: ["moletom"], in_stock: true },
  ];
  const res = rankStylistCandidatesWithStatus(neutralCatalog, {
    product_name: "Camisa Preta",
    collection_type: "upper",
    effective_search_gender: "male",
    style_intent: "more_formal",
  });
  assert.equal(res.style_match_status, "closest_available");
  assert.deepEqual(res.candidates.map((c) => c.handle), ["calca-reta-bege"]);
  assert.ok(res.candidates[0].score_reason_tags.includes("closest_available"));
});

test("buildCatalogSearchQueries enriches queries according to styleIntent", () => {
  const formalQueries = buildCatalogSearchQueries({
    productName: "Camisa Branca",
    collectionType: "upper",
    styleIntent: "more_formal",
    shopperGender: "male",
  });
  assert.ok(formalQueries.some((q) => /alfaiataria|blazer|calça social/i.test(q)));

  const casualQueries = buildCatalogSearchQueries({
    productName: "Camisa Branca",
    collectionType: "upper",
    styleIntent: "more_casual",
    shopperGender: "male",
  });
  assert.ok(casualQueries.some((q) => /jeans|bermuda|jaqueta casual/i.test(q)));
});

test("HMAC verification accepts V3 signature with style_intent", () => {
  process.env.WIDGET_CATALOG_HMAC_SECRET = "test_secret_123";
  const ts = String(Math.floor(Date.now() / 1000));
  const params = {
    collection_handles: "",
    collection_type: "upper",
    exclude_handle: "camisa-branca",
    product_name: "Camisa Branca",
    public_id: "wgt_123",
    shop_domain: "loja.myshopify.com",
    timestamp: ts,
    user_message: "Mais formal",
    shopper_gender: "male",
    chart_gender_scope: "both",
    country_code: "BR",
    occasion_ids: "",
    gift_recipient: "self",
    store_audience: "mixed",
    effective_search_gender: "male",
    exclude_handles: "camisa-branca,calca-jeans",
    sort_price_asc: "0",
    search_terms_boost: "formal",
    price_band: "mid",
    store_profile_source: "catalog",
    style_intent: "more_formal",
  };
  const canonical = [
    `collection_handles=${params.collection_handles}`,
    `collection_type=${params.collection_type}`,
    `exclude_handle=${params.exclude_handle}`,
    `product_name=${params.product_name}`,
    `public_id=${params.public_id}`,
    `shop_domain=${params.shop_domain}`,
    `timestamp=${params.timestamp}`,
    `user_message=${params.user_message}`,
    `shopper_gender=${params.shopper_gender}`,
    `chart_gender_scope=${params.chart_gender_scope}`,
    `country_code=${params.country_code}`,
    `occasion_ids=${params.occasion_ids}`,
    `gift_recipient=${params.gift_recipient}`,
    `store_audience=${params.store_audience}`,
    `effective_search_gender=${params.effective_search_gender}`,
    `exclude_handles=${params.exclude_handles}`,
    `sort_price_asc=${params.sort_price_asc}`,
    `search_terms_boost=${params.search_terms_boost}`,
    `price_band=${params.price_band}`,
    `store_profile_source=${params.store_profile_source}`,
    `style_intent=${params.style_intent}`,
  ].join("|");
  params.signature = crypto.createHmac("sha256", "test_secret_123").update(canonical, "utf8").digest("hex");
  const verified = verifyCatalogSearchSignature(params);
  assert.equal(verified.ok, true);
});

test("blind fallback candidate_products.slice(0, 3) and defaultSuggestedFromCandidates are removed", () => {
  const widgetSrc = fs.readFileSync(
    path.resolve("/workspace/repos/omafit/storefront-widget/src/components/TryOnWidget.tsx"),
    "utf8"
  );
  assert.ok(!widgetSrc.includes("candidate_products.slice(0, 3)"), "TryOnWidget must not blindly fall back to candidate_products.slice(0, 3)");
  assert.ok(widgetSrc.includes("styleIntent: 'more_formal'"));
  assert.ok(widgetSrc.includes("styleIntent: 'more_casual'"));
  assert.ok(widgetSrc.includes("styleIntent: 'other_style'"));

  const validateSrc = fs.readFileSync(
    path.resolve("/workspace/repos/omafit/supabase/functions/validate-size/index.ts"),
    "utf8"
  );
  assert.ok(!validateSrc.includes("suggested = defaultSuggestedFromCandidates("), "validate-size must not blindly fall back to defaultSuggestedFromCandidates");
  assert.ok(validateSrc.includes("requestExcludeHandles"));
  assert.ok(validateSrc.includes("style_match_status"));
});

test("normalizeStyleIntent and classifyFormality handle free-text fallbacks", () => {
  assert.equal(normalizeStyleIntent("", "Quero um look mais formal"), "more_formal");
  assert.equal(normalizeStyleIntent("", "Algo mais casual pro dia a dia"), "more_casual");
  assert.equal(normalizeStyleIntent("", "Quero outro estilo diferente"), "other_style");
  assert.equal(classifyFormality({ title: "Blazer Alfaiataria" }), "formal");
  assert.equal(classifyFormality({ title: "Moletom Hoodie" }), "heavy_casual");
  assert.equal(classifyFormality({ title: "Calça Jeans" }), "casual");
});

test("more_casual in formal/structured catalog excludes button-up shirts (Camisa Maroni Preta) and keeps relaxed neutral options (Suéter Preto)", () => {
  const maroniLikeCatalog = [
    {
      handle: "sueter-preto",
      title: "Suéter Preto",
      product_type: "Suéter",
      tags: ["inverno", "masculino"],
    },
    {
      handle: "camisa-maroni-preta",
      title: "Camisa Maroni Preta",
      product_type: "Camisa",
      tags: ["masculino"],
    },
    {
      handle: "calca-alfaiataria-preta",
      title: "Calça Alfaiataria Preta",
      product_type: "Calça",
      tags: ["alfaiataria", "masculino"],
    },
  ];
  assert.equal(classifyFormality(maroniLikeCatalog[1]), "formal");
  assert.equal(classifyFormality(maroniLikeCatalog[0]), "neutral");

  const res = rankStylistCandidatesWithStatus(maroniLikeCatalog, {
    productName: "Sobretudo Maroni Preto",
    collectionType: "outerwear",
    styleIntent: "more_casual",
    targetGender: "male",
  });
  const handles = res.candidates.map((c) => c.handle);
  assert.equal(res.style_match_status, "closest_available");
  assert.ok(handles.includes("sueter-preto"));
  assert.ok(!handles.includes("camisa-maroni-preta"));
  assert.ok(!handles.includes("calca-alfaiataria-preta"));
});

test("validate-size never repeats measurement/size block or mechanical product prefix on follow-up turns", () => {
  const vsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/functions/validate-size/index.ts"),
    "utf8"
  );
  assert.ok(!vsSrc.includes("const followedUp = authoritative"));
  assert.ok(vsSrc.includes("if (firstConsultantTurn && pn && body && !bodyAcknowledgesTryOn(body, pn))"));
  assert.ok(vsSrc.includes("FOLLOW-UP TURN: Do NOT repeat the size recommendation"));
  assert.ok(vsSrc.includes("Never claim a structured/formal anchor piece"));
});
