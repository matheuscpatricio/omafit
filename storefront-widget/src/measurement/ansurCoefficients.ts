/**
 * Coeficientes de circunferência a partir de altura, peso e idade.
 *
 * Fonte dos dados: Gordon, C. C. et al. (2014). 2012 Anthropometric Survey of
 * U.S. Army Personnel: Methods and Summary Statistics (ANSUR II).
 * U.S. Army Natick Soldier Research, Development and Engineering Center,
 * Technical Report Natick/TR-15/007. Amostra pública: 4.082 homens e 1.986 mulheres.
 *
 * Ajuste reproduzível: `node scripts/fit-ansur-prior.mjs` (baixa os CSV públicos
 * e regrava estes números). Modelo, por sexo e por medida:
 *
 *   ln(medida_mm) = b0 + b1 * ln(estatura_mm) + b2 * ln(peso_kg) + b3 * idade_anos
 *
 * O RMSE residual (cm) é o desvio-padrão do erro dentro da amostra e vira a
 * incerteza de 1 sigma. Fora da faixa central (percentis 5–95 de altura, peso
 * e IMC) a incerteza cresce, mas a média NÃO é limitada: peso maior continua
 * aumentando cintura e peito.
 *
 * Ombro = largura bideltoide (ponta a ponta do ombro), não a largura biacromial.
 * Profundidade/largura = chestdepth/chestbreadth, waistdepth/waistbreadth,
 * buttockdepth/hipbreadth. Serve só quando não há foto de lado.
 */

export interface AnsurMeasurementCoef {
  /** [b0, b1, b2, b3] do modelo log descrito acima. */
  coef: readonly [number, number, number, number];
  rmseCm: number;
}

export interface AnsurSexModel {
  n: number;
  /** Idade mediana da amostra, usada quando a pessoa não informa idade. */
  ageDefault: number;
  bounds: {
    heightCm: readonly [number, number];
    weightKg: readonly [number, number];
    bmi: readonly [number, number];
    age: readonly [number, number];
  };
  measurements: {
    chest: AnsurMeasurementCoef;
    waist: AnsurMeasurementCoef;
    hip: AnsurMeasurementCoef;
    shoulder: AnsurMeasurementCoef;
    sleeve: AnsurMeasurementCoef;
    crotch: AnsurMeasurementCoef;
  };
  depthToWidth: {
    chest: { mean: number; sd: number };
    waist: { mean: number; sd: number };
    hip: { mean: number; sd: number };
  };
}

export const ANSUR_COEFFICIENTS: { male: AnsurSexModel; female: AnsurSexModel } = {
  male: {
    n: 4082,
    ageDefault: 28,
    bounds: {
      heightCm: [164.8, 187],
      weightKg: [64.4, 110.7],
      bmi: [21.4, 34.8],
      age: [19, 47],
    },
    measurements: {
      chest: { coef: [8.158322, -0.456189, 0.491929, 0.000965], rmseCm: 3.045 },
      waist: { coef: [9.287845, -0.747162, 0.692338, 0.00207], rmseCm: 4.069 },
      hip: { coef: [6.889379, -0.266821, 0.460822, -0.000521], rmseCm: 2.535 },
      shoulder: { coef: [6.228686, -0.215439, 0.36417, -0.000041], rmseCm: 1.474 },
      sleeve: { coef: [1.071128, 0.715762, 0.08625, -0.000124], rmseCm: 2.314 },
      crotch: { coef: [-2.681791, 1.284347, -0.038647, -0.000071], rmseCm: 2.335 },
    },
    depthToWidth: {
      chest: { mean: 0.8773, sd: 0.0747 },
      waist: { mean: 0.7269, sd: 0.054 },
      hip: { mean: 0.7105, sd: 0.0497 },
    },
  },
  female: {
    n: 1986,
    ageDefault: 27,
    bounds: {
      heightCm: [152.5, 174],
      weightKg: [51.3, 87.1],
      bmi: [20.26, 31.67],
      age: [19, 45],
    },
    measurements: {
      chest: { coef: [8.616052, -0.530004, 0.50311, 0.00131], rmseCm: 4.115 },
      waist: { coef: [10.108654, -0.856135, 0.698409, 0.001315], rmseCm: 4.729 },
      hip: { coef: [7.158325, -0.293522, 0.460695, 0.000065], rmseCm: 2.888 },
      shoulder: { coef: [6.331178, -0.243617, 0.376438, -0.000137], rmseCm: 1.396 },
      sleeve: { coef: [0.586686, 0.779117, 0.083193, -0.0002], rmseCm: 2.08 },
      crotch: { coef: [-2.73013, 1.285267, -0.024916, -0.000296], rmseCm: 2.33 },
    },
    depthToWidth: {
      chest: { mean: 0.9184, sd: 0.0763 },
      waist: { mean: 0.7095, sd: 0.0572 },
      hip: { mean: 0.6583, sd: 0.0471 },
    },
  },
};
