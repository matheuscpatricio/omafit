import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isAllowedTryOnImageUrl } from '../supabase/functions/_shared/image-fetch-allowlist.ts';

// Allowed CDN / platform hosts
assert.equal(isAllowedTryOnImageUrl('https://cdn.shopify.com/s/files/1/photo.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://cdn.shopifycdn.com/s/files/1/photo.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://abc.supabase.co/storage/v1/object/sign/tryon-images/a.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://loja.vtexassets.com/arquivos/ids/123.jpg'), true);
assert.equal(isAllowedTryOnImageUrl('https://omafit.co/img.png'), true);

// Blocked hosts / schemes / credentials
assert.equal(isAllowedTryOnImageUrl('http://cdn.shopify.com/s/files/1/photo.jpg'), false);
assert.equal(isAllowedTryOnImageUrl('https://169.254.169.254/latest/meta-data/'), false);
assert.equal(isAllowedTryOnImageUrl('https://localhost/secret.png'), false);
assert.equal(isAllowedTryOnImageUrl('https://user:pass@cdn.shopify.com/a.jpg'), false);
assert.equal(isAllowedTryOnImageUrl('https://evil.example/a.jpg'), false);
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
