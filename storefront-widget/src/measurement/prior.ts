import { ANSUR_COEFFICIENTS, type AnsurSexModel } from './ansurCoefficients';
import { bodyTypeProfile } from './bodyProfile';
import type { BodyMeasurementsCm, MeasuredValue, Sex } from './types';

export interface PriorInput {
  heightCm: number;
  weightKg: number;
  gender: Sex;
  ageYears?: number | null;
  /** Aplicado só quando não há foto aceita. */
  bodyTypeIndex?: number | null;
  applyBodyType?: boolean;
}

function rangeInflation(value: number, bounds: readonly [number, number]): number {
  const [lo, hi] = bounds;
  if (value >= lo && value <= hi) return 1;
  const span = Math.max(hi - lo, 1);
  const distance = value < lo ? (lo - value) / span : (value - hi) / span;
  return 1 + 1.25 * distance;
}

export function bmiFrom(heightCm: number, weightKg: number): number {
  const meters = heightCm / 100;
  return weightKg / (meters * meters);
}

export function predictAnsurMeasurement(
  gender: Sex,
  key: keyof AnsurSexModel['measurements'],
  heightCm: number,
  weightKg: number,
  ageYears: number | null | undefined
): MeasuredValue {
  const table = ANSUR_COEFFICIENTS[gender];
  const spec = table.measurements[key];
  const age = typeof ageYears === 'number' && Number.isFinite(ageYears) ? ageYears : table.ageDefault;
  const statureMm = heightCm * 10;
  const lnMm = spec.coef[0]
    + spec.coef[1] * Math.log(statureMm)
    + spec.coef[2] * Math.log(weightKg)
    + spec.coef[3] * age;
  const cm = Math.exp(lnMm) / 10;
  const bmi = bmiFrom(heightCm, weightKg);
  const inflate = Math.max(
    rangeInflation(heightCm, table.bounds.heightCm),
    rangeInflation(weightKg, table.bounds.weightKg),
    rangeInflation(bmi, table.bounds.bmi),
    typeof ageYears === 'number' ? rangeInflation(age, table.bounds.age) : 1.08
  );
  return { cm, uncertaintyCm: spec.rmseCm * inflate };
}

/** Tronco ombro→quadril como fração da estatura, com incerteza larga. */
function torsoPrior(heightCm: number, gender: Sex): MeasuredValue {
  const fraction = gender === 'female' ? 0.3 : 0.32;
  return { cm: heightCm * fraction, uncertaintyCm: heightCm * 0.035 };
}

export function estimatePrior(input: PriorInput): BodyMeasurementsCm {
  const { heightCm, weightKg, gender, ageYears } = input;
  const base: BodyMeasurementsCm = {
    chest: predictAnsurMeasurement(gender, 'chest', heightCm, weightKg, ageYears),
    waist: predictAnsurMeasurement(gender, 'waist', heightCm, weightKg, ageYears),
    hip: predictAnsurMeasurement(gender, 'hip', heightCm, weightKg, ageYears),
    shoulder: predictAnsurMeasurement(gender, 'shoulder', heightCm, weightKg, ageYears),
    sleeve: predictAnsurMeasurement(gender, 'sleeve', heightCm, weightKg, ageYears),
    inseam: predictAnsurMeasurement(gender, 'crotch', heightCm, weightKg, ageYears),
    torso: torsoPrior(heightCm, gender),
  };

  if (!input.applyBodyType) return base;

  const profile = bodyTypeProfile(input.bodyTypeIndex);
  const scaled = { ...base };
  (['chest', 'waist', 'hip', 'shoulder'] as const).forEach((key) => {
    const factor = profile[key];
    const current = base[key];
    const cm = current.cm * factor;
    const shift = Math.abs(cm - current.cm);
    scaled[key] = {
      cm,
      uncertaintyCm: Math.hypot(current.uncertaintyCm, shift * 0.5),
    };
  });
  return scaled;
}
