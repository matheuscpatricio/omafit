import { describe, expect, it } from 'vitest';
import { isAllowedTryOnImageUrl, normalizeTryOnImageUrl } from './image-fetch-allowlist';

describe('isAllowedTryOnImageUrl', () => {
  it('aceita o storage do projeto e CDNs de loja (Shopify, VTEX e Nuvemshop)', () => {
    expect(isAllowedTryOnImageUrl('https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/sign/tryon-images/a.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://cdn.shopify.com/s/files/photo.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://loja.vtexassets.com/arquivos/foto.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://omafit.co/images/garment.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-1024-1024.webp')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-640-0.webp')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://acdn-us.mitiendanube.com/stores/001/234/567/products/item.webp')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://cdn.tiendanube.com/stores/001/products/item.jpg')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://arrascaneta.lojavirtualnuvem.com.br/media/item.webp')).toBe(true);
    expect(isAllowedTryOnImageUrl('https://cdn.nuvemshop.com.br/stores/001/item.webp')).toBe(true);
  });

  it('normaliza URLs http e protocol-relative de CDN Nuvemshop para https', () => {
    const upgradedHttp = normalizeTryOnImageUrl('http://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-640-0.webp');
    const upgradedProtoRel = normalizeTryOnImageUrl('//dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-1024-1024.webp');
    expect(isAllowedTryOnImageUrl(upgradedHttp)).toBe(true);
    expect(isAllowedTryOnImageUrl(upgradedProtoRel)).toBe(true);
  });

  it('recusa endereços internos, spoof de domínio e esquemas que não são https', () => {
    expect(isAllowedTryOnImageUrl('http://lhkgnirolvbmomeduoaj.supabase.co/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('http://dcdn-us.mitiendanube.com/stores/006/994/912/products/a.webp')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://mitiendanube.com.evil.example/a.webp')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://nuvemshop.com.br.evil.example/a.webp')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://evil.example/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://user:pass@cdn.shopify.com/a.jpg')).toBe(false);
    expect(isAllowedTryOnImageUrl('https://user:pass@dcdn-us.mitiendanube.com/a.webp')).toBe(false);
    expect(isAllowedTryOnImageUrl('not a url')).toBe(false);
  });
});
