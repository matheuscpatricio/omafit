import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isAllowedTryOnImageUrl } from '../supabase/functions/_shared/image-fetch-allowlist.ts';

// Allowed CDN / platform hosts
assert.equal(isAllowedTryOnImageUrl('https://cdn.shopify.com/s/files/1/photo.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://cdn.shopifycdn.com/s/files/1/photo.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://abc.supabase.co/storage/v1/object/sign/tryon-images/a.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://loja.vtexassets.com/arquivos/ids/123.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://omafit.co/img.png'), true);
assert.equal(
  isAllowedTryOnImageUrl('https://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-1024-1024.webp'),
  true
);
assert.equal(
  isAllowedTryOnImageUrl('https://dcdn-us.mitiendanube.com/stores/006/994/912/products/s7-1349795_alternate10-c27d4f2f4844f67ecc17742912173638-640-0.webp'),
  true
);
assert.equal(isAllowedTryOnImageUrl('https://acdn-us.mitiendanube.com/stores/1/item.webp'), true);
assert.equal(isAllowedTryOnImageUrl('https://cdn.tiendanube.com/stores/1/item.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://arrascaneta.lojavirtualnuvem.com.br/media/item.webp'), true);
assert.equal(isAllowedTryOnImageUrl('https://cdn.nuvemshop.com.br/stores/1/item.webp'), true);

// Blocked hosts / schemes / credentials
assert.equal(isAllowedTryOnImageUrl('http://cdn.shopify.com/s/files/1/photo.jpg'), false);
assert.equal(isAllowedTryOnImageUrl('https://169.254.169.254/latest/meta-data/'), false);
assert.equal(isAllowedTryOnImageUrl('https://localhost/secret.png'), false);
assert.equal(isAllowedTryOnImageUrl('https://user:pass@cdn.shopify.com/a.jpg'), false);
assert.equal(isAllowedTryOnImageUrl('https://evil.example/a.jpg'), false);
assert.equal(isAllowedTryOnImageUrl('http://dcdn-us.mitiendanube.com/stores/006/994/912/products/a.webp'), false);
assert.equal(isAllowedTryOnImageUrl('https://mitiendanube.com.evil.example/a.webp'), false);
assert.equal(isAllowedTryOnImageUrl('https://user:pass@dcdn-us.mitiendanube.com/a.webp'), false);
assert.equal(isAllowedTryOnImageUrl('not-a-url'), false);

// Verify Edge Functions wire allowlist and widget binding
const tryonSrc = fs.readFileSync(new URL('../supabase/functions/tryon/index.ts', import.meta.url), 'utf8');
assert.match(tryonSrc, /isAllowedTryOnImageUrl\(modelImageUrl\)/);
assert.match(tryonSrc, /isAllowedTryOnImageUrl\(garmentImageUrl\)/);
assert.doesNotMatch(tryonSrc, /const \{ data: allWidgets \}/);
assert.ok(
  tryonSrc.indexOf("from('widget_keys')") < tryonSrc.indexOf("Uploading binary model image"),
  'tryon must validate widget_keys before uploading images'
);

const mpSrc = fs.readFileSync(new URL('../supabase/functions/tryon/mediapipe-helper.ts', import.meta.url), 'utf8');
assert.match(mpSrc, /isAllowedTryOnImageUrl\(imageUrl\)/);

const uploadSrc = fs.readFileSync(new URL('../supabase/functions/tryon-upload-url/index.ts', import.meta.url), 'utf8');
assert.match(uploadSrc, /widget_keys/);
assert.match(uploadSrc, /Unsupported image type/);

const vsSrc = fs.readFileSync(new URL('../supabase/functions/validate-size/index.ts', import.meta.url), 'utf8');
assert.match(vsSrc, /bindRequestToActiveWidget/);

const vfSrc = fs.readFileSync(new URL('../supabase/functions/validate-footwear-chat/index.ts', import.meta.url), 'utf8');
assert.match(vfSrc, /bindRequestToActiveWidget/);

const tfSrc = fs.readFileSync(new URL('../supabase/functions/track-footwear-tryon/index.ts', import.meta.url), 'utf8');
assert.match(tfSrc, /existingSession\.user_id === effectiveUserId/);

console.log('image-fetch-allowlist.test.mjs: OK');
