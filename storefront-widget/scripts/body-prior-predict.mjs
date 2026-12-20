/**
 * Mesma conta de src/measurement/prior.ts, em JS puro para o script de avaliação.
 * Se os coeficientes mudarem, atualize os dois arquivos juntos
 * (scripts/fit-ansur-prior.mjs imprime o JSON).
 */
export const COEFFICIENTS = {
  male: {
    ageDefault: 28,
    bounds: { heightCm: [164.8, 187], weightKg: [64.4, 110.7], bmi: [21.4, 34.8], age: [19, 47] },
    measurements: {
      chest: { coef: [8.158322, -0.456189, 0.491929, 0.000965], rmseCm: 3.045 },
      waist: { coef: [9.287845, -0.747162, 0.692338, 0.00207], rmseCm: 4.069 },
      hip: { coef: [6.889379, -0.266821, 0.460822, -0.000521], rmseCm: 2.535 },
      shoulder: { coef: [6.228686, -0.215439, 0.36417, -0.000041], rmseCm: 1.474 },
    },
  },
  female: {
    ageDefault: 27,
    bounds: { heightCm: [152.5, 174], weightKg: [51.3, 87.1], bmi: [20.26, 31.67], age: [19, 45] },
    measurements: {
      chest: { coef: [8.616052, -0.530004, 0.50311, 0.00131], rmseCm: 4.115 },
      waist: { coef: [10.108654, -0.856135, 0.698409, 0.001315], rmseCm: 4.729 },
      hip: { coef: [7.158325, -0.293522, 0.460695, 0.000065], rmseCm: 2.888 },
      shoulder: { coef: [6.331178, -0.243617, 0.376438, -0.000137], rmseCm: 1.396 },
    },
  },
};

export const MEASUREMENT_KEYS = ['chest', 'waist', 'hip', 'shoulder'];

function inflation(value, [lo, hi]) {
  if (value >= lo && value <= hi) return 1;
  const span = Math.max(hi - lo, 1);
  const distance = value < lo ? (lo - value) / span : (value - hi) / span;
  return 1 + 1.25 * distance;
}

export function predict({ sex, heightCm, weightKg, ageYears }) {
  const table = COEFFICIENTS[sex];
  const age = typeof ageYears === 'number' ? ageYears : table.ageDefault;
  const bmi = weightKg / (heightCm / 100) ** 2;
  const out = {};
  for (const key of MEASUREMENT_KEYS) {
    const spec = table.measurements[key];
    const ln = spec.coef[0] + spec.coef[1] * Math.log(heightCm * 10) + spec.coef[2] * Math.log(weightKg) + spec.coef[3] * age;
    const grow = Math.max(
      inflation(heightCm, table.bounds.heightCm),
      inflation(weightKg, table.bounds.weightKg),
      inflation(bmi, table.bounds.bmi),
      typeof ageYears === 'number' ? inflation(age, table.bounds.age) : 1.08
    );
    out[key] = { cm: Math.exp(ln) / 10, uncertaintyCm: spec.rmseCm * grow };
  }
  return out;
}
