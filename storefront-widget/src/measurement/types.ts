export type MeasurementLocale = 'pt' | 'es' | 'en';

export type Sex = 'male' | 'female';

export type CollectionType = 'upper' | 'lower' | 'full';

export interface MeasuredValue {
  cm: number;
  /** Desvio-padrão, em cm. A medida é tratada como gaussiana. */
  uncertaintyCm: number;
}

export type CircumferenceKey = 'chest' | 'waist' | 'hip';

export interface BodyMeasurementsCm {
  chest: MeasuredValue;
  waist: MeasuredValue;
  hip: MeasuredValue;
  shoulder: MeasuredValue;
  sleeve: MeasuredValue;
  inseam: MeasuredValue;
  torso: MeasuredValue;
}

export type QualityFlag =
  | 'no_pose'
  | 'low_visibility'
  | 'body_cut_off'
  | 'too_far'
  | 'not_frontal'
  | 'camera_tilt'
  | 'loose_clothing'
  | 'no_segmentation'
  | 'blurry_edges'
  | 'side_ignored';

export interface SegmentationMask {
  width: number;
  height: number;
  /** Confiança da pessoa, linha a linha, 0–1. */
  data: ArrayLike<number>;
}

export interface NormalizedLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface PhotoCapture {
  landmarks: NormalizedLandmark[];
  imageWidth: number;
  imageHeight: number;
  mask?: SegmentationMask | null;
}

export interface PhotoQuality {
  accepted: boolean;
  flags: QualityFlag[];
  retakeMessage: string | null;
}

export interface BodyEstimate {
  method: 'photo+imc' | 'imc_only';
  photoUsed: boolean;
  sidePhotoUsed: boolean;
  gender: Sex;
  heightCm: number;
  weightKg: number;
  ageYears: number | null;
  bmi: number;
  measurements: BodyMeasurementsCm;
  quality: PhotoQuality;
  /** 0–1, derivado da incerteza. Não é um valor padrão inventado. */
  summaryConfidence: number;
}

export interface EstimateBodyInput {
  heightCm: number;
  weightKg: number;
  gender: Sex | string;
  ageYears?: number | null;
  bodyTypeIndex?: number | null;
  photo?: PhotoCapture | null;
  sidePhoto?: PhotoCapture | null;
  locale?: MeasurementLocale;
  collectionType?: CollectionType;
}
