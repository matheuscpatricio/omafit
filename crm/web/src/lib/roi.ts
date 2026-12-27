import type {
  AccountChannel,
  BrazilRegion,
  DealStage,
  InteractionChannel,
  RoiSimulationInputs,
  RoiSimulationResult,
} from "../types/crm";

/**
 * Default assumptions from Omafit 90-day commercial plan (Slide 4):
 * - R$ 50.000/month revenue, 200 orders/month, R$ 250 average ticket
 * - 20% contribution margin
 * - R$ 550/month average Omafit plan ticket
 */
export const SLIDE4_DEFAULT_ROI_INPUTS: RoiSimulationInputs = {
  monthly_revenue_brl: 50000,
  monthly_orders: 200,
  avg_ticket_brl: 250,
  contribution_margin_pct: 20,
  return_rate_pct: 12,
  size_return_share_pct: 60,
  conversion_lift_pct: 12,
  return_reduction_pct: 25,
  omafit_monthly_cost_brl: 550,
};

export function calculateRoi(
  partial?: Partial<RoiSimulationInputs> | null,
): RoiSimulationResult {
  const inputs: RoiSimulationInputs = {
    monthly_revenue_brl: Math.max(
      0,
      Number(
        partial?.monthly_revenue_brl ??
          SLIDE4_DEFAULT_ROI_INPUTS.monthly_revenue_brl,
      ),
    ),
    monthly_orders: Math.max(
      0,
      Number(
        partial?.monthly_orders ?? SLIDE4_DEFAULT_ROI_INPUTS.monthly_orders,
      ),
    ),
    avg_ticket_brl: Math.max(
      0,
      Number(
        partial?.avg_ticket_brl ?? SLIDE4_DEFAULT_ROI_INPUTS.avg_ticket_brl,
      ),
    ),
    contribution_margin_pct: Math.min(
      100,
      Math.max(
        0,
        Number(
          partial?.contribution_margin_pct ??
            SLIDE4_DEFAULT_ROI_INPUTS.contribution_margin_pct,
        ),
      ),
    ),
    return_rate_pct: Math.min(
      100,
      Math.max(
        0,
        Number(
          partial?.return_rate_pct ?? SLIDE4_DEFAULT_ROI_INPUTS.return_rate_pct,
        ),
      ),
    ),
    size_return_share_pct: Math.min(
      100,
      Math.max(
        0,
        Number(
          partial?.size_return_share_pct ??
            SLIDE4_DEFAULT_ROI_INPUTS.size_return_share_pct,
        ),
      ),
    ),
    conversion_lift_pct: Math.max(
      0,
      Number(
        partial?.conversion_lift_pct ??
          SLIDE4_DEFAULT_ROI_INPUTS.conversion_lift_pct,
      ),
    ),
    return_reduction_pct: Math.min(
      100,
      Math.max(
        0,
        Number(
          partial?.return_reduction_pct ??
            SLIDE4_DEFAULT_ROI_INPUTS.return_reduction_pct,
        ),
      ),
    ),
    omafit_monthly_cost_brl: Math.max(
      1,
      Number(
        partial?.omafit_monthly_cost_brl ??
          SLIDE4_DEFAULT_ROI_INPUTS.omafit_monthly_cost_brl,
      ),
    ),
  };

  const baseRevenue =
    inputs.monthly_revenue_brl > 0
      ? inputs.monthly_revenue_brl
      : inputs.monthly_orders * inputs.avg_ticket_brl;

  const incrementalOrders =
    inputs.monthly_orders * (inputs.conversion_lift_pct / 100);
  const incrementalRevenue = baseRevenue * (inputs.conversion_lift_pct / 100);
  const incrementalMargin =
    incrementalRevenue * (inputs.contribution_margin_pct / 100);

  const sizeReturns =
    inputs.monthly_orders *
    (inputs.return_rate_pct / 100) *
    (inputs.size_return_share_pct / 100);
  const reverseCostPerReturn = inputs.avg_ticket_brl * 0.15;
  const savedReturns =
    sizeReturns * (inputs.return_reduction_pct / 100) * reverseCostPerReturn;

  const grossMonthlyGain = incrementalMargin + savedReturns;
  const netMonthlyGain = grossMonthlyGain - inputs.omafit_monthly_cost_brl;
  const roiMultiple =
    inputs.omafit_monthly_cost_brl > 0
      ? grossMonthlyGain / inputs.omafit_monthly_cost_brl
      : 0;
  const paybackDays =
    grossMonthlyGain > 0
      ? Math.ceil((inputs.omafit_monthly_cost_brl / grossMonthlyGain) * 30)
      : 999;

  return {
    ...inputs,
    incremental_orders: Math.round(incrementalOrders * 10) / 10,
    incremental_revenue_brl: Math.round(incrementalRevenue),
    incremental_margin_brl: Math.round(incrementalMargin),
    saved_returns_brl: Math.round(savedReturns),
    gross_monthly_gain_brl: Math.round(grossMonthlyGain),
    net_monthly_gain_brl: Math.round(netMonthlyGain),
    roi_multiple: Math.round(roiMultiple * 10) / 10,
    payback_days: paybackDays,
  };
}

const UF_REGION_MAP: Record<string, BrazilRegion> = {
  AC: "Norte",
  AP: "Norte",
  AM: "Norte",
  PA: "Norte",
  RO: "Norte",
  RR: "Norte",
  TO: "Norte",
  AL: "Nordeste",
  BA: "Nordeste",
  CE: "Nordeste",
  MA: "Nordeste",
  PB: "Nordeste",
  PE: "Nordeste",
  PI: "Nordeste",
  RN: "Nordeste",
  SE: "Nordeste",
  DF: "Centro-Oeste",
  GO: "Centro-Oeste",
  MT: "Centro-Oeste",
  MS: "Centro-Oeste",
  ES: "Sudeste",
  MG: "Sudeste",
  RJ: "Sudeste",
  SP: "Sudeste",
  PR: "Sul",
  RS: "Sul",
  SC: "Sul",
};

export const BRAZIL_UFS = Object.keys(UF_REGION_MAP).sort();

export function ufToRegion(uf?: string | null): BrazilRegion | null {
  if (!uf) return null;
  return UF_REGION_MAP[uf.trim().toUpperCase()] ?? null;
}

export const DEAL_STAGES: Array<{
  key: DealStage;
  label: string;
  shortLabel: string;
  badgeClass: string;
}> = [
  {
    key: "mapped",
    label: "Lojista Mapeado",
    shortLabel: "Mapeado",
    badgeClass: "bg-stone-100 text-stone-700 border-stone-200",
  },
  {
    key: "qualified",
    label: "Qualificado (IA)",
    shortLabel: "Qualificado",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  {
    key: "diagnosis_roi",
    label: "Diagnóstico & ROI",
    shortLabel: "Diag. & ROI",
    badgeClass: "bg-yellow-50 text-yellow-800 border-yellow-200",
  },
  {
    key: "meeting_booked",
    label: "Demo Agendada",
    shortLabel: "Demo",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
  },
  {
    key: "pilot",
    label: "Piloto Ativo",
    shortLabel: "Piloto",
    badgeClass: "bg-orange-50 text-orange-800 border-orange-200",
  },
  {
    key: "negotiation",
    label: "Negociação",
    shortLabel: "Negociação",
    badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  {
    key: "won",
    label: "Cliente Pagante",
    shortLabel: "Pagante",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  {
    key: "lost",
    label: "Perdido",
    shortLabel: "Perdido",
    badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
  },
];

export const ACCOUNT_CHANNEL_LABELS: Record<AccountChannel, string> = {
  direct: "Direto (Omafit / IA)",
  representative: "Representante",
  agency: "Agência Parceira",
};

export const INTERACTION_CHANNEL_LABELS: Record<InteractionChannel, string> = {
  email: "E-mail",
  whatsapp: "WhatsApp",
  call: "Ligação",
  meeting: "Reunião",
  note: "Nota interna",
};

export const LOSS_REASONS = [
  "Sem orçamento no momento",
  "Usa concorrente / provador atual",
  "Plataforma não prioritária",
  "Sem retorno após demo",
  "Decisor indisponível",
  "Baixo volume de pedidos",
  "Pediu para não receber contato",
] as const;

export function formatBrl(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "0,0%";
  }
  return `${value.toFixed(1).replace(".", ",")}%`;
}

export function daysSince(isoDate?: string | null): number {
  if (!isoDate) return 0;
  const diff = Date.now() - new Date(isoDate).getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}
