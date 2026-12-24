/* eslint-env node */
/* global globalThis */
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  InvalidWidgetImageError,
  optimizeWidgetUploadImage,
  WIDGET_UPLOAD_CACHE_CONTROL,
} from "../app/widget-image-optimizer.server.js";
import { storageUpload } from "../app/ar-eyewear.server.js";

// 1. Oversized transparent PNG logo -> resized inside 480x160 WebP preserving alpha
{
  const rawPng = await sharp({
    create: {
      width: 1200,
      height: 600,
      channels: 4,
      background: { r: 220, g: 38, b: 38, alpha: 0.5 },
    },
  })
    .png()
    .toBuffer();

  const result = await optimizeWidgetUploadImage(rawPng, {
    kind: "logo",
    contentType: "image/png",
  });

  assert.equal(result.contentType, "image/webp");
  assert.equal(result.extension, "webp");
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.hasAlpha, true);
  assert.ok(meta.width <= 480, `logo width ${meta.width} > 480`);
  assert.ok(meta.height <= 160, `logo height ${meta.height} > 160`);
  assert.equal(meta.width, 320);
  assert.equal(meta.height, 160);
}

// 2. Small logo is never enlarged
{
  const smallPng = await sharp({
    create: {
      width: 120,
      height: 40,
      channels: 4,
      background: { r: 15, g: 23, b: 42, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

  const result = await optimizeWidgetUploadImage(smallPng, {
    kind: "logo",
    contentType: "image/png",
  });
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 120);
  assert.equal(meta.height, 40);
}

// 3. Oversized hero JPEG -> resized inside 1600x1200 WebP
{
  const rawJpg = await sharp({
    create: {
      width: 2400,
      height: 1800,
      channels: 3,
      background: { r: 30, g: 41, b: 59 },
    },
  })
    .jpeg({ quality: 95 })
    .toBuffer();

  const result = await optimizeWidgetUploadImage(rawJpg, {
    kind: "hero",
    contentType: "image/jpeg",
  });

  assert.equal(result.contentType, "image/webp");
  assert.equal(result.extension, "webp");
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 1600);
  assert.equal(meta.height, 1200);
}

// 4. Small hero is never enlarged
{
  const smallHero = await sharp({
    create: {
      width: 800,
      height: 600,
      channels: 3,
      background: { r: 20, g: 20, b: 20 },
    },
  })
    .jpeg()
    .toBuffer();

  const result = await optimizeWidgetUploadImage(smallHero, {
    kind: "hero",
    contentType: "image/jpeg",
  });
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 600);
}

// 5. SVG logo is preserved intact
{
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 30"><rect width="100" height="30"/></svg>');
  const result = await optimizeWidgetUploadImage(svg, {
    kind: "logo",
    contentType: "image/svg+xml",
  });
  assert.equal(result.contentType, "image/svg+xml");
  assert.equal(result.extension, "svg");
  assert.deepEqual(result.buffer, svg);
}

// 6. Corrupted image bytes throw InvalidWidgetImageError
{
  await assert.rejects(
    () =>
      optimizeWidgetUploadImage(Buffer.from("not-an-image-at-all"), {
        kind: "logo",
        contentType: "image/png",
      }),
    (err) => err instanceof InvalidWidgetImageError,
  );
  await assert.rejects(
    () =>
      optimizeWidgetUploadImage(Buffer.alloc(0), {
        kind: "hero",
        contentType: "image/jpeg",
      }),
    (err) => err instanceof InvalidWidgetImageError,
  );
}

// 7. storageUpload sends cache-control header when options.cacheControl is passed
{
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;
  let capturedHeaders = null;

  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  globalThis.fetch = async (_url, init) => {
    capturedHeaders = init?.headers || null;
    return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
  };

  try {
    await storageUpload("Video banner", "widget-logos/shop/test.webp", Buffer.from("webp"), "image/webp", {
      cacheControl: WIDGET_UPLOAD_CACHE_CONTROL,
    });
    assert.equal(capturedHeaders["cache-control"], "max-age=31536000");
    assert.equal(capturedHeaders["Content-Type"], "image/webp");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
}

console.log("widget image optimizer ok");
