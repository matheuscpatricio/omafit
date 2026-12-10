/**
 * Preferência de caimento e perfil de biotipo — uma única tabela para a
 * interface e para a conta. Os fatores de caimento são os que a calculadora
 * mostra (justa / na medida / solta). O biotipo é um resíduo de forma em cima
 * da regressão ANSUR, só no caminho sem foto.
 */
export const FIT_PREFERENCE_FACTORS = [0.97, 1, 1.03] as const;

export type FitPreferenceId = 'tight' | 'regular' | 'loose';

export const FIT_PREFERENCE_IDS: readonly FitPreferenceId[] = ['tight', 'regular', 'loose'];

export interface BodyTypeProfile {
  id: 'balanced' | 'wider_chest' | 'wide_torso' | 'very_wide_chest' | 'wide_waist';
  /** Fator da região que o manequim enfatiza — o número mostrado na escolha. */
  primary: number;
  chest: number;
  waist: number;
  hip: number;
  shoulder: number;
}

export const BODY_TYPE_PROFILES: readonly BodyTypeProfile[] = [
  { id: 'balanced', primary: 1, chest: 1, waist: 1, hip: 1, shoulder: 1 },
  { id: 'wider_chest', primary: 1.04, chest: 1.04, waist: 1, hip: 1, shoulder: 1.03 },
  { id: 'wide_torso', primary: 1.06, chest: 1.06, waist: 1.06, hip: 1.02, shoulder: 1.04 },
  { id: 'very_wide_chest', primary: 1.1, chest: 1.1, waist: 1.02, hip: 1.01, shoulder: 1.05 },
  { id: 'wide_waist', primary: 1.15, chest: 1.03, waist: 1.15, hip: 1.06, shoulder: 1.02 },
];

export function fitPreferenceFactor(index: number | null | undefined): number {
  const safe = clampIndex(index, FIT_PREFERENCE_FACTORS.length, 1);
  return FIT_PREFERENCE_FACTORS[safe];
}

export function fitPreferenceId(index: number | null | undefined): FitPreferenceId {
  return FIT_PREFERENCE_IDS[clampIndex(index, FIT_PREFERENCE_IDS.length, 1)];
}

export function bodyTypeProfile(index: number | null | undefined): BodyTypeProfile {
  return BODY_TYPE_PROFILES[clampIndex(index, BODY_TYPE_PROFILES.length, 0)];
}

function clampIndex(index: number | null | undefined, length: number, fallback: number): number {
  if (typeof index !== 'number' || !Number.isFinite(index)) return fallback;
  return Math.min(length - 1, Math.max(0, Math.round(index)));
}
