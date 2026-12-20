/**
 * Pose Landmarker FULL, float16, revisão 1.
 * O widget de origem serve `public/models/pose_landmarker_full.task` (9 398 198 bytes,
 * md5 83879689d373d143be094c972355e48e). Este bundle da vitrine não publica essa pasta:
 * o Vite da loja usa `publicDir: false` e o tema só entrega os JS/CSS gerados.
 * A URL abaixo é o mesmo objeto, revisão fixa (não "latest").
 */
export const POSE_LANDMARKER_FILE = 'pose_landmarker_full.task';
export const POSE_LANDMARKER_REVISION = 'pose_landmarker_full/float16/1';
export const POSE_LANDMARKER_CDN_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

export function poseLandmarkerModelUrl(): string {
  return POSE_LANDMARKER_CDN_URL;
}

export const POSE_LANDMARKER_OPTIONS = {
  runningMode: 'IMAGE' as const,
  numPoses: 1,
  minPoseDetectionConfidence: 0.5,
  minPosePresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
  outputSegmentationMasks: true,
};
