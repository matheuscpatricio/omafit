import { bodyScale, circumferenceFromWidths, limbLengthsCm, spanToCm, widthsFromMask } from './photoMeasure';
import { bmiFrom, estimatePrior } from './prior';
import { assessFrontPhoto, sidePhotoUsable } from './quality';
import { clamp, fuseInverseVariance } from './stats';
import type {
  BodyEstimate,
  BodyMeasurementsCm,
  CircumferenceKey,
  CollectionType,
  EstimateBodyInput,
  MeasuredValue,
  PhotoCapture,
  Sex,
} from './types';

function asSex(gender: string | undefined): Sex {
  return gender === 'female' ? 'female' : 'male';
}

function summaryConfidence(measurements: BodyMeasurementsCm, photoUsed: boolean): number {
  const keys = ['chest', 'waist', 'hip'] as const;
  const relative = keys.reduce((sum, key) => {
    const item = measurements[key];
    return sum + item.uncertaintyCm / Math.max(item.cm, 1);
  }, 0) / keys.length;
  let confidence = 1 - relative / 0.12;
  if (!photoUsed) confidence = Math.min(confidence, 0.58);
  return clamp(confidence, 0.15, 0.93);
}

function photoCircumferences(
  photo: PhotoCapture,
  gender: Sex,
  heightCm: number,
  side: PhotoCapture | null,
  collectionType: CollectionType
): { values: Partial<Record<CircumferenceKey | 'shoulder', MeasuredValue>>; limbs: { sleeve: number | null; inseam: number | null; torso: number | null } | null } | null {
  const scale = bodyScale(photo, heightCm, { collectionType, gender });
  const widths = widthsFromMask(photo);
  if (!scale || !widths) return null;
  const sideWidths = side && sidePhotoUsable(side) ? widthsFromMask(side) : null;
  const sideScale = side && sideWidths ? bodyScale(side, heightCm) : null;

  const depthOf = (key: 'chest' | 'waist' | 'hip') => {
    if (!side || !sideWidths || !sideScale) return null;
    return spanToCm(sideWidths[key], side, sideScale);
  };

  const shoulder = spanToCm(widths.shoulder, photo, scale);
  const chestW = spanToCm(widths.chest, photo, scale);
  const waistW = spanToCm(widths.waist, photo, scale);
  const hipW = spanToCm(widths.hip, photo, scale);

  return {
    values: {
      shoulder,
      chest: circumferenceFromWidths(gender, 'chest', chestW, depthOf('chest')),
      waist: circumferenceFromWidths(gender, 'waist', waistW, depthOf('waist')),
      hip: circumferenceFromWidths(gender, 'hip', hipW, depthOf('hip')),
    },
    limbs: limbLengthsCm(photo, scale),
  };
}

export function estimateBody(input: EstimateBodyInput): BodyEstimate {
  const gender = asSex(input.gender);
  const heightCm = input.heightCm;
  const weightKg = input.weightKg;
  const locale = input.locale ?? 'pt';
  const collectionType: CollectionType = input.collectionType ?? 'full';
  const quality = input.photo ? assessFrontPhoto(input.photo, locale, collectionType) : {
    accepted: false,
    flags: [],
    retakeMessage: null,
  };
  const sideOk = quality.accepted && sidePhotoUsable(input.sidePhoto);
  const prior = estimatePrior({
    heightCm,
    weightKg,
    gender,
    ageYears: input.ageYears,
    bodyTypeIndex: input.bodyTypeIndex,
    applyBodyType: !quality.accepted,
  });

  let measurements = prior;
  let photoUsed = false;
  if (quality.accepted && input.photo) {
    const photo = photoCircumferences(input.photo, gender, heightCm, sideOk ? input.sidePhoto ?? null : null, collectionType);
    if (photo) {
      photoUsed = true;
      const fuseLimb = (key: 'sleeve' | 'inseam' | 'torso', photoCm: number | null | undefined, relativeSigma: number): MeasuredValue => {
        if (!(photoCm && photoCm > 0)) return prior[key];
        return fuseInverseVariance(prior[key], { cm: photoCm, uncertaintyCm: Math.max(2, photoCm * relativeSigma) });
      };
      measurements = {
        chest: fuseInverseVariance(prior.chest, photo.values.chest ?? null),
        waist: fuseInverseVariance(prior.waist, photo.values.waist ?? null),
        hip: fuseInverseVariance(prior.hip, photo.values.hip ?? null),
        shoulder: fuseInverseVariance(prior.shoulder, photo.values.shoulder ?? null),
        sleeve: fuseLimb('sleeve', photo.limbs?.sleeve, 0.08),
        inseam: fuseLimb('inseam', photo.limbs?.inseam, 0.08),
        torso: fuseLimb('torso', photo.limbs?.torso, 0.07),
      };
    }
  }

  const flags = [...quality.flags];
  if (input.sidePhoto && quality.accepted && !sideOk) flags.push('side_ignored');

  return {
    method: photoUsed ? 'photo+imc' : 'imc_only',
    photoUsed,
    sidePhotoUsed: photoUsed && sideOk,
    gender,
    heightCm,
    weightKg,
    ageYears: typeof input.ageYears === 'number' && Number.isFinite(input.ageYears) ? input.ageYears : null,
    bmi: bmiFrom(heightCm, weightKg),
    measurements,
    quality: {
      accepted: quality.accepted && photoUsed,
      flags,
      retakeMessage: photoUsed ? null : quality.retakeMessage,
    },
    summaryConfidence: summaryConfidence(measurements, photoUsed),
  };
}
