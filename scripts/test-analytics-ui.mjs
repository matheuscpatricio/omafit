import assert from "node:assert/strict";
import {
  filterHeatmapProducts,
  formatAnalyticsCurrency,
  formatFitLabel,
  formatPercent,
  getAnalyticsCopy,
  getHeatmapCellStyle,
  normalizePeriodDays,
} from "../app/utils/analytics-ui.js";

// 1. Period normalization
assert.equal(normalizePeriodDays("7"), 7);
assert.equal(normalizePeriodDays(30), 30);
assert.equal(normalizePeriodDays("90"), 90);
assert.equal(normalizePeriodDays("365"), 30);
assert.equal(normalizePeriodDays("invalid"), 30);

// 2. Heatmap color intensity scale
const zeroCell = getHeatmapCellStyle(0, 10);
assert.equal(zeroCell.intensity, 0);
assert.equal(zeroCell.backgroundColor, "#F6F6F7");

const lowCell = getHeatmapCellStyle(1, 10);
assert.equal(lowCell.backgroundColor, "#EEF2FF");

const midCell = getHeatmapCellStyle(4, 10);
assert.equal(midCell.backgroundColor, "#C7D2FE");

const highCell = getHeatmapCellStyle(6, 10);
assert.equal(highCell.backgroundColor, "#818CF8");
assert.equal(highCell.color, "#FFFFFF");

const maxCell = getHeatmapCellStyle(10, 10);
assert.equal(maxCell.backgroundColor, "#4338CA");
assert.equal(maxCell.color, "#FFFFFF");

// 3. Product search & Top 15 vs All filtering
const mockProducts = Array.from({ length: 20 }, (_, i) => ({
  productId: `p_${i + 1}`,
  productTitle: i === 18 ? "Jaqueta Jeans Vintage" : `Camiseta Básica ${i + 1}`,
  productHandle: i === 18 ? "jaqueta-jeans-vintage" : `camiseta-${i + 1}`,
}));
assert.equal(filterHeatmapProducts(mockProducts, "", "top15").length, 15);
assert.equal(filterHeatmapProducts(mockProducts, "", "all").length, 20);
const searchResult = filterHeatmapProducts(mockProducts, "jaqueta", "top15");
assert.equal(searchResult.length, 1);
assert.equal(searchResult[0].productId, "p_19");

// 4. i18n copy & fit labels
const pt = getAnalyticsCopy("pt-BR");
const en = getAnalyticsCopy("en-US");
const es = getAnalyticsCopy("es-AR");
assert.equal(formatFitLabel("tight", 0, pt), "Justo");
assert.equal(formatFitLabel("regular", 1, en), "Regular");
assert.equal(formatFitLabel("loose", 2, es), "Holgado");
assert.equal(formatFitLabel(null, null, pt), "—");

// 5. Formatting helpers
assert.equal(formatPercent(12.34, 1), "12.3");
assert.equal(formatPercent(25, 1), "25");
assert.equal(formatPercent(null), null);
assert.ok(formatAnalyticsCurrency(1234.5, "BRL", "pt-BR").includes("1.234"));

console.log("test-analytics-ui.mjs: ALL PASSED");
