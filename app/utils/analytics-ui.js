/**
 * Helpers puros e i18n (pt-BR / en / es) para a nova página de Dados (Analytics)
 * com mapa de calor por produto (Produto × Tamanho).
 */

const COPY = {
  "pt-BR": {
    pageTitle: "Dados",
    pageSubtitle: "Desempenho do provador virtual e demanda real por produto e tamanho.",
    period7: "Últimos 7 dias",
    period30: "Últimos 30 dias",
    period90: "Últimos 90 dias",
    reload: "Atualizar",
    loading: "Carregando dados...",
    errorLoad: "Não foi possível carregar os dados de analytics.",
    noData: "Ainda não há provas registradas neste período.",
    kpiSessions: "Provas",
    kpiSessionsSub: (pct) => (pct != null ? `${pct}% com recomendação` : "Sem recomendações no período"),
    kpiOrders: "Pedidos atribuídos",
    kpiOrdersSub: (pct) => (pct != null ? `${pct}% de conversão` : "Sem conversão calculada"),
    kpiRevenue: "Receita atribuída",
    kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} pedidos totais na loja` : "Pedidos via Omafit"),
    kpiReturns: "Devoluções / Trocas",
    kpiReturnsSub: (rate, delta) => {
      const parts = [];
      if (rate != null) parts.push(`${rate}% dos pedidos`);
      if (delta != null) {
        const sign = delta > 0 ? "+" : "";
        parts.push(`${sign}${delta}% vs antes`);
      }
      return parts.length > 0 ? parts.join(" · ") : "Sem devoluções no período";
    },
    heatmapTitle: "Mapa de calor: Produto × Tamanho",
    heatmapSubtitle: "Veja rapidamente quais tamanhos têm maior demanda em cada peça para planejar reposição de grade.",
    heatmapSearchPlaceholder: "Buscar produto...",
    heatmapTop15: "Top 15",
    heatmapAll: "Todos",
    heatmapProductCol: "Produto",
    heatmapTotalCol: "Total",
    heatmapEmpty: "Nenhuma recomendação por produto encontrada para este filtro.",
    heatmapLegendLow: "Menor demanda",
    heatmapLegendHigh: "Maior demanda",
    heatmapTopSizeLabel: "Líder",
    rankingTitle: "Ranking de Produtos",
    rankingSubtitle: "Compare volume de provas, tamanho líder, ajuste preferido e conversão por peça.",
    rankingProduct: "Produto",
    rankingSessions: "Provas",
    rankingTopSize: "Tamanho mais pedido",
    rankingPreferredFit: "Ajuste preferido",
    rankingOrdersConv: "Pedidos / Conversão",
    rankingEmpty: "Nenhum produto provado neste período.",
    audienceTitle: "Perfil do Público",
    audienceSubtitle: (n) =>
      n > 0 ? `Baseado em ${n} sessões com medidas preenchidas no período.` : "Sem perfil de medidas neste período.",
    audienceSizes: "Distribuição de tamanhos",
    audienceFit: "Preferência de ajuste",
    audienceGender: "Médias por gênero",
    genderFemale: "Feminino",
    genderMale: "Masculino",
    avgHeight: "Altura média",
    avgWeight: "Peso médio",
    fitTight: "Justo",
    fitRegular: "Regular",
    fitLoose: "Largo",
    noProfileData: "Sem dados no período",
    unnamedProduct: "Produto sem título",
  },
  en: {
    pageTitle: "Analytics",
    pageSubtitle: "Virtual try-on performance and real size demand by product.",
    period7: "Last 7 days",
    period30: "Last 30 days",
    period90: "Last 90 days",
    reload: "Refresh",
    loading: "Loading analytics...",
    errorLoad: "Could not load analytics data.",
    noData: "No try-on sessions recorded in this period yet.",
    kpiSessions: "Try-ons",
    kpiSessionsSub: (pct) => (pct != null ? `${pct}% with size recommendation` : "No recommendations yet"),
    kpiOrders: "Attributed orders",
    kpiOrdersSub: (pct) => (pct != null ? `${pct}% conversion` : "Conversion unavailable"),
    kpiRevenue: "Attributed revenue",
    kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} total store orders` : "Orders via Omafit"),
    kpiReturns: "Returns / Exchanges",
    kpiReturnsSub: (rate, delta) => {
      const parts = [];
      if (rate != null) parts.push(`${rate}% of orders`);
      if (delta != null) {
        const sign = delta > 0 ? "+" : "";
        parts.push(`${sign}${delta}% vs before`);
      }
      return parts.length > 0 ? parts.join(" · ") : "No returns in period";
    },
    heatmapTitle: "Heatmap: Product × Size",
    heatmapSubtitle: "Spot size demand per product at a glance to guide inventory restocking.",
    heatmapSearchPlaceholder: "Search product...",
    heatmapTop15: "Top 15",
    heatmapAll: "All",
    heatmapProductCol: "Product",
    heatmapTotalCol: "Total",
    heatmapEmpty: "No product recommendations found for this filter.",
    heatmapLegendLow: "Lower demand",
    heatmapLegendHigh: "Higher demand",
    heatmapTopSizeLabel: "Top",
    rankingTitle: "Product Ranking",
    rankingSubtitle: "Compare try-ons, most requested size, preferred fit, and conversion per product.",
    rankingProduct: "Product",
    rankingSessions: "Try-ons",
    rankingTopSize: "Most requested size",
    rankingPreferredFit: "Preferred fit",
    rankingOrdersConv: "Orders / Conversion",
    rankingEmpty: "No products tried on in this period.",
    audienceTitle: "Audience Profile",
    audienceSubtitle: (n) =>
      n > 0 ? `Based on ${n} sessions with body measurements in this period.` : "No measurement profiles in this period.",
    audienceSizes: "Size distribution",
    audienceFit: "Fit preference",
    audienceGender: "Averages by gender",
    genderFemale: "Female",
    genderMale: "Male",
    avgHeight: "Avg height",
    avgWeight: "Avg weight",
    fitTight: "Tight",
    fitRegular: "Regular",
    fitLoose: "Loose",
    noProfileData: "No data in period",
    unnamedProduct: "Untitled product",
  },
  es: {
    pageTitle: "Datos",
    pageSubtitle: "Rendimiento del probador virtual y demanda real por producto y talla.",
    period7: "Últimos 7 días",
    period30: "Últimos 30 días",
    period90: "Últimos 90 días",
    reload: "Actualizar",
    loading: "Cargando datos...",
    errorLoad: "No se pudieron cargar los datos de analítica.",
    noData: "Aún no hay pruebas registradas en este período.",
    kpiSessions: "Pruebas",
    kpiSessionsSub: (pct) => (pct != null ? `${pct}% con recomendación` : "Sin recomendaciones en el período"),
    kpiOrders: "Pedidos atribuidos",
    kpiOrdersSub: (pct) => (pct != null ? `${pct}% de conversión` : "Sin conversión calculada"),
    kpiRevenue: "Ingresos atribuidos",
    kpiRevenueSub: (totalOrders) => (totalOrders != null ? `${totalOrders} pedidos totales en la tienda` : "Pedidos vía Omafit"),
    kpiReturns: "Devoluciones / Cambios",
    kpiReturnsSub: (rate, delta) => {
      const parts = [];
      if (rate != null) parts.push(`${rate}% de los pedidos`);
      if (delta != null) {
        const sign = delta > 0 ? "+" : "";
        parts.push(`${sign}${delta}% vs antes`);
      }
      return parts.length > 0 ? parts.join(" · ") : "Sin devoluciones en el período";
    },
    heatmapTitle: "Mapa de calor: Producto × Talla",
    heatmapSubtitle: "Visualiza la demanda de tallas por prenda para planificar reposición de inventario.",
    heatmapSearchPlaceholder: "Buscar producto...",
    heatmapTop15: "Top 15",
    heatmapAll: "Todos",
    heatmapProductCol: "Producto",
    heatmapTotalCol: "Total",
    heatmapEmpty: "No se encontraron recomendaciones por producto para este filtro.",
    heatmapLegendLow: "Menor demanda",
    heatmapLegendHigh: "Mayor demanda",
    heatmapTopSizeLabel: "Líder",
    rankingTitle: "Ranking de Productos",
    rankingSubtitle: "Compara pruebas, talla líder, ajuste preferido y conversión por prenda.",
    rankingProduct: "Producto",
    rankingSessions: "Pruebas",
    rankingTopSize: "Talla más pedida",
    rankingPreferredFit: "Ajuste preferido",
    rankingOrdersConv: "Pedidos / Conversión",
    rankingEmpty: "No hay productos probados en este período.",
    audienceTitle: "Perfil del Público",
    audienceSubtitle: (n) =>
      n > 0 ? `Basado en ${n} sesiones con medidas en este período.` : "Sin perfiles de medidas en este período.",
    audienceSizes: "Distribución de tallas",
    audienceFit: "Preferencia de ajuste",
    audienceGender: "Promedios por género",
    genderFemale: "Femenino",
    genderMale: "Masculino",
    avgHeight: "Altura media",
    avgWeight: "Peso medio",
    fitTight: "Ajustado",
    fitRegular: "Regular",
    fitLoose: "Holgado",
    noProfileData: "Sin datos en el período",
    unnamedProduct: "Producto sin título",
  },
};

export function getAnalyticsCopy(locale) {
  const norm = String(locale || "pt-BR").toLowerCase();
  if (norm.startsWith("es")) return COPY.es;
  if (norm.startsWith("en")) return COPY.en;
  return COPY["pt-BR"];
}

export function normalizePeriodDays(raw) {
  const n = Number(raw);
  if (n === 7 || n === 30 || n === 90) return n;
  return 30;
}

export function formatFitLabel(fit, fitIndex, copy) {
  const norm = String(fit || "").toLowerCase();
  if (norm === "tight" || fitIndex === 0) return copy.fitTight;
  if (norm === "regular" || fitIndex === 1) return copy.fitRegular;
  if (norm === "loose" || fitIndex === 2) return copy.fitLoose;
  return "—";
}

export function formatPercent(value, digits = 1) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  const num = Number(value);
  return Number.isInteger(num) ? String(num) : num.toFixed(digits);
}

export function formatAnalyticsCurrency(amount, currency = "BRL", locale = "pt-BR") {
  const num = Number(amount);
  const safeAmount = Number.isFinite(num) ? num : 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency || "BRL",
      maximumFractionDigits: 2,
    }).format(safeAmount);
  } catch {
    return `${currency || "BRL"} ${safeAmount.toFixed(2)}`;
  }
}

/**
 * Retorna estilo visual (background + color + border) de uma célula do mapa de calor
 * com escala suave em tons de índigo/azul Omafit.
 */
export function getHeatmapCellStyle(count, maxCount) {
  const safeCount = Number(count) || 0;
  const safeMax = Number(maxCount) || 0;
  if (safeCount <= 0 || safeMax <= 0) {
    return {
      intensity: 0,
      backgroundColor: "#F6F6F7",
      color: "#9CA3AF",
      subColor: "#9CA3AF",
    };
  }
  const intensity = Math.max(0.08, Math.min(1, safeCount / safeMax));
  // Escala de 5 níveis bem legíveis
  if (intensity < 0.25) {
    return { intensity, backgroundColor: "#EEF2FF", color: "#312E81", subColor: "#4F46E5" };
  }
  if (intensity < 0.5) {
    return { intensity, backgroundColor: "#C7D2FE", color: "#1E1B4B", subColor: "#3730A3" };
  }
  if (intensity < 0.75) {
    return { intensity, backgroundColor: "#818CF8", color: "#FFFFFF", subColor: "rgba(255,255,255,0.88)" };
  }
  return { intensity, backgroundColor: "#4338CA", color: "#FFFFFF", subColor: "rgba(255,255,255,0.9)" };
}

export function filterHeatmapProducts(products, query, mode = "top15") {
  const list = Array.isArray(products) ? products : [];
  const q = String(query || "").trim().toLowerCase();
  const filtered = q
    ? list.filter((p) => {
        const title = String(p?.productTitle || "").toLowerCase();
        const handle = String(p?.productHandle || "").toLowerCase();
        const id = String(p?.productId || "").toLowerCase();
        return title.includes(q) || handle.includes(q) || id.includes(q);
      })
    : list;
  return mode === "all" ? filtered : filtered.slice(0, 15);
}
