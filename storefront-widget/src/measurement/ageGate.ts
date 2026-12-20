export interface AgeGateInput {
  heightCm: number;
  weightKg: number;
  ageYears?: number | null;
  confirmedAdult?: boolean;
}

export type AgeGateReason = 'underage' | 'child_like' | 'confirm_adult' | 'invalid';

export type AgeGateResult = { ok: true } | { ok: false; reason: AgeGateReason };

/**
 * O provador é para adultos. Idade informada abaixo de 18, ou altura/peso
 * próprios de criança (abaixo de 140 cm ou 40 kg), não seguem. Sem idade,
 * basta a confirmação explícita de 18+.
 */
export function assessAgeGate(input: AgeGateInput): AgeGateResult {
  if (!(input.heightCm > 0) || !(input.weightKg > 0) || input.heightCm > 230 || input.weightKg > 250) {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof input.ageYears === 'number' && Number.isFinite(input.ageYears) && input.ageYears < 18) {
    return { ok: false, reason: 'underage' };
  }
  if (input.heightCm < 140 || input.weightKg < 40) {
    return { ok: false, reason: 'child_like' };
  }
  const adultAge = typeof input.ageYears === 'number' && input.ageYears >= 18;
  if (!adultAge && !input.confirmedAdult) return { ok: false, reason: 'confirm_adult' };
  return { ok: true };
}
