/**
 * Comprimento do pé a partir de uma referência de tamanho conhecido na foto:
 * folha A4 (210 × 297 mm) ou cartão no padrão ID-1 (85,60 × 53,98 mm).
 * Sem um retângulo com uma dessas proporções, não há escala e não se chuta o número.
 */

export interface ImagePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type FootMeasureResult =
  | { ok: true; lengthCm: number; uncertaintyCm: number; reference: 'a4' | 'card' }
  | { ok: false; reason: 'no_reference' };

const A4_ASPECT = 297 / 210;
const CARD_ASPECT = 85.6 / 53.98;
const A4_LONG_MM = 297;
const CARD_LONG_MM = 85.6;

interface Component {
  area: number;
  pixels: Array<[number, number]>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function grayAt(image: ImagePixels, x: number, y: number): number {
  const i = (y * image.width + x) * 4;
  return 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2];
}

function components(image: ImagePixels, predicate: (x: number, y: number) => boolean): Component[] {
  const seen = new Uint8Array(image.width * image.height);
  const found: Component[] = [];
  const qx = new Int32Array(image.width * image.height);
  const qy = new Int32Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const start = y * image.width + x;
      if (seen[start] || !predicate(x, y)) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = x;
      qy[tail] = y;
      tail += 1;
      seen[start] = 1;
      const pixels: Array<[number, number]> = [];
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head += 1;
        pixels.push([cx, cy]);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        const neighbors = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]] as const;
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= image.width || ny >= image.height) continue;
          const index = ny * image.width + nx;
          if (seen[index] || !predicate(nx, ny)) continue;
          seen[index] = 1;
          qx[tail] = nx;
          qy[tail] = ny;
          tail += 1;
        }
      }
      if (pixels.length > 20) {
        found.push({ area: pixels.length, pixels, minX, maxX, minY, maxY });
      }
    }
  }
  return found;
}

function orientedBox(component: Component): { longPx: number; shortPx: number; angle: number } | null {
  if (component.area < 30) return null;
  let meanX = 0;
  let meanY = 0;
  component.pixels.forEach(([x, y]) => {
    meanX += x;
    meanY += y;
  });
  meanX /= component.area;
  meanY /= component.area;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  component.pixels.forEach(([x, y]) => {
    const dx = x - meanX;
    const dy = y - meanY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  });
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minA = Infinity;
  let maxA = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  component.pixels.forEach(([x, y]) => {
    const dx = x - meanX;
    const dy = y - meanY;
    const a = dx * cos + dy * sin;
    const b = -dx * sin + dy * cos;
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
  });
  const width = maxA - minA;
  const height = maxB - minB;
  return {
    longPx: Math.max(width, height),
    shortPx: Math.max(1, Math.min(width, height)),
    angle,
  };
}

function matchReference(longPx: number, shortPx: number): { kind: 'a4' | 'card'; longMm: number } | null {
  const aspect = longPx / shortPx;
  if (Math.abs(aspect - A4_ASPECT) / A4_ASPECT < 0.06) return { kind: 'a4', longMm: A4_LONG_MM };
  if (Math.abs(aspect - CARD_ASPECT) / CARD_ASPECT < 0.06) return { kind: 'card', longMm: CARD_LONG_MM };
  return null;
}

function extent(pixels: Array<[number, number]>): { longPx: number } {
  const box = orientedBox({
    area: pixels.length,
    pixels,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  });
  return { longPx: box?.longPx ?? 0 };
}

const ANALYSIS_MAX_SIDE = 640;

function downsample(image: ImagePixels, maxSide: number): ImagePixels {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  if (scale >= 0.999) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(image.height - 1, Math.floor(y / scale));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(image.width - 1, Math.floor(x / scale));
      const source = (sourceY * image.width + sourceX) * 4;
      const target = (y * width + x) * 4;
      data[target] = image.data[source];
      data[target + 1] = image.data[source + 1];
      data[target + 2] = image.data[source + 2];
      data[target + 3] = image.data[source + 3];
    }
  }
  return { width, height, data };
}

export function measureFootLength(image: ImagePixels): FootMeasureResult {
  image = downsample(image, ANALYSIS_MAX_SIDE);
  if (image.width < 40 || image.height < 40) return { ok: false, reason: 'no_reference' };
  const bright = components(image, (x, y) => grayAt(image, x, y) >= 188);
  const dark = components(image, (x, y) => grayAt(image, x, y) <= 120);
  const candidates = [...bright, ...dark];
  let best: { kind: 'a4' | 'card'; mmPerPx: number; component: Component; longPx: number } | null = null;
  for (const component of candidates) {
    const box = orientedBox(component);
    if (!box || box.longPx < Math.min(image.width, image.height) * 0.12) continue;
    if (box.longPx > Math.max(image.width, image.height) * 0.9) continue;
    const match = matchReference(box.longPx, box.shortPx);
    if (!match) continue;
    const fill = component.area / (box.longPx * box.shortPx);
    if (fill < 0.45) continue;
    const mmPerPx = match.longMm / box.longPx;
    if (!best || component.area > best.component.area) {
      best = { kind: match.kind, mmPerPx, component, longPx: box.longPx };
    }
  }
  if (!best) return { ok: false, reason: 'no_reference' };

  let footPixels: Array<[number, number]> = [];
  if (best.kind === 'a4') {
    const { minX, maxX, minY, maxY } = best.component;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        if (grayAt(image, x, y) <= 140) footPixels.push([x, y]);
      }
    }
  } else {
    const others = dark.filter((component) => component !== best.component);
    const foot = others.sort((a, b) => b.area - a.area)[0];
    footPixels = foot?.pixels ?? [];
  }

  if (footPixels.length < 25) return { ok: false, reason: 'no_reference' };
  const footLong = extent(footPixels).longPx;
  if (!(footLong > 8)) return { ok: false, reason: 'no_reference' };
  const lengthCm = (footLong * best.mmPerPx) / 10;
  if (lengthCm < 18 || lengthCm > 34) return { ok: false, reason: 'no_reference' };
  const uncertaintyCm = Math.max(0.4, (2.5 * best.mmPerPx) / 10);
  return { ok: true, lengthCm, uncertaintyCm, reference: best.kind };
}

export interface ShoeChartRow {
  size: string;
  lengthCm: number;
}

export interface ShoeRecommendation {
  mode: 'single' | 'between' | 'none';
  label: string | null;
  alternate: string | null;
  text: string;
}

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
  return 0.5 * (1 + sign * erf);
}

export function recommendShoeFromLength(
  lengthCm: number,
  uncertaintyCm: number,
  chart: ShoeChartRow[],
  locale: 'pt' | 'es' | 'en' = 'pt'
): ShoeRecommendation {
  const rows = chart.filter((row) => row.lengthCm > 0).sort((a, b) => a.lengthCm - b.lengthCm);
  if (!rows.length) {
    const text = locale === 'es'
      ? `Medimos cerca de ${lengthCm.toFixed(1)} cm, pero esta tabla no tiene el largo del pie.`
      : locale === 'en'
        ? `We measured about ${lengthCm.toFixed(1)} cm, but this chart has no foot length.`
        : `Medimos cerca de ${lengthCm.toFixed(1)} cm, mas esta tabela não traz o comprimento do pé.`;
    return { mode: 'none', label: null, alternate: null, text };
  }
  const scored = rows.map((row, index) => {
    const prev = rows[index - 1]?.lengthCm;
    const next = rows[index + 1]?.lengthCm;
    const low = prev == null ? row.lengthCm - 0.4 : (prev + row.lengthCm) / 2 - 0.3;
    const high = next == null ? row.lengthCm + 0.6 : (row.lengthCm + next) / 2 + 0.3;
    const sigma = Math.max(uncertaintyCm, 0.3);
    const probability = normalCdf((high - lengthCm) / sigma) - normalCdf((low - lengthCm) / sigma);
    return { ...row, probability };
  }).sort((a, b) => b.probability - a.probability);
  const best = scored[0];
  const second = scored[1];
  const between = !best || best.probability < 0.85 || (second && best.probability - second.probability < 0.2);
  if (!best || best.probability < 0.35) {
    const text = locale === 'es'
      ? 'Ningún número de esta tabla cubre el largo medido.'
      : locale === 'en'
        ? 'No size in this chart covers the measured length.'
        : 'Nenhum número desta tabela cobre o comprimento medido.';
    return { mode: 'none', label: null, alternate: null, text };
  }
  if (between && second) {
    const ordered = [best, second].sort((a, b) => a.lengthCm - b.lengthCm);
    const text = locale === 'es'
      ? `Entre ${ordered[0].size} y ${ordered[1].size}.`
      : locale === 'en'
        ? `Between ${ordered[0].size} and ${ordered[1].size}.`
        : `Entre ${ordered[0].size} e ${ordered[1].size}.`;
    return { mode: 'between', label: ordered[0].size, alternate: ordered[1].size, text };
  }
  const text = locale === 'es'
    ? `Tu número es ${best.size}.`
    : locale === 'en'
      ? `Your size is ${best.size}.`
      : `Seu número é ${best.size}.`;
  return { mode: 'single', label: best.size, alternate: null, text };
}
