import { ANSUR_COEFFICIENTS } from './ansurCoefficients';
import { ellipseCircumference } from './ellipse';
import type {
  CircumferenceKey,
  CollectionType,
  MeasuredValue,
  NormalizedLandmark,
  PhotoCapture,
  SegmentationMask,
  Sex,
} from './types';

const POSE = {
  nose: 0,
  leftEye: 2,
  rightEye: 5,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFoot: 31,
  rightFoot: 32,
} as const;

export function landmarkAt(landmarks: NormalizedLandmark[], index: number): NormalizedLandmark | null {
  const point = landmarks[index];
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return point;
}

export function downsampleMask(mask: SegmentationMask, maxEdge = 480): SegmentationMask {
  const scale = Math.min(1, maxEdge / Math.max(mask.width, mask.height));
  if (scale >= 0.999) {
    return mask;
  }
  const width = Math.max(1, Math.round(mask.width * scale));
  const height = Math.max(1, Math.round(mask.height * scale));
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(mask.height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(mask.width - 1, Math.floor((x + 0.5) / scale));
      data[y * width + x] = Number(mask.data[sourceY * mask.width + sourceX] ?? 0);
    }
  }
  return { width, height, data };
}

export interface RowSpan {
  leftPx: number;
  rightPx: number;
  widthPx: number;
  /** Largura da transição 0.2–0.8 nas bordas do tronco, em pixels da máscara. */
  softPx: number;
}

export interface SpanOptions {
  threshold?: number;
  /** Posição horizontal normalizada (0–1) esperada do eixo central do tronco nesta linha. */
  centerXNorm?: number;
}

export function spanAtNormalizedY(
  mask: SegmentationMask,
  yNorm: number,
  options?: number | SpanOptions
): RowSpan | null {
  if (!mask.width || !mask.height) return null;
  const threshold = typeof options === 'number' ? options : (options?.threshold ?? 0.5);
  const centerXNorm = typeof options === 'object' ? options?.centerXNorm : undefined;
  const centerPx =
    typeof centerXNorm === 'number' && Number.isFinite(centerXNorm)
      ? Math.max(0, Math.min(mask.width - 1, Math.round(centerXNorm * (mask.width - 1))))
      : null;

  const centerY = Math.max(0, Math.min(mask.height - 1, Math.round(yNorm * (mask.height - 1))));
  const spans: RowSpan[] = [];
  for (let delta = -1; delta <= 1; delta += 1) {
    const y = Math.max(0, Math.min(mask.height - 1, centerY + delta));
    const span = spanOfRow(mask, y, threshold, centerPx);
    if (span) spans.push(span);
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a.widthPx - b.widthPx);
  return spans[Math.floor(spans.length / 2)];
}

function spanOfRow(
  mask: SegmentationMask,
  y: number,
  threshold: number,
  centerPx: number | null
): RowSpan | null {
  const offset = y * mask.width;
  const runs: Array<{ left: number; right: number }> = [];
  let runStart = -1;

  for (let x = 0; x < mask.width; x += 1) {
    const value = Number(mask.data[offset + x] ?? 0);
    if (value >= threshold) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      runs.push({ left: runStart, right: x - 1 });
      runStart = -1;
    }
  }
  if (runStart >= 0) {
    runs.push({ left: runStart, right: mask.width - 1 });
  }

  if (!runs.length) return null;

  let chosen: { left: number; right: number } | null = null;
  if (centerPx != null) {
    chosen = runs.find((run) => run.left <= centerPx && centerPx <= run.right) ?? null;
    if (!chosen) {
      const maxTolerancePx = Math.max(4, Math.round(mask.width * 0.08));
      let bestDist = Infinity;
      for (const run of runs) {
        const dist = centerPx < run.left ? run.left - centerPx : centerPx - run.right;
        if (dist <= maxTolerancePx && dist < bestDist) {
          bestDist = dist;
          chosen = run;
        }
      }
    }
  } else {
    chosen = runs.reduce((widest, run) => (run.right - run.left > widest.right - widest.left ? run : widest), runs[0]);
  }

  if (!chosen || chosen.right <= chosen.left) return null;

  // Conta pixels de transição suave apenas na vizinhança das bordas do tronco escolhido,
  // evitando que bordas de braços ou objetos laterais disparem falso positivo de blurry_edges.
  const edgePad = 6;
  const softStart = Math.max(0, chosen.left - edgePad);
  const softEnd = Math.min(mask.width - 1, chosen.right + edgePad);
  let soft = 0;
  for (let x = softStart; x <= softEnd; x += 1) {
    const value = Number(mask.data[offset + x] ?? 0);
    if (value > 0.2 && value < 0.8) soft += 1;
  }

  return {
    leftPx: chosen.left,
    rightPx: chosen.right,
    widthPx: chosen.right - chosen.left,
    softPx: soft,
  };
}

export interface BodyScale {
  cmPerPx: number;
  headY: number;
  footY: number;
  bodyHeightPx: number;
  source?: 'full_body' | 'upper_body';
  scaleUncertaintyRel?: number;
}

/**
 * Escala = altura declarada / distância em pixels da cabeça aos pés.
 * X e Y normalizados são convertidos com a largura e a altura reais da imagem,
 * então uma foto vertical não trata 0.1 em X como o mesmo centímetro que 0.1 em Y.
 * O eixo Z do MediaPipe não entra na escala.
 */
export function bodyScale(
  photo: PhotoCapture,
  heightCm: number,
  options?: { collectionType?: CollectionType; gender?: Sex }
): BodyScale | null {
  if (!(heightCm > 0)) return null;
  const head = headTop(photo.landmarks);
  if (head == null) return null;
  const foot = footBottom(photo.landmarks);
  if (foot != null && foot > head + 0.05) {
    const bodyHeightPx = (foot - head) * photo.imageHeight;
    if (bodyHeightPx >= 40) {
      return {
        cmPerPx: heightCm / bodyHeightPx,
        headY: head,
        footY: foot,
        bodyHeightPx,
        source: 'full_body',
        scaleUncertaintyRel: 0,
      };
    }
  }
  if (options?.collectionType === 'upper') {
    const leftHip = landmarkAt(photo.landmarks, POSE.leftHip);
    const rightHip = landmarkAt(photo.landmarks, POSE.rightHip);
    const hipsInFrame =
      !!leftHip &&
      !!rightHip &&
      (leftHip.visibility ?? 1) >= 0.4 &&
      (rightHip.visibility ?? 1) >= 0.4 &&
      leftHip.y <= 0.985 &&
      rightHip.y <= 0.985;
    if (!hipsInFrame) return null;
    const hipY = (leftHip.y + rightHip.y) / 2;
    if (hipY <= head + 0.05) return null;
    const upperPx = (hipY - head) * photo.imageHeight;
    if (upperPx < 30) return null;
    // Proporção antropométrica topo da cabeça → linha do quadril (ANSUR II).
    const crownToHipFraction = options.gender === 'female' ? 0.485 : 0.48;
    const estimatedUpperCm = heightCm * crownToHipFraction;
    const bodyHeightPx = upperPx / crownToHipFraction;
    return {
      cmPerPx: estimatedUpperCm / upperPx,
      headY: head,
      footY: hipY,
      bodyHeightPx,
      source: 'upper_body',
      scaleUncertaintyRel: 0.06,
    };
  }
  return null;
}

function headTop(landmarks: NormalizedLandmark[]): number | null {
  const nose = landmarkAt(landmarks, POSE.nose);
  const shoulders = [landmarkAt(landmarks, POSE.leftShoulder), landmarkAt(landmarks, POSE.rightShoulder)]
    .filter((point): point is NormalizedLandmark => !!point);
  const candidates = [POSE.nose, POSE.leftEye, POSE.rightEye, POSE.leftEar, POSE.rightEar]
    .map((index) => landmarkAt(landmarks, index))
    .filter((point): point is NormalizedLandmark => !!point);
  if (!candidates.length || !nose) return null;
  const highest = Math.min(...candidates.map((point) => point.y));
  const shoulderY = shoulders.length
    ? shoulders.reduce((sum, point) => sum + point.y, 0) / shoulders.length
    : nose.y + 0.12;
  const crown = nose.y - Math.max(0.03, (shoulderY - nose.y) * 0.55);
  return Math.max(0, Math.min(highest, crown));
}

function footBottom(landmarks: NormalizedLandmark[]): number | null {
  const points = [POSE.leftAnkle, POSE.rightAnkle, POSE.leftHeel, POSE.rightHeel, POSE.leftFoot, POSE.rightFoot]
    .map((index) => landmarkAt(landmarks, index))
    .filter((point): point is NormalizedLandmark => !!point && (point.visibility ?? 1) >= 0.4 && point.y <= 0.985);
  if (!points.length) return null;
  return Math.max(...points.map((point) => point.y));
}

export interface LevelWidths {
  shoulder: RowSpan;
  chest: RowSpan;
  waist: RowSpan;
  hip: RowSpan;
  shoulderY: number;
  chestY: number;
  waistY: number;
  hipY: number;
}

export function measurementLevels(landmarks: NormalizedLandmark[]): { shoulderY: number; chestY: number; waistY: number; hipY: number } | null {
  const leftShoulder = landmarkAt(landmarks, POSE.leftShoulder);
  const rightShoulder = landmarkAt(landmarks, POSE.rightShoulder);
  const leftHip = landmarkAt(landmarks, POSE.leftHip);
  const rightHip = landmarkAt(landmarks, POSE.rightHip);
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return null;
  const shoulderY = (leftShoulder.y + rightShoulder.y) / 2;
  const hipY = (leftHip.y + rightHip.y) / 2;
  const torso = hipY - shoulderY;
  if (torso < 0.04) return null;
  return {
    shoulderY,
    chestY: shoulderY + torso * 0.38,
    waistY: shoulderY + torso * 0.7,
    hipY: Math.min(0.98, hipY + torso * 0.08),
  };
}

function torsoCenterXAt(landmarks: NormalizedLandmark[], yNorm: number): number | undefined {
  const leftShoulder = landmarkAt(landmarks, POSE.leftShoulder);
  const rightShoulder = landmarkAt(landmarks, POSE.rightShoulder);
  const leftHip = landmarkAt(landmarks, POSE.leftHip);
  const rightHip = landmarkAt(landmarks, POSE.rightHip);
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return undefined;
  const shoulderX = (leftShoulder.x + rightShoulder.x) / 2;
  const shoulderY = (leftShoulder.y + rightShoulder.y) / 2;
  const hipX = (leftHip.x + rightHip.x) / 2;
  const hipY = (leftHip.y + rightHip.y) / 2;
  const dy = hipY - shoulderY;
  if (Math.abs(dy) < 1e-4) return (shoulderX + hipX) / 2;
  const t = Math.max(0, Math.min(1, (yNorm - shoulderY) / dy));
  return shoulderX + (hipX - shoulderX) * t;
}

export function widthsFromMask(photo: PhotoCapture): LevelWidths | null {
  if (!photo.mask) return null;
  const levels = measurementLevels(photo.landmarks);
  if (!levels) return null;
  const shoulder = spanAtNormalizedY(photo.mask, levels.shoulderY, {
    centerXNorm: torsoCenterXAt(photo.landmarks, levels.shoulderY),
  });
  const chest = spanAtNormalizedY(photo.mask, levels.chestY, {
    centerXNorm: torsoCenterXAt(photo.landmarks, levels.chestY),
  });
  const waist = spanAtNormalizedY(photo.mask, levels.waistY, {
    centerXNorm: torsoCenterXAt(photo.landmarks, levels.waistY),
  });
  const hip = spanAtNormalizedY(photo.mask, levels.hipY, {
    centerXNorm: torsoCenterXAt(photo.landmarks, levels.hipY),
  });
  if (!shoulder || !chest || !waist || !hip) return null;
  return { ...levels, shoulder, chest, waist, hip };
}

export function spanToCm(span: RowSpan, photo: PhotoCapture, scale: BodyScale): { cm: number; uncertaintyCm: number } {
  const imagePx = span.widthPx * (photo.imageWidth / Math.max(photo.mask?.width || photo.imageWidth, 1));
  const cm = imagePx * scale.cmPerPx;
  const edgePx = 1.5 + span.softPx * 0.15;
  const edgeUncertaintyCm = Math.max(1.1, edgePx * (photo.imageWidth / Math.max(photo.mask?.width || photo.imageWidth, 1)) * scale.cmPerPx);
  const scaleUncertaintyCm = scale.scaleUncertaintyRel ? cm * scale.scaleUncertaintyRel : 0;
  const uncertaintyCm = Math.hypot(edgeUncertaintyCm, scaleUncertaintyCm);
  return { cm, uncertaintyCm };
}

export function circumferenceFromWidths(
  gender: Sex,
  key: CircumferenceKey,
  width: { cm: number; uncertaintyCm: number },
  sideDepth?: { cm: number; uncertaintyCm: number } | null
): MeasuredValue {
  const ratio = ANSUR_COEFFICIENTS[gender].depthToWidth[key];
  const depthCm = sideDepth?.cm ?? width.cm * ratio.mean;
  const depthSigma = sideDepth?.uncertaintyCm
    ?? Math.hypot(width.uncertaintyCm * ratio.mean, width.cm * ratio.sd);
  const cm = ellipseCircumference(width.cm, depthCm);
  const alongWidth = ellipseCircumference(width.cm + width.uncertaintyCm, depthCm) - cm;
  const alongDepth = ellipseCircumference(width.cm, depthCm + depthSigma) - cm;
  return { cm, uncertaintyCm: Math.max(1.2, Math.hypot(alongWidth, alongDepth)) };
}

export function segmentLengthCm(
  photo: PhotoCapture,
  scale: BodyScale,
  from: NormalizedLandmark,
  to: NormalizedLandmark
): number {
  const dx = (to.x - from.x) * photo.imageWidth;
  const dy = (to.y - from.y) * photo.imageHeight;
  return Math.hypot(dx, dy) * scale.cmPerPx;
}

export function limbLengthsCm(
  photo: PhotoCapture,
  scale: BodyScale
): { sleeve: number | null; inseam: number | null; torso: number | null } | null {
  const pairs = {
    sleeve: [
      [POSE.leftShoulder, POSE.leftElbow],
      [POSE.leftElbow, POSE.leftWrist],
      [POSE.rightShoulder, POSE.rightElbow],
      [POSE.rightElbow, POSE.rightWrist],
    ],
    inseam: [
      [POSE.leftHip, POSE.leftKnee],
      [POSE.leftKnee, POSE.leftAnkle],
      [POSE.rightHip, POSE.rightKnee],
      [POSE.rightKnee, POSE.rightAnkle],
    ],
  } as const;
  const visibleInFrame = (point: NormalizedLandmark | null): point is NormalizedLandmark =>
    !!point && (point.visibility ?? 1) >= 0.4 && point.y >= 0 && point.y <= 0.985;
  const lengthOf = (segments: readonly (readonly [number, number])[]) => {
    const totals: number[] = [];
    for (let i = 0; i < segments.length; i += 2) {
      const a1 = landmarkAt(photo.landmarks, segments[i][0]);
      const b1 = landmarkAt(photo.landmarks, segments[i][1]);
      const a2 = landmarkAt(photo.landmarks, segments[i + 1][0]);
      const b2 = landmarkAt(photo.landmarks, segments[i + 1][1]);
      if (!visibleInFrame(a1) || !visibleInFrame(b1) || !visibleInFrame(a2) || !visibleInFrame(b2)) continue;
      totals.push(segmentLengthCm(photo, scale, a1, b1) + segmentLengthCm(photo, scale, a2, b2));
    }
    if (!totals.length) return null;
    return totals.reduce((sum, value) => sum + value, 0) / totals.length;
  };
  const sleeve = lengthOf(pairs.sleeve);
  const inseam = scale.source === 'upper_body' ? null : lengthOf(pairs.inseam);
  const shoulder = landmarkAt(photo.landmarks, POSE.leftShoulder);
  const hip = landmarkAt(photo.landmarks, POSE.leftHip);
  const shoulderR = landmarkAt(photo.landmarks, POSE.rightShoulder);
  const hipR = landmarkAt(photo.landmarks, POSE.rightHip);
  if (!shoulder || !hip || !shoulderR || !hipR) return null;
  const torso = (
    segmentLengthCm(photo, scale, shoulder, hip) + segmentLengthCm(photo, scale, shoulderR, hipR)
  ) / 2;
  return { sleeve, inseam, torso };
}

export { POSE };
