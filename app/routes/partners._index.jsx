export { headers } from "../security-headers.js";
import { useLoaderData, useRevalidator } from "react-router";
import { requirePartnersAuth } from "../partners-auth.server";
import { fetchPartnersDashboardStats } from "../partners-dashboard.server";
import { isShopifyPartnersApiConfigured } from "../shopify-partners-api.server";
import { getZohoMailDeliveryMode, isZohoMailConfigured } from "../zoho-mail.server";
import { getCarouselGeneratorStatus } from "../partners-carousel.server";
import { isInstagramPublishConfigured } from "../partners-instagram-publish.server";
import {
  isInstagramApiConfigured,
  isYoutubeApiConfigured,
} from "../partners-social.server";
import { PartnersDashboard } from "../components/partners/PartnersDashboard";

export const loader = async ({ request }) => {
  await requirePartnersAuth(request);
  const stats = await fetchPartnersDashboardStats();
  const carouselStatus = getCarouselGeneratorStatus();
  return {
    stats,
    partnersApiConfigured: isShopifyPartnersApiConfigured(),
    zohoMailConfigured: isZohoMailConfigured(),
    zohoMailMode: getZohoMailDeliveryMode(),
    openaiConfigured: carouselStatus.openaiConfigured,
    copyModel: carouselStatus.copyModel,
    imageModel: carouselStatus.imageModel,
    youtubeApiConfigured: isYoutubeApiConfigured(),
    instagramApiConfigured: isInstagramApiConfigured(),
    instagramPublishConfigured: isInstagramPublishConfigured(),
  };
};

export default function PartnersDashboardPage() {
  const data = useLoaderData();
  const revalidator = useRevalidator();
  return <PartnersDashboard {...data} onRefresh={() => revalidator.revalidate()} />;
}
