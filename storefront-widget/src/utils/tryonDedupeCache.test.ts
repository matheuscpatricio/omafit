import { describe, expect, it } from 'vitest';
import { computeBlobSha256 } from '../services/tryonImagePrep';
import {
  buildTryOnDedupeKey,
  canonicalizeGarmentUrlForCache,
  getTryOnDedupeCutoffIso,
  normalizeClientImageHash,
} from '../../../supabase/functions/_shared/tryon-cache';

describe('tryon deduplication cache helpers', () => {
  it('computes deterministic sha256 hex for identical photo blobs', async () => {
    const a = new Blob(['shopper-photo-1024'], { type: 'image/jpeg' });
    const b = new Blob(['shopper-photo-1024'], { type: 'image/jpeg' });
    const c = new Blob(['shopper-photo-other'], { type: 'image/jpeg' });

    const hashA = await computeBlobSha256(a);
    const hashB = await computeBlobSha256(b);
    const hashC = await computeBlobSha256(c);

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
  });

  it('strips volatile resize/signature query params while preserving variant params', () => {
    const urlA = 'https://cdn.shopify.com/s/files/1/shirt.jpg?v=123&width=1024&quality=75&token=abc';
    const urlB = 'https://cdn.shopify.com/s/files/1/shirt.jpg?token=xyz&v=123&w=800&format=webp';
    const urlC = 'https://cdn.shopify.com/s/files/1/shirt.jpg?v=999&width=1024';

    expect(canonicalizeGarmentUrlForCache(urlA)).toBe(canonicalizeGarmentUrlForCache(urlB));
    expect(canonicalizeGarmentUrlForCache(urlA)).not.toBe(canonicalizeGarmentUrlForCache(urlC));
  });

  it('isolates dedupe keys by store scope, photo hash, product, and category', async () => {
    const photoHash = 'a'.repeat(64);
    const base = await buildTryOnDedupeKey({
      scopeKey: 'loja-a.myshopify.com',
      photoHash,
      productId: 'prod-1',
      garmentImageUrl: 'https://cdn.shopify.com/shirt.jpg?v=1&width=1024',
      category: 'tops',
    });
    const sameDifferentQuery = await buildTryOnDedupeKey({
      scopeKey: 'LOJA-A.myshopify.com',
      photoHash: photoHash.toUpperCase(),
      productId: 'prod-1',
      garmentImageUrl: 'https://cdn.shopify.com/shirt.jpg?v=1&width=800&q=70',
      category: 'tops',
    });
    const otherStore = await buildTryOnDedupeKey({
      scopeKey: 'loja-b.myshopify.com',
      photoHash,
      productId: 'prod-1',
      garmentImageUrl: 'https://cdn.shopify.com/shirt.jpg?v=1&width=1024',
      category: 'tops',
    });
    const otherCategory = await buildTryOnDedupeKey({
      scopeKey: 'loja-a.myshopify.com',
      photoHash,
      productId: 'prod-1',
      garmentImageUrl: 'https://cdn.shopify.com/shirt.jpg?v=1&width=1024',
      category: 'bottoms',
    });

    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(base).toBe(sameDifferentQuery);
    expect(base).not.toBe(otherStore);
    expect(base).not.toBe(otherCategory);
  });

  it('rejects malformed client hashes and calculates 7-day cutoff', () => {
    expect(normalizeClientImageHash('not-a-hash')).toBeNull();
    expect(normalizeClientImageHash('F'.repeat(64))).toBe('f'.repeat(64));
    const cutoff = getTryOnDedupeCutoffIso(7, Date.UTC(2026, 11, 27, 12, 0, 0));
    expect(cutoff).toBe('2026-12-20T12:00:00.000Z');
  });
});
