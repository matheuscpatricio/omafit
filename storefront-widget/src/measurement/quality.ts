import { landmarkAt, measurementLevels, POSE, spanAtNormalizedY, widthsFromMask } from './photoMeasure';
import type { CollectionType, MeasurementLocale, NormalizedLandmark, PhotoCapture, PhotoQuality, QualityFlag } from './types';

const RETAKE: Record<Exclude<QualityFlag, 'side_ignored'>, Record<MeasurementLocale, string>> = {
  no_pose: {
    pt: 'Não encontramos uma pessoa na foto. Envie uma foto de corpo inteiro, de frente, da cabeça aos pés.',
    es: 'No encontramos una persona en la foto. Envía una foto de cuerpo entero, de frente, de la cabeza a los pies.',
    en: 'We could not find a person in the photo. Send a full-body photo, facing the camera, from head to feet.',
  },
  low_visibility: {
    pt: 'Não deu para ver bem os ombros, o quadril ou os pés. Procure mais luz, um fundo liso, e tire outra foto.',
    es: 'No se ven bien los hombros, la cadera o los pies. Busca más luz, un fondo liso, y toma otra foto.',
    en: 'Shoulders, hips or feet are hard to see. Use more light, a plain background, and take another photo.',
  },
  body_cut_off: {
    pt: 'O corpo não está inteiro na foto. Afaste-se até a cabeça e os dois pés aparecerem, com uma folga em volta, e tente de novo.',
    es: 'El cuerpo no está completo en la foto. Aléjate hasta que se vean la cabeza y los dos pies, con un margen, e inténtalo de nuevo.',
    en: 'The whole body is not in the photo. Step back until your head and both feet are visible, with some margin, and try again.',
  },
  too_far: {
    pt: 'Você está muito longe da câmera. Aproxime-se até ocupar a maior parte da foto, mantendo cabeça e pés visíveis, e tente de novo.',
    es: 'Estás demasiado lejos de la cámara. Acércate hasta ocupar la mayor parte de la foto, manteniendo visibles la cabeza y los pies, e inténtalo de nuevo.',
    en: 'You are too far from the camera. Step closer so your body fills most of the frame, keeping head and feet visible, and try again.',
  },
  not_frontal: {
    pt: 'A foto não está de frente. Fique de frente para a câmera, ombros paralelos, braços um pouco afastados do corpo, e tire outra.',
    es: 'La foto no está de frente. Ponte de frente a la cámara, con los hombros paralelos y los brazos un poco separados, y toma otra.',
    en: 'The photo is not facing the camera. Stand front-on, shoulders level, arms slightly away from the body, and take another.',
  },
  camera_tilt: {
    pt: 'A câmera está inclinada. Segure o telefone reto, na vertical, e tire outra foto.',
    es: 'La cámara está inclinada. Sostén el teléfono derecho, en vertical, y toma otra foto.',
    en: 'The camera is tilted. Hold the phone upright and take another photo.',
  },
  loose_clothing: {
    pt: 'A roupa parece folgada demais para medir o corpo. Vista algo mais justo ao corpo e tire outra foto.',
    es: 'La ropa parece demasiado holgada para medir el cuerpo. Ponte algo más ceñido y toma otra foto.',
    en: 'The clothes look too loose to measure the body. Wear something closer to the body and take another photo.',
  },
  no_segmentation: {
    pt: 'Não conseguimos ver o contorno do corpo. Use um fundo liso, boa luz, e tente de novo.',
    es: 'No pudimos ver el contorno del cuerpo. Usa un fondo liso, buena luz, e inténtalo de nuevo.',
    en: 'We could not see the body outline. Use a plain background, good light, and try again.',
  },
  blurry_edges: {
    pt: 'As bordas do corpo estão borradas. Fique parado, com boa luz, e tire outra foto.',
    es: 'Los bordes del cuerpo están borrosos. Quédate quieto, con buena luz, y toma otra foto.',
    en: 'The body edges are blurry. Hold still, use good light, and take another photo.',
  },
};

const PRIORITY: Array<Exclude<QualityFlag, 'side_ignored'>> = [
  'no_pose',
  'low_visibility',
  'body_cut_off',
  'too_far',
  'not_frontal',
  'camera_tilt',
  'loose_clothing',
  'no_segmentation',
  'blurry_edges',
];

const RETAKE_UPPER: Partial<Record<Exclude<QualityFlag, 'side_ignored'>, Record<MeasurementLocale, string>>> = {
  no_pose: {
    pt: 'Não encontramos uma pessoa na foto. Envie uma foto frontal com cabeça, ombros e tronco visíveis (até a cintura/quadril).',
    es: 'No encontramos una persona en la foto. Envía una foto frontal con cabeza, hombros y torso visibles (hasta cintura/cadera).',
    en: 'We could not find a person in the photo. Send a front-facing photo showing your head, shoulders, and torso (down to waist/hips).',
  },
  low_visibility: {
    pt: 'Não deu para ver bem a cabeça, os ombros ou o quadril. Procure mais luz, um fundo liso, e tire outra foto.',
    es: 'No se ven bien la cabeza, los hombros o la cadera. Busca más luz, un fondo liso, y toma otra foto.',
    en: 'Head, shoulders or hips are hard to see. Use more light, a plain background, and take another photo.',
  },
  body_cut_off: {
    pt: 'A parte superior do corpo está cortada. Envie uma foto frontal mostrando cabeça, ombros e tronco até o quadril, e tente de novo.',
    es: 'La parte superior del cuerpo está cortada. Envía una foto frontal mostrando cabeza, hombros y torso hasta la cadera, e inténtalo de nuevo.',
    en: 'Your upper body is cut off. Send a front-facing photo showing your head, shoulders, and torso down to your hips, and try again.',
  },
  too_far: {
    pt: 'Você está muito longe da câmera. Aproxime-se mantendo cabeça, ombros e quadril bem visíveis, e tente de novo.',
    es: 'Estás demasiado lejos de la cámara. Acércate manteniendo visibles cabeza, hombros y cadera, e inténtalo de nuevo.',
    en: 'You are too far from the camera. Step closer while keeping your head, shoulders, and hips clearly visible, and try again.',
  },
};

export function retakeMessageFor(
  flags: QualityFlag[],
  locale: MeasurementLocale = 'pt',
  collectionType: CollectionType = 'full'
): string | null {
  const flag = PRIORITY.find((item) => flags.includes(item));
  if (!flag) return null;
  if (collectionType === 'upper' && RETAKE_UPPER[flag]) {
    return RETAKE_UPPER[flag]![locale];
  }
  return RETAKE[flag][locale];
}

function visibility(point: NormalizedLandmark | null): number {
  if (!point) return 0;
  return point.visibility ?? 1;
}

function rollDegrees(left: NormalizedLandmark, right: NormalizedLandmark, imageWidth: number, imageHeight: number): number {
  const dx = Math.abs(right.x - left.x) * imageWidth;
  const dy = Math.abs(right.y - left.y) * imageHeight;
  if (dx < 1e-6 && dy < 1e-6) return 0;
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

export function assessFrontPhoto(
  photo: PhotoCapture | null | undefined,
  locale: MeasurementLocale = 'pt',
  collectionType: CollectionType = 'full'
): PhotoQuality {
  if (!photo || photo.landmarks.length < 29 || photo.imageWidth < 20 || photo.imageHeight < 20) {
    const flags: QualityFlag[] = ['no_pose'];
    return { accepted: false, flags, retakeMessage: retakeMessageFor(flags, locale, collectionType) };
  }

  const flags: QualityFlag[] = [];
  const leftShoulder = landmarkAt(photo.landmarks, POSE.leftShoulder);
  const rightShoulder = landmarkAt(photo.landmarks, POSE.rightShoulder);
  const leftHip = landmarkAt(photo.landmarks, POSE.leftHip);
  const rightHip = landmarkAt(photo.landmarks, POSE.rightHip);
  const leftAnkle = landmarkAt(photo.landmarks, POSE.leftAnkle);
  const rightAnkle = landmarkAt(photo.landmarks, POSE.rightAnkle);
  const nose = landmarkAt(photo.landmarks, POSE.nose);

  const isUpperOnly = collectionType === 'upper';
  const keyPoints = isUpperOnly
    ? [leftShoulder, rightShoulder, leftHip, rightHip, nose]
    : [leftShoulder, rightShoulder, leftHip, rightHip, leftAnkle, rightAnkle, nose];
  const minVisible = isUpperOnly ? 5 : 6;
  const visible = keyPoints.filter((point) => visibility(point) >= 0.45).length;
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip || !nose || visible < minVisible) {
    flags.push('low_visibility');
  }

  const footY = Math.max(leftAnkle?.y ?? 0, rightAnkle?.y ?? 0);
  const hipBottomY = Math.max(leftHip?.y ?? 0, rightHip?.y ?? 0);
  const headCut = !nose || nose.y < 0.02;
  const feetVisibleInFrame =
    !!leftAnkle &&
    !!rightAnkle &&
    visibility(leftAnkle) >= 0.4 &&
    visibility(rightAnkle) >= 0.4 &&
    footY <= 0.985;
  if (isUpperOnly) {
    const hipsCut =
      !leftHip ||
      !rightHip ||
      visibility(leftHip) < 0.4 ||
      visibility(rightHip) < 0.4 ||
      hipBottomY > 0.985;
    if (headCut || hipsCut) {
      flags.push('body_cut_off');
    } else if (feetVisibleInFrame ? footY < 0.62 : hipBottomY - (nose?.y ?? 0) < 0.22) {
      flags.push('too_far');
    }
  } else {
    const feetCut = !feetVisibleInFrame;
    if (headCut || feetCut) {
      flags.push('body_cut_off');
    } else if (footY < 0.62) {
      flags.push('too_far');
    }
  }

  if (leftShoulder && rightShoulder && nose) {
    const roll = Math.abs(rollDegrees(leftShoulder, rightShoulder, photo.imageWidth, photo.imageHeight));
    const hipRoll = leftHip && rightHip
      ? Math.abs(rollDegrees(leftHip, rightHip, photo.imageWidth, photo.imageHeight))
      : 0;
    if (roll > 12 || hipRoll > 14) flags.push('camera_tilt');

    // Checagem 2D de simetria frontal (o eixo Z monocular do MediaPipe oscila muito em fotos frontais).
    // Normaliza a largura dos ombros pela altura do tronco em pixels para não depender do aspect ratio (retrato vs paisagem).
    const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
    const shoulderSpanX = Math.abs(rightShoulder.x - leftShoulder.x);
    const shoulderSpanPx = shoulderSpanX * photo.imageWidth;
    const shoulderMidY = (leftShoulder.y + rightShoulder.y) / 2;
    const hipMidY = leftHip && rightHip ? (leftHip.y + rightHip.y) / 2 : null;
    const torsoHeightPx = hipMidY !== null ? Math.abs(hipMidY - shoulderMidY) * photo.imageHeight : 0;
    const shoulderToTorsoRatio = torsoHeightPx > 1 ? shoulderSpanPx / torsoHeightPx : null;
    const narrowShoulders = shoulderToTorsoRatio !== null
      ? shoulderToTorsoRatio < 0.35
      : shoulderSpanX < 0.1;
    const noseOffsetRatio = (Math.abs(nose.x - shoulderMidX) * photo.imageWidth) / Math.max(1, shoulderSpanPx);
    if (narrowShoulders || noseOffsetRatio > 0.45) flags.push('not_frontal');
  }

  const widths = photo.mask ? widthsFromMask(photo) : null;
  if (!photo.mask) {
    flags.push('no_segmentation');
  } else if (!widths) {
    flags.push('no_segmentation');
  } else {
    const soft = Math.max(widths.chest.softPx, widths.waist.softPx, widths.hip.softPx);
    if (soft > photo.mask.width * 0.08) flags.push('blurry_edges');
    const waistToShoulder = widths.waist.widthPx / Math.max(widths.shoulder.widthPx, 1);
    const waistToHip = widths.waist.widthPx / Math.max(widths.hip.widthPx, 1);
    if (waistToShoulder > 1.25 && waistToHip > 1.08) flags.push('loose_clothing');
  }

  const blocking = flags.filter((flag) => flag !== 'side_ignored');
  return {
    accepted: blocking.length === 0,
    flags: blocking,
    retakeMessage: retakeMessageFor(blocking, locale, collectionType),
  };
}

/** Foto de lado: ombros quase sobrepostos em X e corpo inteiro. Se falhar, a frente segue sozinha. */
export function sidePhotoUsable(photo: PhotoCapture | null | undefined): boolean {
  if (!photo?.mask || photo.landmarks.length < 29) return false;
  const leftShoulder = landmarkAt(photo.landmarks, POSE.leftShoulder);
  const rightShoulder = landmarkAt(photo.landmarks, POSE.rightShoulder);
  const leftAnkle = landmarkAt(photo.landmarks, POSE.leftAnkle);
  const rightAnkle = landmarkAt(photo.landmarks, POSE.rightAnkle);
  if (!leftShoulder || !rightShoulder || !leftAnkle || !rightAnkle) return false;
  const shoulderSpan = Math.abs(leftShoulder.x - rightShoulder.x);
  const levels = measurementLevels(photo.landmarks);
  if (!levels) return false;
  const chest = spanAtNormalizedY(photo.mask, levels.chestY);
  const footY = Math.max(leftAnkle.y, rightAnkle.y);
  return shoulderSpan < 0.16 && !!chest && chest.widthPx > 4 && footY > 0.6 && footY < 0.99;
}
