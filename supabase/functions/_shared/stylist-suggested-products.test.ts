import { describe, expect, it } from "vitest";
import {
  neutralStylistRationale,
  rationaleMatchesCandidate,
  resolveCandidateHandleFromGptToken,
  sanitizeSuggestedProducts,
  type StylistCandidateProduct,
} from "./stylist-suggested-products";

const CATALOG: StylistCandidateProduct[] = [
  { handle: "sueter-maroni-branco", title: "Suéter Maroni Branco" },
  { handle: "ralph-lauren", title: "Suéter Preto" },
  { handle: "calca-alfaiataria-preta", title: "Calca Alfaiataria Preta" },
  { handle: "calca-alfaiataria", title: "Calça Alfaiataria" },
  { handle: "camisa-maroni-branca", title: "Camisa Maroni Branca" },
  { handle: "camisa-maroni-preta", title: "Camisa Maroni Preta" },
];

describe("stylist-suggested-products", () => {
  it("replaces rationale with neutral fallback when it names a different candidate product", () => {
    const out = sanitizeSuggestedProducts(
      [
        {
          handle: "sueter-maroni-branco",
          rationale: "O Suéter Preto mantém o visual coeso e estiloso.",
        },
        {
          handle: "calca-alfaiataria-preta",
          rationale: "A Calça Alfaiataria Preta traz sofisticação ao look.",
        },
        {
          handle: "camisa-maroni-branca",
          rationale: "A Camisa Maroni Branca adiciona um contraste elegante.",
        },
      ],
      CATALOG,
      [],
      "pt"
    );

    expect(out).toEqual([
      {
        handle: "sueter-maroni-branco",
        rationale: neutralStylistRationale("pt"),
      },
      {
        handle: "calca-alfaiataria-preta",
        rationale: "A Calça Alfaiataria Preta traz sofisticação ao look.",
      },
      {
        handle: "camisa-maroni-branca",
        rationale: "A Camisa Maroni Branca adiciona um contraste elegante.",
      },
    ]);
  });

  it("catches conflicting garment+color even when the other product is not in candidates", () => {
    const partialCatalog: StylistCandidateProduct[] = [
      { handle: "sueter-maroni-branco", title: "Suéter Maroni Branco" },
    ];
    expect(
      rationaleMatchesCandidate(
        "O Suéter Preto mantém o visual coeso e estiloso.",
        partialCatalog[0],
        partialCatalog
      )
    ).toBe(false);
    expect(
      rationaleMatchesCandidate(
        "O Suéter Maroni Preto combina com o look.",
        partialCatalog[0],
        partialCatalog
      )
    ).toBe(false);
  });

  it("allows mentioning another garment's color for contrast without false positives", () => {
    const shirt = CATALOG[4]; // Camisa Maroni Branca
    expect(
      rationaleMatchesCandidate(
        "A Camisa Maroni Branca cria ótimo contraste com o sobretudo preto.",
        shirt,
        CATALOG
      )
    ).toBe(true);
    expect(
      rationaleMatchesCandidate(
        "A camisa combina com preto e traz leveza ao visual.",
        shirt,
        CATALOG
      )
    ).toBe(true);
  });

  it("does not false-positive when a sibling candidate title is a prefix of the target title", () => {
    const pants = CATALOG[2]; // Calca Alfaiataria Preta (sibling: Calça Alfaiataria)
    expect(
      rationaleMatchesCandidate(
        "A Calça Alfaiataria Preta traz sofisticação ao look.",
        pants,
        CATALOG
      )
    ).toBe(true);
  });

  it("uses localized neutral fallback for es and en", () => {
    const es = sanitizeSuggestedProducts(
      [{ handle: "sueter-maroni-branco", rationale: "El Suéter Preto combina muy bien." }],
      CATALOG,
      [],
      "es"
    );
    expect(es[0].rationale).toBe(neutralStylistRationale("es"));

    const en = sanitizeSuggestedProducts(
      [{ handle: "sueter-maroni-branco", rationale: "The Suéter Preto keeps it sharp." }],
      CATALOG,
      [],
      "en"
    );
    expect(en[0].rationale).toBe(neutralStylistRationale("en"));
  });

  it("resolves exact handles and accent-folded titles, while refusing ambiguous substrings", () => {
    expect(resolveCandidateHandleFromGptToken("ralph-lauren", CATALOG)).toBe("ralph-lauren");
    expect(resolveCandidateHandleFromGptToken("Sueter Preto", CATALOG)).toBe("ralph-lauren");
    expect(resolveCandidateHandleFromGptToken("Sueter", CATALOG)).toBeNull();
  });
});
