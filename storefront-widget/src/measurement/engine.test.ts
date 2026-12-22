import { describe, expect, it } from 'vitest';
import { ellipseCircumference } from './ellipse';
import { estimateBody } from './engine';
import { fuseInverseVariance } from './stats';
import type { NormalizedLandmark, SegmentationMask } from './types';

function frontalLandmarks(): NormalizedLandmark[] {
  const points: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.95 }));
  const set = (index: number, x: number, y: number) => {
    points[index] = { x, y, z: 0, visibility: 0.95 };
  };
  set(0, 0.5, 0.08);
  set(2, 0.47, 0.07);
  set(5, 0.53, 0.07);
  set(7, 0.44, 0.08);
  set(8, 0.56, 0.08);
  set(11, 0.36, 0.22);
  set(12, 0.64, 0.22);
  set(13, 0.3, 0.38);
  set(14, 0.7, 0.38);
  set(15, 0.28, 0.52);
  set(16, 0.72, 0.52);
  set(23, 0.4, 0.52);
  set(24, 0.6, 0.52);
  set(25, 0.42, 0.72);
  set(26, 0.58, 0.72);
  set(27, 0.42, 0.9);
  set(28, 0.58, 0.9);
  set(29, 0.4, 0.93);
  set(30, 0.6, 0.93);
  set(31, 0.4, 0.95);
  set(32, 0.6, 0.95);
  return points;
}

function solidMask(width: number, height: number, leftFrac: number, rightFrac: number, topFrac: number, bottomFrac: number): SegmentationMask {
  const data = new Float32Array(width * height);
  const left = Math.round(leftFrac * width);
  const right = Math.round(rightFrac * width);
  const top = Math.round(topFrac * height);
  const bottom = Math.round(bottomFrac * height);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) data[y * width + x] = 1;
  }
  return { width, height, data };
}

describe('prior from height and weight', () => {
  it('keeps growing at high BMI instead of freezing near BMI 29', () => {
    const lighter = estimateBody({ heightCm: 170, weightKg: 80, gender: 'male', ageYears: 35 });
    const heavier = estimateBody({ heightCm: 170, weightKg: 130, gender: 'male', ageYears: 35 });
    expect(heavier.bmi).toBeGreaterThan(40);
    expect(heavier.measurements.waist.cm).toBeGreaterThan(lighter.measurements.waist.cm + 20);
    expect(heavier.measurements.chest.cm).toBeGreaterThan(lighter.measurements.chest.cm + 15);
    expect(lighter.method).toBe('imc_only');
  });

  it('gives a plausible chest for an average man and a wider uncertainty outside the sample', () => {
    const typical = estimateBody({ heightCm: 178, weightKg: 80, gender: 'male', ageYears: 30 });
    const veryLight = estimateBody({ heightCm: 178, weightKg: 52, gender: 'male', ageYears: 30 });
    expect(typical.measurements.chest.cm).toBeGreaterThan(95);
    expect(typical.measurements.chest.cm).toBeLessThan(115);
    expect(veryLight.measurements.chest.uncertaintyCm).toBeGreaterThan(typical.measurements.chest.uncertaintyCm);
  });
});

describe('photo widths', () => {
  it('uses image width and height, so the same normalized span is not the same centimetre', () => {
    const landmarks = frontalLandmarks();
    const narrow = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 30,
      photo: {
        landmarks,
        imageWidth: 180,
        imageHeight: 400,
        mask: solidMask(180, 400, 0.3, 0.7, 0.12, 0.7),
      },
    });
    const wide = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 30,
      photo: {
        landmarks,
        imageWidth: 400,
        imageHeight: 400,
        mask: solidMask(400, 400, 0.3, 0.7, 0.12, 0.7),
      },
    });
    expect(narrow.photoUsed).toBe(true);
    expect(wide.photoUsed).toBe(true);
    expect(wide.measurements.chest.cm).toBeGreaterThan(narrow.measurements.chest.cm + 8);
  });

  it('keeps a photo that disagrees with the prior when the pose is usable', () => {
    const landmarks = frontalLandmarks();
    const prior = estimateBody({ heightCm: 180, weightKg: 70, gender: 'male', ageYears: 30 });
    const photo = estimateBody({
      heightCm: 180,
      weightKg: 70,
      gender: 'male',
      ageYears: 30,
      photo: {
        landmarks,
        imageWidth: 200,
        imageHeight: 400,
        mask: solidMask(200, 400, 0.22, 0.78, 0.12, 0.72),
      },
    });
    expect(photo.method).toBe('photo+imc');
    expect(photo.quality.accepted).toBe(true);
    expect(Math.abs(photo.measurements.chest.cm - prior.measurements.chest.cm)).toBeGreaterThan(1);
  });

  it('accepts a level pose when the anatomical left is on the right of the image', () => {
    const landmarks = frontalLandmarks().map((point) => ({ ...point, x: 1 - point.x }));
    const estimate = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 30,
      photo: {
        landmarks,
        imageWidth: 200,
        imageHeight: 400,
        mask: solidMask(200, 400, 0.3, 0.7, 0.12, 0.7),
      },
    });
    expect(estimate.quality.flags).not.toContain('camera_tilt');
    expect(estimate.photoUsed).toBe(true);
  });

  it('rejects a cropped photo and explains how to retake it', () => {
    const landmarks = frontalLandmarks();
    landmarks[27] = { x: 0.42, y: 0.995, z: 0, visibility: 0.95 };
    landmarks[28] = { x: 0.58, y: 0.995, z: 0, visibility: 0.95 };
    const estimate = estimateBody({
      heightCm: 180,
      weightKg: 75,
      gender: 'male',
      photo: {
        landmarks,
        imageWidth: 200,
        imageHeight: 400,
        mask: solidMask(200, 400, 0.35, 0.65, 0.1, 0.6),
      },
    });
    expect(estimate.photoUsed).toBe(false);
    expect(estimate.method).toBe('imc_only');
    expect(estimate.quality.flags).toContain('body_cut_off');
    expect(estimate.quality.retakeMessage).toMatch(/cabeça e os dois pés/i);
  });

  it('rejects a silhouette that flares at the waist like loose clothing', () => {
    const landmarks = frontalLandmarks();
    const width = 200;
    const height = 400;
    const data = new Float32Array(width * height);
    const paint = (y0: number, y1: number, x0: number, x1: number) => {
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) data[y * width + x] = 1;
      }
    };
    paint(40, 150, 70, 130);
    paint(155, 190, 20, 180);
    paint(200, 340, 60, 140);
    const estimate = estimateBody({
      heightCm: 180,
      weightKg: 75,
      gender: 'male',
      ageYears: 30,
      photo: { landmarks, imageWidth: width, imageHeight: height, mask: { width, height, data } },
    });
    expect(estimate.photoUsed).toBe(false);
    expect(estimate.quality.flags).toContain('loose_clothing');
    expect(estimate.quality.retakeMessage).toMatch(/folgada/i);
  });
});

describe('fusion', () => {
  it('weights the more precise estimate and widens uncertainty when they disagree', () => {
    const agreed = fuseInverseVariance({ cm: 90, uncertaintyCm: 4 }, { cm: 92, uncertaintyCm: 4 });
    expect(agreed.cm).toBeCloseTo(91, 5);
    expect(agreed.uncertaintyCm).toBeLessThan(4);

    const precise = fuseInverseVariance({ cm: 90, uncertaintyCm: 8 }, { cm: 100, uncertaintyCm: 1 });
    expect(precise.cm).toBeGreaterThan(98);

    const conflict = fuseInverseVariance({ cm: 80, uncertaintyCm: 2 }, { cm: 110, uncertaintyCm: 2 });
    expect(conflict.uncertaintyCm).toBeGreaterThan(10);
  });
});

describe('ellipse circumference', () => {
  it('matches a circle when width and depth are equal', () => {
    expect(ellipseCircumference(40, 40)).toBeCloseTo(Math.PI * 40, 1);
  });
});

describe('torso-isolated mask width and pose quality checks', () => {
  function torsoWithArmsMask(includeArms: boolean, armGapPx = 10, armWidthPx = 16): SegmentationMask {
    const width = 360;
    const height = 480;
    const data = new Float32Array(width * height);
    const cx = 180;
    for (let y = 0; y < height; y += 1) {
      const yn = y / (height - 1);
      let halfW = 0;
      if (yn >= 0.2 && yn < 0.28) halfW = 50;
      else if (yn >= 0.28 && yn < 0.4) halfW = 40;
      else if (yn >= 0.4 && yn < 0.5) halfW = 34;
      else if (yn >= 0.5 && yn < 0.62) halfW = 41;
      if (halfW > 0) {
        for (let x = cx - halfW; x <= cx + halfW; x += 1) {
          data[y * width + x] = 1;
        }
        if (includeArms && yn >= 0.26 && yn <= 0.58) {
          const leftArmRight = cx - halfW - armGapPx;
          const leftArmLeft = leftArmRight - armWidthPx;
          const rightArmLeft = cx + halfW + armGapPx;
          const rightArmRight = rightArmLeft + armWidthPx;
          for (let x = leftArmLeft; x <= leftArmRight; x += 1) data[y * width + x] = 1;
          for (let x = rightArmLeft; x <= rightArmRight; x += 1) data[y * width + x] = 1;
        }
      }
    }
    return { width, height, data };
  }

  it('isolates the torso run in A-pose and does not inflate measurements with arms', () => {
    const landmarks = frontalLandmarks();
    const torsoOnly = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 28,
      photo: { landmarks, imageWidth: 720, imageHeight: 960, mask: torsoWithArmsMask(false) },
    });
    const withArms = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 28,
      photo: { landmarks, imageWidth: 720, imageHeight: 960, mask: torsoWithArmsMask(true, 10, 18) },
    });

    expect(torsoOnly.photoUsed).toBe(true);
    expect(withArms.photoUsed).toBe(true);
    expect(withArms.measurements.chest.cm).toBeCloseTo(torsoOnly.measurements.chest.cm, 1);
    expect(withArms.measurements.waist.cm).toBeCloseTo(torsoOnly.measurements.waist.cm, 1);
    expect(withArms.measurements.hip.cm).toBeCloseTo(torsoOnly.measurements.hip.cm, 1);
  });

  it('isolates torso width even with narrow 2px arm gaps (arms-down pose)', () => {
    const landmarks = frontalLandmarks();
    const torsoOnly = estimateBody({
      heightCm: 170,
      weightKg: 65,
      gender: 'female',
      ageYears: 26,
      photo: { landmarks, imageWidth: 720, imageHeight: 960, mask: torsoWithArmsMask(false) },
    });
    const armsDown = estimateBody({
      heightCm: 170,
      weightKg: 65,
      gender: 'female',
      ageYears: 26,
      photo: { landmarks, imageWidth: 720, imageHeight: 960, mask: torsoWithArmsMask(true, 2, 14) },
    });

    expect(armsDown.photoUsed).toBe(true);
    expect(armsDown.measurements.chest.cm).toBeCloseTo(torsoOnly.measurements.chest.cm, 1);
    expect(armsDown.measurements.waist.cm).toBeCloseTo(torsoOnly.measurements.waist.cm, 1);
  });

  it('does not falsely reject a frontal photo when MediaPipe Z depth is noisy', () => {
    const landmarks = frontalLandmarks();
    landmarks[11] = { ...landmarks[11], z: -0.18 };
    landmarks[12] = { ...landmarks[12], z: 0.18 };
    const estimate = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 30,
      photo: { landmarks, imageWidth: 360, imageHeight: 480, mask: torsoWithArmsMask(false) },
    });
    expect(estimate.quality.flags).not.toContain('not_frontal');
    expect(estimate.photoUsed).toBe(true);
  });

  it('rejects a genuinely turned pose via 2D symmetry', () => {
    const landmarks = frontalLandmarks();
    landmarks[11] = { x: 0.48, y: 0.22, z: 0, visibility: 0.95 };
    landmarks[12] = { x: 0.53, y: 0.22, z: 0, visibility: 0.95 };
    const estimate = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      ageYears: 30,
      photo: { landmarks, imageWidth: 360, imageHeight: 480, mask: torsoWithArmsMask(false) },
    });
    expect(estimate.photoUsed).toBe(false);
    expect(estimate.quality.flags).toContain('not_frontal');
  });

  it('flags distant full-body photos as too_far and asks the user to step closer', () => {
    const landmarks = frontalLandmarks();
    landmarks[27] = { x: 0.44, y: 0.58, z: 0, visibility: 0.95 };
    landmarks[28] = { x: 0.56, y: 0.58, z: 0, visibility: 0.95 };
    const pt = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      locale: 'pt',
      photo: { landmarks, imageWidth: 360, imageHeight: 480, mask: torsoWithArmsMask(false) },
    });
    const en = estimateBody({
      heightCm: 180,
      weightKg: 78,
      gender: 'male',
      locale: 'en',
      photo: { landmarks, imageWidth: 360, imageHeight: 480, mask: torsoWithArmsMask(false) },
    });
    expect(pt.photoUsed).toBe(false);
    expect(pt.quality.flags).toContain('too_far');
    expect(pt.quality.flags).not.toContain('body_cut_off');
    expect(pt.quality.retakeMessage).toMatch(/aproxime-se/i);
    expect(en.quality.retakeMessage).toMatch(/step closer/i);
  });

  it('accepts a full-body frontal photo in 16:9 landscape even when normalized shoulderSpanX < 0.10', () => {
    // 1920x1080 landscape: shoulderSpanX = 0.09 (172.8px), torsoHeightPx = 0.28 * 1080 = 302.4px -> ratio ~0.57 >= 0.35
    const landmarks = frontalLandmarks();
    landmarks[11] = { x: 0.455, y: 0.22, z: 0, visibility: 0.95 };
    landmarks[12] = { x: 0.545, y: 0.22, z: 0, visibility: 0.95 };
    landmarks[23] = { x: 0.47, y: 0.50, z: 0, visibility: 0.95 };
    landmarks[24] = { x: 0.53, y: 0.50, z: 0, visibility: 0.95 };
    landmarks[27] = { x: 0.475, y: 0.88, z: 0, visibility: 0.95 };
    landmarks[28] = { x: 0.525, y: 0.88, z: 0, visibility: 0.95 };

    const width = 480;
    const height = 270;
    const data = new Float32Array(width * height);
    for (let y = Math.round(height * 0.14); y <= Math.round(height * 0.90); y += 1) {
      const ny = y / height;
      const half = ny < 0.34 ? 22 : ny < 0.46 ? 17 : 20;
      for (let x = 240 - half; x <= 240 + half; x += 1) {
        data[y * width + x] = 0.96;
      }
    }

    const estimate = estimateBody({
      heightCm: 175,
      weightKg: 72,
      gender: 'male',
      ageYears: 30,
      photo: { landmarks, imageWidth: 1920, imageHeight: 1080, mask: { width, height, data } },
    });
    expect(estimate.quality.flags).not.toContain('not_frontal');
    expect(estimate.photoUsed).toBe(true);
  });

  it('still rejects a genuinely turned pose in 16:9 landscape', () => {
    // 1920x1080 landscape: shoulderSpanX = 0.03 (57.6px), torsoHeightPx = 302.4px -> ratio ~0.19 < 0.35
    const landmarks = frontalLandmarks();
    landmarks[11] = { x: 0.485, y: 0.22, z: 0, visibility: 0.95 };
    landmarks[12] = { x: 0.515, y: 0.22, z: 0, visibility: 0.95 };
    const estimate = estimateBody({
      heightCm: 175,
      weightKg: 72,
      gender: 'male',
      ageYears: 30,
      photo: { landmarks, imageWidth: 1920, imageHeight: 1080, mask: torsoWithArmsMask(false) },
    });
    expect(estimate.quality.flags).toContain('not_frontal');
    expect(estimate.photoUsed).toBe(false);
  });

  it('accepts a head-to-mid-thigh frontal photo (knees/ankles out of frame) for upper garments and rejects it for lower and full', () => {
    const landmarks = frontalLandmarks();
    // Cabeça até coxa superior: cabeça, ombros e quadril bem visíveis; joelhos e tornozelos fora do quadro.
    landmarks[0] = { x: 0.5, y: 0.12, z: 0, visibility: 0.98 };
    landmarks[2] = { x: 0.48, y: 0.1, z: 0, visibility: 0.98 };
    landmarks[5] = { x: 0.52, y: 0.1, z: 0, visibility: 0.98 };
    landmarks[7] = { x: 0.45, y: 0.12, z: 0, visibility: 0.95 };
    landmarks[8] = { x: 0.55, y: 0.12, z: 0, visibility: 0.95 };
    landmarks[11] = { x: 0.34, y: 0.31, z: 0, visibility: 0.98 };
    landmarks[12] = { x: 0.66, y: 0.31, z: 0, visibility: 0.98 };
    landmarks[13] = { x: 0.29, y: 0.53, z: 0, visibility: 0.95 };
    landmarks[14] = { x: 0.71, y: 0.53, z: 0, visibility: 0.95 };
    landmarks[15] = { x: 0.28, y: 0.76, z: 0, visibility: 0.92 };
    landmarks[16] = { x: 0.72, y: 0.76, z: 0, visibility: 0.92 };
    landmarks[23] = { x: 0.39, y: 0.79, z: 0, visibility: 0.96 };
    landmarks[24] = { x: 0.61, y: 0.79, z: 0, visibility: 0.96 };
    landmarks[25] = { x: 0.4, y: 1.08, z: 0, visibility: 0.08 };
    landmarks[26] = { x: 0.6, y: 1.08, z: 0, visibility: 0.08 };
    landmarks[27] = { x: 0.41, y: 1.38, z: 0, visibility: 0.02 };
    landmarks[28] = { x: 0.59, y: 1.38, z: 0, visibility: 0.02 };
    landmarks[29] = { x: 0.41, y: 1.42, z: 0, visibility: 0.01 };
    landmarks[30] = { x: 0.59, y: 1.42, z: 0, visibility: 0.01 };
    landmarks[31] = { x: 0.41, y: 1.45, z: 0, visibility: 0.01 };
    landmarks[32] = { x: 0.59, y: 1.45, z: 0, visibility: 0.01 };

    const mask = solidMask(360, 360, 0.33, 0.67, 0.05, 0.99);
    const photo = { landmarks, imageWidth: 1024, imageHeight: 1024, mask };

    const upper = estimateBody({
      heightCm: 178,
      weightKg: 78,
      gender: 'male',
      ageYears: 34,
      collectionType: 'upper',
      photo,
    });
    expect(upper.quality.accepted).toBe(true);
    expect(upper.photoUsed).toBe(true);
    expect(upper.method).toBe('photo+imc');
    expect(upper.quality.retakeMessage).toBeNull();
    expect(upper.quality.flags).toEqual([]);
    expect(upper.measurements.chest.cm).toBeGreaterThan(80);
    expect(upper.measurements.chest.cm).toBeLessThan(135);
    expect(upper.measurements.shoulder.cm).toBeGreaterThan(36);
    expect(upper.measurements.shoulder.cm).toBeLessThan(60);

    const lower = estimateBody({
      heightCm: 178,
      weightKg: 78,
      gender: 'male',
      ageYears: 34,
      collectionType: 'lower',
      photo,
    });
    expect(lower.quality.accepted).toBe(false);
    expect(lower.photoUsed).toBe(false);
    expect(lower.quality.retakeMessage).toBeTruthy();
    expect(lower.quality.flags).toContain('body_cut_off');

    const full = estimateBody({
      heightCm: 178,
      weightKg: 78,
      gender: 'male',
      ageYears: 34,
      collectionType: 'full',
      photo,
    });
    expect(full.quality.accepted).toBe(false);
    expect(full.photoUsed).toBe(false);
    expect(full.quality.retakeMessage).toBeTruthy();
    expect(full.quality.flags).toContain('body_cut_off');
  });
});
