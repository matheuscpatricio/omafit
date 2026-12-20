export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Aproximação de Abramowitz & Stegun, erro máximo ~1.5e-7. */
export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
  return 0.5 * (1 + sign * erf);
}

export function probabilityInInterval(mean: number, sigma: number, low: number, high: number): number {
  if (!(sigma > 0) || !(high > low)) {
    return mean >= low && mean <= high ? 1 : 0;
  }
  const upper = normalCdf((high - mean) / sigma);
  const lower = normalCdf((low - mean) / sigma);
  return clamp(upper - lower, 0, 1);
}

/**
 * Combina duas estimativas independentes pelo inverso da variância.
 * Se elas discordam além do que as incertezas explicam, a incerteza fundida
 * aumenta para cobrir o desacordo — a foto não é descartada por ser diferente
 * da média.
 */
export function fuseInverseVariance(
  prior: { cm: number; uncertaintyCm: number },
  photo: { cm: number; uncertaintyCm: number } | null
): { cm: number; uncertaintyCm: number } {
  if (!photo || !(photo.uncertaintyCm > 0) || !Number.isFinite(photo.cm)) {
    return { cm: prior.cm, uncertaintyCm: Math.max(prior.uncertaintyCm, 0.5) };
  }
  const vp = Math.max(prior.uncertaintyCm, 0.5) ** 2;
  const vq = Math.max(photo.uncertaintyCm, 0.5) ** 2;
  const cm = (prior.cm / vp + photo.cm / vq) / (1 / vp + 1 / vq);
  let uncertaintyCm = Math.sqrt(1 / (1 / vp + 1 / vq));
  const gap = Math.abs(prior.cm - photo.cm);
  const expected = Math.sqrt(vp + vq);
  if (gap > 2 * expected) {
    uncertaintyCm = Math.max(uncertaintyCm, gap / 2);
  }
  return { cm, uncertaintyCm };
}
