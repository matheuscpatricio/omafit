/**
 * ROI simulator (commercial deck, "Modelo de Negócio e ROI do Lojista").
 *
 * Example: R$ 50,000 revenue, 200 orders, 20% margin, 15% return rate, 70% size-related,
 * 7% additional sales lift, R$ 45 reverse logistics, 30% of size returns avoided, R$ 550/month:
 *   additional sales margin = 50,000 * 7% * 20%                  = R$ 700.00
 *   avoided returns         = 200 * 15% * 70% * 30% = 6.3 * R$ 45 = R$ 283.50
 *   net monthly benefit     = 700 + 283.50 - 550                  = R$ 433.50
 *   ROI                     = 433.50 / 550                        = 78.8%
 */
export interface RoiInput {
  monthlyRevenueBrl?: number | null;
  monthlyOrders: number;
  avgTicketBrl?: number | null;
  /** Contribution margin, either 0-1 fraction or 0-100 percentage. */
  contributionMarginPct: number;
  returnRatePct: number;
  sizeReturnSharePct: number;
  additionalSalesLiftPct?: number | null;
  reverseLogisticsCostBrl?: number | null;
  /** Share of size-related returns avoided by Omafit (default 30%). */
  sizeReturnReductionPct?: number | null;
  monthlySubscriptionBrl: number;
}

export interface RoiResult {
  monthlyRevenueBrl: number;
  additionalSalesMarginBrl: number;
  estimatedReturns: number;
  sizeRelatedReturns: number;
  avoidedReturns: number;
  returnSavingsBrl: number;
  grossMonthlyBenefitBrl: number;
  monthlySubscriptionBrl: number;
  netMonthlyBenefitBrl: number;
  roiPct: number;
  assumptions: Required<Omit<RoiInput, "monthlyRevenueBrl" | "avgTicketBrl">> & {
    monthlyRevenueBrl: number;
    avgTicketBrl: number | null;
  };
}

export const ROI_DEFAULTS = {
  additionalSalesLiftPct: 0.07,
  reverseLogisticsCostBrl: 45,
  sizeReturnReductionPct: 0.3,
} as const;

function pct(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${field} must be a non-negative number`);
  const f = value > 1 ? value / 100 : value;
  if (f > 1) throw new Error(`${field} must be <= 100%`);
  return f;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function simulateRoi(input: RoiInput): RoiResult {
  const orders = Number(input.monthlyOrders);
  if (!Number.isFinite(orders) || orders < 0) throw new Error("monthlyOrders must be a non-negative number");

  let revenue = input.monthlyRevenueBrl ?? null;
  const ticket = input.avgTicketBrl ?? null;
  if ((revenue === null || revenue === undefined) && ticket !== null) revenue = orders * ticket;
  if (revenue === null || revenue === undefined || !Number.isFinite(revenue) || revenue < 0) {
    throw new Error("monthlyRevenueBrl (or avgTicketBrl) is required");
  }

  const margin = pct(input.contributionMarginPct, "contributionMarginPct");
  const returnRate = pct(input.returnRatePct, "returnRatePct");
  const sizeShare = pct(input.sizeReturnSharePct, "sizeReturnSharePct");
  const lift = pct(input.additionalSalesLiftPct ?? ROI_DEFAULTS.additionalSalesLiftPct, "additionalSalesLiftPct");
  const reduction = pct(input.sizeReturnReductionPct ?? ROI_DEFAULTS.sizeReturnReductionPct, "sizeReturnReductionPct");
  const reverseCost = input.reverseLogisticsCostBrl ?? ROI_DEFAULTS.reverseLogisticsCostBrl;
  if (!Number.isFinite(reverseCost) || reverseCost < 0) throw new Error("reverseLogisticsCostBrl must be >= 0");
  const subscription = Number(input.monthlySubscriptionBrl);
  if (!Number.isFinite(subscription) || subscription < 0) throw new Error("monthlySubscriptionBrl must be >= 0");

  const additionalSalesMargin = revenue * lift * margin;
  const estimatedReturns = orders * returnRate;
  const sizeRelatedReturns = estimatedReturns * sizeShare;
  const avoidedReturns = sizeRelatedReturns * reduction;
  const returnSavings = avoidedReturns * reverseCost;
  const gross = additionalSalesMargin + returnSavings;
  const net = gross - subscription;
  const roi = subscription > 0 ? (net / subscription) * 100 : 0;

  return {
    monthlyRevenueBrl: round2(revenue),
    additionalSalesMarginBrl: round2(additionalSalesMargin),
    estimatedReturns: round2(estimatedReturns),
    sizeRelatedReturns: round2(sizeRelatedReturns),
    avoidedReturns: round2(avoidedReturns),
    returnSavingsBrl: round2(returnSavings),
    grossMonthlyBenefitBrl: round2(gross),
    monthlySubscriptionBrl: round2(subscription),
    netMonthlyBenefitBrl: round2(net),
    roiPct: round2(roi),
    assumptions: {
      monthlyRevenueBrl: round2(revenue),
      monthlyOrders: orders,
      avgTicketBrl: ticket,
      contributionMarginPct: margin,
      returnRatePct: returnRate,
      sizeReturnSharePct: sizeShare,
      additionalSalesLiftPct: lift,
      reverseLogisticsCostBrl: reverseCost,
      sizeReturnReductionPct: reduction,
      monthlySubscriptionBrl: subscription,
    },
  };
}
