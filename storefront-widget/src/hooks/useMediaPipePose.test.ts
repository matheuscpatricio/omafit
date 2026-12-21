import { describe, expect, it, vi } from 'vitest';
import { isFatalMediaPipeError } from './useMediaPipePose';

describe('isFatalMediaPipeError & retake guard', () => {
  it('treats empty errors and no_pose_detected as non-fatal so retakes keep running MediaPipe', () => {
    expect(isFatalMediaPipeError(null)).toBe(false);
    expect(isFatalMediaPipeError(undefined)).toBe(false);
    expect(isFatalMediaPipeError('')).toBe(false);
    expect(isFatalMediaPipeError('no_pose_detected')).toBe(false);
  });

  it('treats runtime and initialization failures as fatal', () => {
    expect(isFatalMediaPipeError('init_timeout: timeout')).toBe(true);
    expect(isFatalMediaPipeError('wasm_or_csp_load_failed: blocked')).toBe(true);
    expect(isFatalMediaPipeError('model_fetch_failed: 404')).toBe(true);
    expect(isFatalMediaPipeError('detect_failed: crash')).toBe(true);
  });

  it('allows a second photo retake to invoke detectPose after a no_pose_detected result', async () => {
    let lastError: string | null = null;
    const detectPose = vi.fn(async (photoId: string) => {
      if (lastError === 'no_pose_detected') lastError = null;
      if (photoId === 'bad-photo') {
        lastError = 'no_pose_detected';
        return null;
      }
      lastError = null;
      return { landmarks: [[{ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }]] };
    });

    const runPosePrep = async (photoId: string) => {
      if (isFatalMediaPipeError(lastError)) {
        return { skipped: true, mediapipeError: lastError };
      }
      const res = await detectPose(photoId);
      if (res?.landmarks?.length) {
        return { skipped: false, landmarks: res.landmarks[0], mediapipeError: null };
      }
      return { skipped: false, landmarks: null, mediapipeError: lastError || 'no_pose_detected' };
    };

    const first = await runPosePrep('bad-photo');
    expect(first.skipped).toBe(false);
    expect(first.mediapipeError).toBe('no_pose_detected');

    const second = await runPosePrep('good-photo');
    expect(second.skipped).toBe(false);
    expect(second.landmarks).toBeTruthy();
    expect(second.mediapipeError).toBeNull();
    expect(detectPose).toHaveBeenCalledTimes(2);
  });
});
