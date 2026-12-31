import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../components/TryOnWidget.tsx', import.meta.url), 'utf8');

describe('provisional/default size never counts as a cart recommendation (Shopify storefront widget)', () => {
  it('main add-to-cart and suggested cards decide from the recommender mode only', () => {
    const uses = src.match(/recommendationMode: [^,\n]+/g) || [];
    expect(uses.length).toBeGreaterThanOrEqual(2);
    for (const u of uses) expect(u).toBe("recommendationMode: sizeRecommendationRef.current?.mode || null");
    expect(src).not.toMatch(/recommendationMode: \(?(calculatedSize|recommendedSize)/);
  });

  it('cart decisions pass the final size stated by the recommendation text', () => {
    const finals = src.match(/finalSize: [^,\n]+/g) || [];
    expect(finals.length).toBeGreaterThanOrEqual(2);
    for (const f of finals) expect(f).toBe('finalSize: sizeRecommendationRef.current?.finalSize || null');
  });

  it('has no "M" fallback feeding the cart decision or displayed sizes', () => {
    expect(src).not.toContain("sizeResult?.size ?? 'M'");
  });

  it('stored try-on cart lines are only kept for a real recommendation with a final size (no fallback "M")', () => {
    const a = src.indexOf('const algoSize = String(');
    expect(a).toBeGreaterThan(-1);
    const block = src.slice(a, src.indexOf(';', src.indexOf(").trim()", a)));
    expect(block).toContain("sizeRecommendationRef.current?.mode === 'single' || sizeRecommendationRef.current?.mode === 'between'");
    expect(block).toContain('sizeRecommendationRef.current.finalSize');
    expect(block).not.toContain('primarySize');
    expect(block).not.toContain("'M'");
    expect(src).toContain('if (jobCtx && algoSize) {');
  });
});
