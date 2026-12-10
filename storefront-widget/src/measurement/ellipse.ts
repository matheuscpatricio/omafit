/** Circunferência de elipse (aproximação de Ramanujan II). a e b são os semi-eixos. */
export function ellipseCircumference(fullWidthCm: number, fullDepthCm: number): number {
  const a = Math.abs(fullWidthCm) / 2;
  const b = Math.abs(fullDepthCm) / 2;
  if (a === 0 || b === 0) return 0;
  const sum = a + b;
  const h = ((a - b) / sum) ** 2;
  return Math.PI * sum * (1 + (3 * h) / (10 + Math.sqrt(Math.max(0, 4 - 3 * h))));
}
