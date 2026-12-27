/**
 * Comprimento do pé a partir de uma referência de tamanho conhecido na foto:
 * folha A4 (210 × 297 mm) ou cartão no padrão ID-1 (85,60 × 53,98 mm).
 *
 * Pipeline:
 * 1. Detecção adaptativa de candidatos (Otsu global + subtração de plano de iluminação)
 *    para funcionar em iluminação escura, clara ou com gradiente.
 * 2. Extração de contorno convexo + ajuste subpixel de 4 cantos (quadrilátero).
 * 3. Validação de perspectiva (recusa inclinação excessiva) e retificação por homografia (DLT).
 * 4. Segmentação do pé no plano retificado separando sombra projetada por cromaticidade
 *    (cor/saturação) e separação bimodal de luminância.
 * Sem referência confiável ou com inclinação excessiva, recusa com motivo claro e nunca chuta.
 */

export interface ImagePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type FootMeasureFailureReason = 'no_reference' | 'high_perspective' | 'no_foot';

export type FootMeasureResult =
  | {
      ok: true;
      lengthCm: number;
      uncertaintyCm: number;
      reference: 'a4' | 'card';
      perspectiveRatio?: number;
    }
  | { ok: false; reason: FootMeasureFailureReason };

const A4_SHORT_MM = 210;
const A4_LONG_MM = 297;
const A4_ASPECT = A4_LONG_MM / A4_SHORT_MM;

const CARD_SHORT_MM = 53.98;
const CARD_LONG_MM = 85.6;
const CARD_ASPECT = CARD_LONG_MM / CARD_SHORT_MM;

const ANALYSIS_MAX_SIDE = 640;
const MAX_PERSPECTIVE_RATIO = 1.75;
const MIN_CORNER_ANGLE_DEG = 52;
const MAX_CORNER_ANGLE_DEG = 128;

interface Point2D {
  x: number;
  y: number;
}

interface Component {
  area: number;
  pixels: Int32Array; // packed y * width + x
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function computeLuminance(image: ImagePixels): Float32Array {
  const { width, height, data } = image;
  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return lum;
}

function downsample(image: ImagePixels, maxSide: number): ImagePixels {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  if (scale >= 0.999) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  const xRatio = (image.width - 1) / Math.max(1, width - 1);
  const yRatio = (image.height - 1) / Math.max(1, height - 1);

  for (let y = 0; y < height; y += 1) {
    const sy = y * yRatio;
    const y0 = Math.floor(sy);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = x * xRatio;
      const x0 = Math.floor(sx);
      const x1 = Math.min(image.width - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * image.width + x0) * 4;
      const i10 = (y0 * image.width + x1) * 4;
      const i01 = (y1 * image.width + x0) * 4;
      const i11 = (y1 * image.width + x1) * 4;
      const out = (y * width + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      data[out] = Math.round(
        image.data[i00] * w00 + image.data[i10] * w10 + image.data[i01] * w01 + image.data[i11] * w11
      );
      data[out + 1] = Math.round(
        image.data[i00 + 1] * w00 +
          image.data[i10 + 1] * w10 +
          image.data[i01 + 1] * w01 +
          image.data[i11 + 1] * w11
      );
      data[out + 2] = Math.round(
        image.data[i00 + 2] * w00 +
          image.data[i10 + 2] * w10 +
          image.data[i01 + 2] * w01 +
          image.data[i11 + 2] * w11
      );
      data[out + 3] = 255;
    }
  }
  return { width, height, data };
}

function otsuThreshold(values: Float32Array, minVal = 0, maxVal = 255): { threshold: number; separation: number } {
  const bins = 256;
  const hist = new Uint32Array(bins);
  const range = Math.max(1e-6, maxVal - minVal);
  const n = values.length;
  for (let i = 0; i < n; i += 1) {
    const b = clamp(Math.floor(((values[i] - minVal) / range) * 255), 0, 255);
    hist[b] += 1;
  }

  let totalSum = 0;
  for (let i = 0; i < bins; i += 1) {
    totalSum += i * hist[i];
  }

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestBin = 128;
  let bestMeanDiff = 0;

  for (let i = 0; i < bins; i += 1) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (totalSum - sumB) / wF;
    const diff = mB - mF;
    const between = wB * wF * diff * diff;
    if (between > maxVar) {
      maxVar = between;
      bestBin = i;
      bestMeanDiff = Math.abs(diff);
    }
  }

  return {
    threshold: minVal + (bestBin / 255) * range,
    separation: (bestMeanDiff / 255) * range,
  };
}

/**
 * Ajusta um plano linear de iluminação B(x, y) = a*x + b*y + c usando a moldura externa
 * da imagem (o piso ao redor), permitindo segmentação robusta sob gradiente de luz.
 */
function fitBorderIlluminationPlane(
  lum: Float32Array,
  width: number,
  height: number
): { a: number; b: number; c: number } {
  const border = Math.max(2, Math.floor(Math.min(width, height) * 0.04));
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sx = 0;
  let sy = 0;
  let s1 = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;

  for (let y = 0; y < height; y += 1) {
    const onYBorder = y < border || y >= height - border;
    for (let x = 0; x < width; x += 1) {
      if (!onYBorder && x >= border && x < width - border) continue;
      const z = lum[y * width + x];
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      sx += x;
      sy += y;
      s1 += 1;
      sxz += x * z;
      syz += y * z;
      sz += z;
    }
  }

  const sol = solveLinearSystem(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, s1],
    ],
    [sxz, syz, sz]
  );

  if (!sol) {
    return { a: 0, b: 0, c: s1 > 0 ? sz / s1 : 128 };
  }
  return { a: sol[0], b: sol[1], c: sol[2] };
}

function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, idx) => [...row, rhs[idx]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const v = Math.abs(a[row][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const pivot = a[col][col];
    for (let j = col; j <= n; j += 1) {
      a[col][j] /= pivot;
    }
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j += 1) {
        a[row][j] -= factor * a[col][j];
      }
    }
  }

  return a.map((row) => row[n]);
}

function findComponents(mask: Uint8Array, width: number, height: number, minArea: number): Component[] {
  const total = width * height;
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  const found: Component[] = [];

  for (let start = 0; start < total; start += 1) {
    if (seen[start] || !mask[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    seen[start] = 1;

    let minX = start % width;
    let maxX = minX;
    let minY = Math.floor(start / width);
    let maxY = minY;

    while (head < tail) {
      const idx = queue[head];
      head += 1;
      const cx = idx % width;
      const cy = Math.floor(idx / width);
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      if (cx + 1 < width) {
        const n = idx + 1;
        if (!seen[n] && mask[n]) {
          seen[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (cx > 0) {
        const n = idx - 1;
        if (!seen[n] && mask[n]) {
          seen[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (cy + 1 < height) {
        const n = idx + width;
        if (!seen[n] && mask[n]) {
          seen[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
      if (cy > 0) {
        const n = idx - width;
        if (!seen[n] && mask[n]) {
          seen[n] = 1;
          queue[tail] = n;
          tail += 1;
        }
      }
    }

    if (tail >= minArea) {
      found.push({
        area: tail,
        pixels: queue.slice(0, tail),
        minX,
        maxX,
        minY,
        maxY,
      });
    }
  }
  return found;
}

function extractBoundaryPoints(component: Component, mask: Uint8Array, width: number, height: number): Point2D[] {
  const pts: Point2D[] = [];
  const pixels = component.pixels;
  for (let i = 0; i < pixels.length; i += 1) {
    const idx = pixels[i];
    const x = idx % width;
    const y = Math.floor(idx / width);
    const onEdge =
      x === 0 ||
      y === 0 ||
      x === width - 1 ||
      y === height - 1 ||
      !mask[idx - 1] ||
      !mask[idx + 1] ||
      !mask[idx - width] ||
      !mask[idx + width];
    if (onEdge) {
      pts.push({ x, y });
    }
  }
  return pts;
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points.slice();
  const sorted = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonArea(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function simplifyHullToQuad(hull: Point2D[]): Point2D[] | null {
  if (hull.length < 4) return null;
  const poly = hull.slice();
  while (poly.length > 4) {
    let minArea = Infinity;
    let removeIdx = 0;
    const n = poly.length;
    for (let i = 0; i < n; i += 1) {
      const prev = poly[(i - 1 + n) % n];
      const curr = poly[i];
      const next = poly[(i + 1) % n];
      const triArea = Math.abs(cross(prev, curr, next)) * 0.5;
      if (triArea < minArea) {
        minArea = triArea;
        removeIdx = i;
      }
    }
    poly.splice(removeIdx, 1);
  }
  return orderQuadClockwise(poly);
}

function orderQuadClockwise(pts: Point2D[]): Point2D[] {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;

  // Em coordenadas de imagem (y para baixo), atan2 crescente é sentido horário.
  const ordered = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));

  // Rotaciona para começar no canto superior esquerdo (menor x + y).
  let startIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < ordered.length; i += 1) {
    const s = ordered[i].x + ordered[i].y;
    if (s < bestSum) {
      bestSum = s;
      startIdx = i;
    }
  }
  return [
    ordered[startIdx],
    ordered[(startIdx + 1) % 4],
    ordered[(startIdx + 2) % 4],
    ordered[(startIdx + 3) % 4],
  ];
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function fitLinePCA(points: Point2D[]): { nx: number; ny: number; d: number } | null {
  if (points.length < 2) return null;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= points.length;
  my /= points.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  // Direção da reta: (cos(theta), sin(theta)); normal: (-sin(theta), cos(theta))
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  const d = nx * mx + ny * my;
  return { nx, ny, d };
}

function intersectLines(
  l1: { nx: number; ny: number; d: number },
  l2: { nx: number; ny: number; d: number }
): Point2D | null {
  const det = l1.nx * l2.ny - l2.nx * l1.ny;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (l1.d * l2.ny - l2.d * l1.ny) / det,
    y: (l1.nx * l2.d - l2.nx * l1.d) / det,
  };
}

function refineQuadCorners(quad: Point2D[], boundary: Point2D[], width: number, height: number): Point2D[] {
  const edgeLines: Array<{ nx: number; ny: number; d: number } | null> = [];
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const edgeLen = dist(a, b);
    const tol = Math.max(2.5, Math.min(6, edgeLen * 0.035));
    const near: Point2D[] = [];
    for (const p of boundary) {
      if (pointToSegmentDist(p, a, b) <= tol) {
        // Evita pontos colados demais nos cantos onde duas arestas se encontram.
        if (dist(p, a) > edgeLen * 0.08 && dist(p, b) > edgeLen * 0.08) {
          near.push(p);
        }
      }
    }
    const fitted = near.length >= 6 ? fitLinePCA(near) : null;
    if (fitted) {
      const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
      const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
      const signed = fitted.nx * cx + fitted.ny * cy - fitted.d;
      // Desloca 0.5 px para fora do centroide (centros de pixel da borda ficam 0.5 px para dentro).
      fitted.d += signed > 0 ? -0.5 : 0.5;
    }
    edgeLines.push(fitted);
  }

  const refined: Point2D[] = [];
  for (let i = 0; i < 4; i += 1) {
    const prevLine = edgeLines[(i + 3) % 4];
    const currLine = edgeLines[i];
    if (prevLine && currLine) {
      const pt = intersectLines(prevLine, currLine);
      if (
        pt &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y) &&
        dist(pt, quad[i]) <= Math.max(8, Math.min(width, height) * 0.04)
      ) {
        refined.push(pt);
        continue;
      }
    }
    refined.push(quad[i]);
  }
  return orderQuadClockwise(refined);
}

function cornerAngleDeg(prev: Point2D, curr: Point2D, next: Point2D): number {
  const v1x = prev.x - curr.x;
  const v1y = prev.y - curr.y;
  const v2x = next.x - curr.x;
  const v2y = next.y - curr.y;
  const denom = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (denom < 1e-6) return 0;
  const cos = clamp((v1x * v2x + v1y * v2y) / denom, -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

function evaluateQuadGeometry(quad: Point2D[]): {
  top: number;
  right: number;
  bottom: number;
  left: number;
  longAvg: number;
  shortAvg: number;
  isLandscape: boolean;
  perspectiveRatio: number;
  minAngleDeg: number;
  maxAngleDeg: number;
  area: number;
} {
  const top = dist(quad[0], quad[1]);
  const right = dist(quad[1], quad[2]);
  const bottom = dist(quad[2], quad[3]);
  const left = dist(quad[3], quad[0]);

  const horizAvg = (top + bottom) * 0.5;
  const vertAvg = (left + right) * 0.5;
  const isLandscape = horizAvg >= vertAvg;
  const longAvg = Math.max(horizAvg, vertAvg);
  const shortAvg = Math.max(1e-6, Math.min(horizAvg, vertAvg));

  const ratioTB = Math.max(top, bottom) / Math.max(1e-6, Math.min(top, bottom));
  const ratioLR = Math.max(left, right) / Math.max(1e-6, Math.min(left, right));
  const perspectiveRatio = Math.max(ratioTB, ratioLR);

  let minAngleDeg = 180;
  let maxAngleDeg = 0;
  for (let i = 0; i < 4; i += 1) {
    const ang = cornerAngleDeg(quad[(i + 3) % 4], quad[i], quad[(i + 1) % 4]);
    if (ang < minAngleDeg) minAngleDeg = ang;
    if (ang > maxAngleDeg) maxAngleDeg = ang;
  }

  return {
    top,
    right,
    bottom,
    left,
    longAvg,
    shortAvg,
    isLandscape,
    perspectiveRatio,
    minAngleDeg,
    maxAngleDeg,
    area: polygonArea(quad),
  };
}

/**
 * Calcula homografia 3×3 H que mapeia pontos de destino (plano retificado em px)
 * para pontos de origem (imagem original em px), para inverse warping sem buracos.
 */
function computeHomography(dst: Point2D[], src: Point2D[]): Float64Array | null {
  const m: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const u = dst[i].x;
    const v = dst[i].y;
    const x = src[i].x;
    const y = src[i].y;
    m.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    rhs.push(x);
    m.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    rhs.push(y);
  }
  const h = solveLinearSystem(m, rhs);
  if (!h) return null;
  return new Float64Array([h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]);
}

function applyHomography(H: Float64Array, u: number, v: number): Point2D | null {
  const w = H[6] * u + H[7] * v + H[8];
  if (Math.abs(w) < 1e-8) return null;
  return {
    x: (H[0] * u + H[1] * v + H[2]) / w,
    y: (H[3] * u + H[4] * v + H[5]) / w,
  };
}

function sampleBilinear(image: ImagePixels, sx: number, sy: number, out: Uint8ClampedArray, outOffset: number): boolean {
  if (sx < 0 || sy < 0 || sx > image.width - 1 || sy > image.height - 1) return false;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;

  const i00 = (y0 * image.width + x0) * 4;
  const i10 = (y0 * image.width + x1) * 4;
  const i01 = (y1 * image.width + x0) * 4;
  const i11 = (y1 * image.width + x1) * 4;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  out[outOffset] = Math.round(
    image.data[i00] * w00 + image.data[i10] * w10 + image.data[i01] * w01 + image.data[i11] * w11
  );
  out[outOffset + 1] = Math.round(
    image.data[i00 + 1] * w00 +
      image.data[i10 + 1] * w10 +
      image.data[i01 + 1] * w01 +
      image.data[i11 + 1] * w11
  );
  out[outOffset + 2] = Math.round(
    image.data[i00 + 2] * w00 +
      image.data[i10 + 2] * w10 +
      image.data[i01 + 2] * w01 +
      image.data[i11 + 2] * w11
  );
  out[outOffset + 3] = 255;
  return true;
}

function warpPlane(
  image: ImagePixels,
  H: Float64Array,
  outWidth: number,
  outHeight: number,
  offsetX = 0,
  offsetY = 0
): { image: ImagePixels; validMask: Uint8Array } {
  const data = new Uint8ClampedArray(outWidth * outHeight * 4);
  const validMask = new Uint8Array(outWidth * outHeight);
  for (let y = 0; y < outHeight; y += 1) {
    const v = y + offsetY;
    for (let x = 0; x < outWidth; x += 1) {
      const u = x + offsetX;
      const pt = applyHomography(H, u, v);
      if (!pt) continue;
      const idx = y * outWidth + x;
      if (sampleBilinear(image, pt.x, pt.y, data, idx * 4)) {
        validMask[idx] = 1;
      }
    }
  }
  return { image: { width: outWidth, height: outHeight, data }, validMask };
}

function orientedExtent(component: Component, width: number): { longPx: number; shortPx: number } {
  const n = component.area;
  if (n < 10) return { longPx: 0, shortPx: 0 };
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i += 1) {
    const idx = component.pixels[i];
    meanX += idx % width;
    meanY += Math.floor(idx / width);
  }
  meanX /= n;
  meanY /= n;

  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < n; i += 1) {
    const idx = component.pixels[i];
    const dx = (idx % width) - meanX;
    const dy = Math.floor(idx / width) - meanY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }

  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minA = Infinity;
  let maxA = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const idx = component.pixels[i];
    const dx = (idx % width) - meanX;
    const dy = Math.floor(idx / width) - meanY;
    const a = dx * cos + dy * sin;
    const b = -dx * sin + dy * cos;
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
  }

  const w = maxA - minA + 1;
  const h = maxB - minB + 1;
  return {
    longPx: Math.max(w, h),
    shortPx: Math.max(1, Math.min(w, h)),
  };
}

function medianOf(arr: number[]): number {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Segmenta o pé no plano retificado (folha A4 ou piso ao redor do cartão),
 * rejeitando sombras projetadas que mantêm a cromaticidade do fundo e só escurecem a luminância.
 */
function segmentFootOnRectifiedPlane(
  rectified: ImagePixels,
  validMask: Uint8Array,
  pxPerMm: number,
  excludeBox?: { x0: number; y0: number; x1: number; y1: number },
  isA4Interior = true
): { lengthCm: number } | null {
  const { width, height, data } = rectified;
  const total = width * height;
  const lum = computeLuminance(rectified);

  // Estima a cor e luminância do fundo (papel A4 ou piso) a partir da região de borda/mais clara válida.
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  const bgL: number[] = [];

  const border = Math.max(3, Math.floor(Math.min(width, height) * 0.06));
  for (let y = 0; y < height; y += 1) {
    const onBorder = y < border || y >= height - border;
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (!validMask[idx]) continue;
      if (excludeBox && x >= excludeBox.x0 && x <= excludeBox.x1 && y >= excludeBox.y0 && y <= excludeBox.y1) {
        continue;
      }
      if (!onBorder && x >= border && x < width - border) continue;
      const p = idx * 4;
      bgR.push(data[p]);
      bgG.push(data[p + 1]);
      bgB.push(data[p + 2]);
      bgL.push(lum[idx]);
    }
  }

  if (bgL.length < 20) return null;

  // Para A4, o papel iluminado tende a estar no quantil superior da borda (mesmo se o tornozelo cruzar um lado).
  const bgIdx = isA4Interior ? Math.floor(bgL.length * 0.75) : Math.floor(bgL.length * 0.5);
  const sortedR = bgR.slice().sort((a, b) => a - b);
  const sortedG = bgG.slice().sort((a, b) => a - b);
  const sortedB = bgB.slice().sort((a, b) => a - b);
  const sortedL = bgL.slice().sort((a, b) => a - b);

  const refR = sortedR[bgIdx];
  const refG = sortedG[bgIdx];
  const refB = sortedB[bgIdx];
  const refL = Math.max(1, sortedL[bgIdx]);

  const refSum = refR + refG + refB + 1;
  const refRn = refR / refSum;
  const refGn = refG / refSum;
  const refBn = refB / refSum;

  // Passo 1: identificar todos os pixels que diferem do fundo (pé + eventual sombra).
  const nonBgMask = new Uint8Array(total);
  const chromaDist = new Float32Array(total);
  const lumRatio = new Float32Array(total);

  let nonBgCount = 0;
  let chromaticCount = 0;

  const margin = isA4Interior ? Math.max(2, Math.round(pxPerMm * 2)) : 0;

  for (let y = margin; y < height - margin; y += 1) {
    for (let x = margin; x < width - margin; x += 1) {
      const idx = y * width + x;
      if (!validMask[idx]) continue;
      if (excludeBox && x >= excludeBox.x0 && x <= excludeBox.x1 && y >= excludeBox.y0 && y <= excludeBox.y1) {
        continue;
      }

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const l = lum[idx];

      const sum = r + g + b + 1;
      const cd = Math.abs(r / sum - refRn) + Math.abs(g / sum - refGn) + Math.abs(b / sum - refBn);
      const lr = l / refL;
      const lumDiff = Math.abs(l - refL);

      chromaDist[idx] = cd;
      lumRatio[idx] = lr;

      // Diferença significativa de cromaticidade OU de luminância em relação ao papel/piso.
      const isDifferent = cd >= 0.048 || lumDiff >= Math.max(22, refL * 0.16);
      if (isDifferent) {
        nonBgMask[idx] = 1;
        nonBgCount += 1;
        if (cd >= 0.048) chromaticCount += 1;
      }
    }
  }

  if (nonBgCount < Math.max(30, pxPerMm * pxPerMm * 150)) return null;

  // Passo 2: separar pé real de sombra projetada.
  const footMask = new Uint8Array(total);
  const hasChromaticFoot = chromaticCount / nonBgCount >= 0.22;

  if (hasChromaticFoot) {
    // Foto colorida: sombra projetada mantém cromaticidade do fundo (chromaDist baixo) e luminância moderada.
    // Pé (qualquer tom de pele ou meia) tem cromaticidade distinta ou é muito mais escuro que sombra difusa.
    const nonBgChromaValues: number[] = [];
    for (let i = 0; i < total; i += 1) {
      if (nonBgMask[i] && chromaDist[i] >= 0.048) nonBgChromaValues.push(chromaDist[i]);
    }
    const medChroma = medianOf(nonBgChromaValues);
    const chromaCutoff = clamp(medChroma * 0.45, 0.038, 0.075);

    for (let i = 0; i < total; i += 1) {
      if (!nonBgMask[i]) continue;
      const cd = chromaDist[i];
      const lr = lumRatio[i];
      // Aceita pixel se tiver cromaticidade de pé OU se for muito escuro (ex: pele muito escura/meia preta).
      if (cd >= chromaCutoff || lr <= 0.24) {
        footMask[i] = 1;
      }
    }
  } else {
    // Imagem em escala de cinza (ou pé acromático): usa separação bimodal (Otsu) nos pixels
    // fora do fundo para separar o pé mais escuro de uma sombra projetada mais clara.
    const nonBgLums = new Float32Array(nonBgCount);
    let k = 0;
    let minL = 255;
    let maxL = 0;
    for (let i = 0; i < total; i += 1) {
      if (!nonBgMask[i]) continue;
      const l = lum[i];
      nonBgLums[k] = l;
      k += 1;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }

    const { threshold, separation } = otsuThreshold(nonBgLums, minL, maxL);
    // Só aplica corte de sombra se houver separação bimodal clara entre pé e sombra.
    const hasShadowMode = separation >= 35 && maxL / refL >= 0.42 && minL / refL <= 0.48;

    for (let i = 0; i < total; i += 1) {
      if (!nonBgMask[i]) continue;
      if (!hasShadowMode || lum[i] <= threshold) {
        footMask[i] = 1;
      }
    }
  }

  const minFootArea = Math.max(40, Math.round(pxPerMm * pxPerMm * 300)); // ~3 cm² mínimo
  const footComponents = findComponents(footMask, width, height, minFootArea);
  if (!footComponents.length) return null;

  // Escolhe o componente mais plausível como pé (maior área com comprimento físico 16–34 cm).
  footComponents.sort((a, b) => b.area - a.area);
  for (const comp of footComponents) {
    const ext = orientedExtent(comp, width);
    const lengthCm = ext.longPx / (pxPerMm * 10);
    const widthCm = ext.shortPx / (pxPerMm * 10);
    const aspect = ext.longPx / Math.max(1, ext.shortPx);
    if (lengthCm >= 16 && lengthCm <= 34 && widthCm >= 3.5 && widthCm <= 15 && aspect >= 1.4 && aspect <= 5.0) {
      return { lengthCm };
    }
  }

  return null;
}

interface QuadCandidate {
  quad: Point2D[];
  geom: ReturnType<typeof evaluateQuadGeometry>;
  fillRatio: number;
  hullSolidity: number;
  score: number;
  kindHint: 'a4' | 'card';
}

function collectReferenceCandidates(image: ImagePixels, lum: Float32Array): {
  candidates: QuadCandidate[];
  rejectedForPerspective: boolean;
} {
  const { width, height } = image;
  const total = width * height;
  const minSide = Math.min(width, height);
  const maxSide = Math.max(width, height);

  // 1. Otsu global na luminância
  const globalOtsu = otsuThreshold(lum, 0, 255);
  const maskGlobalBright = new Uint8Array(total);
  const maskGlobalDark = new Uint8Array(total);

  // 2. Plano de iluminação ajustado na borda (lida com gradiente forte de luz)
  const plane = fitBorderIlluminationPlane(lum, width, height);
  const diff = new Float32Array(total);
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const d = lum[idx] - (plane.a * x + plane.b * y + plane.c);
      diff[idx] = d;
      if (d < minDiff) minDiff = d;
      if (d > maxDiff) maxDiff = d;
    }
  }

  const diffOtsu = otsuThreshold(diff, minDiff, maxDiff);
  const brightDiffCut = Math.max(14, diffOtsu.threshold > 8 ? diffOtsu.threshold : maxDiff * 0.35);
  const darkDiffCut = Math.min(-14, diffOtsu.threshold < -8 ? diffOtsu.threshold : minDiff * 0.35);

  const maskPlaneBright = new Uint8Array(total);
  const maskPlaneDark = new Uint8Array(total);

  for (let i = 0; i < total; i += 1) {
    if (globalOtsu.separation >= 16) {
      if (lum[i] >= globalOtsu.threshold) maskGlobalBright[i] = 1;
      else maskGlobalDark[i] = 1;
    }
    if (diff[i] >= brightDiffCut) maskPlaneBright[i] = 1;
    if (diff[i] <= darkDiffCut) maskPlaneDark[i] = 1;
  }

  const masks = [maskPlaneBright, maskGlobalBright, maskPlaneDark, maskGlobalDark];
  const minCompArea = Math.max(120, Math.round(total * 0.008));
  const candidates: QuadCandidate[] = [];
  let rejectedForPerspective = false;

  for (const mask of masks) {
    const comps = findComponents(mask, width, height, minCompArea);
    for (const comp of comps) {
      // Ignora componentes que tomam quase toda a imagem (o próprio piso).
      const bboxW = comp.maxX - comp.minX + 1;
      const bboxH = comp.maxY - comp.minY + 1;
      if (bboxW >= width * 0.95 && bboxH >= height * 0.95) continue;

      const boundary = extractBoundaryPoints(comp, mask, width, height);
      if (boundary.length < 16) continue;

      const hull = convexHull(boundary);
      const hullArea = polygonArea(hull);
      if (hullArea < minCompArea) continue;

      const rawQuad = simplifyHullToQuad(hull);
      if (!rawQuad) continue;

      const quad = refineQuadCorners(rawQuad, boundary, width, height);
      const geom = evaluateQuadGeometry(quad);

      if (geom.longAvg < minSide * 0.12 || geom.longAvg > maxSide * 0.95) continue;

      const hullSolidity = Math.min(geom.area, hullArea) / Math.max(geom.area, hullArea, 1);
      if (hullSolidity < 0.86) continue;

      const fillRatio = comp.area / Math.max(1, geom.area);
      if (fillRatio < 0.32) continue;

      // Valida ângulos e perspectiva.
      if (
        geom.perspectiveRatio > MAX_PERSPECTIVE_RATIO ||
        geom.minAngleDeg < MIN_CORNER_ANGLE_DEG ||
        geom.maxAngleDeg > MAX_CORNER_ANGLE_DEG
      ) {
        // Verifica se parecia uma referência (aspecto plausível) mas com inclinação exagerada.
        const rawAspect = geom.longAvg / geom.shortAvg;
        if (rawAspect >= 1.1 && rawAspect <= 2.2 && fillRatio >= 0.4) {
          rejectedForPerspective = true;
        }
        continue;
      }

      // Classificação preliminar A4 vs Cartão considerando leve compressão por perspectiva.
      const aspect = geom.longAvg / geom.shortAvg;
      const aspectTol = geom.perspectiveRatio > 1.08 ? 0.16 : 0.08;
      const a4Err = Math.abs(aspect - A4_ASPECT) / A4_ASPECT;
      const cardErr = Math.abs(aspect - CARD_ASPECT) / CARD_ASPECT;

      if (a4Err > aspectTol && cardErr > aspectTol) continue;

      // Registra como candidato (se ambos estiverem na tolerância, testaremos o mais provável primeiro).
      const preferKinds: Array<'a4' | 'card'> = [];
      if (a4Err <= aspectTol && cardErr <= aspectTol) {
        // Folha A4 com pé em cima costuma ocupar mais área e/ou ter fill < 0.92; cartão é compacto e sólido.
        if (geom.area / total >= 0.16 && fillRatio < 0.95) {
          preferKinds.push('a4', 'card');
        } else if (a4Err <= cardErr) {
          preferKinds.push('a4', 'card');
        } else {
          preferKinds.push('card', 'a4');
        }
      } else if (a4Err <= aspectTol) {
        preferKinds.push('a4');
      } else {
        preferKinds.push('card');
      }

      for (const kindHint of preferKinds) {
        const err = kindHint === 'a4' ? a4Err : cardErr;
        const score = hullSolidity * 2 - err * 4 + Math.min(1, geom.area / (total * 0.4));
        candidates.push({ quad, geom, fillRatio, hullSolidity, score, kindHint });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return { candidates, rejectedForPerspective };
}

function measureWithCandidate(
  image: ImagePixels,
  candidate: QuadCandidate
): { lengthCm: number; uncertaintyCm: number; reference: 'a4' | 'card'; perspectiveRatio: number } | null {
  const { quad, geom, kindHint } = candidate;

  if (kindHint === 'a4') {
    const pxPerMm = 1.5; // 315 × 446 px no plano retificado
    const rectW = Math.round((geom.isLandscape ? A4_LONG_MM : A4_SHORT_MM) * pxPerMm);
    const rectH = Math.round((geom.isLandscape ? A4_SHORT_MM : A4_LONG_MM) * pxPerMm);
    const dstQuad: Point2D[] = [
      { x: 0, y: 0 },
      { x: rectW, y: 0 },
      { x: rectW, y: rectH },
      { x: 0, y: rectH },
    ];
    const H = computeHomography(dstQuad, quad);
    if (!H) return null;

    const { image: rectified, validMask } = warpPlane(image, H, rectW, rectH, 0, 0);
    const foot = segmentFootOnRectifiedPlane(rectified, validMask, pxPerMm, undefined, true);
    if (!foot) return null;

    const mmPerPxSrc = A4_LONG_MM / geom.longAvg;
    const uncertaintyCm = Math.max(
      0.3,
      (1.8 * mmPerPxSrc) / 10 + Math.max(0, geom.perspectiveRatio - 1) * 0.35
    );
    return {
      lengthCm: foot.lengthCm,
      uncertaintyCm,
      reference: 'a4',
      perspectiveRatio: Number(geom.perspectiveRatio.toFixed(2)),
    };
  }

  // Cartão ID-1 ao lado do pé no mesmo plano do chão.
  // Exige cartão sólido (sem buraco de pé em cima dele).
  if (candidate.fillRatio < 0.72) return null;

  const pxPerMm = 1.0; // 1 px = 1 mm no plano do chão
  const cardW = (geom.isLandscape ? CARD_LONG_MM : CARD_SHORT_MM) * pxPerMm;
  const cardH = (geom.isLandscape ? CARD_SHORT_MM : CARD_LONG_MM) * pxPerMm;

  const dstQuad: Point2D[] = [
    { x: 0, y: 0 },
    { x: cardW, y: 0 },
    { x: cardW, y: cardH },
    { x: 0, y: cardH },
  ];
  const H = computeHomography(dstQuad, quad);
  if (!H) return null;

  // Retifica uma janela de piso ao redor do cartão (±360 mm) onde o pé deve estar.
  const padMm = 360;
  const minU = -padMm;
  const minV = -padMm;
  const outW = Math.round(cardW + padMm * 2);
  const outH = Math.round(cardH + padMm * 2);

  const { image: rectified, validMask } = warpPlane(image, H, outW, outH, minU, minV);
  const excludeBox = {
    x0: Math.floor(-minU - 4),
    y0: Math.floor(-minV - 4),
    x1: Math.ceil(cardW - minU + 4),
    y1: Math.ceil(cardH - minV + 4),
  };

  const foot = segmentFootOnRectifiedPlane(rectified, validMask, pxPerMm, excludeBox, false);
  if (!foot) return null;

  const mmPerPxSrc = CARD_LONG_MM / geom.longAvg;
  const uncertaintyCm = Math.max(
    0.45,
    (2.8 * mmPerPxSrc) / 10 + Math.max(0, geom.perspectiveRatio - 1) * 0.55
  );
  return {
    lengthCm: foot.lengthCm,
    uncertaintyCm,
    reference: 'card',
    perspectiveRatio: Number(geom.perspectiveRatio.toFixed(2)),
  };
}

export function measureFootLength(image: ImagePixels): FootMeasureResult {
  const scaled = downsample(image, ANALYSIS_MAX_SIDE);
  if (scaled.width < 40 || scaled.height < 40) return { ok: false, reason: 'no_reference' };

  const lum = computeLuminance(scaled);
  const { candidates, rejectedForPerspective } = collectReferenceCandidates(scaled, lum);

  if (!candidates.length) {
    return { ok: false, reason: rejectedForPerspective ? 'high_perspective' : 'no_reference' };
  }

  for (const candidate of candidates) {
    const result = measureWithCandidate(scaled, candidate);
    if (result && result.lengthCm >= 18 && result.lengthCm <= 34) {
      return {
        ok: true,
        lengthCm: result.lengthCm,
        uncertaintyCm: result.uncertaintyCm,
        reference: result.reference,
        perspectiveRatio: result.perspectiveRatio,
      };
    }
  }

  return { ok: false, reason: rejectedForPerspective ? 'high_perspective' : 'no_foot' };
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
  const erf =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-a * a));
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
    const text =
      locale === 'es'
        ? `Medimos cerca de ${lengthCm.toFixed(1)} cm, pero esta tabla no tiene el largo del pie.`
        : locale === 'en'
          ? `We measured about ${lengthCm.toFixed(1)} cm, but this chart has no foot length.`
          : `Medimos cerca de ${lengthCm.toFixed(1)} cm, mas esta tabela não traz o comprimento do pé.`;
    return { mode: 'none', label: null, alternate: null, text };
  }
  const scored = rows
    .map((row, index) => {
      const prev = rows[index - 1]?.lengthCm;
      const next = rows[index + 1]?.lengthCm;
      const low = prev == null ? row.lengthCm - 0.4 : (prev + row.lengthCm) / 2 - 0.3;
      const high = next == null ? row.lengthCm + 0.6 : (row.lengthCm + next) / 2 + 0.3;
      const sigma = Math.max(uncertaintyCm, 0.3);
      const probability = normalCdf((high - lengthCm) / sigma) - normalCdf((low - lengthCm) / sigma);
      return { ...row, probability };
    })
    .sort((a, b) => b.probability - a.probability);
  const best = scored[0];
  const second = scored[1];
  const between = !best || best.probability < 0.85 || (second && best.probability - second.probability < 0.2);
  if (!best || best.probability < 0.35) {
    const text =
      locale === 'es'
        ? 'Ningún número de esta tabla cubre el largo medido.'
        : locale === 'en'
          ? 'No size in this chart covers the measured length.'
          : 'Nenhum número desta tabela cobre o comprimento medido.';
    return { mode: 'none', label: null, alternate: null, text };
  }
  if (between && second) {
    const ordered = [best, second].sort((a, b) => a.lengthCm - b.lengthCm);
    const text =
      locale === 'es'
        ? `Entre ${ordered[0].size} y ${ordered[1].size}.`
        : locale === 'en'
          ? `Between ${ordered[0].size} and ${ordered[1].size}.`
          : `Entre ${ordered[0].size} e ${ordered[1].size}.`;
    return { mode: 'between', label: ordered[0].size, alternate: ordered[1].size, text };
  }
  const text =
    locale === 'es'
      ? `Tu número es ${best.size}.`
      : locale === 'en'
        ? `Your size is ${best.size}.`
        : `Seu número é ${best.size}.`;
  return { mode: 'single', label: best.size, alternate: null, text };
}
