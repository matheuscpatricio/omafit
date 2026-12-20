import { ANSUR_COEFFICIENTS } from './ansurCoefficients';
import { ellipseCircumference } from './ellipse';
import type {
  CircumferenceKey,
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
  /** Largura da transição 0.2–0.8, em pixels da máscara. Borda borrada fica larga. */
  softPx: number;
}

export function spanAtNormalizedY(mask: SegmentationMask, yNorm: number, threshold = 0.5): RowSpan | null {
  if (!mask.width || !mask.height) return null;
  const center = Math.max(0, Math.min(mask.height - 1, Math.round(yNorm * (mask.height - 1))));
  let best: RowSpan | null = null;
  for (let delta = -1; delta <= 1; delta += 1) {
    const y = Math.max(0, Math.min(mask.height - 1, center + delta));
    const span = spanOfRow(mask, y, threshold);
    if (!span) continue;
    if (!best || span.widthPx > best.widthPx) best = span;
  }
  return best;
}

function spanOfRow(mask: SegmentationMask, y: number, threshold: number): RowSpan | null {
  const offset = y * mask.width;
  let left = -1;
  let right = -1;
  let soft = 0;
  for (let x = 0; x < mask.width; x += 1) {
    const value = Number(mask.data[offset + x] ?? 0);
    if (value >= threshold) {
      if (left < 0) left = x;
      right = x;
    }
    if (value > 0.2 && value < 0.8) soft += 1;
  }
  if (left < 0 || right <= left) return null;
  return { leftPx: left, rightPx: right, widthPx: right - left, softPx: soft };
}

export interface BodyScale {
  cmPerPx: number;
  headY: number;
  footY: number;
  bodyHeightPx: number;
}

/**
 * Escala = altura declarada / distância em pixels da cabeça aos pés.
 * X e Y normalizados são convertidos com a largura e a altura reais da imagem,
 * então uma foto vertical não trata 0.1 em X como o mesmo centímetro que 0.1 em Y.
 * O eixo Z do MediaPipe não entra na escala.
 */
export function bodyScale(photo: PhotoCapture, heightCm: number): BodyScale | null {
  const head = headTop(photo.landmarks);
  const foot = footBottom(photo.landmarks);
  if (head == null || foot == null || foot <= head + 0.05) return null;
  const bodyHeightPx = (foot - head) * photo.imageHeight;
  if (bodyHeightPx < 40 || !(heightCm > 0)) return null;
  return {
    cmPerPx: heightCm / bodyHeightPx,
    headY: head,
    footY: foot,
    bodyHeightPx,
  };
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
    .filter((point): point is NormalizedLandmark => !!point && (point.visibility ?? 1) > 0.15);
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

export function widthsFromMask(photo: PhotoCapture): LevelWidths | null {
  if (!photo.mask) return null;
  const levels = measurementLevels(photo.landmarks);
  if (!levels) return null;
  const shoulder = spanAtNormalizedY(photo.mask, levels.shoulderY);
  const chest = spanAtNormalizedY(photo.mask, levels.chestY);
  const waist = spanAtNormalizedY(photo.mask, levels.waistY);
  const hip = spanAtNormalizedY(photo.mask, levels.hipY);
  if (!shoulder || !chest || !waist || !hip) return null;
  return { ...levels, shoulder, chest, waist, hip };
}

export function spanToCm(span: RowSpan, photo: PhotoCapture, scale: BodyScale): { cm: number; uncertaintyCm: number } {
  const imagePx = span.widthPx * (photo.imageWidth / Math.max(photo.mask?.width || photo.imageWidth, 1));
  const cm = imagePx * scale.cmPerPx;
  const edgePx = 1.5 + span.softPx * 0.15;
  const uncertaintyCm = Math.max(1.1, edgePx * (photo.imageWidth / Math.max(photo.mask?.width || photo.imageWidth, 1)) * scale.cmPerPx);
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

export function limbLengthsCm(photo: PhotoCapture, scale: BodyScale): { sleeve: number; inseam: number; torso: number } | null {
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
  const lengthOf = (segments: readonly (readonly [number, number])[]) => {
    const totals: number[] = [];
    for (let i = 0; i < segments.length; i += 2) {
      const a1 = landmarkAt(photo.landmarks, segments[i][0]);
      const b1 = landmarkAt(photo.landmarks, segments[i][1]);
      const a2 = landmarkAt(photo.landmarks, segments[i + 1][0]);
      const b2 = landmarkAt(photo.landmarks, segments[i + 1][1]);
      if (!a1 || !b1 || !a2 || !b2) continue;
      totals.push(segmentLengthCm(photo, scale, a1, b1) + segmentLengthCm(photo, scale, a2, b2));
    }
    if (!totals.length) return null;
    return totals.reduce((sum, value) => sum + value, 0) / totals.length;
  };
  const sleeve = lengthOf(pairs.sleeve);
  const inseam = lengthOf(pairs.inseam);
  const shoulder = landmarkAt(photo.landmarks, POSE.leftShoulder);
  const hip = landmarkAt(photo.landmarks, POSE.leftHip);
  const shoulderR = landmarkAt(photo.landmarks, POSE.rightShoulder);
  const hipR = landmarkAt(photo.landmarks, POSE.rightHip);
  if (!shoulder || !hip || !shoulderR || !hipR || sleeve == null || inseam == null) return null;
  const torso = (
    segmentLengthCm(photo, scale, shoulder, hip) + segmentLengthCm(photo, scale, shoulderR, hipR)
  ) / 2;
  return { sleeve, inseam, torso };
}

export { POSE };
