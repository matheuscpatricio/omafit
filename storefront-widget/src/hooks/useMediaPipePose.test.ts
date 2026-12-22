import { describe, expect, it } from 'vitest';
import { computeAlignedDetectionSize, hasGoodLandmarkVisibilityForCollection, isFatalMediaPipeError } from './useMediaPipePose';

describe('isFatalMediaPipeError', () => {
  it('treats null, undefined, empty string, and no_pose_detected as non-fatal so retakes work', () => {
    expect(isFatalMediaPipeError(null)).toBe(false);
    expect(isFatalMediaPipeError(undefined)).toBe(false);
    expect(isFatalMediaPipeError('')).toBe(false);
    expect(isFatalMediaPipeError('no_pose_detected')).toBe(false);
  });

  it('treats runtime/init/wasm/model failures as fatal', () => {
    expect(isFatalMediaPipeError('init_timeout: timeout')).toBe(true);
    expect(isFatalMediaPipeError('wasm_or_csp_load_failed: blocked')).toBe(true);
    expect(isFatalMediaPipeError('model_fetch_failed: 404')).toBe(true);
    expect(isFatalMediaPipeError('detect_failed: crash')).toBe(true);
  });

  it('allows a second photo attempt to run after a no_pose_detected on the first photo', () => {
    let lastError: string | null = null;
    const detectSequence = [
      { landmarks: [] as unknown[] },
      { landmarks: [[{ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }]] },
    ];
    let callCount = 0;

    const runAttempt = () => {
      if (isFatalMediaPipeError(lastError)) {
        return { skipped: true, mediapipeError: lastError };
      }
      const res = detectSequence[callCount++];
      if (res.landmarks.length > 0) {
        lastError = null;
        return { skipped: false, landmarks: res.landmarks[0], mediapipeError: null };
      }
      lastError = 'no_pose_detected';
      return { skipped: false, landmarks: null, mediapipeError: lastError || 'no_pose_detected' };
    };

    const first = runAttempt();
    expect(first.skipped).toBe(false);
    expect(first.mediapipeError).toBe('no_pose_detected');

    const second = runAttempt();
    expect(second.skipped).toBe(false);
    expect(second.landmarks).toHaveLength(1);
    expect(second.mediapipeError).toBeNull();
  });
});

describe('computeAlignedDetectionSize', () => {
  it('always produces width divisible by 4 to prevent MediaPipe CPU segmentation WASM abort', () => {
    const cases: Array<[number, number]> = [
      [462, 640],
      [461, 640],
      [463, 640],
      [1153, 1536],
      [3024, 4032],
      [1920, 1080],
      [750, 1334],
      [5, 7],
    ];
    for (const [w, h] of cases) {
      const out = computeAlignedDetectionSize(w, h, 640);
      expect(out.width % 4).toBe(0);
      expect(out.width).toBeGreaterThanOrEqual(4);
      expect(out.height).toBeGreaterThanOrEqual(4);
      expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(644);
      // Aspect ratio preserved closely (except tiny 5x7 edge case)
      if (w >= 100 && h >= 100) {
        const ratioIn = w / h;
        const ratioOut = out.width / out.height;
        expect(Math.abs(ratioIn - ratioOut) / ratioIn).toBeLessThan(0.02);
      }
    }
  });
});

describe('hasGoodLandmarkVisibilityForCollection', () => {
  it('accepts head-to-mid-thigh landmarks for upper garments and rejects them when legs are required', () => {
    const halfBody = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.02 }));
    for (const idx of [11, 12, 23, 24]) {
      halfBody[idx] = { x: 0.5, y: 0.5, z: 0, visibility: 0.96 };
    }
    expect(hasGoodLandmarkVisibilityForCollection(halfBody, 'upper', 0.5)).toBe(true);
    expect(hasGoodLandmarkVisibilityForCollection(halfBody, 'lower', 0.5)).toBe(false);
    expect(hasGoodLandmarkVisibilityForCollection(halfBody, 'full', 0.5)).toBe(false);
  });
});
