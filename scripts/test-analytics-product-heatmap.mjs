import assert from "node:assert/strict";
import {
  buildAnalyticsSummary,
  sortSizes,
  normalizeProductId,
  normalizeFitPreference,
} from "../app/analytics-utils.js";

// 1. Canonical size ordering (letters + numeric + mixed)
assert.deepEqual(sortSizes(["XG", "P", "PP", "G", "M", "GG"]), ["PP", "P", "M", "G", "GG", "XG"]);
assert.deepEqual(sortSizes(["42", "36", "34", "46", "38", "40"]), ["34", "36", "38", "40", "42", "46"]);
assert.deepEqual(sortSizes(["40", "M", "36", "P", "GG"]), ["P", "M", "GG", "36", "40"]);

// 2. Product ID normalization (Shopify GID vs numeric)
assert.equal(normalizeProductId("gid://shopify/Product/987654321"), "987654321");
assert.equal(normalizeProductId("987654321"), "987654321");

// 3. Fit preference normalization
assert.deepEqual(normalizeFitPreference(0), { fit: "tight", fitIndex: 0 });
assert.deepEqual(normalizeFitPreference(1), { fit: "regular", fitIndex: 1 });
assert.deepEqual(normalizeFitPreference(2), { fit: "loose", fitIndex: 2 });
assert.deepEqual(normalizeFitPreference("justo"), { fit: "tight", fitIndex: 0 });

// 4. Full 4-block summary aggregation by product
const sessions = [
  {
    product_id: "gid://shopify/Product/101",
    product_title: "Camiseta Básica",
    product_handle: "camiseta-basica",
    product_image_url: "https://cdn.example.com/101.jpg",
    gender: "female",
    height: 165,
    weight: 60,
    recommended_size: "m",
    fit_preference_index: 1,
  },
  {
    product_id: "101",
    product_name: "Camiseta Básica",
    gender: "female",
    height: 169,
    weight: 64,
    recommended_size: "M",
    fit_preference_index: 1,
  },
  {
    product_id: "101",
    gender: "male",
    height: 178,
    weight: 80,
    recommended_size: "G",
    fit_preference_index: 2,
  },
  {
    product_id: "202",
    product_title: "Calça Alfaiataria",
    product_handle: "calca-alfaiataria",
    product_image_url: "https://cdn.example.com/202.jpg",
    gender: "female",
    height: 162,
    weight: 56,
    recommended_size: "38",
    fit_preference_index: 0,
  },
  {
    product_id: "202",
    gender: "female",
    height: 164,
    weight: 58,
    recommended_size: null,
    fit_preference_index: 0,
  },
];

const summary = buildAnalyticsSummary({
  sessions,
  orderMetrics: {
    ordersBefore: 100,
    ordersAfter: 120,
    omafitOrdersAfter: 2,
    omafitRevenueAfter: 459.8,
    returnsBefore: 10,
    returnsAfter: 6,
    installDate: "2026-10-01T00:00:00.000Z",
  },
  ordersByProduct: {
    "gid://shopify/Product/101": 1,
    "202": 1,
  },
  periodDays: 30,
  currency: "BRL",
});

// KPIs
assert.equal(summary.periodDays, 30);
assert.equal(summary.currency, "BRL");
assert.equal(summary.kpis.totalSessions, 5);
assert.equal(summary.kpis.sessionsWithRecommendation, 4);
assert.equal(summary.kpis.recommendationRatePercent, 80);
assert.equal(summary.kpis.omafitOrders, 2);
assert.equal(summary.kpis.omafitConversionPercent, 40);
assert.equal(summary.kpis.omafitRevenue, 459.8);
assert.equal(summary.kpis.returnsRatePercent, 5);
assert.equal(summary.kpis.returnsBeforeRatePercent, 10);
assert.equal(summary.kpis.returnsDeltaPercent, -5);

// Product Heatmap
assert.deepEqual(summary.productHeatmap.sizes, ["M", "G", "38"]);
assert.equal(summary.productHeatmap.maxCount, 2);
assert.equal(summary.productHeatmap.products.length, 2);
assert.equal(summary.productHeatmap.products[0].productId, "101");
assert.equal(summary.productHeatmap.products[0].productTitle, "Camiseta Básica");
assert.equal(summary.productHeatmap.products[0].productImageUrl, "https://cdn.example.com/101.jpg");
assert.equal(summary.productHeatmap.products[0].topSize, "M");
assert.deepEqual(summary.productHeatmap.products[0].cells.M, { count: 2, percent: 66.7 });
assert.deepEqual(summary.productHeatmap.products[0].cells.G, { count: 1, percent: 33.3 });

// Top Products
assert.equal(summary.topProducts[0].productId, "101");
assert.equal(summary.topProducts[0].preferredFit, "regular");
assert.equal(summary.topProducts[0].orders, 1);
assert.equal(summary.topProducts[0].conversionPercent, 33.3);
assert.equal(summary.topProducts[1].productId, "202");
assert.equal(summary.topProducts[1].preferredFit, "tight");
assert.equal(summary.topProducts[1].orders, 1);
assert.equal(summary.topProducts[1].conversionPercent, 50);

// Audience Profile
assert.equal(summary.audienceProfile.totalWithProfile, 5);
assert.equal(summary.audienceProfile.byGender.female.count, 4);
assert.equal(summary.audienceProfile.byGender.male.count, 1);
assert.equal(summary.audienceProfile.byGender.male.avgHeightCm, 178);
assert.equal(summary.audienceProfile.fitPreferenceDistribution.find((f) => f.fit === "tight").count, 2);

console.log("PASS: test-analytics-product-heatmap (all assertions passed)");
