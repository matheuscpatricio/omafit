import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Buffer } from "node:buffer";
import ts from "typescript";
import {
  classifyGarmentSlot,
  rankStylistCandidatesWithStatus as rank,
} from "../app/widget-outfit-score.server.js";
import { resolveCatalogAnchorMetadata } from "../app/widget-catalog-search.server.js";

const fixture = JSON.parse(
  fs.readFileSync(new URL("./fixtures/maroni-products.json", import.meta.url), "utf8"),
);
const helperSource = fs.readFileSync(
  new URL("../storefront-widget/src/utils/diversifyStylistCards.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { diversifyStylistCards } = await import(
  "data:text/javascript;base64," + Buffer.from(compiled).toString("base64")
);
const eq = (a, b) => assert.deepEqual(a, b);
const ok = (a) => assert.ok(a);

const fixtureCatalog = fixture.products;
const inStock = fixtureCatalog.filter((p) => p.in_stock);
const slots = (list) => list.map((p) => p.garment_slot);
const byHandle = (handle) => fixtureCatalog.find((p) => p.handle === handle);
const anchorParams = (handle, extra = {}) => ({
  product_name: byHandle(handle).title,
  exclude_handle: handle,
  collection_type: "upper",
  ...extra,
});
const cards = (handles) => handles.map((handle) => ({ handle, rationale: "original" }));
const finalCards = (selected, candidates) =>
  diversifyStylistCards(
    cards(selected),
    candidates,
    (handle) => ({ handle, rationale: "replacement" }),
  );

test("MARONI fixture contains the 20 catalog products", () => {
  eq(fixtureCatalog.length, 20);
  eq(new Set(fixtureCatalog.map((p) => p.handle)).size, 20);
  eq(fixtureCatalog.every((p) => classifyGarmentSlot(p) !== "unknown"), true);
});

test("Sobretudo Maroni Preto leads with distinct complementary slots", () => {
  for (const catalog of [fixtureCatalog, inStock]) {
    const res = rank(catalog, anchorParams("sobretudo-maroni-preto"));
    eq(res.anchor_slot, "outerwear");
    const first = res.candidates.slice(0, 3);
    eq(first.length, 3);
    ok(slots(first).includes("top"));
    ok(slots(first).includes("bottom"));
    eq(slots(first).includes("outerwear"), false);
    eq(new Set(slots(first.slice(0, 2))).size, 2);

    const shown = finalCards(
      ["camisa-maroni-branca", "sueter-maroni-branco", "ralph-lauren"],
      res.candidates,
    );
    eq(shown.length, 3);
    ok(slots(shown.map((card) => res.candidates.find((p) => p.handle === card.handle))).includes("bottom"));
    eq(shown[0].rationale, "original");
    eq(shown[0].handle, "camisa-maroni-branca");
  }

  const full = rank(fixtureCatalog, anchorParams("sobretudo-maroni-preto"));
  eq(new Set(slots(full.candidates.slice(0, 3))).size, 3);
  const shown = finalCards(
    ["camisa-maroni-branca", "sueter-maroni-branco", "ralph-lauren"],
    full.candidates,
  );
  eq(slots(shown.map((card) => full.candidates.find((p) => p.handle === card.handle))).sort(), [
    "bottom",
    "one-piece",
    "top",
  ]);
});

test("Camisa Maroni Preta never recommends tops", () => {
  for (const style_intent of ["", "more_formal", "more_casual", "other_style"]) {
    for (const catalog of [fixtureCatalog, inStock]) {
      const res = rank(catalog, anchorParams("camisa-maroni-preta", { style_intent }));
      eq(res.anchor_slot, "top");
      ok(!slots(res.candidates).includes("top"));
    }
  }
});

test("anchor classification uses handle, product type and tags when the title is generic", () => {
  const generic = { product_name: "Modelo Aurora", collection_type: "upper" };
  const cases = [
    [{ ...generic, exclude_handle: "camisa-maroni-branca" }, "top"],
    [{ ...generic, product_type: "Calça" }, "bottom"],
    [{ ...generic, product_tags: ["sobretudo"] }, "outerwear"],
    [{ ...generic, product_tags: "vestido, verão" }, "one-piece"],
    [{ ...generic, exclude_handle: "calca-alfaiataria-preta" }, "bottom"],
  ];
  for (const [params, expected] of cases) {
    const res = rank(fixtureCatalog, params);
    eq(res.anchor_slot, expected);
  }

  const fromHandle = rank(fixtureCatalog, {
    ...generic,
    exclude_handle: "calca-alfaiataria-preta",
  });
  ok(!slots(fromHandle.candidates).includes("bottom"));
});

test("unknown candidates are demoted and fill only when known candidates are insufficient", () => {
  const unknown = ["aurora", "brisa", "celeste", "dourado"].map((handle) => ({
    handle,
    title: handle,
    tags: ["branco"],
    in_stock: true,
  }));
  unknown[0].title = "Aurora Branca";

  const full = rank([...unknown, ...fixtureCatalog], anchorParams("camisa-maroni-preta"));
  ok(!slots(full.candidates).includes("unknown"));

  // Only two known complementary products are in stock, so one unknown fills the gap.
  const available = rank([...unknown, ...inStock], anchorParams("camisa-maroni-preta"));
  eq(slots(available.candidates), ["bottom", "outerwear", "unknown"]);

  const one = rank(
    [...unknown, byHandle("calca-alfaiataria-preta")],
    anchorParams("camisa-maroni-preta"),
  );
  eq(slots(one.candidates), ["bottom", "unknown", "unknown"]);

  const two = rank(
    [...unknown, byHandle("calca-alfaiataria-preta"), byHandle("sobretudo-maroni-preto")],
    anchorParams("camisa-maroni-preta"),
  );
  eq(slots(two.candidates), ["bottom", "outerwear", "unknown"]);
});

test("a catalog containing only unknown candidates still returns suggestions", () => {
  const unknown = fixtureCatalog
    .filter((p) => classifyGarmentSlot(p) !== "non-garment")
    .slice(0, 4)
    .map((p, i) => ({
      handle: "modelo-" + (i + 1),
      title: "Modelo " + (i + 1),
      product_type: "",
      tags: [],
      in_stock: true,
    }));
  for (const style_intent of ["", "more_formal", "more_casual", "other_style"]) {
    const res = rank(unknown, {
      product_name: "Modelo Aurora",
      exclude_handle: "modelo-aurora",
      collection_type: "upper",
      style_intent,
    });
    eq(res.candidates.length, 4);
    ok(res.style_match_status !== "no_match");
    const selected = res.candidates.slice(0, 3).map((p) => p.handle);
    eq(finalCards(selected, res.candidates).map((p) => p.handle), selected);
  }
});

test("fewer distinct slots repeat slots and preserve the previous card count", () => {
  const bottoms = fixtureCatalog.filter((p) => classifyGarmentSlot(p) === "bottom");
  const res = rank(bottoms, anchorParams("camisa-maroni-preta"));
  eq(slots(res.candidates), ["bottom", "bottom", "bottom"]);
  const selected = res.candidates.map((p) => p.handle);
  eq(finalCards(selected, res.candidates).map((p) => p.handle), selected);

  const available = rank(inStock, anchorParams("sobretudo-maroni-preto"));
  const shown = finalCards(
    ["calca-alfaiataria-preta", "camisa-maroni-branca", "sueter-maroni-branco"],
    available.candidates,
  );
  eq(shown.map((p) => p.handle), [
    "calca-alfaiataria-preta",
    "camisa-maroni-branca",
    "sueter-maroni-branco",
  ]);

  eq(finalCards(["camisa-maroni-branca"], available.candidates).length, 1);
  eq(finalCards([], available.candidates).length, 0);
});

test("final cards prefer known complementary products over unknown ones", () => {
  const res = rank(
    [
      { handle: "aurora", title: "Aurora", in_stock: true },
      byHandle("calca-alfaiataria-preta"),
      byHandle("sobretudo-maroni-preto"),
    ],
    anchorParams("camisa-maroni-preta"),
  );
  const shown = finalCards(["aurora", "calca-alfaiataria-preta"], res.candidates);
  eq(shown.map((p) => p.handle), ["sobretudo-maroni-preto", "calca-alfaiataria-preta"]);
});

test("Shopify anchor metadata is loaded by handle and lookup failures fall back", async () => {
  const admin = {
    graphql: async (_query, options) => {
      assert.equal(options.variables.handle, "aurora");
      return {
        json: async () => ({
          data: {
            productByHandle: {
              title: "Aurora",
              handle: "aurora",
              productType: "Calça",
              tags: ["verão"],
            },
          },
        }),
      };
    },
  };
  assert.deepEqual(await resolveCatalogAnchorMetadata(admin, "aurora"), {
    title: "Aurora",
    product_type: "Calça",
    product_tags: ["verão"],
  });
  assert.equal(await resolveCatalogAnchorMetadata(admin, ""), null);

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failing = { graphql: async () => { throw new Error("unavailable"); } };
    assert.equal(await resolveCatalogAnchorMetadata(failing, "aurora"), null);
  } finally {
    console.warn = originalWarn;
  }
});
