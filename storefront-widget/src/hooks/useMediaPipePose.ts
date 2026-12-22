import { useRef, useCallback, useState, useEffect } from 'react';
import type { PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import { estimateBody } from '../measurement';
import { downsampleMask } from '../measurement/photoMeasure';
import { POSE_LANDMARKER_OPTIONS, poseLandmarkerModelUrl } from '../measurement/poseModel';
import type { CollectionType, SegmentationMask } from '../measurement/types';

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

export function hasGoodLandmarkVisibilityForCollection(
  landmarks: PoseLandmark[] | undefined,
  collectionType: CollectionType = 'full',
  minVisibility = 0.3
): boolean {
  if (!landmarks || landmarks.length === 0) return false;
  const indices = collectionType === 'upper'
    ? [11, 12, 23, 24]
    : [11, 12, 23, 24, 25, 26, 27, 28];
  const keyPoints = indices.map((index) => landmarks[index]).filter(Boolean);
  if (keyPoints.length === 0) return false;
  const avgVisibility = keyPoints.reduce((sum, point) => sum + (point.visibility ?? 0), 0) / keyPoints.length;
  return avgVisibility >= minVisibility;
}

export interface BodyMeasurements {
  shoulder_width: number;
  chest: number;
  waist: number;
  hip: number;
  height: number;
  armLength: number;
  legLength: number;
  /** Ombro → quadril (vertical), em cm — base para comprimento em peças upper. */
  torsoLength: number;
  /** Como as circunferências foram obtidas (para debug e logs no widget). */
  measurement_method?: 'photo+imc' | 'imc_only' | 'anthropometric' | 'silhouette_adjusted';
  photo_used?: boolean;
  uncertainty_cm?: {
    chest: number;
    waist: number;
    hip: number;
    shoulder: number;
  };
  quality_flags?: string[];
  retake_message?: string | null;
  /** 0–1 derivado da incerteza. Ausente quando não houve estimativa. */
  confidence?: number;
}

export interface UseMediaPipePoseOptions {
  /** Só inicializa MediaPipe quando true. Use false para adiar carregamento até o usuário precisar (ex: step photo). */
  enabled?: boolean;
  /** Quando false, ignora o Worker e inicializa direto no main thread. */
  useWorker?: boolean;
  /** Quando true, não registra aviso se nenhuma pose for detectada. */
  silentNoPose?: boolean;
}

const MEDIAPIPE_DETECT_MAX_DIMENSION = 640;

/**
 * Reduz e alinha a largura da imagem para múltiplo de 4 preservando o aspect ratio.
 * Contorna o abort do MediaPipe WASM (`image_frame.cc:415 Check failed: 1 == ChannelSize()`)
 * quando `delegate: 'CPU'` + `outputSegmentationMasks: true` recebe largura não múltipla de 4,
 * além de reduzir a pressão de memória no heap WASM em fotos de alta resolução.
 */
export function computeAlignedDetectionSize(
  naturalWidth: number,
  naturalHeight: number,
  maxDimension: number = MEDIAPIPE_DETECT_MAX_DIMENSION
): { width: number; height: number } {
  const safeW = Math.max(4, Math.round(naturalWidth || 0));
  const safeH = Math.max(4, Math.round(naturalHeight || 0));
  const longestSide = Math.max(safeW, safeH);
  const scale = longestSide > maxDimension ? maxDimension / longestSide : 1;
  const scaledW = Math.max(4, Math.round(safeW * scale));
  const width = Math.max(4, Math.floor(scaledW / 4) * 4);
  const height = Math.max(4, Math.round(width * (safeH / safeW)));
  return { width, height };
}

function prepareAlignedDetectionCanvas(
  imageElement: HTMLImageElement,
  maxDimension: number = MEDIAPIPE_DETECT_MAX_DIMENSION
): HTMLCanvasElement {
  const srcW = imageElement.naturalWidth || imageElement.width;
  const srcH = imageElement.naturalHeight || imageElement.height;
  if (!srcW || !srcH) {
    throw new Error('Invalid image dimensions for pose detection');
  }
  const { width, height } = computeAlignedDetectionSize(srcW, srcH, maxDimension);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to get 2D canvas context for pose detection');
  }
  ctx.drawImage(imageElement, 0, 0, width, height);
  return canvas;
}

function attachSegmentationMask(result: PoseLandmarkerResult | null): (PoseLandmarkerResult & { segmentationMask?: SegmentationMask | null }) | null {
  if (!result) return null;
  const closable = result as PoseLandmarkerResult & {
    close?: () => void;
    segmentationMasks?: Array<{ width: number; height: number; getAsFloat32Array?: () => Float32Array; close?: () => void }>;
  };
  try {
    if (!result.landmarks?.length) return null;
    const seg = closable.segmentationMasks?.[0];
    let segmentationMask: SegmentationMask | null = null;
    if (seg && typeof seg.getAsFloat32Array === 'function') {
      try {
        segmentationMask = downsampleMask({ width: seg.width, height: seg.height, data: seg.getAsFloat32Array() }, 480);
      } catch (maskError) {
        console.warn('Máscara de segmentação indisponível', maskError);
      } finally {
        try {
          seg.close?.();
        } catch {
          // ignore close errors
        }
      }
    }
    return {
      landmarks: result.landmarks,
      worldLandmarks: result.worldLandmarks,
      segmentationMask,
    } as PoseLandmarkerResult & { segmentationMask?: SegmentationMask | null };
  } finally {
    try {
      closable.close?.();
    } catch {
      // ignore close errors
    }
  }
}

const MAIN_THREAD_INIT_TIMEOUT_MS = 25000;

/** Erros de runtime/inicialização que impedem novas tentativas; 'no_pose_detected' é por foto e não deve travar retakes. */
export function isFatalMediaPipeError(error: string | null | undefined): boolean {
  return Boolean(error && error !== 'no_pose_detected');
}

function classifyMediaPipeError(err: unknown, stage: 'init' | 'detect'): string {
  const raw = err instanceof Error ? err.message : String(err || 'unknown_error');
  const lower = raw.toLowerCase();
  if (lower.includes('timeout')) return `${stage}_timeout: ${raw}`;
  if (lower.includes('wasm') || lower.includes('csp') || lower.includes('content security policy') || lower.includes('import')) {
    return `wasm_or_csp_load_failed: ${raw}`;
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('failed to load') || lower.includes('pose_landmarker')) {
    return `model_fetch_failed: ${raw}`;
  }
  return `${stage}_failed: ${raw}`;
}

type MainThreadLandmarkerHandle = {
  detect: (input: HTMLImageElement | HTMLCanvasElement) => PoseLandmarkerResult;
  close: () => void;
  outputSegmentationMasks: boolean;
};

export function useMediaPipePose(options?: UseMediaPipePoseOptions) {
  const enabled = options?.enabled ?? true;
  const useWorker = options?.useWorker ?? true;
  const silentNoPose = options?.silentNoPose ?? false;
  const MIN_LANDMARK_VISIBILITY = 0.3;
  const workerRef = useRef<Worker | null>(null);
  const mainThreadPoseLandmarkerRef = useRef<MainThreadLandmarkerHandle | null>(null);
  const mainThreadInitPromiseRef = useRef<Promise<void> | null>(null);
  const isMountedRef = useRef(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [useMainThreadFallback, setUseMainThreadFallback] = useState(!useWorker);
  const useMainThreadRef = useRef(!useWorker);
  const lastErrorRef = useRef<string | null>(null);
  const isInitializedRef = useRef(false);
  const initTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeMainThreadPoseLandmarker = useCallback(() => {
    const inst = mainThreadPoseLandmarkerRef.current;
    mainThreadPoseLandmarkerRef.current = null;
    if (inst) {
      try {
        inst.close();
      } catch {
        // ignore double-close errors
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (!useWorker) {
      useMainThreadRef.current = true;
      setUseMainThreadFallback(true);
      isInitializedRef.current = false;
      return () => {
        closeMainThreadPoseLandmarker();
      };
    }
    console.log('🔧 [useMediaPipePose] Criando Worker...');
    try {
      workerRef.current = new Worker(
        new URL('../workers/mediapipe.worker.ts', import.meta.url),
        { type: 'module' }
      );
      console.log('✅ [useMediaPipePose] Worker criado');

      workerRef.current.onmessage = (e) => {
        const { type, error: workerError } = e.data;
        console.log('📥 [useMediaPipePose] Mensagem do Worker:', type);

        if (type === 'initialized') {
          if (initTimeoutRef.current) {
            clearTimeout(initTimeoutRef.current);
            initTimeoutRef.current = null;
          }
          isInitializedRef.current = true;
          setIsLoading(false);
          console.log('✅ MediaPipe inicializado no Worker (sem travar a UI)');
        } else if (type === 'error') {
          if (initTimeoutRef.current) {
            clearTimeout(initTimeoutRef.current);
            initTimeoutRef.current = null;
          }
          console.error('❌ Erro no Worker:', workerError);
          if (String(workerError || '').includes('self.import is not a function')) {
            console.warn('⚠️ Worker incompatível com MediaPipe neste ambiente. Ativando fallback para main thread.');
            useMainThreadRef.current = true;
            setUseMainThreadFallback(true);
            setError(null);
            lastErrorRef.current = null;
          } else {
            setError(workerError);
          }
          setIsLoading(false);
        }
      };

      workerRef.current.onerror = (err) => {
        console.error('❌ [useMediaPipePose] Worker error event:', err);
        setError('Worker error: ' + err.message);
        setIsLoading(false);
      };

      console.log('✅ [useMediaPipePose] Worker configurado');
    } catch (err) {
      console.error('❌ [useMediaPipePose] Falha ao criar Worker:', err);
      setError('Failed to create Worker');
    }

    return () => {
      console.log('🔄 [useMediaPipePose] Limpando Worker...');
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current);
      }
      workerRef.current?.terminate();
      closeMainThreadPoseLandmarker();
    };
  }, [enabled, useWorker, closeMainThreadPoseLandmarker]);

  const initializeMainThreadPoseLandmarker = useCallback(async (initOpts?: {
    outputSegmentationMasks?: boolean;
    forceRecreate?: boolean;
  }) => {
    const wantMasks = initOpts?.outputSegmentationMasks ?? POSE_LANDMARKER_OPTIONS.outputSegmentationMasks;
    const forceRecreate = initOpts?.forceRecreate ?? false;

    if (forceRecreate) {
      closeMainThreadPoseLandmarker();
    } else if (
      mainThreadPoseLandmarkerRef.current &&
      mainThreadPoseLandmarkerRef.current.outputSegmentationMasks === wantMasks
    ) {
      return;
    }

    if (!forceRecreate && mainThreadInitPromiseRef.current) {
      await mainThreadInitPromiseRef.current;
      if (
        mainThreadPoseLandmarkerRef.current &&
        mainThreadPoseLandmarkerRef.current.outputSegmentationMasks === wantMasks
      ) {
        return;
      }
    }

    setIsLoading(true);
    const initPromise = (async () => {
      console.log(`🔧 [MainThreadFallback] Inicializando MediaPipe no main thread (masks=${wantMasks})...`);
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`MediaPipe main-thread initialization timeout after ${MAIN_THREAD_INIT_TIMEOUT_MS / 1000}s`));
        }, MAIN_THREAD_INIT_TIMEOUT_MS);
      });
      try {
        const landmarker = await Promise.race([
          (async () => {
            const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
            const vision = await FilesetResolver.forVisionTasks(
              'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm'
            );
            return PoseLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: poseLandmarkerModelUrl(),
                delegate: 'CPU'
              },
              ...POSE_LANDMARKER_OPTIONS,
              outputSegmentationMasks: wantMasks,
            });
          })(),
          timeoutPromise,
        ]);

        if (!isMountedRef.current) {
          try {
            landmarker.close();
          } catch {
            // ignore
          }
          return;
        }

        closeMainThreadPoseLandmarker();
        mainThreadPoseLandmarkerRef.current = {
          detect: (input: HTMLImageElement | HTMLCanvasElement) => landmarker.detect(input),
          close: () => landmarker.close(),
          outputSegmentationMasks: wantMasks,
        };
        lastErrorRef.current = null;
        setError(null);
        console.log(`✅ [MainThreadFallback] MediaPipe pronto no main thread (masks=${wantMasks})`);
      } catch (err) {
        const reason = classifyMediaPipeError(err, 'init');
        lastErrorRef.current = reason;
        setError(reason);
        console.error('❌ [MainThreadFallback] Falha na inicialização do MediaPipe:', reason);
        throw err;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    })();

    mainThreadInitPromiseRef.current = initPromise;

    try {
      await initPromise;
    } finally {
      if (mainThreadInitPromiseRef.current === initPromise) {
        mainThreadInitPromiseRef.current = null;
      }
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [closeMainThreadPoseLandmarker]);

  useEffect(() => {
    if (!enabled || useWorker) return;
    initializeMainThreadPoseLandmarker().catch((err) => {
      const reason = classifyMediaPipeError(err, 'init');
      lastErrorRef.current = reason;
      setError(reason);
    });
  }, [enabled, useWorker, initializeMainThreadPoseLandmarker]);

  const hasGoodLandmarkVisibility = useCallback(
    (landmarks: PoseLandmark[] | undefined, collectionType: CollectionType = 'full'): boolean =>
      hasGoodLandmarkVisibilityForCollection(landmarks, collectionType, MIN_LANDMARK_VISIBILITY),
    []
  );

  const initializePoseLandmarker = useCallback(async () => {
    console.log('🔧 [initializePoseLandmarker] Chamado');
    console.log('   - Já inicializado?', isInitializedRef.current);
    console.log('   - Worker disponível?', !!workerRef.current);

    if (isInitializedRef.current) {
      console.log('✅ [initializePoseLandmarker] Já inicializado, retornando');
      return;
    }

    if (!workerRef.current) {
      console.error('❌ [initializePoseLandmarker] Worker não disponível');
      throw new Error('Worker not available');
    }

    setIsLoading(true);
    console.log('🔧 Inicializando MediaPipe no Worker (não trava a UI)...');

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        console.error('❌ [initializePoseLandmarker] TIMEOUT após 20 segundos');
        workerRef.current?.removeEventListener('message', handler);
        setIsLoading(false);
        reject(new Error('MediaPipe initialization timeout after 20s'));
      }, 20000);

      const handler = (e: MessageEvent) => {
        console.log('📥 [initializePoseLandmarker] Resposta:', e.data.type);
        const { type, error: workerError } = e.data;

        if (type === 'initialized') {
          clearTimeout(timeout);
          workerRef.current?.removeEventListener('message', handler);
          console.log('✅ [initializePoseLandmarker] Inicialização bem-sucedida');
          resolve();
        } else if (type === 'error') {
          clearTimeout(timeout);
          workerRef.current?.removeEventListener('message', handler);
          console.error('❌ [initializePoseLandmarker] Erro:', workerError);
          setIsLoading(false);
          reject(new Error(workerError));
        }
      };

      workerRef.current?.addEventListener('message', handler);

      console.log('📤 [initializePoseLandmarker] Enviando comando "initialize"...');
      workerRef.current?.postMessage({ type: 'initialize' });
      console.log('✅ [initializePoseLandmarker] Comando enviado');
    });
  }, []);

  const runMainThreadDetectWithRecovery = useCallback(async (imageElement: HTMLImageElement): Promise<PoseLandmarkerResult | null> => {
    const detectionCanvas = prepareAlignedDetectionCanvas(imageElement, MEDIAPIPE_DETECT_MAX_DIMENSION);

    const attempt = async (opts?: { outputSegmentationMasks?: boolean; forceRecreate?: boolean }) => {
      await initializeMainThreadPoseLandmarker(opts);
      const raw = mainThreadPoseLandmarkerRef.current?.detect(detectionCanvas) || null;
      return attachSegmentationMask(raw);
    };

    try {
      return await attempt();
    } catch (firstErr) {
      console.warn('⚠️ [MainThreadFallback] detect() falhou, recriando instância MediaPipe...', firstErr);
      closeMainThreadPoseLandmarker();
      try {
        return await attempt({ outputSegmentationMasks: true, forceRecreate: true });
      } catch (secondErr) {
        console.warn('⚠️ [MainThreadFallback] Retry com máscara falhou, tentando fallback sem máscara...', secondErr);
        closeMainThreadPoseLandmarker();
        return await attempt({ outputSegmentationMasks: false, forceRecreate: true });
      }
    }
  }, [initializeMainThreadPoseLandmarker, closeMainThreadPoseLandmarker]);

  const detectPose = async (
    imageElement: HTMLImageElement,
    collectionType: CollectionType = 'full'
  ): Promise<PoseLandmarkerResult | null> => {
    if (lastErrorRef.current === 'no_pose_detected') {
      lastErrorRef.current = null;
    }
    console.log('🔍 [detectPose] Iniciando detecção de pose...');
    console.log('   - Imagem:', imageElement.naturalWidth, 'x', imageElement.naturalHeight);
    console.log('   - Worker inicializado:', isInitializedRef.current);
    console.log('   - Worker disponível:', !!workerRef.current);

    if (useMainThreadRef.current || useMainThreadFallback) {
      try {
        const result = await runMainThreadDetectWithRecovery(imageElement);
        if (!result?.landmarks?.length) {
          lastErrorRef.current = 'no_pose_detected';
          if (!silentNoPose) {
            console.warn('⚠️ [MainThreadFallback] Nenhuma pose detectada na imagem');
          }
          return null;
        }
        lastErrorRef.current = null;
        setError(null);
        if (!hasGoodLandmarkVisibility(result.landmarks[0] as unknown as PoseLandmark[], collectionType)) {
          console.warn('⚠️ [MainThreadFallback] Pose com baixa visibilidade. A medida explica o que refazer.');
        }
        return result;
      } catch (err) {
        const reason = classifyMediaPipeError(err, 'detect');
        lastErrorRef.current = reason;
        console.error('❌ [MainThreadFallback] Falha na detecção:', reason);
        setError(reason);
        return null;
      }
    }

    if (!isInitializedRef.current) {
      console.log('⏳ MediaPipe não inicializado. Inicializando no Worker...');
      try {
        await initializePoseLandmarker();
        console.log('✅ Inicialização concluída');
      } catch (err) {
        console.error('❌ Falha na inicialização:', err);
        if (err instanceof Error && err.message.includes('self.import is not a function')) {
          console.warn('⚠️ Ativando fallback para main thread após falha de inicialização do Worker');
          useMainThreadRef.current = true;
          setUseMainThreadFallback(true);
          try {
            return await runMainThreadDetectWithRecovery(imageElement);
          } catch (fallbackErr) {
            console.error('❌ Falha no fallback para main thread:', fallbackErr);
          }
        }
        return null;
      }
    }

    if (!workerRef.current) {
      console.error('❌ Worker não disponível após inicialização');
      return null;
    }

    try {
      console.log('🔍 Criando canvas alinhado para processar imagem...');
      const canvas = prepareAlignedDetectionCanvas(imageElement, MEDIAPIPE_DETECT_MAX_DIMENSION);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Failed to get canvas context');

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      console.log('✅ Canvas criado, ImageData pronta:', imageData.width, 'x', imageData.height);

      return new Promise((resolve, reject) => {
        const startTime = Date.now();
        console.log('📤 Enviando ImageData para Worker...');

        const timeout = setTimeout(() => {
          console.error('❌ TIMEOUT: Worker não respondeu em 15 segundos');
          console.error('   Tempo decorrido:', Date.now() - startTime, 'ms');
          workerRef.current?.removeEventListener('message', handler);
          reject(new Error('Pose detection timeout after 15s'));
        }, 15000);

        const handler = (e: MessageEvent) => {
          const elapsed = Date.now() - startTime;
          console.log('📥 Resposta do Worker recebida (', elapsed, 'ms)');

          const { type, landmarks, mask, error: workerError } = e.data;
          console.log('   - Tipo:', type);

          if (type === 'result') {
            clearTimeout(timeout);
            workerRef.current?.removeEventListener('message', handler);
            console.log('✅ Pose detectada com sucesso no Worker');
            console.log('   - Landmarks:', landmarks?.length || 0);
            if (!hasGoodLandmarkVisibility(landmarks as PoseLandmark[], collectionType)) {
              console.warn('⚠️ Landmarks com baixa visibilidade. A medida vai pedir outra foto em vez de inventar um contorno.');
            }
            resolve({
              landmarks: [landmarks],
              segmentationMask: mask ?? null,
            } as PoseLandmarkerResult & { segmentationMask?: SegmentationMask | null });
          } else if (type === 'error') {
            clearTimeout(timeout);
            workerRef.current?.removeEventListener('message', handler);
            console.error('❌ Worker retornou erro:', workerError);
            reject(new Error(workerError));
          } else if (type === 'initialized') {
            console.log('ℹ️ Worker enviou "initialized" durante processamento (ignorando)');
          } else {
            console.warn('⚠️ Tipo de mensagem desconhecida:', type);
          }
        };

        workerRef.current?.addEventListener('message', handler);

        try {
          workerRef.current?.postMessage({ type: 'process', imageData }, [imageData.data.buffer]);
          console.log('✅ Mensagem enviada para Worker');
        } catch (err) {
          clearTimeout(timeout);
          workerRef.current?.removeEventListener('message', handler);
          console.error('❌ Erro ao enviar para Worker:', err);
          reject(err);
        }
      });
    } catch (err) {
      console.error('❌ Erro ao detectar pose:', err);
      return null;
    }
  };

  const calculateBodyMeasurements = (
    landmarks: PoseLandmark[],
    imageWidth: number,
    imageHeight: number,
    userHeight?: number,
    userWeight?: number,
    userGender?: string,
    bodyTypeIndex?: number,
    extra?: {
      ageYears?: number | null;
      mask?: SegmentationMask | null;
      collectionType?: CollectionType;
      side?: {
        landmarks: PoseLandmark[];
        imageWidth: number;
        imageHeight: number;
        mask?: SegmentationMask | null;
      } | null;
    }
  ): BodyMeasurements => {
    const height = userHeight && userHeight > 0 ? userHeight : 170;
    const weight = userWeight && userWeight > 0 ? userWeight : 70;
    const estimate = estimateBody({
      heightCm: height,
      weightKg: weight,
      gender: userGender === 'female' ? 'female' : 'male',
      ageYears: extra?.ageYears,
      bodyTypeIndex,
      collectionType: extra?.collectionType,
      photo: landmarks?.length
        ? {
            landmarks,
            imageWidth,
            imageHeight,
            mask: extra?.mask ?? null,
          }
        : null,
      sidePhoto: extra?.side
        ? {
            landmarks: extra.side.landmarks,
            imageWidth: extra.side.imageWidth,
            imageHeight: extra.side.imageHeight,
            mask: extra.side.mask ?? null,
          }
        : null,
    });
    const round1 = (value: number) => Math.round(value * 10) / 10;
    const measurements: BodyMeasurements = {
      shoulder_width: round1(estimate.measurements.shoulder.cm),
      chest: round1(estimate.measurements.chest.cm),
      waist: round1(estimate.measurements.waist.cm),
      hip: round1(estimate.measurements.hip.cm),
      height: Math.round(estimate.heightCm),
      armLength: Math.round(estimate.measurements.sleeve.cm),
      legLength: Math.round(estimate.measurements.inseam.cm),
      torsoLength: Math.round(estimate.measurements.torso.cm),
      measurement_method: estimate.method,
      photo_used: estimate.photoUsed,
      uncertainty_cm: {
        chest: round1(estimate.measurements.chest.uncertaintyCm),
        waist: round1(estimate.measurements.waist.uncertaintyCm),
        hip: round1(estimate.measurements.hip.uncertaintyCm),
        shoulder: round1(estimate.measurements.shoulder.uncertaintyCm),
      },
      quality_flags: estimate.quality.flags,
      retake_message: estimate.quality.retakeMessage,
      confidence: estimate.summaryConfidence,
    };
    console.log(`✅ Medidas (${estimate.method}), confiança ${(estimate.summaryConfidence * 100).toFixed(0)}%`);
    console.log('   • Peito/cintura/quadril:', measurements.chest, measurements.waist, measurements.hip);
    if (measurements.retake_message) console.log('   • Refazer foto:', measurements.retake_message);
    return measurements;
  };

  const getLastError = useCallback(() => lastErrorRef.current, []);

  return {
    isLoading,
    error,
    getLastError,
    detectPose,
    calculateBodyMeasurements
  };
}
