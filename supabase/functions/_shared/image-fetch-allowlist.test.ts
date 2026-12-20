import { describe, expect, it } from 'vitest';
import { isAllowedTryOnImageUrl } from './image-fetch-allowlist';

describe('isAllowedTryOnImageUrl', () => {
  it('aceita o storage do projeto e CDNs de loja', () => {
    expect(isAllowedTryOnImageUrl('https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/sign/tryon-images/a.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://cdn.shopify.com/s/files/photo.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://loja.vtexassets.com/arquivos/foto.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://omafit.co/images/garment.jpg')).toBe(true);
  });

  it('recusa endereços internos e esquemas que não são https', () => {
    expect(isAllowedTryOnImageUrl('http://lhkgnirolvbmomeduoaj.supabase.co/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://evil.example/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://user:pass@cdn.shopify.com/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('not a url')).toBe(false);
  });
});
