import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Camera,
  Footprints,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  resolveCollectionHandleWithSavedSizeChart,
  sortHandlesBySpecificityDesc,
} from '../utils/pickPreferredCollectionHandle';
import { resolveSizeChartRecord } from '../utils/resolveSizeChart';
import { resolveShopifyProductIdFromPage } from '../utils/shopifyProductId';
import { useTryonLayoutPreference } from '../hooks/useTryonLayoutPreference';
import type { TryonLayoutMode } from '../utils/parseTryonLayoutFromUrl';
import { TryOnLayoutShellSidebar } from './tryon/TryOnLayoutShellSidebar';
import { TryOnLayoutShellHero } from './tryon/TryOnLayoutShellHero';
import { TryonLayoutPendingSplash } from './tryon/TryonLayoutPendingSplash';
import { SHOE_SIDEBAR_STEPS } from './tryon/shoeSidebarStepMeta';
import { measureFootLength, recommendShoeFromLength, type FootMeasureFailureReason, type ImagePixels } from '../footwear/referenceScale';
import { getSupabaseAnonKey, getSupabaseProjectUrl } from '../utils/supabaseFunctions';
import { ShopperAccountPrompt } from './ShopperAccountPrompt';
import {
  checkShopperAccountSession,
  clearOpaqueShopperToken,
  fetchShopperCaptureConfig,
  isOpaqueShopperToken,
  readOpaqueShopperToken,
  writeOpaqueShopperToken,
  type ShopperSessionSummary,
} from '../utils/shopperAccount';
import {
  isShopperAccountReadyForFootwearResult,
  resolveFootwearCaptureFlags,
  shouldGateFootwearResultForCapture,
} from '../utils/footwearCaptureGate';

interface ShoeARWidgetProps {
  productImage?: string;
  productName?: string;
  productDescription?: string;
  publicId?: string;
  productId?: string;
  productHandle?: string;
  storeName?: string;
  storeLogo?: string;
  primaryColor?: string;
  fontFamily?: string;
  language?: 'pt' | 'es' | 'en';
  shoeModelUrl?: string;
  shoeModelIosUrl?: string;
  shopDomain?: string;
  collectionId?: string;
  collectionHandle?: string;
  collectionHandles?: string[];
  defaultGender?: string;
  productCatalog?: ProductCatalog;
  selectedVariantId?: string;
  selectedVariantOptions?: Record<string, string>;
  captureEmailEnabled?: boolean;
  captureWhatsappEnabled?: boolean;
  tryonLayoutOverride?: TryonLayoutMode;
  tryonLayoutBackgroundImage?: string;
  onTryonLayoutChange?: (layout: TryonLayoutMode) => void;
}

interface ShoeSizeChartEntry {
  size: string;
  measurements?: Record<string, number | string>;
  measurement_labels?: string[];
}

interface ProductCatalogVariant {
  id?: string | number;
  title?: string;
  available?: boolean;
  size?: string | null;
  color?: string | null;
  options?: string[];
}

interface ProductCatalog {
  sizes: string[];
  colors: string[];
  variants: ProductCatalogVariant[];
}

const DEFAULT_SHOE_MODEL_URL =
  'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/MaterialsVariantsShoe/glTF-Binary/MaterialsVariantsShoe.glb';

const copy = {
  pt: {
    badge: 'Novo widget AR para calçados',
    title: 'Widget de calçados com medição e AR',
    subtitle:
      'Fluxo dedicado para calçados, reutilizando a identidade da loja sem alterar o widget atual.',
    viewerTitle: 'Visualização AR do calçado',
    viewerNote: 'Use o botão de AR em dispositivos compatíveis. Em desktop, o modelo permanece interativo em 3D.',
    productLabel: 'Produto',
    productIdLabel: 'ID do produto',
    brandLabel: 'Marca',
    feature1: 'Modelo 3D de calcado pronto para AR',
    feature2: 'Mesmas personalizacoes de logo, cores e fonte',
    feature3: 'Fluxo isolado, sem alterar o widget atual',
    welcomeTitle: 'Olá, sou o assistente inteligente da {storeName}!',
    infoTitle: 'Como funciona?',
    infoBody:
      'Envie uma foto do seu pé para calcularmos o tamanho ideal desse calçado para você, tire qualquer dúvida!',
    howWorksDesc:
      'Envie uma foto do pé para medição segura; indicamos o número ideal deste calçado e você pode tirar dúvidas na conversa.',
    privacyNote: 'Suas fotos são processadas de forma segura e não são compartilhadas.',
    sizeButton: 'Descobrir meu número na {storeName}',
    arButton: 'Ver como fica no meu pé',
    measureTitle: 'Descubra seu número ideal',
    measureBody:
      'Para indicar o número ideal deste calçado, preciso de uma foto do seu pé seguindo as instruções abaixo.',
    betterResults: 'Para melhores resultados, siga as instruções',
    photoInstructions: 'Instruções para a foto do pé:',
    importantBadge: 'IMPORTANTE',
    measureTipsTitle: 'Como funciona?',
    measureTip1: 'Ângulo de cima',
    measureTip2: 'Um palmo abaixo do joelho',
    measureTip3: 'Pé descalço',
    measureTip4: 'Boa iluminação',
    measureTip1Desc: 'foto feita de cima para baixo',
    measureTip2Desc: 'mostrando a perna e o pé no enquadramento',
    measureTip3Desc: 'sem meia e sem nada cobrindo o pé',
    measureTip4Desc: 'ambiente bem iluminado',
    photoInstructionWarning: 'Fotos que não seguem estas instruções podem gerar erros ou resultados inadequados.',
    referenceHint: 'Apoie o pé sobre uma folha A4, ou ao lado de um cartão do tamanho de um cartão de banco, para termos uma escala.',
    manualPrompt: 'Não encontramos uma folha A4 ou cartão na foto para calibrar a escala. Envie outra foto ou informe o comprimento do pé abaixo.',
    manualPromptHighPerspective: 'A foto ficou inclinada demais para medir com precisão. Tire mais de cima (a ~90°) ou informe o comprimento do pé abaixo.',
    manualPromptNoFoot: 'Encontramos a referência, mas não conseguimos isolar o pé com nitidez. Tire outra foto bem iluminada ou informe o comprimento abaixo.',
    usualSizeLabel: 'Número que você usa',
    footLengthLabel: 'Comprimento do pé (cm)',
    manualContinue: 'Usar esta informação',
    captureButton: 'Clique para enviar a foto do pé',
    imageFormats: 'JPG, PNG ou WEBP (máx. 5MB)',
    analyzeButton: 'Analisar foto',
    analyzing: 'Analisando sua foto...',
    sizeResultTitle: 'Número recomendado',
    sizeResultBody: 'Com base na análise do pé, este é o tamanho mais indicado para você.',
    sizeAssistantPrefix: 'Assistente Omafit',
    chatPrompt: 'Quer saber mais sobre este calçado? Pergunte abaixo',
    chatPlaceholder: 'Digite sua mensagem...',
    addToCart: 'Adicionar ao carrinho',
    addingToCart: 'Adicionando ao carrinho...',
    processingTitle: 'Analisando sua foto',
    arIntroTitle: 'Veja como fica no seu pé',
    arIntroBody:
      'Abra a câmera em um ambiente bem iluminado, aponte para seus pés e mova o celular lentamente para o AR ancorar o calçado.',
    arTip1: 'Mostre os dois pés ou o pé principal por completo.',
    arTip2: 'Evite ambientes escuros e reflexos fortes.',
    arTip3: 'Mantenha o celular estável por alguns segundos.',
    openCamera: 'Câmera',
    back: 'Voltar',
    uploadOther: 'Escolher outra foto',
    cartSuccess: 'Solicitação enviada para o carrinho.',
    cartPending: 'Ainda processando o carrinho... tente novamente em instantes.',
    footPhotoLabel: 'Foto do pé',
    shoeArLabel: 'AR do calçado',
    mediaPipeFallback:
      'Se estiver tudo certo com o ajuste, você já pode adicionar ao carrinho.',
  },
  es: {
    badge: 'Nuevo widget AR para calzado',
    title: 'Prueba calzado en AR y 3D',
    subtitle:
      'Este flujo reutiliza logo, color principal y tipografia de la tienda para presentar una experiencia de visualizacion de calzado sin alterar el widget actual.',
    viewerTitle: 'Visualizacion AR del calzado',
    viewerNote: 'Usa el boton de AR en dispositivos compatibles. En desktop, el modelo sigue interactivo en 3D.',
    productLabel: 'Producto',
    productIdLabel: 'ID del producto',
    brandLabel: 'Marca',
    feature1: 'Modelo 3D de calzado listo para AR',
    feature2: 'Mismas personalizaciones de logo, colores y tipografia',
    feature3: 'Flujo aislado, sin alterar el widget actual',
    welcomeTitle: '¡Hola, soy el asistente inteligente de {storeName}!',
    infoTitle: '¿Cómo funciona?',
    infoBody:
      'Envía una foto de tu pie para calcular la talla ideal de este calzado para ti y resuelve cualquier duda al final.',
    howWorksDesc:
      'Envía una foto del pie para una medición segura; indicamos la talla ideal de este calzado y puedes resolver dudas en el chat.',
    privacyNote: 'Tus fotos se procesan de forma segura y no se comparten.',
    sizeButton: 'Descubrir mi talla en {storeName}',
    arButton: 'Ver como queda en mi pie',
    measureTitle: 'Descubre tu talla ideal',
    measureBody:
      'Para indicar la talla ideal de este calzado, necesito una foto de tu pie siguiendo las instrucciones de abajo.',
    betterResults: 'Para mejores resultados, sigue las instrucciones',
    photoInstructions: 'Instrucciones para la foto del pie:',
    importantBadge: 'IMPORTANTE',
    measureTipsTitle: '¿Cómo funciona?',
    measureTip1: 'Ángulo superior',
    measureTip2: 'Un palmo debajo de la rodilla',
    measureTip3: 'Pie descalzo',
    measureTip4: 'Buena iluminación',
    measureTip1Desc: 'foto tomada de arriba hacia abajo',
    measureTip2Desc: 'mostrando la pierna y el pie en el encuadre',
    measureTip3Desc: 'sin media y sin nada cubriendo el pie',
    measureTip4Desc: 'ambiente bien iluminado',
    photoInstructionWarning: 'Las fotos que no sigan estas instrucciones pueden generar errores o resultados inadecuados.',
    referenceHint: 'Apoya el pie sobre una hoja A4, o junto a una tarjeta del tamaño de una tarjeta bancaria, para tener una escala.',
    manualPrompt: 'No encontramos una hoja A4 o tarjeta en la foto para calibrar la escala. Sube otra foto o indica el largo del pie abajo.',
    manualPromptHighPerspective: 'La foto quedó demasiado inclinada para medir con precisión. Tómala más desde arriba (~90°) o indica el largo del pie abajo.',
    manualPromptNoFoot: 'Encontramos la referencia, pero no pudimos aislar el pie con claridad. Toma otra foto bien iluminada o indica el largo abajo.',
    usualSizeLabel: 'Número que usas',
    footLengthLabel: 'Largo del pie (cm)',
    manualContinue: 'Usar esta información',
    captureButton: 'Haz clic para subir la foto del pie',
    imageFormats: 'JPG, PNG o WEBP (máx. 5MB)',
    analyzeButton: 'Analizar foto',
    analyzing: 'Analizando tu foto...',
    sizeResultTitle: 'Talla recomendada',
    sizeResultBody: 'Segun el analisis del pie, esta es la talla mas indicada para ti.',
    sizeAssistantPrefix: 'Asistente Omafit',
    chatPrompt: '¿Quieres saber más sobre este calzado? Pregunta abajo',
    chatPlaceholder: 'Escribe tu mensaje...',
    addToCart: 'Agregar al carrito',
    addingToCart: 'Agregando al carrito...',
    processingTitle: 'Analizando tu foto',
    arIntroTitle: 'Mira como queda en tu pie',
    arIntroBody:
      'Abre la camara en un ambiente bien iluminado, apunta a tus pies y mueve el telefono lentamente para que el AR ancle el calzado.',
    arTip1: 'Muestra ambos pies o el pie principal completo.',
    arTip2: 'Evita ambientes oscuros y reflejos fuertes.',
    arTip3: 'Mantén el telefono estable por algunos segundos.',
    openCamera: 'Camara',
    back: 'Volver',
    uploadOther: 'Elegir otra foto',
    cartSuccess: 'Solicitud enviada al carrito.',
    cartPending: 'Aun procesando el carrito... intentalo nuevamente en instantes.',
    footPhotoLabel: 'Foto del pie',
    shoeArLabel: 'AR del calzado',
    mediaPipeFallback:
      'Si todo se ve bien, ya puedes agregarlo al carrito.',
  },
  en: {
    badge: 'New footwear AR widget',
    title: 'Try footwear in AR and 3D',
    subtitle:
      'This flow reuses the store logo, primary color and font to present a footwear visualization experience without changing the current widget.',
    viewerTitle: 'Footwear AR viewer',
    viewerNote: 'Use the AR button on supported devices. On desktop, the model remains interactive in 3D.',
    productLabel: 'Product',
    productIdLabel: 'Product ID',
    brandLabel: 'Brand',
    feature1: '3D footwear model ready for AR',
    feature2: 'Same logo, color and font personalization',
    feature3: 'Isolated flow, without changing the current widget',
    welcomeTitle: 'Hello, I\'m the intelligent assistant for {storeName}!',
    infoTitle: 'How does it work?',
    infoBody:
      'Send a photo of your foot so we can calculate the ideal size for this footwear and answer any questions at the end.',
    howWorksDesc:
      'Upload a foot photo for secure measurement; we suggest the ideal size for this footwear and you can ask questions in the chat.',
    privacyNote: 'Your photos are securely processed and not shared.',
    sizeButton: 'Find my size at {storeName}',
    arButton: 'See how it looks on my foot',
    measureTitle: 'Find your ideal size',
    measureBody:
      'To recommend the ideal size for this footwear, I need a photo of your foot following the instructions below.',
    betterResults: 'For best results, follow the instructions',
    photoInstructions: 'Foot photo instructions:',
    importantBadge: 'IMPORTANT',
    measureTipsTitle: 'How does it work?',
    measureTip1: 'Top angle',
    measureTip2: 'One palm below the knee',
    measureTip3: 'Barefoot',
    measureTip4: 'Good lighting',
    measureTip1Desc: 'take the photo from above',
    measureTip2Desc: 'showing the leg and foot in the frame',
    measureTip3Desc: 'without socks and with nothing covering the foot',
    measureTip4Desc: 'well-lit environment',
    photoInstructionWarning: 'Photos that do not follow these instructions may lead to errors or poor results.',
    referenceHint: 'Place the foot on an A4 sheet, or next to a bank-card-sized card, so there is a scale.',
    manualPrompt: 'We could not find an A4 sheet or card in the photo to calibrate the scale. Upload another photo or enter your foot length below.',
    manualPromptHighPerspective: 'The photo is tilted too much to measure accurately. Take it closer to straight above (~90°) or enter your foot length below.',
    manualPromptNoFoot: 'We found the reference, but could not isolate the foot clearly. Try another well-lit photo or enter your foot length below.',
    usualSizeLabel: 'Size you usually wear',
    footLengthLabel: 'Foot length (cm)',
    manualContinue: 'Use this information',
    captureButton: 'Click to upload the foot photo',
    imageFormats: 'JPG, PNG or WEBP (max. 5MB)',
    analyzeButton: 'Analyze photo',
    analyzing: 'Analyzing your photo...',
    sizeResultTitle: 'Recommended size',
    sizeResultBody: 'Based on the foot analysis, this is the size recommended for you.',
    sizeAssistantPrefix: 'Omafit Assistant',
    chatPrompt: 'Want to know more about this footwear? Ask below',
    chatPlaceholder: 'Type your message...',
    addToCart: 'Add to cart',
    addingToCart: 'Adding to cart...',
    processingTitle: 'Analyzing your photo',
    arIntroTitle: 'See how it looks on your foot',
    arIntroBody:
      'Open the camera in a well lit place, point it at your feet and move your phone slowly so AR can anchor the footwear.',
    arTip1: 'Show both feet or the main foot entirely.',
    arTip2: 'Avoid dark spaces and strong reflections.',
    arTip3: 'Keep the phone steady for a few seconds.',
    openCamera: 'Camera',
    back: 'Back',
    uploadOther: 'Choose another photo',
    cartSuccess: 'Cart request sent.',
    cartPending: 'Still processing the cart... please try again shortly.',
    footPhotoLabel: 'Foot photo',
    shoeArLabel: 'Footwear AR',
    mediaPipeFallback:
      'If everything looks right, you can add it to cart now.',
  },
} as const;

type ShoeWidgetCopy = (typeof copy)[keyof typeof copy];
type Step = 'info' | 'measure-capture' | 'processing' | 'measure-result' | 'ar-info' | 'ar-viewer';
type ShoeChatMessage = {
  role: 'assistant' | 'user';
  content: string;
  timestamp: number;
};

function hexToRgba(hex: string, alpha: number) {
  const cleaned = hex.replace('#', '');
  const normalized = cleaned.length === 3
    ? cleaned
        .split('')
        .map((char) => char + char)
        .join('')
    : cleaned;

  const value = Number.parseInt(normalized, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;

  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const textStaggerParent = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.04 },
  },
} as const;

const textStaggerChild = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
  },
} as const;

function normalizeOptionValue(value: unknown) {
  return String(value || '').trim();
}

function detectOptionKind(name: string) {
  const normalized = normalizeOptionValue(name).toLowerCase();
  if (/size|tamanho|talla|taille|größe|grosse/.test(normalized)) return 'size';
  if (/color|cor|colour|couleur|farbe/.test(normalized)) return 'color';
  return 'other';
}

function getContrastTextColor(hexColor: string): string {
  const hex = hexColor.replace('#', '');
  if (hex.length !== 6) return '#FFFFFF';

  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#111827' : '#FFFFFF';
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function replaceStoreName(template: string, storeName: string) {
  return template.replace('{storeName}', storeName || 'Omafit');
}

function parseMeasurementValue(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined) return 0;
  const normalized = String(value).trim().replace(',', '.').replace(/[^0-9.-]/g, '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getMeasurementFromEntry(entry: ShoeSizeChartEntry, keys: string[]) {
  const measurements = entry.measurements || {};

  for (const key of keys) {
    if (measurements[key] !== undefined && measurements[key] !== null) {
      return parseMeasurementValue(measurements[key]);
    }
  }

  for (const [key, value] of Object.entries(measurements)) {
    if (keys.some((candidate) => key.toLowerCase() === candidate.toLowerCase())) {
      return parseMeasurementValue(value);
    }
  }

  return 0;
}

function getShoeLengthCmFromEntry(entry: ShoeSizeChartEntry) {
  const measurements = entry.measurements || {};
  const labels = Array.isArray(entry.measurement_labels) ? entry.measurement_labels : [];

  // No widget de calçados usamos uma única medida da tabela:
  // comprimento do pé em cm. Alguns lojistas salvam isso em `medida1`,
  // outros em chaves antigas como `bust`.
  if (labels.length > 0) {
    for (let index = 0; index < labels.length; index += 1) {
      const normalizedLabel = String(labels[index] || '').trim().toLowerCase();
      const isFootLengthLabel =
        normalizedLabel.includes('comprimento') ||
        normalizedLabel.includes('pe') ||
        normalizedLabel.includes('pé') ||
        normalizedLabel.includes('foot') ||
        normalizedLabel.includes('length');

      if (!isFootLengthLabel) continue;

      const keyedMeasurement = parseMeasurementValue(measurements[`medida${index + 1}`]);
      if (keyedMeasurement > 0) return keyedMeasurement;
    }
  }

  const directMeasurement = getMeasurementFromEntry(entry, [
    'medida1',
    'medida_1',
    'comprimento',
    'comprimento_pe',
    'comprimento_do_pe',
    'length',
    'pe',
    'pé',
    'foot',
    'foot_length',
  ]);

  if (directMeasurement > 0) return directMeasurement;

  const legacyMeasurement = getMeasurementFromEntry(entry, [
    'bust',
    'chest',
    'waist',
    'hips',
    'hip',
  ]);

  if (legacyMeasurement > 0) return legacyMeasurement;

  const fallbackMeasurement = Object.values(measurements)
    .map((value) => parseMeasurementValue(value))
    .find((value) => value > 0);

  return fallbackMeasurement || 0;
}

function calculateRecommendedShoeSizeFromChart(
  footLengthCm: number,
  sizeChart: ShoeSizeChartEntry[]
): { size: string; measuredLength: number } | null {
  if (!sizeChart.length) return null;

  const scored = sizeChart
    .map((entry) => {
      const measuredLength = getShoeLengthCmFromEntry(entry);

      if (!measuredLength) return null;

      return {
        size: entry.size,
        measuredLength,
        diff: Math.abs(measuredLength - footLengthCm),
      };
    })
    .filter(Boolean) as Array<{ size: string; measuredLength: number; diff: number }>;

  if (!scored.length) return null;
  scored.sort((a, b) => a.diff - b.diff);
  return { size: scored[0].size, measuredLength: scored[0].measuredLength };
}

export function ShoeARWidget({
  productImage,
  productName = 'Calçado em destaque',
  productDescription = '',
  publicId = '',
  productId = 'unknown',
  productHandle = '',
  storeName = 'Omafit',
  storeLogo,
  primaryColor = '#810707',
  fontFamily = 'Outfit',
  language = 'pt',
  shoeModelUrl = DEFAULT_SHOE_MODEL_URL,
  shoeModelIosUrl,
  shopDomain = '',
  collectionHandle = '',
  collectionHandles = [],
  productCatalog = { sizes: [], colors: [], variants: [] },
  selectedVariantId = '',
  selectedVariantOptions = {},
  captureEmailEnabled: captureEmailEnabledProp,
  captureWhatsappEnabled: captureWhatsappEnabledProp,
  tryonLayoutOverride,
  tryonLayoutBackgroundImage = '',
  onTryonLayoutChange,
}: ShoeARWidgetProps) {
  const t: ShoeWidgetCopy = copy[language] ?? copy.pt;
  const effectiveShopDomain = (shopDomain || '').trim();
  const { tryonLayout, embed, isSidebarLayout, isHeroLayout } = useTryonLayoutPreference({
    shopDomain: effectiveShopDomain,
    layoutOverride: tryonLayoutOverride,
    onLayoutResolved: onTryonLayoutChange,
  });
  const [step, setStep] = useState<Step>('info');
  const [footPhotoPreview, setFootPhotoPreview] = useState<string>('');
  const [recommendedSize, setRecommendedSize] = useState<number | null>(null);
  const [recommendedSizeLabel, setRecommendedSizeLabel] = useState<string | null>(null);
  const [footAdvice, setFootAdvice] = useState<string | null>(null);
  const [needsManualFoot, setNeedsManualFoot] = useState(false);
  const [manualFootReason, setManualFootReason] = useState<FootMeasureFailureReason | null>(null);
  const [manualSize, setManualSize] = useState('');
  const [manualLength, setManualLength] = useState('');
  const [latestMeasuredFootLength, setLatestMeasuredFootLength] = useState<number | null>(null);
  const [usedChartRecommendation, setUsedChartRecommendation] = useState(false);
  const [chatMessages, setChatMessages] = useState<ShoeChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [gptLoading, setGptLoading] = useState(false);
  const [interactionCount, setInteractionCount] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  const [addToCartFeedback, setAddToCartFeedback] = useState('');
  const [sizeChart, setSizeChart] = useState<ShoeSizeChartEntry[]>([]);
  const [sessionId] = useState(() => Math.random().toString(36).slice(2));
  const [analyticsSessionId, setAnalyticsSessionId] = useState<string | null>(null);
  const [initialMeasurementTracked, setInitialMeasurementTracked] = useState(false);
  const [showHeaderLogoFallback, setShowHeaderLogoFallback] = useState(!storeLogo);
  const [heroPresentationReady, setHeroPresentationReady] = useState(false);
  const [shopperAccountToken, setShopperAccountToken] = useState<string | null>(() => readOpaqueShopperToken());
  const [verifiedShopperAccount, setVerifiedShopperAccount] = useState<ShopperSessionSummary | null>(null);
  const [shopperAccountSkipped, setShopperAccountSkipped] = useState(false);
  const [resultReadyPendingAccount, setResultReadyPendingAccount] = useState(false);
  const [captureEmailEnabledState, setCaptureEmailEnabledState] = useState<boolean>(
    typeof captureEmailEnabledProp === 'boolean' ? captureEmailEnabledProp : true,
  );
  const [captureWhatsappEnabledState, setCaptureWhatsappEnabledState] = useState<boolean>(
    typeof captureWhatsappEnabledProp === 'boolean' ? captureWhatsappEnabledProp : true,
  );
  const {
    effectiveCaptureEmailEnabled,
    effectiveCaptureWhatsappEnabled,
    shopperCaptureDisabled,
  } = resolveFootwearCaptureFlags({
    propEmail: captureEmailEnabledProp,
    propWhatsapp: captureWhatsappEnabledProp,
    stateEmail: captureEmailEnabledState,
    stateWhatsapp: captureWhatsappEnabledState,
  });
  const shopperMeetsCaptureRequirements = isShopperAccountReadyForFootwearResult({
    verifiedShopper: verifiedShopperAccount,
    captureWhatsappEnabled: effectiveCaptureWhatsappEnabled,
  });
  const shopperAccountResolvedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof captureEmailEnabledProp === 'boolean') {
      setCaptureEmailEnabledState(captureEmailEnabledProp);
    }
  }, [captureEmailEnabledProp]);

  useEffect(() => {
    if (typeof captureWhatsappEnabledProp === 'boolean') {
      setCaptureWhatsappEnabledState(captureWhatsappEnabledProp);
    }
  }, [captureWhatsappEnabledProp]);

  useEffect(() => {
    if (!effectiveShopDomain || !publicId) return;
    if (typeof captureEmailEnabledProp === 'boolean' && typeof captureWhatsappEnabledProp === 'boolean') return;
    let cancelled = false;
    void fetchShopperCaptureConfig({ shopDomain: effectiveShopDomain, publicId })
      .then((cfg) => {
        if (cancelled) return;
        setCaptureEmailEnabledState(cfg.captureEmailEnabled);
        setCaptureWhatsappEnabledState(cfg.captureWhatsappEnabled);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [effectiveShopDomain, publicId, captureEmailEnabledProp, captureWhatsappEnabledProp]);

  useEffect(() => {
    if (
      shopperMeetsCaptureRequirements ||
      (shopperAccountSkipped && !effectiveCaptureWhatsappEnabled) ||
      shopperCaptureDisabled
    ) {
      shopperAccountResolvedRef.current = true;
      if (resultReadyPendingAccount) {
        setResultReadyPendingAccount(false);
        setStep('measure-result');
      }
    }
  }, [
    shopperMeetsCaptureRequirements,
    shopperAccountSkipped,
    effectiveCaptureWhatsappEnabled,
    shopperCaptureDisabled,
    resultReadyPendingAccount,
  ]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'omafit-shopper-session-adopt' && isOpaqueShopperToken(event.data?.token)) {
        writeOpaqueShopperToken(event.data.token);
        setShopperAccountToken(event.data.token);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (step !== 'processing' || !shopperAccountToken || !effectiveShopDomain) return;
    let cancelled = false;
    checkShopperAccountSession({
      sessionToken: shopperAccountToken,
      shopDomain: effectiveShopDomain,
      tryonSessionId: analyticsSessionId || null,
    }).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data?.authenticated && res.data.shopper) {
        setVerifiedShopperAccount(res.data.shopper);
      } else if (res.status === 401) {
        clearOpaqueShopperToken();
        setShopperAccountToken(null);
        setVerifiedShopperAccount(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [step, shopperAccountToken, effectiveShopDomain, analyticsSessionId]);

  useEffect(() => {
    if (customElements.get('model-viewer')) return;

    const existingScript = document.querySelector('script[data-model-viewer="true"]');
    if (existingScript) return;

    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js';
    script.dataset.modelViewer = 'true';
    document.head.appendChild(script);

    return () => {
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
    };
  }, []);

  useEffect(() => {
    if (storeLogo) {
      setShowHeaderLogoFallback(false);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setShowHeaderLogoFallback(true);
    }, 700);

    return () => window.clearTimeout(timeoutId);
  }, [storeLogo]);

  useEffect(() => {
    const loadSizeChart = async () => {
      const effectiveShopDomain = shopDomain?.trim();
      if (!effectiveShopDomain) return;

      try {
        console.log('🔍 ===== BUSCANDO SIZE_CHART (CALÇADOS) =====');
        console.log('📊 Parâmetros de busca no ShoeARWidget:');
        console.log('   - Shop Domain:', effectiveShopDomain);
        console.log('   - Product Handle:', productHandle || 'null');
        console.log('   - Collection Handle (Shopify):', collectionHandle || 'null');

        const candidateHandles = Array.from(
          new Set(
            [...(collectionHandles || []), collectionHandle]
              .map((h) => String(h || '').trim())
              .filter(Boolean)
          )
        );
        let handleForChart = (collectionHandle || '').trim();
        if (candidateHandles.length > 0) {
          const ordered = sortHandlesBySpecificityDesc(candidateHandles);
          const resolvedWithChart = await resolveCollectionHandleWithSavedSizeChart(
            supabase,
            effectiveShopDomain,
            ordered,
            ''
          );
          if (resolvedWithChart) {
            handleForChart = resolvedWithChart;
            console.log(
              '🧭 calçados: collection_handle (mais específico com tabela salva):',
              resolvedWithChart
            );
          }
        }

        const normalizedCollectionHandle = handleForChart;
        const effectiveProductHandle = String(productHandle || '').trim();

        console.log('🔍 calçados: cascade product → collection → default');
        console.log('   product_handle:', effectiveProductHandle || '(vazio)');
        console.log('   collection_handle:', normalizedCollectionHandle || '(vazio)');

        const { record: sizeChartRecord, error: chartError } = await resolveSizeChartRecord(supabase, {
          shopDomain: effectiveShopDomain,
          gender: '',
          productHandle: effectiveProductHandle,
          collectionHandle: normalizedCollectionHandle,
        });

        if (chartError) {
          console.error('Erro ao buscar size_chart para calçados:', chartError);
          return;
        }

        const chartRecord: any = sizeChartRecord;

        console.log('📊 Resultado da busca de size_chart:');
        if (chartRecord) {
          console.log('✅ SIZE_CHART ENCONTRADO:');
          console.log('   - ID:', chartRecord.id);
          console.log('   - Shop Domain:', chartRecord.shop_domain);
          console.log('   - Product Handle:', chartRecord.product_handle || 'null');
          console.log('   - Collection Handle:', chartRecord.collection_handle || 'null');
        } else {
          console.log('❌ SIZE_CHART NÃO ENCONTRADO');
        }

        let sizeChartData: ShoeSizeChartEntry[] = [];

        if (chartRecord && Array.isArray(chartRecord.sizes) && chartRecord.sizes.length > 0) {
          const measurementLabels = Array.isArray(chartRecord.measurement_refs)
            ? chartRecord.measurement_refs
            : undefined;

          sizeChartData = chartRecord.sizes.map((entry: any) => {
            const resolvedSize =
              entry?.size ??
              entry?.size_name ??
              entry?.name ??
              entry?.label ??
              '';

            const measurements = Object.entries(entry || {}).reduce<Record<string, number | string>>((acc, [key, value]) => {
              if (['size', 'size_name', 'name', 'label', 'id'].includes(key)) return acc;
              acc[key] = value as number | string;
              return acc;
            }, {});

            return {
              size: String(resolvedSize),
              measurements,
              measurement_labels: measurementLabels,
            };
          }).filter((entry: ShoeSizeChartEntry) => entry.size.trim() !== '');

          if (sizeChartData.length > 0) {
            console.log('✅ Tabela carregada a partir da coluna sizes');
            console.log('   - Número de tamanhos:', sizeChartData.length);
          }
        }

        if (!sizeChartData || sizeChartData.length === 0) {
          setSizeChart([]);
          console.log('❌ PROBLEMA: Nenhum chart encontrado para calçados');
          console.log('   - Shop Domain:', effectiveShopDomain);
          console.log('   - Collection Handle (Shopify):', normalizedCollectionHandle || 'null');
          return;
        }

        setSizeChart(sizeChartData);
        console.log('✅ setSizeChart() chamado com sucesso');
        console.log('   - Tamanhos disponíveis:', sizeChartData.map((s: any) => s.size).join(', '));
      } catch (error) {
        console.error('Erro crítico ao carregar size chart do widget de calçados:', error);
      }
    };

    loadSizeChart();
  }, [shopDomain, productHandle, collectionHandle, collectionHandles?.join(',')]);

  const surfaceTint = useMemo(() => hexToRgba(primaryColor, 0.1), [primaryColor]);
  const borderTint = useMemo(() => hexToRgba(primaryColor, 0.2), [primaryColor]);
  const buttonTextColor = useMemo(() => getContrastTextColor(primaryColor), [primaryColor]);

  const normalizedProductDescription = useMemo(
    () => productDescription.replace(/\s+/g, ' ').trim(),
    [productDescription]
  );

  useEffect(() => {
    if (step === 'measure-result') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [step, chatMessages]);

  const getCartSuccessMessage = () => {
    if (language === 'es') return 'Producto agregado al carrito!';
    if (language === 'en') return 'Product added to cart!';
    return 'Produto adicionado ao carrinho!';
  };

  const getCartErrorMessage = () => {
    if (language === 'es') return 'No se pudo agregar al carrito.';
    if (language === 'en') return 'Could not add to cart.';
    return 'Não foi possível adicionar ao carrinho.';
  };

  const getOutOfStockMessage = () => {
    if (language === 'es') return 'La variante seleccionada está agotada.';
    if (language === 'en') return 'The selected variant is sold out.';
    return 'A variante selecionada está esgotada.';
  };

  const getResolvedRecommendedSize = () =>
    recommendedSizeLabel || (recommendedSize ? `BR ${recommendedSize}` : null);

  const getCartRecommendedSizeValue = () => {
    const resolvedSize = getResolvedRecommendedSize();
    if (!resolvedSize) return null;

    const normalized = String(resolvedSize).trim();
    const withoutPrefix = normalized.replace(/^(br|eu|us|uk)\s*/i, '').trim();
    return withoutPrefix || normalized;
  };

  const getSizeOptionName = () => {
    const selectedSizeOption = Object.keys(selectedVariantOptions).find(
      (optionName) => detectOptionKind(optionName) === 'size'
    );

    if (selectedSizeOption) return selectedSizeOption;
    return 'Tamanho do calçado';
  };

  const buildSelectedOptionsForCart = () => {
    const sizeValue = getCartRecommendedSizeValue();
    const sizeOptionName = getSizeOptionName();
    const normalizedSelection = Object.entries(selectedVariantOptions).reduce<Record<string, string>>((acc, [key, value]) => {
      const normalizedKey = normalizeOptionValue(key);
      const normalizedValue = normalizeOptionValue(value);
      if (!normalizedKey || !normalizedValue) return acc;
      acc[normalizedKey] = normalizedValue;
      return acc;
    }, {});

    if (sizeValue) {
      normalizedSelection[sizeOptionName] = sizeValue;
    }

    return normalizedSelection;
  };

  const syncMeasurementResult = async (
    resolvedSize: string,
    previewImage?: string,
    trackUsage = true,
    measuredFootLengthCm?: number | null
  ): Promise<string | null> => {
    const supabaseUrl = getSupabaseProjectUrl();
    const supabaseAnonKey = getSupabaseAnonKey();

    if (!publicId || !supabaseUrl || !supabaseAnonKey) {
      console.warn('⚠️ Não foi possível sincronizar a medição do calçado. Contexto incompleto.', {
        publicIdPresent: Boolean(publicId),
        supabaseUrlPresent: Boolean(supabaseUrl),
        supabaseAnonKeyPresent: Boolean(supabaseAnonKey),
      });
      return null;
    }

    try {
      const response = await fetch(`${supabaseUrl}/functions/v1/track-footwear-tryon`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({
          session_id: analyticsSessionId,
          track_usage: trackUsage,
          public_id: publicId,
          shop_domain: shopDomain || null,
          shop_name: storeName || null,
          product_id: resolveShopifyProductIdFromPage(productId || 'unknown'),
          product_name: productName || null,
          collection_handle: collectionHandle || null,
          model_image: previewImage || footPhotoPreview || productImage || 'shoe-widget-measurement',
          user_measurements: {
            recommended_size: resolvedSize,
            foot_length_cm:
              typeof measuredFootLengthCm === 'number' ? measuredFootLengthCm : latestMeasuredFootLength,
            measurement_type: 'footwear',
          },
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Falha ao sincronizar medição de calçados');
      }

      const result = await response.json();
      const resolvedSessionId = result?.session_id || analyticsSessionId;
      if (result?.session_id) {
        setAnalyticsSessionId(result.session_id);
      }

      console.log('✅ Medição do calçado sincronizada com o Supabase:', {
        recommendedSize: resolvedSize,
        sessionId: resolvedSessionId,
        usageTracked: trackUsage,
      });
      return resolvedSessionId || null;
    } catch (error) {
      console.error('Erro ao sincronizar medição do widget de calçados:', error);
      return null;
    }
  };

  const buildFootwearFallbackMessage = (
    resolvedSize: string,
    customMessage?: string
  ) => {
    const itemName = productName || (language === 'pt' ? 'este calçado' : language === 'es' ? 'este calzado' : 'this footwear');
    const brandName = storeName || 'Omafit';
    const hasQuestion = Boolean(customMessage?.trim());

    if (language === 'es') {
      if (hasQuestion && normalizedProductDescription) {
        return `${itemName} de ${brandName}: ${normalizedProductDescription} La talla ${resolvedSize} es la indicada. Agrégalo al carrito para continuar con tu compra.`;
      }
      return `${brandName} recomienda ${resolvedSize} para ${itemName}. Va a quedar muy bien. Agrégalo al carrito para continuar con tu compra.`;
    }

    if (language === 'en') {
      if (hasQuestion && normalizedProductDescription) {
        return `${itemName} from ${brandName}: ${normalizedProductDescription} ${resolvedSize} is the right size. Add it to cart to continue your purchase.`;
      }
      return `${brandName} recommends ${resolvedSize} for ${itemName}. It should fit really well. Add it to cart to continue your purchase.`;
    }

    if (hasQuestion && normalizedProductDescription) {
      return `${itemName} da ${brandName}: ${normalizedProductDescription} O tamanho ${resolvedSize} é o ideal. Adicione ao carrinho para continuar sua compra.`;
    }

    return `${brandName} recomenda ${resolvedSize} para ${itemName}. Vai ficar muito bom. Adicione ao carrinho para continuar sua compra.`;
  };

  const requestFootwearAssistant = async ({
    resolvedSize,
    customMessage,
    replaceFirstAssistant = false,
    recommendationText,
    recommendationMode,
  }: {
    resolvedSize: string;
    customMessage?: string;
    replaceFirstAssistant?: boolean;
    recommendationText?: string;
    recommendationMode?: string;
  }) => {
    const supabaseUrl = getSupabaseProjectUrl();
    const supabaseAnonKey = getSupabaseAnonKey();

    setGptLoading(true);

    try {
      if (!supabaseUrl || !supabaseAnonKey) {
        throw new Error('Configuração do Supabase ausente');
      }

      const response = await fetch(`${supabaseUrl}/functions/v1/validate-footwear-chat`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${supabaseAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recommended_size: resolvedSize,
          recommendation_text: recommendationText || footAdvice || '',
          recommendation_mode: recommendationMode || '',
          intent: customMessage?.trim() ? 'custom_message' : 'initial_result',
          user_message: customMessage?.trim() || '',
          session_id: analyticsSessionId || sessionId,
          interaction_count: interactionCount,
          shop_name: storeName,
          shop_domain: shopDomain,
          language,
          product_name: productName,
          product_description: normalizedProductDescription,
          collection_handle: collectionHandle,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Erro ao chamar assistente de calçados');
      }

      const result = await response.json();
      const explanation =
        result?.data?.explicacao ||
        buildFootwearFallbackMessage(resolvedSize, customMessage);

      setChatMessages((prev) => {
        if (replaceFirstAssistant) {
          if (!prev.length) {
            return [{ role: 'assistant', content: explanation, timestamp: Date.now() }];
          }

          const [firstMessage, ...rest] = prev;
          if (firstMessage.role !== 'assistant') {
            return [{ role: 'assistant', content: explanation, timestamp: Date.now() }, ...prev];
          }

          return [
            {
              ...firstMessage,
              content: explanation,
            },
            ...rest,
          ];
        }

        return [
          ...prev,
          {
            role: 'assistant',
            content: explanation,
            timestamp: Date.now(),
          },
        ];
      });

      setInteractionCount(result?.interaction_count || interactionCount + 1);
    } catch (error) {
      console.error('Erro ao chamar GPT de calçados:', error);
      const fallbackMessage = buildFootwearFallbackMessage(resolvedSize, customMessage);

      setChatMessages((prev) => {
        if (replaceFirstAssistant) {
          if (!prev.length) {
            return [{ role: 'assistant', content: fallbackMessage, timestamp: Date.now() }];
          }

          const [firstMessage, ...rest] = prev;
          if (firstMessage.role !== 'assistant') {
            return [{ role: 'assistant', content: fallbackMessage, timestamp: Date.now() }, ...prev];
          }

          return [
            {
              ...firstMessage,
              content: fallbackMessage,
            },
            ...rest,
          ];
        }

        return [
          ...prev,
          {
            role: 'assistant',
            content: fallbackMessage,
            timestamp: Date.now(),
          },
        ];
      });

      setInteractionCount((prev) => prev + 1);
    } finally {
      setGptLoading(false);
    }
  };

  const resolveAddToCartFeedback = (payload: any) => {
    const isSuccess = payload?.success === true || payload?.ok === true;
    if (isSuccess) {
      return getCartSuccessMessage();
    }

    const details = [
      payload?.status,
      payload?.reason,
      payload?.code,
      payload?.error,
      payload?.message,
      payload?.detail,
      payload?.details,
      payload?.variant_status,
      payload?.inventory_status,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    if (
      /out[\s_-]?of[\s_-]?stock|sold[\s_-]?out|esgotad|agotad|sem estoque|sin stock|no stock|unavailable/.test(details)
    ) {
      return getOutOfStockMessage();
    }

    return getCartErrorMessage();
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type !== 'omafit-add-to-cart-result') return;

      setIsAddingToCart(false);
      const responsePayload = event.data?.payload && typeof event.data.payload === 'object'
        ? event.data.payload
        : event.data;

      setAddToCartFeedback(resolveAddToCartFeedback(responsePayload));
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [language]);

  useEffect(() => {
    if (latestMeasuredFootLength === null) return;
    if (!sizeChart.length) return;
    if (usedChartRecommendation) return;
    if (!initialMeasurementTracked) return;
    if (!analyticsSessionId) return;

    const chartRecommendation = calculateRecommendedShoeSizeFromChart(latestMeasuredFootLength, sizeChart);
    if (!chartRecommendation) return;

    const resolvedSizeLabel = chartRecommendation.size;

    setRecommendedSize(null);
    setRecommendedSizeLabel(resolvedSizeLabel);
    setUsedChartRecommendation(true);
    void syncMeasurementResult(resolvedSizeLabel, undefined, false);
    void requestFootwearAssistant({
      resolvedSize: resolvedSizeLabel,
      replaceFirstAssistant: true,
    });
  }, [latestMeasuredFootLength, sizeChart, usedChartRecommendation, initialMeasurementTracked, analyticsSessionId]);

  const modelViewer = React.createElement('model-viewer', {
    src: shoeModelUrl,
    'ios-src': shoeModelIosUrl || undefined,
    poster: productImage || undefined,
    ar: true,
    'ar-modes': shoeModelIosUrl ? 'webxr scene-viewer quick-look' : 'webxr scene-viewer',
    'camera-controls': true,
    'touch-action': 'pan-y',
    'shadow-intensity': '1',
    exposure: '1',
    autoplay: true,
    'auto-rotate': true,
    'rotation-per-second': '20deg',
    class: 'h-[360px] w-full rounded-3xl bg-transparent md:h-[480px]',
    style: { backgroundColor: 'transparent' },
    children: React.createElement(
      'button',
      {
        slot: 'ar-button',
        className:
          'rounded-full px-4 py-2 text-sm font-semibold text-white shadow-lg transition-opacity hover:opacity-90',
        style: { backgroundColor: primaryColor },
      },
      'AR'
    ),
  } as any);

  const handleSelectFootPhoto = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setRecommendedSize(null);
    setRecommendedSizeLabel(null);
    setLatestMeasuredFootLength(null);
    setUsedChartRecommendation(false);
    setAnalyticsSessionId(null);
    setInitialMeasurementTracked(false);
    setChatMessages([]);
    setChatInput('');
    setAddToCartFeedback('');
    const reader = new FileReader();
    reader.onloadend = () => {
      const preview = String(reader.result || '');
      setFootPhotoPreview(preview);
      void runFootAnalysis(preview);
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const applyManualFoot = async () => {
    const typedLength = Number(String(manualLength).replace(',', '.'));
    const chartRows = sizeChart
      .map((entry) => ({ size: entry.size, lengthCm: getShoeLengthCmFromEntry(entry) }))
      .filter((entry) => entry.lengthCm > 0);
    let recommendation;
    if (typedLength >= 18 && typedLength <= 34) {
      recommendation = recommendShoeFromLength(typedLength, 0.8, chartRows, language);
      setLatestMeasuredFootLength(Number(typedLength.toFixed(1)));
    } else if (manualSize.trim()) {
      recommendation = {
        mode: 'single' as const,
        label: manualSize.trim(),
        alternate: null,
        text: language === 'es'
          ? `Usaremos el número que indicaste: ${manualSize.trim()}.`
          : language === 'en'
            ? `We will use the size you entered: ${manualSize.trim()}.`
            : `Vamos usar o número que você informou: ${manualSize.trim()}.`,
      };
    } else {
      return;
    }
    setNeedsManualFoot(false);
    setRecommendedSize(null);
    setRecommendedSizeLabel(recommendation.mode === 'single' ? recommendation.label : null);
    setFootAdvice(recommendation.text);
    setUsedChartRecommendation(recommendation.mode !== 'none');
    setChatMessages([]);
    setStep('processing');
    const measuredCm = typedLength >= 18 && typedLength <= 34 ? Number(typedLength.toFixed(1)) : null;
    const trackedLabel = recommendation.label || recommendation.text;
    const trackedSessionId = await syncMeasurementResult(
      trackedLabel,
      footPhotoPreview || 'footwear-widget-manual',
      true,
      measuredCm,
    );
    setInitialMeasurementTracked(Boolean(trackedSessionId));
    const shouldHoldForCapture = shouldGateFootwearResultForCapture({
      captureEmailEnabled: effectiveCaptureEmailEnabled,
      captureWhatsappEnabled: effectiveCaptureWhatsappEnabled,
      shopDomain: effectiveShopDomain,
      publicId,
      shopperAccountResolved: shopperAccountResolvedRef.current,
      shopperAccountSkipped,
      verifiedShopperPhoneMasked: verifiedShopperAccount?.phone_masked,
    });
    if (shouldHoldForCapture) {
      setResultReadyPendingAccount(true);
    } else {
      setResultReadyPendingAccount(false);
      setStep('measure-result');
    }
    await requestFootwearAssistant({
      resolvedSize: recommendation.mode === 'single' ? (recommendation.label || '') : '',
      recommendationText: recommendation.text,
      recommendationMode: recommendation.mode,
    });
  };

  const runFootAnalysis = async (photoPreview = footPhotoPreview) => {
    if (!photoPreview) return;

    setStep('processing');
    setIsAnalyzing(true);
    setAddToCartFeedback('');

    try {
      const image = await loadImage(photoPreview);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth || image.width;
      canvas.height = image.naturalHeight || image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const measured = measureFootLength(pixels as ImagePixels);
      if (!measured.ok) {
        setNeedsManualFoot(true);
        setManualFootReason(measured.reason);
        setFootAdvice(null);
        setRecommendedSize(null);
        setRecommendedSizeLabel(null);
        setStep('measure-capture');
        return;
      }
      const chartRows = sizeChart
        .map((entry) => ({ size: entry.size, lengthCm: getShoeLengthCmFromEntry(entry) }))
        .filter((entry) => entry.lengthCm > 0);
      const recommendation = recommendShoeFromLength(measured.lengthCm, measured.uncertaintyCm, chartRows, language);
      setNeedsManualFoot(false);
      setManualFootReason(null);
      setLatestMeasuredFootLength(Number(measured.lengthCm.toFixed(1)));
      setRecommendedSize(null);
      setRecommendedSizeLabel(recommendation.mode === 'single' ? recommendation.label : null);
      setFootAdvice(recommendation.text);
      setUsedChartRecommendation(recommendation.mode !== 'none');
      const trackedLabel = recommendation.label || recommendation.text;
      const trackedSessionId = await syncMeasurementResult(
        trackedLabel,
        photoPreview,
        true,
        Number(measured.lengthCm.toFixed(1)),
      );
      setInitialMeasurementTracked(Boolean(trackedSessionId));
      setChatMessages([]);
      const shouldHoldForCapture = shouldGateFootwearResultForCapture({
        captureEmailEnabled: effectiveCaptureEmailEnabled,
        captureWhatsappEnabled: effectiveCaptureWhatsappEnabled,
        shopDomain: effectiveShopDomain,
        publicId,
        shopperAccountResolved: shopperAccountResolvedRef.current,
        shopperAccountSkipped,
        verifiedShopperPhoneMasked: verifiedShopperAccount?.phone_masked,
      });
      if (shouldHoldForCapture) {
        setResultReadyPendingAccount(true);
      } else {
        setResultReadyPendingAccount(false);
        setStep('measure-result');
      }
      await requestFootwearAssistant({
        resolvedSize: recommendation.mode === 'single' ? (recommendation.label || '') : '',
        recommendationText: recommendation.text,
        recommendationMode: recommendation.mode,
        replaceFirstAssistant: false,
      });
    } catch (error) {
      console.error('Erro ao analisar a foto do pé:', error);
      setNeedsManualFoot(true);
      setManualFootReason('no_reference');
      setRecommendedSize(null);
      setRecommendedSizeLabel(null);
      setFootAdvice(null);
      setStep('measure-capture');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSendChatMessage = async () => {
    const trimmedMessage = chatInput.trim();
    if (!trimmedMessage || gptLoading) return;

    const userMessage: ShoeChatMessage = {
      role: 'user',
      content: trimmedMessage,
      timestamp: Date.now(),
    };

    setChatMessages((prev) => [...prev, userMessage]);
    setChatInput('');
    await requestFootwearAssistant({
      resolvedSize: getResolvedRecommendedSize() || '',
      customMessage: trimmedMessage,
    });
  };

  const handleAddToCart = () => {
    if (isAddingToCart) return;

    setIsAddingToCart(true);
    setAddToCartFeedback('');

    const requestId = `cart_${sessionId}_${Date.now()}`;
    const resolvedSizeLabel = getResolvedRecommendedSize();
    const variantSizeValue = getCartRecommendedSizeValue();
    const selectedOptions = buildSelectedOptionsForCart();
    const sizeOptionName = getSizeOptionName();
    const cartPayload = {
      type: 'omafit-add-to-cart-request',
      requestId,
      source: 'omafit-widget',
      product: {
        id: productId || 'unknown',
        name: productName || 'Calçado',
      },
      selection: {
        image_url: productImage || '',
        color_hex: '',
        recommended_size: variantSizeValue,
        recommended_size_label: resolvedSizeLabel,
        variant_option_name: sizeOptionName,
        selected_options: selectedOptions,
        selected_variant_id: selectedVariantId || null,
      },
      quantity: 1,
      shop_domain: shopDomain,
      metadata: {
        session_id: sessionId,
        language,
        recommended_size_label: resolvedSizeLabel,
        variant_option_name: sizeOptionName,
        selected_variant_id: selectedVariantId || null,
        variant_catalog_count: productCatalog.variants.length,
      },
    };

    console.log('🛒 Solicitando add to cart ao parent:', cartPayload);

    window.parent.postMessage(cartPayload, '*');

    setTimeout(() => {
      setIsAddingToCart((current) => {
        if (current) {
          const timeoutMessage =
            language === 'pt'
              ? 'Ainda processando o carrinho... tente novamente em instantes.'
              : language === 'es'
                ? 'Aún procesando el carrito... inténtalo de nuevo en instantes.'
                : 'Still processing cart... please try again shortly.';
          setAddToCartFeedback(timeoutMessage);
          return false;
        }
        return current;
      });
    }, 8000);
  };

  const resetFootMeasurementFlow = () => {
    setFootPhotoPreview('');
    setRecommendedSize(null);
    setRecommendedSizeLabel(null);
    setLatestMeasuredFootLength(null);
    setUsedChartRecommendation(false);
    setAnalyticsSessionId(null);
    setInitialMeasurementTracked(false);
    setChatMessages([]);
    setChatInput('');
    setGptLoading(false);
    setInteractionCount(0);
    setAddToCartFeedback('');
  };

  const goBack = () => {
    if (step === 'measure-capture') setStep('info');
    else if (step === 'processing') setStep('measure-capture');
    else if (step === 'measure-result') {
      resetFootMeasurementFlow();
      setStep('measure-capture');
    }
    else if (step === 'ar-info') setStep('measure-result');
    else if (step === 'ar-viewer') setStep('ar-info');
  };

  const showFloatingBackEmbed =
    embed && step !== 'info' && step !== 'processing';
  const sidebarStep: 'info' | 'measure-capture' | 'processing' | 'measure-result' =
    step === 'ar-info' || step === 'ar-viewer' ? 'measure-result' : step;
  /** Hero visual desligado no chat pós-medida — mesmo aspeto que layout default (fundo branco). */
  const heroChromeActive = isHeroLayout && step !== 'measure-result';

  const heroPresentationGateActive = tryonLayout !== 'pending' && heroChromeActive;

  useEffect(() => {
    if (!heroPresentationGateActive) {
      setHeroPresentationReady(false);
      return;
    }

    setHeroPresentationReady(false);

    let cancelled = false;
    const unlock = () => {
      if (cancelled) return;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) setHeroPresentationReady(true);
        });
      });
    };

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(unlock);
    } else {
      unlock();
    }

    const timeoutId = window.setTimeout(unlock, 1600);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [heroPresentationGateActive, fontFamily]);

  if (tryonLayout === 'pending') {
    const loadingLabel =
      language === 'es' ? 'Cargando…' : language === 'en' ? 'Loading…' : 'A carregar…';
    return (
      <div
        className="flex h-full min-h-0 w-full flex-1 flex-col bg-white"
        onContextMenu={(e) => e.preventDefault()}
      >
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=${fontFamily.replace(/ /g, '+')}:wght@300;400;500;600;700&display=swap');
          .omafit-shoe-pending-root, .omafit-shoe-pending-root * {
            font-family: '${fontFamily}', sans-serif !important;
          }
        `}</style>
        <div className="omafit-shoe-pending-root h-full min-h-0 w-full flex-1">
          <TryonLayoutPendingSplash primaryColor={primaryColor} label={loadingLabel} />
        </div>
      </div>
    );
  }

  return (
    <motion.div
      className={
        embed
          ? `omafit-shoe-widget-root relative flex h-full min-h-0 w-full flex-1 flex-col animate-fade-in transition-all duration-300 ease-in-out ${heroChromeActive ? 'omafit-shoe-hero bg-transparent' : 'bg-white'}`
          : 'omafit-shoe-widget-root fixed inset-0 z-50 bg-white flex flex-col animate-fade-in transition-all duration-300 ease-in-out'
      }
      onContextMenu={(e) => e.preventDefault()}
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.52, ease: [0.22, 1, 0.36, 1] }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=${fontFamily.replace(/ /g, '+')}:wght@300;400;500;600;700&display=swap');

        .omafit-shoe-widget-root,
        .omafit-shoe-widget-root * {
          font-family: '${fontFamily}', sans-serif !important;
        }
        ${
          heroChromeActive
            ? `
        .omafit-shoe-hero .text-gray-400,
        .omafit-shoe-hero .text-gray-500,
        .omafit-shoe-hero .text-gray-600,
        .omafit-shoe-hero .text-gray-700,
        .omafit-shoe-hero .text-gray-800,
        .omafit-shoe-hero .text-gray-900 { color: rgb(255 255 255 / 0.92) !important; }
        .omafit-shoe-hero .text-gray-300 { color: rgb(255 255 255 / 0.82) !important; }
        .omafit-shoe-hero .text-slate-500,
        .omafit-shoe-hero .text-slate-600,
        .omafit-shoe-hero .text-slate-700,
        .omafit-shoe-hero .text-slate-800,
        .omafit-shoe-hero .text-slate-900 { color: rgb(255 255 255 / 0.92) !important; }
        .omafit-shoe-hero .text-blue-700,
        .omafit-shoe-hero .text-blue-800,
        .omafit-shoe-hero .text-blue-900 { color: rgb(255 255 255 / 0.95) !important; }
        .omafit-shoe-hero .border-blue-400 { border-color: rgb(255 255 255 / 0.4) !important; }
        .omafit-shoe-hero .border-blue-700 { border-color: rgb(255 255 255 / 0.45) !important; }
        .omafit-shoe-hero .from-blue-50 { --tw-gradient-from: rgb(255 255 255 / 0.14) var(--tw-gradient-from-position) !important; }
        .omafit-shoe-hero .to-blue-100 { --tw-gradient-to: rgb(255 255 255 / 0.08) var(--tw-gradient-to-position) !important; }
        .omafit-shoe-hero .bg-blue-50 { background-color: rgb(255 255 255 / 0.12) !important; }
        .omafit-shoe-hero .bg-blue-100 { background-color: rgb(255 255 255 / 0.1) !important; }
        .omafit-shoe-hero .border-gray-200,
        .omafit-shoe-hero .border-gray-300 { border-color: rgb(255 255 255 / 0.35) !important; }
        .omafit-shoe-hero .bg-gray-50 { background-color: rgb(0 0 0 / 0.22) !important; }
        .omafit-shoe-hero .hover\\:bg-slate-50:hover { background-color: rgb(255 255 255 / 0.08) !important; }
        .omafit-shoe-hero .border-blue-200 { border-color: rgb(255 255 255 / 0.35) !important; }
        .omafit-shoe-hero h3 { color: #ffffff !important; }
        .omafit-shoe-hero h4 { color: rgb(255 255 255 / 0.96) !important; }
        .omafit-shoe-hero button.omafit-hero-start-now {
          background-color: #ffffff !important;
          color: ${primaryColor} !important;
          border: 2px solid rgba(255, 255, 255, 0.95) !important;
        }
        .omafit-shoe-hero button.omafit-hero-start-now:hover {
          background-color: rgb(255 255 255 / 0.92) !important;
          color: ${primaryColor} !important;
        }
        .omafit-shoe-hero button.omafit-hero-floating-back {
          color: ${primaryColor} !important;
        }
        .omafit-shoe-hero button.omafit-hero-floating-back:hover {
          color: ${primaryColor} !important;
          opacity: 0.88;
        }
        `
            : ''
        }
      `}</style>

      <div className={embed ? `flex h-full min-h-0 w-full min-w-0 flex-1 flex-col md:flex-row ${isHeroLayout ? 'relative' : ''}` : 'contents'}>
        {heroChromeActive && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-3 pt-3 md:hidden">
              <div className="pointer-events-auto [filter:drop-shadow(0_1px_3px_rgba(0,0,0,0.55))]">
                {storeLogo && storeLogo.trim() !== '' ? (
                  <img
                    src={storeLogo}
                    alt={storeName}
                    className="max-h-10 w-auto max-w-[min(220px,72vw)] object-contain object-center"
                  />
                ) : storeName ? (
                  <div className="text-center text-sm font-semibold tracking-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.55)]">
                    {storeName}
                  </div>
                ) : null}
              </div>
            </div>
            <div
              className={`pointer-events-none absolute z-30 hidden md:block ${showFloatingBackEmbed ? 'left-14 top-3' : 'left-4 top-3'}`}
            >
              <div className="pointer-events-auto">
                {storeLogo && storeLogo.trim() !== '' ? (
                  <img
                    src={storeLogo}
                    alt={storeName}
                    className="h-11 w-auto max-w-[min(280px,40vw)] object-contain object-left"
                  />
                ) : storeName ? (
                  <span className="text-sm font-semibold tracking-tight text-white drop-shadow-md">{storeName}</span>
                ) : null}
              </div>
            </div>
          </>
        )}
        {isSidebarLayout && (
          <TryOnLayoutShellSidebar
            primaryColor={primaryColor}
            storeName={storeName}
            logoUrl={storeLogo || ''}
            language={language}
            step={sidebarStep}
            steps={SHOE_SIDEBAR_STEPS}
          />
        )}
        <div
          className={
            embed
              ? `relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${isHeroLayout ? 'z-10' : ''}`
              : 'contents'
          }
        >
          {!embed && (
            <div className="flex items-center justify-between p-4 border-b" style={{ borderColor: primaryColor }}>
              {step !== 'info' && step !== 'processing' ? (
                <button
                  type="button"
                  onClick={goBack}
                  className="text-gray-500 hover:text-gray-700 transition-colors"
                >
                  <ArrowLeft className="w-6 h-6" />
                </button>
              ) : (
                <div className="w-6" />
              )}

              <div className="flex-1 flex justify-center">
                {storeLogo ? (
                  <img src={storeLogo} alt={storeName} className="h-12 w-auto object-contain" />
                ) : showHeaderLogoFallback ? (
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-white"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Footprints className="h-5 w-5" />
                  </div>
                ) : (
                  <div className="h-12 w-12" aria-hidden="true" />
                )}
              </div>

              <div className="w-6" />
            </div>
          )}

          {showFloatingBackEmbed && (
            <button
              type="button"
              onClick={goBack}
              className={`absolute left-2 top-2 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-600 shadow-md transition-colors hover:bg-white hover:text-gray-800 md:flex${isHeroLayout ? ' omafit-hero-floating-back' : ''}`}
              aria-label={t.back}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}

          {embed && isHeroLayout && step === 'info' ? (
            <div
              className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overflow-y-auto p-2 sm:px-3 md:pt-14"
              style={{ fontFamily: fontFamily || 'inherit' }}
            >
              <>
                <div className="flex min-h-0 flex-1 flex-col md:hidden">
                  <motion.div
                    className="flex flex-1 flex-col items-center justify-end space-y-3 pb-5 pt-2 text-center"
                    variants={textStaggerParent}
                    initial="show"
                    animate="show"
                  >
                    <motion.div variants={textStaggerChild} className="w-full max-w-sm text-center">
                      <h3 className="mb-1.5 text-xl font-semibold" style={{ color: primaryColor }}>
                        {replaceStoreName(t.welcomeTitle, storeName)}
                      </h3>
                      <p className="text-base leading-snug text-gray-700">{t.infoBody}</p>
                    </motion.div>

                    <motion.div
                      variants={textStaggerChild}
                      className="w-full max-w-sm rounded-lg border border-blue-200 bg-blue-50 p-3"
                    >
                      <div className="text-center">
                        <h4 className="mb-1.5 text-sm font-medium text-blue-800">{t.infoTitle}</h4>
                        <p className="text-sm leading-snug text-blue-700">{t.howWorksDesc}</p>
                      </div>
                    </motion.div>

                    <motion.div variants={textStaggerChild} className="w-full max-w-sm">
                      <button
                        type="button"
                        onClick={() => setStep('measure-capture')}
                        className="omafit-hero-start-now flex w-full items-center justify-center gap-2 rounded-lg py-3 text-base font-medium shadow-sm transition-all duration-300 md:py-4 md:text-xl"
                      >
                        {replaceStoreName(t.sizeButton, storeName)}
                        <ArrowRight className="h-5 w-5 md:h-6 md:w-6" />
                      </button>
                    </motion.div>
                  </motion.div>
                </div>

                <motion.div
                  className="hidden min-h-0 w-full max-w-lg flex-1 flex-col items-start justify-center gap-3 overflow-x-hidden overflow-y-auto px-3 py-2 text-left sm:gap-4 md:flex md:pl-5 md:pr-4"
                  variants={textStaggerParent}
                  initial="show"
                  animate="show"
                >
                  <motion.div
                    variants={textStaggerChild}
                    className="flex w-full min-w-0 max-w-md flex-col items-start gap-3 sm:gap-4"
                  >
                    <div className="text-left">
                      <h3 className="mb-1 text-xl font-semibold sm:text-2xl" style={{ color: primaryColor }}>
                        {replaceStoreName(t.welcomeTitle, storeName)}
                      </h3>
                      <p className="text-sm text-gray-700 sm:text-base">{t.infoBody}</p>
                    </div>
                    <div className="w-full rounded-lg border border-blue-200 bg-blue-50 p-3 sm:p-4">
                      <h4 className="mb-1 text-sm font-medium text-blue-800 sm:text-base">{t.infoTitle}</h4>
                      <p className="text-left text-xs text-blue-700 sm:text-sm">{t.howWorksDesc}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep('measure-capture')}
                      className="omafit-hero-start-now flex w-full items-center justify-center gap-2 rounded-lg py-3 text-base font-medium shadow-sm transition-all duration-300 sm:py-3.5 sm:text-lg"
                    >
                      {replaceStoreName(t.sizeButton, storeName)}
                      <ArrowRight className="h-5 w-5" />
                    </button>
                  </motion.div>
                </motion.div>
              </>
            </div>
          ) : (
            <div
              className={
                embed
                  ? `flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row${heroChromeActive ? ' relative z-10 md:pt-14' : isHeroLayout ? ' relative z-10' : ''}`
                  : 'omafit-shoe-widget-root flex-1 flex flex-col md:flex-row overflow-hidden'
              }
              style={{ fontFamily: fontFamily || 'inherit' }}
            >
              {step === 'info' && (
                <>
                  {!isHeroLayout && (
                    <div className="hidden md:flex md:w-1/2 items-center justify-center bg-gray-50 p-4 md:p-8">
                      <div className="flex w-full items-center justify-center">
                        <div className="w-full max-w-md overflow-hidden rounded-2xl bg-gray-100">
                          {productImage ? (
                            <img src={productImage} alt={productName} className="h-auto w-full object-contain" />
                          ) : (
                            <div className="flex min-h-[420px] items-center justify-center text-gray-400">
                              <Box className="h-12 w-12" />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className={`flex-1 overflow-y-auto p-2 md:p-4${isHeroLayout ? ' flex min-h-0 flex-col' : ''}`}>
                    <div
                      className={
                        isHeroLayout
                          ? 'flex flex-1 animate-fade-in flex-col items-center justify-end space-y-3 pb-4 text-center md:flex md:h-full md:items-stretch md:justify-center md:space-y-4 md:pb-0 md:text-left'
                          : 'animate-fade-in space-y-4 md:flex md:h-full md:flex-col md:justify-center'
                      }
                    >
                      {!isHeroLayout && (
                        <div className="rounded-xl bg-gray-50 p-3 md:hidden">
                          <div className="w-full overflow-hidden rounded-2xl bg-gray-100">
                            {productImage ? (
                              <img src={productImage} alt={productName} className="h-auto w-full object-contain" />
                            ) : (
                              <div className="flex min-h-[280px] items-center justify-center text-gray-400">
                                <Box className="h-10 w-10" />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <motion.div
                        className={isHeroLayout ? 'w-full max-w-sm md:max-w-xl' : 'text-center'}
                        initial={isHeroLayout ? 'show' : 'hidden'}
                        animate="show"
                        variants={textStaggerParent}
                      >
                        <motion.h3
                          variants={textStaggerChild}
                          className={`mb-2 font-semibold ${isHeroLayout ? 'text-xl md:text-3xl' : 'text-2xl md:text-3xl'}`}
                          style={{ color: primaryColor }}
                        >
                          {replaceStoreName(t.welcomeTitle, storeName)}
                        </motion.h3>
                        <motion.p
                          variants={textStaggerChild}
                          className={`text-gray-700 ${isHeroLayout ? 'text-base leading-snug md:text-xl' : 'text-lg md:text-xl'}`}
                        >
                          {t.infoBody}
                        </motion.p>
                      </motion.div>

                      <button
                        type="button"
                        onClick={() => setStep('measure-capture')}
                        className={`flex items-center justify-center gap-2 rounded-lg font-medium transition-all duration-300 ease-in-out ${
                          isHeroLayout
                            ? 'w-full max-w-sm py-3 text-base shadow-sm md:max-w-none md:py-4 md:text-xl'
                            : 'w-full py-3.5 text-lg md:py-4 md:text-xl'
                        }`}
                        style={
                          isHeroLayout
                            ? {
                                backgroundColor: '#ffffff',
                                color: primaryColor,
                                border: '2px solid rgba(255,255,255,0.95)',
                              }
                            : { backgroundColor: primaryColor, color: buttonTextColor }
                        }
                      >
                        {replaceStoreName(t.sizeButton, storeName)}
                      </button>
                    </div>
                  </div>
                </>
              )}

      {step === 'measure-capture' && (
        <div className="flex-1 p-2 md:p-4 overflow-y-auto">
          <div className="mx-auto max-w-5xl animate-fade-in">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div
                className={`order-1 md:order-1 rounded-[28px] border p-6 ${isHeroLayout ? 'border-white/35 bg-black/25 backdrop-blur-sm' : ''}`}
                style={!isHeroLayout ? { borderColor: borderTint } : undefined}
              >
                <motion.div
                  className="text-center mb-3"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                >
                  <p className="text-gray-700 text-base">
                    {t.betterResults}
                  </p>
                </motion.div>

                <motion.div
                  className={`rounded-lg border-2 p-4 mb-3 shadow-md ${
                    isHeroLayout
                      ? 'border-white/40 bg-white/10 backdrop-blur-sm'
                      : 'border-blue-400 bg-gradient-to-r from-blue-50 to-blue-100'
                  }`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.34, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div>
                    <h4 className="font-bold text-blue-900 mb-2 text-base flex items-center gap-2">
                      {t.photoInstructions}
                      <span className="text-xs bg-blue-800 text-white px-2 py-0.5 rounded-full font-semibold">
                        {t.importantBadge}
                      </span>
                    </h4>
                    <ul className="text-base text-blue-900 space-y-1.5 mb-3">
                      <li>• <strong>{t.measureTip1}</strong> - {t.measureTip1Desc}</li>
                      <li>• <strong>{t.measureTip2}</strong> - {t.measureTip2Desc}</li>
                      <li>• <strong>{t.measureTip3}</strong> - {t.measureTip3Desc}</li>
                      <li>• <strong>{t.measureTip4}</strong> - {t.measureTip4Desc}</li>
                    </ul>
                    <div className="bg-blue-100 border-l-4 border-blue-700 p-2 rounded mt-2">
                      <p className="text-sm text-blue-900 font-semibold">
                        {t.photoInstructionWarning}
                      </p>
                    </div>
                  </div>
                </motion.div>

                {isAnalyzing && (
                  <div
                    className={`mt-6 rounded-2xl border p-4 text-sm font-medium ${
                      isHeroLayout ? 'border-white/25 bg-black/35 text-white' : 'text-slate-700'
                    }`}
                    style={!isHeroLayout ? { backgroundColor: surfaceTint } : undefined}
                  >
                    {t.analyzing}
                  </div>
                )}
              </div>

              <div
                className={`order-2 md:order-2 rounded-[28px] border p-6 ${isHeroLayout ? 'border-white/35 bg-black/25 backdrop-blur-sm' : ''}`}
                style={!isHeroLayout ? { borderColor: borderTint } : undefined}
              >
                <motion.h3
                  className="text-2xl font-semibold text-slate-900"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                >
                  {t.footPhotoLabel}
                </motion.h3>

                <div className="mt-6">
                  {footPhotoPreview ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`w-full overflow-hidden rounded-[28px] border transition-colors ${
                        isHeroLayout ? 'border-white/35 hover:bg-white/10' : 'hover:bg-slate-50'
                      }`}
                      style={!isHeroLayout ? { borderColor: borderTint } : undefined}
                    >
                      <img src={footPhotoPreview} alt={t.footPhotoLabel} className="h-[360px] w-full object-cover" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`flex min-h-[320px] w-full flex-col items-center justify-center rounded-lg border-2 border-dashed text-center cursor-pointer transition-all duration-300 ease-in-out ${
                        isHeroLayout
                          ? 'border-white/45 hover:bg-white/10 text-white'
                          : 'border-gray-300 hover:bg-slate-50 text-gray-700'
                      }`}
                    >
                      <Camera className={`mb-3 h-10 w-10 ${isHeroLayout ? 'text-white/85' : 'text-gray-400'}`} />
                      <span className={`mb-2 text-lg ${isHeroLayout ? 'text-white' : 'text-gray-700'}`}>{t.captureButton}</span>
                      <span className={`text-base ${isHeroLayout ? 'text-white/85' : 'text-gray-500'}`}>{t.imageFormats}</span>
                    </button>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleSelectFootPhoto}
                    className="hidden"
                  />
                  <p className={`mt-3 text-center text-xs sm:text-sm ${isHeroLayout ? 'text-white/80' : 'text-gray-500'}`}>{t.referenceHint}</p>
                  <p className="mt-3 text-center text-xs text-gray-500 sm:text-sm">{t.privacyNote}</p>
                  {needsManualFoot && (
                    <form
                      className="mt-4 space-y-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void applyManualFoot();
                      }}
                    >
                      <p className={`text-sm ${isHeroLayout ? 'text-white' : 'text-gray-700'}`}>{manualFootReason === 'high_perspective' ? t.manualPromptHighPerspective : manualFootReason === 'no_foot' ? t.manualPromptNoFoot : t.manualPrompt}</p>
                      <label className="block text-sm">
                        <span className={isHeroLayout ? 'text-white' : 'text-gray-700'}>{t.usualSizeLabel}</span>
                        <input value={manualSize} onChange={(event) => setManualSize(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900" />
                      </label>
                      <label className="block text-sm">
                        <span className={isHeroLayout ? 'text-white' : 'text-gray-700'}>{t.footLengthLabel}</span>
                        <input value={manualLength} onChange={(event) => setManualLength(event.target.value)} inputMode="decimal" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900" />
                      </label>
                      <button type="submit" className="rounded-full px-4 py-2 text-sm font-semibold text-white" style={{ backgroundColor: primaryColor }}>
                        {t.manualContinue}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {step === 'processing' && (
        <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
          <motion.div
            className="w-full max-w-md text-center"
            initial="hidden"
            animate="show"
            variants={textStaggerParent}
          >
            {resultReadyPendingAccount ? (
              <motion.h3
                variants={textStaggerChild}
                className="text-xl md:text-2xl font-semibold mb-2"
                style={{ color: primaryColor }}
              >
                {language === 'en'
                  ? 'Your size recommendation is ready!'
                  : language === 'es'
                    ? '¡Tu recomendación de talla está lista!'
                    : 'Sua recomendação de numeração está pronta!'}
              </motion.h3>
            ) : (
              <>
                <motion.h3
                  variants={textStaggerChild}
                  className="text-2xl md:text-3xl font-semibold mb-4"
                  style={{ color: primaryColor }}
                >
                  {t.processingTitle}
                </motion.h3>
                <div className="flex items-center justify-center gap-2">
                  <span
                    className="inline-block w-3 h-3 md:w-4 md:h-4 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '0ms', animationDuration: '1.4s' }}
                  />
                  <span
                    className="inline-block w-3 h-3 md:w-4 md:h-4 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '200ms', animationDuration: '1.4s' }}
                  />
                  <span
                    className="inline-block w-3 h-3 md:w-4 md:h-4 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '400ms', animationDuration: '1.4s' }}
                  />
                </div>
              </>
            )}
            {!(shopperAccountSkipped && !effectiveCaptureWhatsappEnabled) &&
            !shopperCaptureDisabled &&
            effectiveShopDomain &&
            publicId ? (
              <div>
                <ShopperAccountPrompt
                  language={language}
                  primaryColor={primaryColor}
                  shopDomain={effectiveShopDomain}
                  publicId={publicId}
                  deviceId={sessionId}
                  platform="shopify"
                  tryonSessionId={analyticsSessionId || null}
                  captureEmailEnabled={effectiveCaptureEmailEnabled}
                  captureWhatsappEnabled={effectiveCaptureWhatsappEnabled}
                  verifiedShopper={shopperMeetsCaptureRequirements ? verifiedShopperAccount : null}
                  onVerified={(shopper, token) => {
                    shopperAccountResolvedRef.current = true;
                    setShopperAccountToken(token);
                    setVerifiedShopperAccount(shopper);
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('measure-result');
                    }
                  }}
                  onEmailSaved={() => {
                    shopperAccountResolvedRef.current = true;
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('measure-result');
                    }
                  }}
                  onSkip={() => {
                    if (effectiveCaptureWhatsappEnabled) return;
                    shopperAccountResolvedRef.current = true;
                    setShopperAccountSkipped(true);
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('measure-result');
                    }
                  }}
                />
              </div>
            ) : null}
          </motion.div>
        </div>
      )}

      {step === 'measure-result' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex justify-start">
            <div className="max-w-[65%] md:max-w-[30%]">
              {footPhotoPreview ? (
                <img
                  src={footPhotoPreview}
                  alt={t.footPhotoLabel}
                  className="w-full rounded-2xl shadow-md"
                />
              ) : (
                <div className="flex h-[240px] w-full items-center justify-center rounded-2xl bg-slate-100 text-slate-400 shadow-md">
                  <Footprints className="h-10 w-10" />
                </div>
              )}
            </div>
          </div>

          {footAdvice && (
            <div className="rounded-2xl bg-gray-100 p-4 text-sm text-gray-900 md:text-base">
              {footAdvice}
            </div>
          )}

          {chatMessages.map((message, index) => (
            <div
              key={`${message.timestamp}-${index}`}
              className={`flex gap-2 ${message.role === 'assistant' ? 'justify-start' : 'justify-end'}`}
            >
              {message.role === 'assistant' && storeLogo && (
                <div className="flex-shrink-0 w-8 h-8 rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center p-1">
                  <img src={storeLogo} alt={storeName} className="w-full h-full object-contain" />
                </div>
              )}
              <div
                className={`max-w-[80%] rounded-2xl p-4 ${
                  message.role === 'assistant'
                    ? 'bg-gray-100 text-gray-900'
                    : 'text-white'
                }`}
                style={message.role === 'user' ? { backgroundColor: primaryColor } : {}}
              >
                <p className="text-sm md:text-base whitespace-pre-line">{message.content}</p>
              </div>
            </div>
          ))}

          {gptLoading && (
            <div className="flex gap-2 justify-start">
              {storeLogo && (
                <div className="flex-shrink-0 w-8 h-8 rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center p-1">
                  <img src={storeLogo} alt={storeName} className="w-full h-full object-contain" />
                </div>
              )}
              <div className="max-w-[80%] rounded-2xl p-4 bg-gray-100">
                <div className="flex items-center gap-1">
                  <span
                    className="inline-block w-2 h-2 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '0ms', animationDuration: '1.4s' }}
                  />
                  <span
                    className="inline-block w-2 h-2 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '200ms', animationDuration: '1.4s' }}
                  />
                  <span
                    className="inline-block w-2 h-2 rounded-full animate-bounce"
                    style={{ backgroundColor: primaryColor, animationDelay: '400ms', animationDuration: '1.4s' }}
                  />
                </div>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />

          <div className="p-4 border-t bg-gray-50">
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={isAddingToCart}
              className="w-full mb-3 px-4 py-3 rounded-xl font-semibold transition-all disabled:opacity-60 disabled:cursor-not-allowed"
              style={{
                backgroundColor: primaryColor,
                color: buttonTextColor,
              }}
            >
              {isAddingToCart
                ? (language === 'pt' ? 'Adicionando ao carrinho...' : language === 'es' ? 'Agregando al carrito...' : 'Adding to cart...')
                : (language === 'pt' ? 'Adicionar ao carrinho' : language === 'es' ? 'Agregar al carrito' : 'Add to cart')}
            </button>

            {addToCartFeedback && (
              <p className="text-xs text-center text-gray-600 mb-3">{addToCartFeedback}</p>
            )}

            {chatMessages.length === 1 && chatMessages[0].role === 'assistant' && (
              <p className="text-sm text-gray-600 text-center mb-3">{t.chatPrompt}</p>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={t.chatPlaceholder}
                disabled={gptLoading}
                className="flex-1 px-4 py-3 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 transition-all"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleSendChatMessage();
                  }
                }}
              />
              <button
                type="button"
                disabled={gptLoading}
                className="px-5 py-3 rounded-xl text-white font-medium transition-all hover:shadow-md"
                style={{ backgroundColor: primaryColor }}
                onClick={handleSendChatMessage}
              >
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'ar-info' && (
        <div className="flex-1 p-2 md:p-4 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-6">
          <div className="rounded-[28px] border p-6" style={{ borderColor: borderTint }}>
            <div className="flex items-start gap-4">
              <div className="rounded-2xl p-3" style={{ backgroundColor: surfaceTint }}>
                <Camera className="h-6 w-6" style={{ color: primaryColor }} />
              </div>
              <motion.div initial="hidden" animate="show" variants={textStaggerParent}>
                <motion.h3 variants={textStaggerChild} className="text-2xl font-semibold text-slate-900">
                  {t.arIntroTitle}
                </motion.h3>
                <motion.p variants={textStaggerChild} className="mt-3 text-sm leading-6 text-slate-600">
                  {t.arIntroBody}
                </motion.p>
              </motion.div>
            </div>

            <div className="mt-6 rounded-2xl p-5" style={{ backgroundColor: surfaceTint }}>
              <ul className="space-y-2 text-sm leading-6 text-slate-700">
                <li>• {t.arTip1}</li>
                <li>• {t.arTip2}</li>
                <li>• {t.arTip3}</li>
              </ul>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setStep('ar-viewer')}
                className="flex-1 rounded-2xl px-5 py-4 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90"
                style={{ backgroundColor: primaryColor, color: buttonTextColor }}
              >
                {t.openCamera}
              </button>
            </div>
          </div>
        </div>
        </div>
      )}

      {step === 'ar-viewer' && (
        <div className="flex-1 p-2 md:p-4 overflow-y-auto">
          <div className="space-y-5">
          <motion.div
            initial="hidden"
            animate="show"
            variants={textStaggerParent}
          >
            <motion.p
              variants={textStaggerChild}
              className="mb-2 text-sm font-semibold uppercase tracking-[0.18em]"
              style={{ color: primaryColor }}
            >
              {t.shoeArLabel}
            </motion.p>
            <motion.h1
              variants={textStaggerChild}
              className="text-3xl font-semibold tracking-tight text-slate-900 md:text-4xl"
            >
              {productName}
            </motion.h1>
            <motion.p variants={textStaggerChild} className="mt-3 max-w-2xl text-sm leading-6 text-slate-600 md:text-base">
              {t.viewerNote}
            </motion.p>
          </motion.div>

          <div className="overflow-hidden rounded-[28px] border" style={{ borderColor: borderTint, backgroundColor: surfaceTint }}>
            {modelViewer}
          </div>
        </div>
        </div>
      )}
          </div>
          )}
        </div>
        {heroChromeActive && (
          <TryOnLayoutShellHero
            primaryColor={primaryColor}
            backgroundImage={tryonLayoutBackgroundImage || productImage || ''}
            blurBackground={step !== 'info'}
            presentationLocked={!heroPresentationReady}
          />
        )}
      </div>
    </motion.div>
  );
}
