import sharp from "sharp";

export const WIDGET_UPLOAD_CACHE_CONTROL = "max-age=31536000";

const LOGO_MAX_WIDTH = 480;
const LOGO_MAX_HEIGHT = 160;
const LOGO_WEBP_QUALITY = 85;

const HERO_MAX_WIDTH = 1600;
const HERO_MAX_HEIGHT = 1200;
const HERO_WEBP_QUALITY = 80;

export class InvalidWidgetImageError extends Error {
  constructor(message = "invalid_image", options) {
    super(message, options);
    this.name = "InvalidWidgetImageError";
    this.code = "invalid_image";
  }
}

/**
 * Optimizes merchant-uploaded widget logo or Editorial (hero) background image
 * into WebP on the server. SVG logos are preserved intact.
 *
 * @param {Buffer|Uint8Array} input
 * @param {{ kind?: "logo" | "hero" | string, contentType?: string }} [options]
 * @returns {Promise<{ buffer: Buffer, contentType: string, extension: string }>}
 */
export async function optimizeWidgetUploadImage(input, options = {}) {
  const inputBuffer = Buffer.isBuffer(input)
    ? input
    : input instanceof Uint8Array
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : null;

  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new InvalidWidgetImageError("Image buffer is empty");
  }

  const kind = options.kind === "hero" ? "hero" : "logo";
  const normalizedType = String(options.contentType || "")
    .toLowerCase()
    .split(";")[0]
    .trim();

  if (kind === "logo" && normalizedType === "image/svg+xml") {
    const text = inputBuffer.toString("utf8");
    if (!/<svg[\s>]/i.test(text)) {
      throw new InvalidWidgetImageError("Invalid SVG image");
    }
    return {
      buffer: inputBuffer,
      contentType: "image/svg+xml",
      extension: "svg",
    };
  }

  try {
    const pipeline = sharp(inputBuffer, { failOn: "error" }).rotate();

    if (kind === "hero") {
      const buffer = await pipeline
        .resize({
          width: HERO_MAX_WIDTH,
          height: HERO_MAX_HEIGHT,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: HERO_WEBP_QUALITY })
        .toBuffer();

      return {
        buffer,
        contentType: "image/webp",
        extension: "webp",
      };
    }

    const buffer = await pipeline
      .resize({
        width: LOGO_MAX_WIDTH,
        height: LOGO_MAX_HEIGHT,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: LOGO_WEBP_QUALITY, alphaQuality: 100 })
      .toBuffer();

    return {
      buffer,
      contentType: "image/webp",
      extension: "webp",
    };
  } catch (error) {
    throw new InvalidWidgetImageError("Invalid or corrupted image file", { cause: error });
  }
}
