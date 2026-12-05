export { headers } from "../security-headers.js";
import { requirePartnersAuth } from "../partners-auth.server";
import {
  generatePartnersCarousel,
  humanizeCarouselError,
} from "../partners-carousel.server";

export async function action({ request }) {
  await requirePartnersAuth(request);

  if (request.method !== "POST") {
    return Response.json({ success: false, error: "method_not_allowed" }, { status: 405 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const theme = String(body.theme || "").trim();
    const description = String(body.description || "").trim();
    const imagePrompt = String(body.imagePrompt || "").trim();
    const referenceImage = body.referenceImage ? String(body.referenceImage) : null;

    if (!theme) {
      return Response.json({ success: false, error: "theme_required" }, { status: 400 });
    }
    if (!description) {
      return Response.json({ success: false, error: "description_required" }, { status: 400 });
    }

    const result = await generatePartnersCarousel({
      theme,
      description,
      imagePrompt,
      referenceImage,
    });
    return Response.json(result);
  } catch (err) {
    console.error("[api.partners.social-carousel]", err);
    const code = err?.message || "generation_failed";
    const status =
      code === "openai_required"
        ? 503
        : code === "openai_copy_failed" || code.startsWith("openai_copy_failed:")
          ? 502
          : code === "openai_image_failed" ||
              code.startsWith("openai_image_failed") ||
              code.startsWith("openai_image")
            ? 502
            : 500;
    return Response.json(
      {
        success: false,
        error: humanizeCarouselError(code),
        errorCode: code.split(":")[0],
        detail: code.includes(":") ? code.slice(code.indexOf(":") + 1) : null,
      },
      { status },
    );
  }
}
