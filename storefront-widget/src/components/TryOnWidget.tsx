import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, ArrowLeft, Plus, Loader2 } from 'lucide-react';
import { SizeCalculator, SizeCalculatorData } from './SizeCalculator';
import { calculateIdealSize } from '../utils/sizeCalculation';
import { resolveBodyLengthReference } from '../utils/bodyLengthReference';
import { estimateBody } from '../measurement/engine';
import { recommendSize, type SizeRecommendation } from '../measurement/recommend';
import { supabase } from '../lib/supabase';
import {
  resolveCollectionHandleWithSavedSizeChart,
  sortHandlesBySpecificityDesc,
} from '../utils/pickPreferredCollectionHandle';
import {
  mapSizeChartSizesToEntries,
  resolveSizeChartRecord,
} from '../utils/resolveSizeChart';
import { widgetTranslations, detectWidgetLanguage, type WidgetTranslationKey } from '../locales/widget-translations';
import { isFatalMediaPipeError, useMediaPipePose } from '../hooks/useMediaPipePose';
import { useShopperProfileController } from '../hooks/useShopperProfileController';
import { resolveShopifyProductIdFromPage } from '../utils/shopifyProductId';
import { parseTryonLayoutFromLocation, type TryonLayoutMode } from '../utils/parseTryonLayoutFromUrl';
import { isTryonWidgetEmbedded } from '../utils/isTryonWidgetEmbedded';
import { TryonLayoutPendingSplash } from './tryon/TryonLayoutPendingSplash';
import { TryOnInfoStartActions } from './tryon/TryOnInfoStartActions';
import { TryOnLayoutShellSidebar } from './tryon/TryOnLayoutShellSidebar';
import { TryOnLayoutShellHero } from './tryon/TryOnLayoutShellHero';
import { TRYON_CLOTHING_SIDEBAR_STEPS } from './tryon/tryonSidebarStepMeta';
import { contrastTextOnHex } from '../utils/contrastText';
import {
  ensureMannequinPreconnect,
  resolveInitialMannequinGender,
  preloadMannequinsForGender,
} from '../utils/mannequinAssets';
import {
  fetchOmafitCatalogSearch,
  fetchOmafitProductByHandle,
  postOmafitSuggestionEvent,
  type OmafitCatalogCandidate,
} from '../utils/omafitCatalogClient';
import { diversifyStylistCards } from '../utils/diversifyStylistCards';
import { resolvePriorTryOnBaseUrl, wantsStylistProductSuggestions } from '../utils/stylistIntent';
import {
  classifyLayerSlot,
  runLayeredTryOn,
  shouldUseLayeredTryOn,
  type LayerGarmentInput,
} from '../utils/layeredTryOn';
import { getOmafitCatalogRuntimeConfig } from '../utils/omafitEnv';
import { pickSuggestedHandleFromUserText, userWantsTryOnGeneration } from '../utils/chatTryOnIntent';
import { productLooksLikeNonGarmentForTryOn } from '../utils/nonGarmentProduct';
import { resolvePairingCaptionForChat } from '../utils/secondaryTryOnCaption';
import {
  isGenericProductName,
  resolveDisplayProductName,
  resolveSelectedColorLabel,
} from '../utils/productDisplayContext';
import {
  mergeShopifyCollectionHandles,
  parseCollectionHandlesFromMessage,
} from '../utils/mergeShopifyCollectionHandles';
import { buildWidgetFontStyleBlock } from '../utils/widgetFont';
import { buildStylistBrief, formatCatalogPrice } from '../utils/stylistContext';
import type { StylistStyleIntent } from '../utils/stylistFeedbackParser';
import { resolveAnchorProductPrice } from '../utils/resolveAnchorProductPrice';
import { evaluateStylistClarification } from '../utils/stylistClarification';
import {
  fallbackStoreProfile,
  type StoreProfile,
} from '../utils/storeProfile';
import {
  inferChartGenderScopeFromRows,
  resolveForcedCalculatorGender,
} from '../utils/chartGenderScope';
import { readHttpJsonResponse } from '../utils/readHttpJsonResponse';
import {
  getSupabaseAnonKey,
  getSupabaseFunctionHeaders,
  getSupabaseFunctionUrl,
  getSupabaseProjectUrl,
} from '../utils/supabaseFunctions';
import { setShopperDeviceIdFromParent } from '../utils/shopperProfile';
import { ShopperProfilePrompt } from './ShopperProfilePrompt';
import { ShopperAccountPrompt } from './ShopperAccountPrompt';
import { TRYON_INITIAL_POLL_DELAY_MS, getTryonPollingDelayMs } from '../utils/tryonPollingBackoff';
import {
  checkShopperAccountSession,
  fetchShopperCaptureConfig,
  clearOpaqueShopperToken,
  isOpaqueShopperToken,
  prependShopperFirstNameGreeting,
  readOpaqueShopperToken,
  sanitizeShopperFirstName,
  writeOpaqueShopperToken,
  type ShopperSessionSummary,
} from '../utils/shopperAccount';
import { ShopperWhatsAppOptInPrompt } from './ShopperWhatsAppOptInPrompt';
import {
  inferProductHandleFromReferrer,
  galleryUrlsEqual,
  mergeProductImageGallery,
  parseProductImagesMessage,
  safeDecodeGarmentImage,
} from '../utils/productImageGallery';
import { hasGrowthPlusPlan } from '../utils/shopifyPlanAccess';
import { isWhatsappMarketingEnabledForShop } from '../utils/whatsappPilotAccess';


import {
  GPT_INTERACTION_LIMIT,
  TRYON_MAX_POLL_MS,
  tryonFadeUp,
  tryonTextStaggerChild,
  tryonTextStaggerParent,
} from './tryon/tryonWidgetConstants';
import { logVerboseTryOn } from './tryon/tryonWidgetDebug';
import { readTryonLayoutFromSession, writeTryonLayoutToSession } from './tryon/tryonLayoutSession';
import {
  WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS,
  normalizeHexColor,
  readWidgetConfigFromSession,
  resolveInitialTryOnWidgetConfig,
  writeWidgetConfigToSession,
} from '../utils/widgetConfigBootstrap';
import type {
  OptimizedModelImage,
  PreparedPoseAnalysis,
  ProductCatalog,
  SizeChartEntry,
  TryOnCartLineSnapshot,
  TryOnWidgetProps,
  TryonLayoutState,
} from './tryon/tryonWidgetTypes';
import { prependIdealSizeLeadIfMissing } from '../services/tryonAssistantCopy';
import {
  fetchUrlAsTryOnModelFile,
  getOptimizedRemoteTryOnImageUrl,
  loadImageElement,
  logTryOnTimings,
  computeBlobSha256,
  optimizeTryOnImage,
  uploadTryOnModelImage,
} from '../services/tryonImagePrep';
import {
  cloneProductCatalogSnapshot,
  computeTorsoCmForValidate,
  inferCollectionTypeFromOmafitProduct,
  detectOptionKind,
  logProductCatalogDebug,
  normalizeOptionValue,
  normalizeProductCatalog,
  normalizeSelectedVariantOptions,
  normalizeSizeToken,
  normalizeWidgetLanguage,
  resolveWidgetCartVariantId,
  safeDecodeUriComponent,
} from '../services/tryonProductContext';
import { decideCartSize, cartSizeChoiceCopy, cartSizeChoiceHint, type SizeChoice } from '../utils/cartSizeChoice';
export function TryOnWidget({
  garmentImage,
  productId = 'unknown',
  productHandle = '',
  productName = 'Produto',
  storeName = '',
  storeLogo,
  primaryColor = '#810707',
  fontFamily = '',
  captureEmailEnabled: captureEmailEnabledProp,
  captureWhatsappEnabled: captureWhatsappEnabledProp,
  publicId,
  productImages = [],
  shopDomain = '',
  collectionId = '',
  collectionHandle = '',
  collectionHandles = [],
  gender = 'unisex',
  defaultGender = 'unisex',
  collectionType,
  collectionElasticity,
  recommendedProductName,
  recommendedProductUrl,
  language,
  productCatalog: initialProductCatalog = { sizes: [], colors: [], variants: [] },
  selectedVariantId: initialSelectedVariantId = '',
  selectedVariantOptions: initialSelectedVariantOptions = {},
  tryonEnabled: tryonEnabledProp,
  tryonLayoutOverride,
  tryonLayoutBackgroundImage,
  onTryonLayoutChange,
  stylistModeEnabled = false,
  shopperDeviceId: shopperDeviceIdProp = '',
  initialConfigHydrated,
  initialLanguageResolved,
}: TryOnWidgetProps) {
  const [stylistPlanFromDb, setStylistPlanFromDb] = useState<boolean | null>(null);
  const stylistEnabled = stylistModeEnabled === true || stylistPlanFromDb === true;
  const stylistPlanResolved =
    stylistModeEnabled === true ||
    stylistPlanFromDb !== null ||
    !String((shopDomain || '').trim());

  console.log('🎯 ===== TRYON WIDGET INICIALIZADO =====');
  console.log('Props recebidas:');
  console.log('   - publicId:', publicId);
  console.log('   - shopDomain:', shopDomain);
  console.log('   - stylistModeEnabled (prop):', stylistModeEnabled);
  console.log('   - stylistEnabled (efetivo):', stylistEnabled);
  console.log('   - productId:', productId);
  console.log('   - productHandle:', productHandle || 'não fornecido');
  console.log('   - productName:', productName);
  console.log('   - storeName:', storeName);
  console.log('   - storeLogo:', storeLogo ? 'Sim' : 'Não');
  console.log('   - primaryColor:', primaryColor);
  console.log('   - productImages:', productImages?.length || 0);
  console.log('   - 👕 collectionType:', collectionType || 'não especificado');
  console.log('   - 🧵 collectionElasticity:', collectionElasticity || 'não especificado');
  console.log('   - 📦 collectionId (UUID):', collectionId || 'não fornecido');
  console.log('   - 📦 collectionHandle (Shopify):', collectionHandle || 'não fornecido (tabela global)');
  console.log(
    '   - 📦 collectionHandles (lista Shopify):',
    collectionHandles?.length ? collectionHandles.join(', ') : 'não fornecido'
  );
  console.log('   - 👤 gender (deprecated):', gender);
  console.log('   - 👤 defaultGender (sugestão inicial):', defaultGender);
  console.log('   - 🎁 recommendedProductName:', recommendedProductName || 'não fornecido');
  console.log('   - 🎁 recommendedProductUrl:', recommendedProductUrl || 'não fornecido');

  const initialWidgetConfigRef = useRef<ReturnType<typeof resolveInitialTryOnWidgetConfig> | null>(null);
  if (initialWidgetConfigRef.current === null) {
    initialWidgetConfigRef.current = resolveInitialTryOnWidgetConfig({
      shopDomain,
      language,
      primaryColor,
      initialConfigHydrated,
      initialLanguageResolved,
    });
  }
  const initialWidgetConfig = initialWidgetConfigRef.current;

  // Detectar idioma e gate de cold load para evitar flash de idioma/cor
  const [currentLanguage, setCurrentLanguage] = useState<'pt' | 'es' | 'en'>(initialWidgetConfig.language);
  const [languageResolved, setLanguageResolved] = useState<boolean>(initialWidgetConfig.languageResolved);
  const [widgetConfigPending, setWidgetConfigPending] = useState<boolean>(initialWidgetConfig.widgetConfigPending);
  const t = (key: WidgetTranslationKey): string => {
    const translation =
      widgetTranslations[currentLanguage][key] ?? widgetTranslations['en'][key] ?? key;
    // Substituir {storeName} pelo nome real da loja (?? preserva tradução vazia legítima)
    return String(translation).replace('{storeName}', storeName || 'nossa loja');
  };

  const formatTryOnUserError = (message: string): string => {
    const msg = String(message || '').trim();
    if (!msg) return t('processingError');
    if (/<!doctype|page not found|erro http 404|not valid json|unexpected token/i.test(msg)) {
      return t('tryOnServiceUnavailable');
    }
    if (/erro http (401|403|502|503|504)/i.test(msg)) {
      return t('serverError');
    }
    return msg;
  };

  const getOutOfStockMessage = (): string => {
    if (currentLanguage === 'es') return 'La variante seleccionada está agotada.';
    if (currentLanguage === 'en') return 'The selected variant is sold out.';
    return 'A variante selecionada está esgotada.';
  };

  const resolveAddToCartFeedback = (payload: any): string => {
    const isSuccess = payload?.success === true || payload?.ok === true;
    if (isSuccess) {
      return t('addToCartSuccess');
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

    return t('addToCartError');
  };

  console.log('🌍 Idioma detectado no widget:', currentLanguage);

  // Gerar cor hover (mais escura)
  const darkenColor = (color: string, amount: number = 20): string => {
    const hex = color.replace('#', '');
    const r = Math.max(0, parseInt(hex.substr(0, 2), 16) - amount);
    const g = Math.max(0, parseInt(hex.substr(2, 2), 16) - amount);
    const b = Math.max(0, parseInt(hex.substr(4, 2), 16) - amount);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  };

  const [product, setProduct] = useState<any>(null);
  const [modelImage, setModelImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [sizeData, setSizeData] = useState<SizeCalculatorData | null>(null);
  const [calculatedSize, setCalculatedSize] = useState<string | null>(null);
  const [recommendedSize, setRecommendedSize] = useState<string | null>(null);
  const [confidenceLevel, setConfidenceLevel] = useState<'high' | 'medium' | 'low' | null>(null);
  const [confidenceScore, setConfidenceScore] = useState<number | null>(null);
  const [sizeRecommendation, setSizeRecommendation] = useState<SizeRecommendation | null>(null);
  const [fitFeedbackSent, setFitFeedbackSent] = useState<string | null>(null);
  const [sizeChart, setSizeChart] = useState<SizeChartEntry[]>([]);
  const [measurementWeights, setMeasurementWeights] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'info' | 'calculator' | 'photo' | 'processing' | 'result'>('info');

  const layoutFromUrl = React.useMemo(() => parseTryonLayoutFromLocation(), []);
  const [tryonLayout, setTryonLayout] = React.useState<TryonLayoutState>(() => {
    if (layoutFromUrl !== undefined) return layoutFromUrl;
    if (tryonLayoutOverride === 'hero' || tryonLayoutOverride === 'sidebar' || tryonLayoutOverride === 'default') return tryonLayoutOverride;
    const sd = (shopDomain || '').trim();
    if (sd) {
      const cached = readTryonLayoutFromSession(sd);
      if (cached !== null) return cached;
      return 'pending';
    }
    return isTryonWidgetEmbedded() ? 'pending' : 'default';
  });

  React.useEffect(() => {
    if (layoutFromUrl !== undefined) return;
    if (tryonLayoutOverride === 'hero' || tryonLayoutOverride === 'sidebar' || tryonLayoutOverride === 'default') {
      setTryonLayout(tryonLayoutOverride);
    }
  }, [tryonLayoutOverride, layoutFromUrl]);

  useEffect(() => {
    if (tryonLayout === 'pending') return;
    onTryonLayoutChange?.(tryonLayout);
  }, [tryonLayout, onTryonLayoutChange]);

  const [selectedProductImage, setSelectedProductImage] = useState<string>(garmentImage);
  const [availableImages, setAvailableImages] = useState<string[]>([]);
  const [messageProductImages, setMessageProductImages] = useState<string[]>([]);
  const [apiProductImages, setApiProductImages] = useState<string[]>([]);
  const productImagesFetchGenRef = useRef(0);
  const [currentImageIndex, setCurrentImageIndex] = useState<number>(0);
  const [predictionId, setPredictionId] = useState<string | null>(null);
  const [processingMessage, setProcessingMessage] = useState(t('generating'));
  // Flag que controla se a loja pode gerar o try-on (imagem) via /functions/v1/tryon.
  // Por padrão, quando a coluna/config não existir ou vier como null, consideramos true.
  const [tryOnEnabled, setTryOnEnabled] = useState(
    typeof tryonEnabledProp === 'boolean' ? tryonEnabledProp : true
  );

  useEffect(() => {
    if (typeof tryonEnabledProp === 'boolean') {
      setTryOnEnabled(tryonEnabledProp);
    }
  }, [tryonEnabledProp]);
  const [isVisible, setIsVisible] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // GPT Assistant states - Full Chat Interface
  interface ChatMessage {
    role: 'assistant' | 'user';
    content: string;
    timestamp: number;
    /** Imagem do provador quando o try-on veio de uma sugestão no chat (fica visível no thread). */
    tryOnImageUrl?: string;
    /** Primeiro resultado (PDP) vs try-on após sugestão — controla duplicata com o bloco no topo. */
    tryOnResultVariant?: 'primary' | 'suggested';
    /** Telemetria sugestões estilista (par âncora PDP → sugerido). */
    stylistImpressionId?: string;
    stylistAnchorHandle?: string;
    suggestedProducts?: Array<{
      handle: string;
      title: string;
      image_url?: string;
      rationale?: string;
      price_amount?: number | null;
      currency_code?: string | null;
      price_label?: string;
    }>;
  }
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [gptLoading, setGptLoading] = useState(false);
  const [sessionId] = useState(() => Math.random().toString(36).substring(7));
  /** UUID em tryon_sessions (via track-footwear-tryon), alinhado ao fluxo do ShoeARWidget */
  const [analyticsSessionId, setAnalyticsSessionId] = useState<string | null>(null);
  const analyticsSessionIdRef = useRef<string | null>(null);
  const tryonHistoryRecordedRef = useRef<string | null>(null);
  const loadShopperProfileRef = useRef<(() => void) | null>(null);
  const [interactionCount, setInteractionCount] = useState(0);
  const [selectedColorHex, setSelectedColorHex] = useState<string>(primaryColor);
  const [isAddingToCart, setIsAddingToCart] = useState(false);
  /** Escolha de tamanho pendente quando não há recomendação única. */
  const [pendingSizeChoice, setPendingSizeChoice] = useState<{ choices: SizeChoice[]; suggested: string[]; suggestedHandle?: string; suggestedOptions?: { stylistImpressionId?: string; stylistAnchorHandle?: string } } | null>(null);
  const shopperChosenSizeRef = useRef<string | null>(null);
  const [addToCartFeedback, setAddToCartFeedback] = useState('');
  const [productCatalog, setProductCatalog] = useState<ProductCatalog>(() => normalizeProductCatalog(initialProductCatalog));
  const [selectedVariantId, setSelectedVariantId] = useState<string>(() => normalizeOptionValue(initialSelectedVariantId));
  const [selectedVariantOptions, setSelectedVariantOptions] = useState<Record<string, string>>(
    () => normalizeSelectedVariantOptions(initialSelectedVariantOptions)
  );
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatPhotoInputRef = useRef<HTMLInputElement>(null);
  /** Evita aplicar resposta de um fetch antigo se outro pedido ao GPT foi iniciado (remount / duplo efeito). */
  const gptAssistSeqRef = useRef(0);
  const initialGptScheduleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Bloqueia nudge automático add_to_cart enquanto corre try-on / legenda do produto sugerido. */
  const suppressCartGptNudgeRef = useRef(false);
  const chatMessagesRef = useRef(chatMessages);
  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);
  /** Primeira resposta do consultor no passo resultado: mostrar tamanho ideal + produtos sugeridos; nas seguintes, não repetir. */
  const stylistOpeningExtrasConsumedRef = useRef(false);
  /** Pesquisa Omafit disparada em paralelo ao /tryon para o primeiro GPT após resultado não esperar tanto. */
  const stylistCatalogPrefetchPromiseRef = useRef<Promise<OmafitCatalogCandidate[]> | null>(null);
  const stylistStoreProfileRef = useRef<StoreProfile | null>(null);
  const [pendingSuggestedHandle, setPendingSuggestedHandle] = useState<string | null>(null);
  /** Últimas sugestões do consultor (para "quero experimentar" / try-on automático). */
  const suggestedHandlesHistoryRef = useRef<string[]>([]);
  const lastStylistSuggestionsRef = useRef<
    Array<{ handle: string; title: string; image_url?: string; rationale?: string }>
  >([]);
  /** Meta da última resposta com sugestões (para try-on por texto sem closure da mensagem). */
  const lastStylistImpressionMetaRef = useRef<{ impressionId: string; anchorHandle: string } | null>(null);
  /** Handle âncora usado no último catalog-search deste turno GPT (exclude_handle). */
  const stylistSearchAnchorRef = useRef('');
  const stylistImpressionSentRef = useRef<Set<string>>(new Set());
  /** Se o produto atual foi aberto a partir de uma sugestão — para atribuir ATC. */
  const suggestionAttributionRef = useRef<{
    impressionId: string;
    anchorHandle: string;
    suggestedHandle: string;
    suggestedProductId: string;
  } | null>(null);
  /** Try-on disparado a partir de sugestão no chat: UI de progresso fica no chat, sem step `processing`. */
  const embedTryOnInChatActiveRef = useRef(false);
  /**
   * Independente do spinner — preserva a decisão "resultado só na bolha do chat" até o polling terminar.
   * `clearEmbedTryOnChatLoading` não pode apagar isto, senão a conclusão perde o modo embutido e não há imagem nem em `result` nem na bolha.
   */
  const pendingEmbedTryOnChatCompletionRef = useRef(false);
  /** Imagem/nome da peça do PDP no primeiro try-on concluído — não substituir ao experimentar produto sugerido (estado `product` muda para ATC/carteiro). */
  const anchorPdpGarmentDisplayRef = useRef<{ imageUrl: string; productName: string } | null>(null);
  /** Metadados do último `handleSubmit` (closures assíncronos / polling podem ter `product` desatualizado). */
  const tryOnSubmitMetaRef = useRef<{ productName: string } | null>(null);
  /** Tamanho algorítmico enviado ao /tryon (payload.user_measurements.recommended_size) — fonte única para o 1.º validate-size no chat. */
  const tryOnAlgorithmSizeRef = useRef<string | null>(null);
  const sizeRecommendationRef = useRef<SizeRecommendation | null>(null);
  /** Último output do try-on — foto da «pessoa» no próximo experimento encadeado (2.º, 3.º…). */
  const chainTryOnOutputUrlRef = useRef<string | null>(null);
  /** Peça que está por cima no look gerado (para decidir try-on em camadas). */
  const currentOuterLayerRef = useRef<(LayerGarmentInput & {
    garmentUrl: string;
    productId: string;
    collectionType: 'upper' | 'lower' | 'full';
  }) | null>(null);
  /** Peça sugerida em processamento (registrada ao concluir o try-on sugerido). */
  const pendingSuggestedGarmentRef = useRef<(LayerGarmentInput & {
    garmentUrl: string;
    productId: string;
    collectionType: 'upper' | 'lower' | 'full';
  }) | null>(null);
  /** Try-on em camadas em andamento: segura o resultado intermediário e o loading. */
  const layeredTryOnRef = useRef<{
    suppressIntermediate: boolean;
    settle: ((url: string | null) => void) | null;
  } | null>(null);
  /** Variantes por produto após cada try-on concluído (bundle no botão de carrinho). */
  const tryOnCartLinesByProductRef = useRef<Record<string, TryOnCartLineSnapshot>>({});
  /** Snapshot do job durante polling — evita usar variáveis só definidas dentro de handleSubmit. */
  const pendingTryOnPollingContextRef = useRef<{
    resolvedProductId: string;
    resolvedProductName: string;
    garmentDisplaySnapUrl: string;
    catalogSnapshot: ProductCatalog;
    selectedVariantOptionsSnapshot: Record<string, string>;
    selectedVariantIdSnapshot: string;
    selectedProductImageSnapshot: string;
    selectedColorHexSnapshot: string;
    /** 2.º try-on em cadeia (produto sugerido sobre resultado anterior). */
    isChainedSuggestedTryOn?: boolean;
  } | null>(null);
  const productCatalogRef = useRef<ProductCatalog>(productCatalog);
  const selectedVariantOptionsRef = useRef<Record<string, string>>(selectedVariantOptions);
  const selectedVariantIdRef = useRef<string>(selectedVariantId);
  const selectedProductImageRef = useRef<string>(selectedProductImage);
  const selectedColorHexRef = useRef<string>(selectedColorHex);
  const calculatedSizeRef = useRef<string | null>(calculatedSize);
  const recommendedSizeRef = useRef<string | null>(recommendedSize);
  const [tryOnLoadingInChat, setTryOnLoadingInChat] = useState(false);
  const publicIdRef = useRef<string | undefined>(publicId);
  const effectiveShopDomainRef = useRef('');
  const touchStartX = useRef<number>(0);
  const pollingTimeoutRef = useRef<number | null>(null);
  const pollingDeadlineRef = useRef<number | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const preparedModelImageRef = useRef<OptimizedModelImage | null>(null);
  const preparedPoseAnalysisRef = useRef<PreparedPoseAnalysis | null>(null);
  const modelImagePreparationPromiseRef = useRef<Promise<OptimizedModelImage | null> | null>(null);
  const modelImageUploadPromiseRef = useRef<Promise<string | null> | null>(null);
  const sessionModelImageUrlRef = useRef<string | null>(null);
  const posePreparationPromiseRef = useRef<Promise<PreparedPoseAnalysis | null> | null>(null);
  const activeModelImageJobRef = useRef(0);
  /** Após «Continuar sem foto»: quando `loadSizeChart` terminar, calcular tamanho e ir para `result`. */
  const formOnlySizingAfterChartRef = useRef(false);
  const skipFormOnlySizingPayloadRef = useRef<SizeCalculatorData | null>(null);
  const [formOnlySizingRequestSeq, setFormOnlySizingRequestSeq] = useState(0);

  // Armazenar medidas do modelo corporal final para envio ao GPT
  const [finalBodyMeasurements, setFinalBodyMeasurements] = useState<{
    chest: number;
    waist: number;
    hip: number;
  } | null>(null);
  const touchEndX = useRef<number>(0);

  React.useEffect(() => {
    productCatalogRef.current = productCatalog;
    selectedVariantOptionsRef.current = selectedVariantOptions;
    selectedVariantIdRef.current = selectedVariantId;
    selectedProductImageRef.current = selectedProductImage;
    selectedColorHexRef.current = selectedColorHex;
    calculatedSizeRef.current = calculatedSize;
    recommendedSizeRef.current = recommendedSize;
  }, [
    productCatalog,
    selectedVariantOptions,
    selectedVariantId,
    selectedProductImage,
    selectedColorHex,
    calculatedSize,
    recommendedSize,
  ]);

  // 🔹 Função auxiliar para derivar storeName do shopDomain
  const deriveStoreName = (domain: string): string => {
    if (!domain) return '';
    return domain
      .replace(/\.myshopify\.com$/, '')
      .replace(/\./g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
  };

  // 🔹 Resolver storeName com fallback robusto (mesma lógica do omafit-widget.js)
  const resolveStoreName = (): string => {
    return storeName || deriveStoreName(shopDomain) || 'Omafit';
  };

  // Estados locais para configurações que podem ser atualizadas
  const [localStoreLogo, setLocalStoreLogo] = useState<string>(storeLogo || '');
  const [localPrimaryColor, setLocalPrimaryColor] = useState<string>(initialWidgetConfig.primaryColor);
  const [localFontFamily, setLocalFontFamily] = useState<string>(fontFamily);
  const [localStoreName, setLocalStoreName] = useState<string>(resolveStoreName());
  const [localCollectionType, setLocalCollectionType] = useState<'upper' | 'lower' | 'full' | undefined>(collectionType);
  const [localCollectionElasticity, setLocalCollectionElasticity] = useState<'structured' | 'light_flex' | 'flexible' | 'high_elasticity' | undefined>(collectionElasticity);
  const [localProductName, setLocalProductName] = useState<string>(productName || 'Produto');
  const [localProductHandle, setLocalProductHandle] = useState<string>(productHandle || '');
  const [hydratedCollectionHandles, setHydratedCollectionHandles] = useState<string[]>([]);
  const hydratedCollectionHandlesRef = useRef<string[]>([]);
  /**
   * Escopo de gênero da tabela de medidas que vai ser usada (produto > coleção > global).
   * Descoberto via Supabase no efeito abaixo; quando `male`/`female`, a etapa 2 (calculadora)
   * deixa de mostrar a escolha de gênero e força o valor configurado pelo lojista.
   */
  const [chartGenderScope, setChartGenderScope] = useState<'both' | 'male' | 'female'>('both');
  /**
   * Enquanto a busca do `gender_scope` ainda não terminou, segura a renderização da
   * calculadora para evitar o flash do seletor de gênero antes de cair em `male`/`female`.
   */
  const [chartGenderScopeResolved, setChartGenderScopeResolved] = useState<boolean>(false);
  const chartGenderScopeCacheKeyRef = useRef('');
  const chartGenderScopeResolvedRef = useRef(false);
  chartGenderScopeResolvedRef.current = chartGenderScopeResolved;
  const [localProductDescription, setLocalProductDescription] = useState<string>('');
  const [localShopDomain, setLocalShopDomain] = useState<string>(shopDomain || '');
  const [localHeroBackgroundImage, setLocalHeroBackgroundImage] = useState<string>(tryonLayoutBackgroundImage || '');
  /**
   * Evita flash no hero: não usar fallback `displayImage` até resolvermos se há
   * background configurado (query/postMessage/Supabase) para a loja atual.
   */
  const [heroBackgroundResolved, setHeroBackgroundResolved] = useState<boolean>(
    Boolean(tryonLayoutBackgroundImage && tryonLayoutBackgroundImage.trim() !== ''),
  );
  const effectiveShopDomain = (localShopDomain || shopDomain || '').trim();
  const whatsappMarketingEnabled = isWhatsappMarketingEnabledForShop(
    effectiveShopDomain,
    stylistEnabled,
  );

  React.useEffect(() => {
    publicIdRef.current = publicId;
    effectiveShopDomainRef.current = effectiveShopDomain;
  }, [publicId, effectiveShopDomain]);

  const cartAttributionProductRef = useRef({
    localProductHandle: '',
    productId: '',
  });
  React.useEffect(() => {
    cartAttributionProductRef.current = {
      localProductHandle: (localProductHandle || productHandle || '').trim(),
      productId: String(product?.id || productId || '').trim(),
    };
  }, [localProductHandle, productHandle, product, productId]);

  /** Impressões de sugestões estilista (uma vez por stylistImpressionId, após sucesso). */
  React.useEffect(() => {
    if (!stylistEnabled) return;
    const { baseUrl, secret, isReady } = getOmafitCatalogRuntimeConfig();
    if (!isReady || !effectiveShopDomain || !publicId || !secret) return;

    for (const m of chatMessages) {
      if (m.role !== 'assistant' || !m.stylistImpressionId || !m.stylistAnchorHandle || !m.suggestedProducts?.length) {
        continue;
      }
      const id = m.stylistImpressionId;
      if (stylistImpressionSentRef.current.has(id)) continue;

      const handles = m.suggestedProducts.map((s) => s.handle).filter(Boolean);
      if (!handles.length) continue;

      void postOmafitSuggestionEvent({
        baseUrl,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        event: 'impression',
        impressionId: id,
        anchorHandle: m.stylistAnchorHandle,
        suggestedHandles: handles,
      })
        .then((r) => {
          if (r.ok) stylistImpressionSentRef.current.add(id);
        })
        .catch(() => {});
    }
  }, [chatMessages, effectiveShopDomain, publicId, stylistEnabled]);

  /** Timeout curto de segurança para nunca travar em cold load se a rede demorar. */
  useEffect(() => {
    if (!widgetConfigPending) return;
    const timer = window.setTimeout(() => {
      setWidgetConfigPending(false);
    }, WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [widgetConfigPending]);

  /** Quando `shopDomain` / `localShopDomain` fica disponível, aplicar cache de idioma/cor e sair de pending. */
  useEffect(() => {
    const sd = (localShopDomain || shopDomain || '').trim();
    if (!sd) return;
    const cached = readWidgetConfigFromSession(sd);
    if (!cached) return;
    if (cached.language) {
      setCurrentLanguage(cached.language);
      setLanguageResolved(true);
    }
    if (cached.primaryColor) {
      setLocalPrimaryColor(cached.primaryColor);
    }
    if (cached.language && cached.primaryColor) {
      setWidgetConfigPending(false);
    }
  }, [shopDomain, localShopDomain]);

  /** Quando `shopDomain` / `localShopDomain` fica disponível, aplicar cache e sair de `pending` sem flash. */
  React.useEffect(() => {
    if (layoutFromUrl !== undefined || tryonLayoutOverride !== undefined) return;
    setTryonLayout((prev) => {
      if (prev !== 'pending') return prev;
      const sd = (localShopDomain || shopDomain || '').trim();
      if (!sd) return isTryonWidgetEmbedded() ? prev : 'default';
      const cached = readTryonLayoutFromSession(sd);
      return cached ?? 'pending';
    });
  }, [shopDomain, localShopDomain, layoutFromUrl, tryonLayoutOverride]);

  const revokePreparedPreview = (preparedImage: OptimizedModelImage | null) => {
    if (preparedImage?.previewUrl) {
      URL.revokeObjectURL(preparedImage.previewUrl);
    }
  };

  const clearPreparedModelAssets = () => {
    revokePreparedPreview(preparedModelImageRef.current);
    preparedModelImageRef.current = null;
    preparedPoseAnalysisRef.current = null;
    modelImagePreparationPromiseRef.current = null;
    modelImageUploadPromiseRef.current = null;
    posePreparationPromiseRef.current = null;
  };

  const invalidatePreparedModelAssets = () => {
    activeModelImageJobRef.current += 1;
    clearPreparedModelAssets();
  };

  const startModelImageUploadPreparation = (preparedImage: OptimizedModelImage, fileName: string, jobId: number) => {
    if (modelImageUploadPromiseRef.current) return modelImageUploadPromiseRef.current;

    modelImageUploadPromiseRef.current = uploadTryOnModelImage(
      preparedImage.blob,
      {
        fileName: fileName || 'tryon-model.jpg',
        publicId: String(publicIdRef.current || publicId || '').trim(),
        shopDomain: String(effectiveShopDomain || '').trim(),
      },
    )
      .then((url) => {
        if (url && activeModelImageJobRef.current === jobId) {
          sessionModelImageUrlRef.current = url;
        }
        return url;
      })
      .catch((uploadError) => {
      console.warn('⚠️ Upload direto da imagem falhou; usando fallback via edge function.', uploadError);
      if (activeModelImageJobRef.current !== jobId) {
        return null;
      }
      return null;
    });

    return modelImageUploadPromiseRef.current;
  };

  const startPosePreparation = (
    preparedImage: OptimizedModelImage,
    jobId: number,
    collectionTypeForValidation: 'upper' | 'lower' | 'full' = localCollectionType || 'upper',
    relaxPoseValidation = false
  ) => {
    if (posePreparationPromiseRef.current) return posePreparationPromiseRef.current;

    posePreparationPromiseRef.current = (async () => {
      const existingMpError = getMediaPipeLastError() || mediapipeError;
      if (isFatalMediaPipeError(existingMpError)) {
        console.warn('⚠️ Pré-análise ignorada porque o MediaPipe falhou:', existingMpError);
        return {
          sourceId: preparedImage.sourceId,
          detectedLandmarks: null,
          detectedMeasurements: null,
          validationMessage: null,
          mediapipeError: existingMpError,
        };
      }

      try {
        console.log('⚡ Pré-processando MediaPipe após o upload…');
        const imgElement = await loadImageElement(preparedImage.previewUrl);
        if (activeModelImageJobRef.current !== jobId) return null;

        const poseResult = await detectPose(imgElement, collectionTypeForValidation);
        if (activeModelImageJobRef.current !== jobId) return null;

        if (poseResult?.landmarks?.length) {
          const landmarks = poseResult.landmarks[0].map((lm: any) => ({
            x: lm.x,
            y: lm.y,
            z: lm.z,
            visibility: lm.visibility || 0,
          }));

          const photoValidation = validatePhotoForCollection(
            landmarks,
            collectionTypeForValidation
          );

          if (!photoValidation.valid && !relaxPoseValidation) {
            return {
              sourceId: preparedImage.sourceId,
              detectedLandmarks: landmarks,
              detectedMeasurements: null,
              validationMessage: photoValidation.message || t('processingError'),
            };
          }

          const poseMask = (poseResult as { segmentationMask?: { width: number; height: number; data: ArrayLike<number> } | null }).segmentationMask;
          const measurements = calculateBodyMeasurements(
            landmarks,
            imgElement.naturalWidth || imgElement.width,
            imgElement.naturalHeight || imgElement.height,
            sizeData?.height,
            sizeData?.weight,
            sizeData?.gender,
            sizeData?.bodyTypeIndex,
            {
              ageYears: (sizeData as { ageYears?: number } | null)?.ageYears,
              mask: poseMask ?? null,
              collectionType: collectionTypeForValidation,
            }
          );

          if (measurements.retake_message && !measurements.photo_used && !relaxPoseValidation) {
            return {
              sourceId: preparedImage.sourceId,
              detectedLandmarks: landmarks,
              detectedMeasurements: measurements as unknown as Record<string, unknown>,
              validationMessage: measurements.retake_message,
            };
          }

          return {
            sourceId: preparedImage.sourceId,
            detectedLandmarks: landmarks,
            detectedMeasurements: measurements as unknown as Record<string, unknown>,
            validationMessage: null,
          };
        }
      } catch (poseError) {
        const errMsg = poseError instanceof Error ? poseError.message : String(poseError);
        console.warn('⚠️ Pré-análise do MediaPipe falhou; seguindo com estimativa IMC.', errMsg);
        return {
          sourceId: preparedImage.sourceId,
          detectedLandmarks: null,
          detectedMeasurements: null,
          validationMessage: null,
          mediapipeError: getMediaPipeLastError() || ('pre_analysis_failed: ' + errMsg),
        };
      }

      return {
        sourceId: preparedImage.sourceId,
        detectedLandmarks: null,
        detectedMeasurements: null,
        validationMessage: null,
        mediapipeError: getMediaPipeLastError() || mediapipeError || 'no_pose_detected',
      };
    })().then((result) => {
      if (result && activeModelImageJobRef.current === jobId) {
        preparedPoseAnalysisRef.current = result;
      }
      return result;
    });

    return posePreparationPromiseRef.current;
  };

  const startModelImagePreparation = (
    file: File,
    jobId: number,
    collectionTypeForValidation: 'upper' | 'lower' | 'full' = localCollectionType || 'upper',
    relaxPoseValidation = false
  ) => {
    modelImagePreparationPromiseRef.current = optimizeTryOnImage(file)
      .then((optimizedImage) => {
        if (activeModelImageJobRef.current !== jobId) {
          URL.revokeObjectURL(optimizedImage.previewUrl);
          return null;
        }

        const preparedImage: OptimizedModelImage = {
          sourceId: `${file.name}:${file.size}:${file.lastModified}`,
          blob: optimizedImage.blob,
          previewUrl: optimizedImage.previewUrl,
          width: optimizedImage.width,
          height: optimizedImage.height,
        };

        revokePreparedPreview(preparedModelImageRef.current);
        preparedModelImageRef.current = preparedImage;

        void startModelImageUploadPreparation(preparedImage, file.name || 'tryon-model.jpg', jobId);
        void startPosePreparation(preparedImage, jobId, collectionTypeForValidation, relaxPoseValidation);

        return preparedImage;
      })
      .catch((preparationError) => {
        if (activeModelImageJobRef.current === jobId) {
          console.error('❌ Falha ao preparar imagem do try-on:', preparationError);
        }
        return null;
      });

    return modelImagePreparationPromiseRef.current;
  };

  useEffect(() => {
    setProductCatalog(normalizeProductCatalog(initialProductCatalog));
  }, [initialProductCatalog]);

  useEffect(() => {
    setSelectedVariantId(normalizeOptionValue(initialSelectedVariantId));
  }, [initialSelectedVariantId]);

  useEffect(() => {
    setSelectedVariantOptions(normalizeSelectedVariantOptions(initialSelectedVariantOptions));
  }, [initialSelectedVariantOptions]);

  const clearPollingTimers = () => {
    if (pollingTimeoutRef.current !== null) {
      window.clearTimeout(pollingTimeoutRef.current);
      pollingTimeoutRef.current = null;
    }
    pollingDeadlineRef.current = null;
  };

  const revokePreviewObjectUrl = () => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
  };

  const getPollingDelayMs = (attempt: number, status?: string, stage?: string) =>
    getTryonPollingDelayMs(attempt, status, stage);

  const getContrastTextColor = (hexColor: string): string => {
    const hex = hexColor.replace('#', '');
    if (hex.length !== 6) return '#FFFFFF';
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6 ? '#111827' : '#FFFFFF';
  };

  const extractDominantColorFromImage = async (imageUrl: string): Promise<string | null> => {
    if (!imageUrl) return null;

    return new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.referrerPolicy = 'no-referrer';

      image.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (!context) {
            resolve(null);
            return;
          }

          const maxSize = 64;
          const scale = Math.min(maxSize / image.width, maxSize / image.height, 1);
          canvas.width = Math.max(1, Math.floor(image.width * scale));
          canvas.height = Math.max(1, Math.floor(image.height * scale));
          context.drawImage(image, 0, 0, canvas.width, canvas.height);

          const pixelData = context.getImageData(0, 0, canvas.width, canvas.height).data;
          const colorBuckets = new Map<string, { count: number; r: number; g: number; b: number; saturation: number }>();

          for (let i = 0; i < pixelData.length; i += 16) {
            const r = pixelData[i];
            const g = pixelData[i + 1];
            const b = pixelData[i + 2];
            const alpha = pixelData[i + 3];
            if (alpha < 120) continue;

            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const saturation = max === 0 ? 0 : (max - min) / max;
            const isNearWhite = r > 245 && g > 245 && b > 245;
            const isNearBlack = r < 10 && g < 10 && b < 10;
            if (isNearWhite || isNearBlack || saturation < 0.08) continue;

            const bucketKey = `${Math.round(r / 24) * 24}-${Math.round(g / 24) * 24}-${Math.round(b / 24) * 24}`;
            const existing = colorBuckets.get(bucketKey) || { count: 0, r: 0, g: 0, b: 0, saturation: 0 };
            existing.count += 1;
            existing.r += r;
            existing.g += g;
            existing.b += b;
            existing.saturation += saturation;
            colorBuckets.set(bucketKey, existing);
          }

          let bestBucket: { count: number; r: number; g: number; b: number; saturation: number } | null = null;
          let bestScore = -1;

          colorBuckets.forEach((bucket) => {
            const averageSaturation = bucket.saturation / bucket.count;
            const score = bucket.count * (1 + averageSaturation);
            if (score > bestScore) {
              bestScore = score;
              bestBucket = bucket;
            }
          });

          if (!bestBucket) {
            resolve(null);
            return;
          }

          const r = Math.round(bestBucket.r / bestBucket.count);
          const g = Math.round(bestBucket.g / bestBucket.count);
          const b = Math.round(bestBucket.b / bestBucket.count);
          const dominantHex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
          resolve(dominantHex);
        } catch (error) {
          console.warn('⚠️ Não foi possível extrair cor predominante da imagem:', error);
          resolve(null);
        }
      };

      image.onerror = () => resolve(null);
      image.src = imageUrl;
    });
  };

  // Debug: Log sempre que step ou imagePreview mudar
  useEffect(() => {
    console.log('🔄 ====== ESTADO ATUALIZADO ======');
    console.log('   📍 step atual:', step);
    console.log('   🖼️ imagePreview:', imagePreview ? `${imagePreview.substring(0, 30)}...` : '❌ NULL');
    console.log('   👕 selectedProductImage:', selectedProductImage ? selectedProductImage.substring(0, 30) + '...' : '❌ NULL');
    console.log('   📁 modelImage:', modelImage ? `File: ${modelImage.name}` : '❌ NULL');
    console.log('   🎨 primaryColor:', primaryColor);
    console.log('================================');
  }, [step, imagePreview, selectedProductImage, modelImage]);

  // O try-on usa MediaPipe no main thread para evitar a incompatibilidade
  // do worker com o runtime publicado do widget. Isso não afeta o widget de calçados.
  const { isLoading: mediapipeLoading, error: mediapipeError, getLastError: getMediaPipeLastError, detectPose, calculateBodyMeasurements } = useMediaPipePose({
    useWorker: false,
  });

  useEffect(() => {
    if (mediapipeLoading) {
      console.log('⏳ Carregando MediaPipe Pose Landmarker...');
    } else if (mediapipeError) {
      console.error('❌ Erro ao carregar MediaPipe:', mediapipeError);
    } else {
      console.log('✅ MediaPipe Pose Landmarker pronto!');
    }
  }, [mediapipeLoading, mediapipeError]);

  useEffect(() => {
    setIsVisible(true);
    console.log('🖼️ TryOnWidget - Props recebidas:', {
      storeLogo,
      storeName,
      primaryColor,
      fontFamily
    });
  }, [storeLogo, storeName, primaryColor, fontFamily]);

  // Atualizar estados locais quando as props mudarem
  useEffect(() => {
    console.log('🔄 useEffect storeLogo disparado:', storeLogo);
    if (storeLogo && storeLogo.trim() !== '') {
      console.log('✅ Atualizando localStoreLogo das props:', storeLogo);
      setLocalStoreLogo(storeLogo);
    }
  }, [storeLogo]);

  useEffect(() => {
    if (primaryColor) {
      setLocalPrimaryColor(primaryColor);
    }
  }, [primaryColor]);

  useEffect(() => {
    if (fontFamily && String(fontFamily).trim()) {
      setLocalFontFamily(String(fontFamily).trim());
    }
  }, [fontFamily]);

  const effectivePrimaryColor =
    (localPrimaryColor && localPrimaryColor.trim()) ||
    (primaryColor && String(primaryColor).trim()) ||
    '#810707';
  const hoverColor = darkenColor(effectivePrimaryColor);
  const effectiveFontFamily = (localFontFamily || fontFamily || '').trim();
  const widgetFontCss = buildWidgetFontStyleBlock(effectiveFontFamily);

  useEffect(() => {
    if (tryonLayoutBackgroundImage && tryonLayoutBackgroundImage.trim() !== '') {
      setLocalHeroBackgroundImage(tryonLayoutBackgroundImage.trim());
      setHeroBackgroundResolved(true);
    }
  }, [tryonLayoutBackgroundImage]);

  useEffect(() => {
    let cancelled = false;

    const updateSelectedColor = async () => {
      const dominantColor = await extractDominantColorFromImage(selectedProductImage);
      if (!cancelled) {
        setSelectedColorHex(dominantColor || localPrimaryColor);
      }
    };

    updateSelectedColor();

    return () => {
      cancelled = true;
    };
  }, [selectedProductImage, localPrimaryColor]);

  useEffect(() => {
    const resolved = resolveStoreName();
    console.log('🏪 Resolvendo storeName:', {
      prop: storeName,
      shopDomain,
      resolved
    });
    setLocalStoreName(resolved);
  }, [storeName, shopDomain]);

  useEffect(() => {
    if (shopDomain && shopDomain.trim()) {
      setLocalShopDomain(shopDomain.trim());
    }
  }, [shopDomain]);

  useEffect(() => {
    if (productHandle && productHandle.trim()) {
      setLocalProductHandle(productHandle.trim());
    }
  }, [productHandle]);

  /**
   * Descobre o `gender_scope` da `size_charts` que se aplica ao produto/coleção.
   * Prioridade: product_handle > collection_handle > global (handle vazio).
   * Roda assim que tivermos `shopDomain` para evitar mostrar a escolha de gênero
   * quando o lojista já fixou male/female naquela tabela.
   */
  useEffect(() => {
    const shop = (localShopDomain || shopDomain || '').trim();
    if (!shop) return;

    const supabaseUrl = getSupabaseProjectUrl();
    const supabaseKey = getSupabaseAnonKey();
    if (!supabaseUrl || !supabaseKey) {
      setChartGenderScopeResolved(true);
      return;
    }

    const handle = (localProductHandle || productHandle || '').trim();
    const colls = Array.from(
      new Set(
        [
          ...(collectionHandles || []).map((c) => String(c || '').trim()).filter(Boolean),
          String(collectionHandle || '').trim(),
        ].filter(Boolean)
      )
    );
    const cacheKey = `${shop}|${handle}|${colls.join(',')}`;

    if (cacheKey === chartGenderScopeCacheKeyRef.current && chartGenderScopeResolvedRef.current) {
      return;
    }

    chartGenderScopeCacheKeyRef.current = cacheKey;

    // Só mostra spinner na etapa 2 se o utilizador já está na calculadora.
    if (step === 'calculator') {
      setChartGenderScopeResolved(false);
    }

    let cancelled = false;

    const fetchChartsForScope = async (
      productHandleQuery: string,
      collectionHandleQuery: string
    ): Promise<Array<{ gender?: string; gender_scope?: string }>> => {
      const params = new URLSearchParams();
      params.set('shop_domain', `eq.${shop}`);
      params.set('product_handle', `eq.${productHandleQuery}`);
      params.set('collection_handle', `eq.${collectionHandleQuery}`);
      params.set('select', 'gender,gender_scope');
      const res = await fetch(`${supabaseUrl}/rest/v1/size_charts?${params.toString()}`, {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': 'application/json',
        },
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (errText && errText.toLowerCase().includes('gender_scope')) {
          console.warn(
            '⚠️ Coluna gender_scope ausente em size_charts — execute supabase_add_gender_scope_to_size_charts.sql'
          );
        }
        return [];
      }
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) ? rows : [];
    };

    type ScopeTask = {
      priority: number;
      productHandle: string;
      collectionHandle: string;
      label: string;
    };

    const tasks: ScopeTask[] = [];
    if (handle) {
      colls.forEach((coll, i) => {
        tasks.push({
          priority: i,
          productHandle: handle,
          collectionHandle: coll,
          label: `produto+coleção:${coll}`,
        });
      });
      tasks.push({
        priority: colls.length,
        productHandle: handle,
        collectionHandle: '',
        label: 'produto',
      });
    }
    colls.forEach((coll, i) => {
      tasks.push({
        priority: 100 + i,
        productHandle: '',
        collectionHandle: coll,
        label: `coleção:${coll}`,
      });
    });
    tasks.push({
      priority: 200,
      productHandle: '',
      collectionHandle: '',
      label: 'global',
    });

    (async () => {
      try {
        const results = await Promise.all(
          tasks.map(async (task) => ({
            priority: task.priority,
            label: task.label,
            scope: inferChartGenderScopeFromRows(
              await fetchChartsForScope(task.productHandle, task.collectionHandle)
            ),
          }))
        );
        if (cancelled) return;

        const hit = results
          .filter((r) => r.scope === 'male' || r.scope === 'female' || r.scope === 'both')
          .sort((a, b) => a.priority - b.priority)[0];

        if (hit?.scope) {
          console.log('👤 gender_scope (paralelo):', hit.label, hit.scope);
          setChartGenderScope(hit.scope);
        } else {
          console.log('👤 Nenhuma size_chart — usando "both" (escolha de gênero)');
          setChartGenderScope('both');
        }
        setChartGenderScopeResolved(true);
      } catch (err) {
        console.warn('⚠️ Erro ao buscar gender_scope da size_charts:', err);
        if (!cancelled) setChartGenderScopeResolved(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    localShopDomain,
    shopDomain,
    localProductHandle,
    productHandle,
    collectionHandle,
    collectionHandles,
    step,
  ]);

  useEffect(() => {
    const initialGender = resolveInitialMannequinGender(chartGenderScope);
    if (step === 'calculator') {
      ensureMannequinPreconnect();
      preloadMannequinsForGender(initialGender);
      return;
    }
    if (step !== 'info') return;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(
        () => {
          ensureMannequinPreconnect();
          preloadMannequinsForGender(initialGender);
        },
        { timeout: 2500 }
      );
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(() => {
      ensureMannequinPreconnect();
      preloadMannequinsForGender(initialGender);
    }, 500);
    return () => clearTimeout(t);
  }, [step, chartGenderScope]);

  // Chamar assistente GPT automaticamente quando chegar no resultado — já induzindo ao carrinho
  useEffect(() => {
    if (initialGptScheduleRef.current) {
      clearTimeout(initialGptScheduleRef.current);
      initialGptScheduleRef.current = null;
    }
    if (step !== 'result' || !sizeData) return;
    /** Mensagem só com imagem do try-on no chat não conta: o texto do consultor vem a seguir. */
    const hasAssistantConsultantReply = chatMessages.some(
      (m) =>
        m.role === 'assistant' &&
        !m.tryOnImageUrl &&
        String(m.content || '').trim().length > 0
    );
    /** Legenda pós try-on de produto sugerido (não usar prompt add_to_cart com tamanho). */
    const hasSuggestedTryOnInChat = chatMessages.some(
      (m) => m.role === 'assistant' && m.tryOnResultVariant === 'suggested'
    );
    const awaitingSuggestedCaption = chatMessages.some(
      (m) =>
        m.role === 'assistant' &&
        m.tryOnResultVariant === 'suggested' &&
        Boolean(m.tryOnImageUrl) &&
        !String(m.content || '').trim()
    );
    if (
      hasAssistantConsultantReply ||
      gptLoading ||
      tryOnLoadingInChat ||
      suppressCartGptNudgeRef.current ||
      hasSuggestedTryOnInChat ||
      awaitingSuggestedCaption ||
      !stylistPlanResolved
    ) {
      return;
    }

    initialGptScheduleRef.current = setTimeout(() => {
      initialGptScheduleRef.current = null;
      if (
        suppressCartGptNudgeRef.current ||
        chatMessagesRef.current.some((m) => m.role === 'assistant' && m.tryOnResultVariant === 'suggested')
      ) {
        return;
      }
      void callGPTAssistant('add_to_cart');
    }, 200);

    return () => {
      if (initialGptScheduleRef.current) {
        clearTimeout(initialGptScheduleRef.current);
        initialGptScheduleRef.current = null;
      }
    };
  }, [step, sizeData, chatMessages, gptLoading, tryOnLoadingInChat, stylistPlanResolved]);

  // Auto-scroll para última mensagem (um RAF por atualização — evita vários scrollIntoView no mesmo tick)
  useEffect(() => {
    let rafId = 0;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [chatMessages, gptLoading, tryOnLoadingInChat, processingMessage]);

  // ═══════════════════════════════════════════════════════════════════
  // 🔹 LISTENER: postMessage para receber collectionType e collectionElasticity
  // ═══════════════════════════════════════════════════════════════════
  useEffect(() => {
    const normalized = normalizeWidgetLanguage(language);
    if (normalized) {
      setCurrentLanguage(normalized);
    }
  }, [language]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Contexto da coleção (handle + gender + type + elasticity)
      if (event.data.type === 'omafit-product-images') {
        const next = parseProductImagesMessage(event.data.images);
        if (next.length > 0) {
          console.log('📸 Imagens do produto (omafit-product-images):', next.length);
          setMessageProductImages(next);
        }
      }

      if (event.data.type === 'omafit-context') {
        console.log('📥 Recebido omafit-context:', event.data);

        const ctxImages = parseProductImagesMessage(
          event.data.productImages ?? event.data.product_images
        );
        if (ctxImages.length > 0) {
          console.log('📸 Imagens do produto (omafit-context):', ctxImages.length);
          setMessageProductImages(ctxImages);
        }

        const incomingShopDomain = (event.data.shopDomain || event.data.shop_domain || '').trim();
        if (incomingShopDomain) {
          setLocalShopDomain(incomingShopDomain);
        }

        const incomingDeviceId = String(
          event.data.omafitDeviceId || event.data.omafit_device_id || event.data.shopperDeviceId || '',
        ).trim();
        if (incomingDeviceId && setShopperDeviceIdFromParent(incomingDeviceId)) {
          loadShopperProfileRef.current?.();
        }

        const billingPlanCtx = event.data.billing_plan ?? event.data.billingPlan;
        if (billingPlanCtx != null && String(billingPlanCtx).trim() !== '') {
          setStylistPlanFromDb(hasGrowthPlusPlan(String(billingPlanCtx)));
        } else if (typeof event.data.stylist_mode_enabled === 'boolean') {
          setStylistPlanFromDb(event.data.stylist_mode_enabled);
        } else if (typeof event.data.stylistModeEnabled === 'boolean') {
          setStylistPlanFromDb(event.data.stylistModeEnabled);
        }

        if (event.data.collectionType) {
          console.log('✅ Atualizando collectionType:', event.data.collectionType);
          setLocalCollectionType(event.data.collectionType);
        }

        if (event.data.collectionElasticity) {
          console.log('✅ Atualizando collectionElasticity:', event.data.collectionElasticity);
          setLocalCollectionElasticity(event.data.collectionElasticity);
        }

        if (event.data.primaryColor) {
          setLocalPrimaryColor(String(event.data.primaryColor).trim());
        }
        if (event.data.fontFamily) {
          setLocalFontFamily(String(event.data.fontFamily).trim());
        }
        if (typeof (event.data.captureEmailEnabled ?? event.data.capture_email_enabled) === 'boolean') {
          setCaptureEmailEnabledState(Boolean(event.data.captureEmailEnabled ?? event.data.capture_email_enabled));
        }
        if (typeof (event.data.captureWhatsappEnabled ?? event.data.capture_whatsapp_enabled) === 'boolean') {
          setCaptureWhatsappEnabledState(Boolean(event.data.captureWhatsappEnabled ?? event.data.capture_whatsapp_enabled));
        }

        // Atualizar productName e productDescription via omafit-context
        if (event.data.productName || event.data.product_name) {
          const name = String(event.data.productName || event.data.product_name || '').trim();
          if (name && !isGenericProductName(name)) {
            console.log('✅ Atualizando productName:', name);
            setLocalProductName(name);
            setProduct((prev) => (prev ? { ...prev, name } : prev));
          }
        }

        if (event.data.productHandle || event.data.product_handle) {
          const handle = String(event.data.productHandle || event.data.product_handle || '').trim();
          console.log('✅ Atualizando productHandle:', handle);
          setLocalProductHandle(handle);
          const attr = suggestionAttributionRef.current;
          if (attr && handle.toLowerCase() !== attr.suggestedHandle.toLowerCase()) {
            suggestionAttributionRef.current = null;
          }
        }

        if (
          event.data.collectionHandle !== undefined ||
          event.data.collectionHandles !== undefined
        ) {
          const list = parseCollectionHandlesFromMessage(event.data.collectionHandles);
          const ch =
            event.data.collectionHandle != null ? String(event.data.collectionHandle).trim() : '';
          const merged = mergeShopifyCollectionHandles(list, ch);
          if (merged.length > 0) {
            hydratedCollectionHandlesRef.current = merged;
            setHydratedCollectionHandles(merged);
            console.log('📦 Coleções do tema (postMessage):', merged.join(', '));
          }
        }

        if (event.data.productDescription || event.data.product_description) {
          const description = event.data.productDescription || event.data.product_description;
          console.log('✅ Atualizando productDescription:', description.substring(0, 100) + '...');
          setLocalProductDescription(description);
        }

        if (event.data.productCatalog && typeof event.data.productCatalog === 'object') {
          const normalizedCatalog = normalizeProductCatalog(event.data.productCatalog);
          logProductCatalogDebug('omafit-context', normalizedCatalog);
          setProductCatalog(normalizedCatalog);
        }

        if (event.data.selectedVariantId !== undefined) {
          setSelectedVariantId(normalizeOptionValue(event.data.selectedVariantId));
        }

        if (event.data.selectedVariantOptions && typeof event.data.selectedVariantOptions === 'object') {
          setSelectedVariantOptions(normalizeSelectedVariantOptions(event.data.selectedVariantOptions));
        }
      }

      // Configuração completa (também pode incluir type + elasticity)
      if (event.data.type === 'omafit-config-update') {
        console.log('📥 Recebido omafit-config-update:', event.data);

        const incomingShopDomain = (event.data.shopDomain || event.data.shop_domain || '').trim();
        if (incomingShopDomain) {
          setLocalShopDomain(incomingShopDomain);
        }

        if (event.data.collectionType) {
          console.log('✅ Atualizando collectionType:', event.data.collectionType);
          setLocalCollectionType(event.data.collectionType);
        }

        if (event.data.collectionElasticity) {
          console.log('✅ Atualizando collectionElasticity:', event.data.collectionElasticity);
          setLocalCollectionElasticity(event.data.collectionElasticity);
        }

        if (event.data.fontFamily) {
          setLocalFontFamily(String(event.data.fontFamily).trim());
        }
        if (typeof (event.data.captureEmailEnabled ?? event.data.capture_email_enabled) === 'boolean') {
          setCaptureEmailEnabledState(Boolean(event.data.captureEmailEnabled ?? event.data.capture_email_enabled));
        }
        if (typeof (event.data.captureWhatsappEnabled ?? event.data.capture_whatsapp_enabled) === 'boolean') {
          setCaptureWhatsappEnabledState(Boolean(event.data.captureWhatsappEnabled ?? event.data.capture_whatsapp_enabled));
        }

        if (event.data.primaryColor) {
          setLocalPrimaryColor(String(event.data.primaryColor).trim());
        }

        if (layoutFromUrl === undefined && tryonLayoutOverride === undefined) {
          const tl = event.data.tryon_layout ?? event.data.tryonLayout;
          if (tl === 'hero' || tl === 'sidebar' || tl === 'default') {
            setTryonLayout(tl);
            const sd = (
              (event.data.shopDomain as string | undefined) ||
              localShopDomain ||
              shopDomain ||
              ''
            ).trim();
            if (sd) writeTryonLayoutToSession(sd, tl);
          }
        }

        const heroBg = event.data.tryon_layout_background_image ?? event.data.tryonLayoutBackgroundImage;
        if (typeof heroBg === 'string') {
          setLocalHeroBackgroundImage(heroBg.trim());
          setHeroBackgroundResolved(true);
        }

        if (event.data.storeName) {
          console.log('✅ Atualizando storeName via postMessage:', event.data.storeName);
          setLocalStoreName(event.data.storeName);
        } else if (event.data.shopDomain) {
          // Derivar storeName do shopDomain se não vier explicitamente
          const derived = deriveStoreName(event.data.shopDomain);
          console.log('✅ Derivando storeName do shopDomain:', derived);
          setLocalStoreName(derived);
        }

        // Atualizar productName e productDescription via omafit-config-update
        if (event.data.productName || event.data.product_name) {
          const name = String(event.data.productName || event.data.product_name || '').trim();
          if (name && !isGenericProductName(name)) {
            console.log('✅ Atualizando productName:', name);
            setLocalProductName(name);
            setProduct((prev) => (prev ? { ...prev, name } : prev));
          }
        }

        if (event.data.productHandle || event.data.product_handle) {
          const handle = String(event.data.productHandle || event.data.product_handle || '').trim();
          console.log('✅ Atualizando productHandle:', handle);
          setLocalProductHandle(handle);
          const attr = suggestionAttributionRef.current;
          if (attr && handle.toLowerCase() !== attr.suggestedHandle.toLowerCase()) {
            suggestionAttributionRef.current = null;
          }
        }

        if (
          event.data.collectionHandle !== undefined ||
          event.data.collectionHandles !== undefined
        ) {
          const list = parseCollectionHandlesFromMessage(event.data.collectionHandles);
          const ch =
            event.data.collectionHandle != null ? String(event.data.collectionHandle).trim() : '';
          const merged = mergeShopifyCollectionHandles(list, ch);
          if (merged.length > 0) {
            hydratedCollectionHandlesRef.current = merged;
            setHydratedCollectionHandles(merged);
          }
        }

        if (event.data.productDescription || event.data.product_description) {
          const description = event.data.productDescription || event.data.product_description;
          console.log('✅ Atualizando productDescription:', description.substring(0, 100) + '...');
          setLocalProductDescription(description);
        }

        if (event.data.productCatalog && typeof event.data.productCatalog === 'object') {
          const normalizedCatalog = normalizeProductCatalog(event.data.productCatalog);
          logProductCatalogDebug('omafit-config-update', normalizedCatalog);
          setProductCatalog(normalizedCatalog);
        }

        if (event.data.selectedVariantId !== undefined) {
          setSelectedVariantId(normalizeOptionValue(event.data.selectedVariantId));
        }

        if (event.data.selectedVariantOptions && typeof event.data.selectedVariantOptions === 'object') {
          setSelectedVariantOptions(normalizeSelectedVariantOptions(event.data.selectedVariantOptions));
        }
      }

      // Logo
      if (event.data.type === 'omafit-store-logo') {
        console.log('📥 Recebido logo via postMessage:', event.data.logo);
        if (event.data.logo) {
          setLocalStoreLogo(event.data.logo);
        }
      }

      if (event.data.type === 'omafit-context' || event.data.type === 'omafit-config-update') {
        const eventLanguage = normalizeWidgetLanguage(
          event.data.adminLocale || event.data.admin_locale || event.data.language
        );
        const eventColor = normalizeHexColor(event.data.primaryColor || event.data.primary_color);
        const eventShop = String(event.data.shopDomain || event.data.shop_domain || localShopDomain || shopDomain || '').trim();
        if (eventLanguage) {
          setCurrentLanguage(eventLanguage);
          setLanguageResolved(true);
        }
        if (eventColor) {
          setLocalPrimaryColor(eventColor);
        }
        if (eventShop && (eventLanguage || eventColor)) {
          writeWidgetConfigToSession(eventShop, {
            language: eventLanguage || undefined,
            primaryColor: eventColor || undefined,
          });
        }
        if (eventLanguage && eventColor) {
          setWidgetConfigPending(false);
        }
      }

      if (event.data.type === 'omafit-add-to-cart-result') {
        setIsAddingToCart(false);
        const responsePayload = event.data?.payload && typeof event.data.payload === 'object'
          ? event.data.payload
          : event.data;
        setAddToCartFeedback(resolveAddToCartFeedback(responsePayload));

        const isSuccess =
          responsePayload &&
          (responsePayload.success === true || responsePayload.ok === true);
        if (isSuccess) {
          const attr = suggestionAttributionRef.current;
          if (attr) {
            const payloadProduct =
              responsePayload?.product && typeof responsePayload.product === 'object'
                ? (responsePayload.product as { id?: string; handle?: string })
                : null;
            const addedId = String(payloadProduct?.id || responsePayload?.product_id || '').trim();
            const addedHandle = String(payloadProduct?.handle || responsePayload?.product_handle || '')
              .trim()
              .toLowerCase();
            const cur = cartAttributionProductRef.current;
            const ph = cur.localProductHandle.toLowerCase();
            const pid = cur.productId;
            const match =
              ph === attr.suggestedHandle.toLowerCase() ||
              (Boolean(pid) && pid === attr.suggestedProductId) ||
              addedHandle === attr.suggestedHandle.toLowerCase() ||
              (Boolean(addedId) && addedId === attr.suggestedProductId);
            if (match) {
              const { baseUrl, secret, isReady } = getOmafitCatalogRuntimeConfig();
              const shop = effectiveShopDomainRef.current;
              const pub = publicIdRef.current;
              if (isReady && shop && pub && secret) {
                void postOmafitSuggestionEvent({
                  baseUrl,
                  secret,
                  shopDomain: shop,
                  publicId: pub,
                  event: 'atc',
                  impressionId: attr.impressionId,
                  anchorHandle: attr.anchorHandle,
                  suggestedHandle: attr.suggestedHandle,
                }).catch(() => {});
              }
              suggestionAttributionRef.current = null;
            }
          }
        }
      }
    };

    window.addEventListener('message', handleMessage);

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [currentLanguage]);

  useEffect(() => {
    console.log('📦 [CATALOG:state] Estado atual do catálogo no widget:');
    console.log('   • sizes:', productCatalog.sizes.length, productCatalog.sizes);
    console.log('   • colors:', productCatalog.colors.length, productCatalog.colors);
    console.log('   • variants:', productCatalog.variants.length);
  }, [productCatalog]);

  useEffect(() => {
    console.log('🧩 [VARIANT:state] Contexto de variante atual no try-on:', {
      selectedVariantId,
      selectedVariantOptions,
    });
  }, [selectedVariantId, selectedVariantOptions]);

  useEffect(() => {
    if (stylistModeEnabled === true) {
      setStylistPlanFromDb(true);
      return;
    }
    const domain = effectiveShopDomain;
    const pub = String(publicId || '').trim();
    if (!domain || !pub) {
      setStylistPlanFromDb(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_shop_widget_flags', {
          p_shop_domain: domain,
          p_public_id: pub,
        });
        if (cancelled) return;
        if (error) {
          setStylistPlanFromDb(false);
          return;
        }
        const row = Array.isArray(data) ? data[0] : data;
        setStylistPlanFromDb(Boolean(row?.stylist_enabled));
      } catch {
        if (!cancelled) setStylistPlanFromDb(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveShopDomain, stylistModeEnabled, publicId]);

  // Buscar configurações do widget ao carregar
  useEffect(() => {
    const fetchWidgetConfig = async () => {
      if (!effectiveShopDomain) {
        console.log('⚠️ Não há shopDomain para buscar configurações');
        setHeroBackgroundResolved(true);
        setWidgetConfigPending(false);
        if (layoutFromUrl === undefined && tryonLayoutOverride === undefined && !isTryonWidgetEmbedded()) {
          setTryonLayout((p) => (p === 'pending' ? 'default' : p));
        }
        return;
      }

      try {
        const { data: configs, error } = await supabase
          .from('widget_configurations')
          .select('link_text, store_logo, primary_color, title, subtitle, admin_locale, updated_at, tryon_enabled, tryon_layout, tryon_layout_background_image')
          .eq('shop_domain', effectiveShopDomain)
          .order('updated_at', { ascending: false })
          .limit(1);

        if (error) {
          console.error('❌ Erro ao buscar configurações do widget:', error);
          setHeroBackgroundResolved(true);
          setWidgetConfigPending(false);
          if (layoutFromUrl === undefined && tryonLayoutOverride === undefined) {
            setTryonLayout((p) => (p === 'pending' ? 'default' : p));
          }
          return;
        }

        if (configs && configs.length > 0) {
          console.log('✅ Configurações do widget carregadas:', configs[0]);
          const config = configs[0];

          // Atualizar estados locais com as configurações do banco
          if (typeof tryonEnabledProp !== 'boolean') {
            if (typeof config.tryon_enabled === 'boolean') {
              setTryOnEnabled(config.tryon_enabled);
            } else {
              setTryOnEnabled(true);
            }
          }
          if (config.store_logo && config.store_logo.trim() !== '') {
            console.log('✅ Atualizando localStoreLogo do banco:', config.store_logo);
            setLocalStoreLogo(config.store_logo);
          }
          if (config.primary_color) {
            setLocalPrimaryColor(config.primary_color);
          }

          if (layoutFromUrl === undefined && tryonLayoutOverride === undefined) {
            const rawLayout = (config as { tryon_layout?: string }).tryon_layout;
            const resolved: TryonLayoutMode = rawLayout === 'hero' ? 'hero' : rawLayout === 'sidebar' ? 'sidebar' : 'default';
            setTryonLayout(resolved);
            writeTryonLayoutToSession(effectiveShopDomain, resolved);
          }

          const heroBg = (config as { tryon_layout_background_image?: string }).tryon_layout_background_image;
          if (typeof heroBg === 'string') {
            setLocalHeroBackgroundImage(heroBg.trim());
          }
          setHeroBackgroundResolved(true);

          // Fonte de verdade do idioma: admin_locale salvo no Supabase.
          const adminLocale = normalizeWidgetLanguage(config.admin_locale);
          const resolvedColor = normalizeHexColor(config.primary_color);
          if (adminLocale) {
            console.log('🌍 Idioma definido via widget_configurations.admin_locale:', adminLocale);
            setCurrentLanguage(adminLocale);
            setLanguageResolved(true);
          }
          writeWidgetConfigToSession(effectiveShopDomain, {
            language: adminLocale || undefined,
            primaryColor: resolvedColor || undefined,
          });
          setWidgetConfigPending(false);
        } else {
          setWidgetConfigPending(false);
          if (
            layoutFromUrl === undefined &&
            tryonLayoutOverride === undefined &&
            !isTryonWidgetEmbedded()
          ) {
            setTryonLayout('default');
            writeTryonLayoutToSession(effectiveShopDomain, 'default');
          }
        }
      } catch (error) {
        console.error('❌ Erro ao buscar configurações:', error);
        setHeroBackgroundResolved(true);
        setWidgetConfigPending(false);
        if (
          layoutFromUrl === undefined &&
          tryonLayoutOverride === undefined &&
          !isTryonWidgetEmbedded()
        ) {
          setTryonLayout((p) => (p === 'pending' ? 'default' : p));
        }
      }
    };

    fetchWidgetConfig();
    // tryonLayoutOverride / layoutFromUrl: lidos no fecho; não re-fetch ao mudarem
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shop domain é a fonte de novo fetch
  }, [effectiveShopDomain, tryonEnabledProp]);

  useEffect(() => {
    // Nova loja/domínio: aguardar resolução do background hero de novo.
    setHeroBackgroundResolved(Boolean(tryonLayoutBackgroundImage && tryonLayoutBackgroundImage.trim() !== ''));
  }, [effectiveShopDomain, tryonLayoutBackgroundImage]);

  const resolveProductHandleForGallery = React.useCallback(() => {
    return (
      (localProductHandle || productHandle || inferProductHandleFromReferrer() || '').trim()
    );
  }, [localProductHandle, productHandle]);

  const mergeCatalogCollectionHandles = React.useCallback(
    (extra?: string[]) =>
      mergeShopifyCollectionHandles(
        collectionHandles,
        collectionHandle,
        hydratedCollectionHandlesRef.current,
        extra
      ),
    [collectionHandles, collectionHandle]
  );

  const ensureCatalogCollectionHandles = React.useCallback(async (): Promise<string[]> => {
    const fromEmbed = mergeCatalogCollectionHandles();
    if (fromEmbed.length > 0) return fromEmbed;

    const handle = resolveProductHandleForGallery();
    const { baseUrl, secret, isReady } = getOmafitCatalogRuntimeConfig();
    if (!handle || !isReady || !effectiveShopDomain || !publicId) return [];

    try {
      const { product, error } = await fetchOmafitProductByHandle({
        baseUrl,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        handle,
      });
      if (error || !product) return [];
      const fromApi = Array.isArray(product.collection_handles)
        ? product.collection_handles.map((h) => String(h || '').trim()).filter(Boolean)
        : [];
      if (fromApi.length > 0) {
        hydratedCollectionHandlesRef.current = fromApi;
        setHydratedCollectionHandles(fromApi);
        return mergeShopifyCollectionHandles(fromApi);
      }
    } catch (err) {
      console.warn('[Omafit] Falha ao obter coleções do produto:', err);
    }
    return [];
  }, [
    mergeCatalogCollectionHandles,
    resolveProductHandleForGallery,
    effectiveShopDomain,
    publicId,
  ]);

  const requestProductImagesFromParent = React.useCallback(() => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const handle = resolveProductHandleForGallery();
    window.parent.postMessage(
      { type: 'omafit-request-product-images', handle: handle || undefined },
      '*'
    );
  }, [resolveProductHandleForGallery]);

  const hydrateProductImagesFromApi = React.useCallback(async () => {
    const handle = resolveProductHandleForGallery();
    const { baseUrl, secret, isReady } = getOmafitCatalogRuntimeConfig();
    if (!handle || !isReady || !effectiveShopDomain || !publicId) {
      requestProductImagesFromParent();
      return;
    }

    const gen = ++productImagesFetchGenRef.current;
    try {
      const { product, error } = await fetchOmafitProductByHandle({
        baseUrl,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        handle,
      });
      if (gen !== productImagesFetchGenRef.current) return;
      if (error || !product) {
        requestProductImagesFromParent();
        return;
      }
      const imgs = mergeProductImageGallery(
        String(product.image_url || '').trim(),
        product.images?.length ? product.images : []
      );
      if (imgs.length > 1) {
        console.log('📸 Galeria via product-by-handle:', imgs.length);
        setApiProductImages(imgs);
      } else {
        requestProductImagesFromParent();
      }

      const title = String(product.title || '').trim();
      if (title) {
        setLocalProductName((prev) => (isGenericProductName(prev) ? title : prev));
        setProduct((prev) =>
          prev
            ? { ...prev, name: resolveDisplayProductName(title, prev.name) || prev.name }
            : prev
        );
      }

      const normalizedCatalog = normalizeProductCatalog(product.catalog);
      if (
        normalizedCatalog.sizes.length > 0 ||
        normalizedCatalog.colors.length > 0 ||
        normalizedCatalog.variants.length > 0
      ) {
        setProductCatalog(normalizedCatalog);
      }

      const collHandles = Array.isArray(product.collection_handles)
        ? product.collection_handles.map((h) => String(h || '').trim()).filter(Boolean)
        : [];
      if (collHandles.length > 0) {
        hydratedCollectionHandlesRef.current = collHandles;
        setHydratedCollectionHandles(collHandles);
        console.log('📦 Coleções do produto (product-by-handle):', collHandles.join(', '));
      }
    } catch (err) {
      console.warn('[Omafit] Falha ao carregar imagens do produto:', err);
      requestProductImagesFromParent();
    }
  }, [
    effectiveShopDomain,
    publicId,
    requestProductImagesFromParent,
    resolveProductHandleForGallery,
  ]);

  useEffect(() => {
    void hydrateProductImagesFromApi();
  }, [hydrateProductImagesFromApi]);

  useEffect(() => {
    if (availableImages.length > 1) return;
    void hydrateProductImagesFromApi();
  }, [availableImages.length, hydrateProductImagesFromApi]);

  useEffect(() => {
    if (step !== 'photo' || availableImages.length > 1) return;
    requestProductImagesFromParent();
    void hydrateProductImagesFromApi();
  }, [step, availableImages.length, hydrateProductImagesFromApi, requestProductImagesFromParent]);

  React.useEffect(() => {
    const decodedImage = safeDecodeGarmentImage(garmentImage);
    const images = mergeProductImageGallery(
      decodedImage,
      productImages,
      messageProductImages,
      apiProductImages
    );
    const gallery = images.length > 0 ? images : [decodedImage];
    const resolvedPageProductId = resolveShopifyProductIdFromPage(productId);

    setAvailableImages(gallery);
    setSelectedProductImage((prev) => {
      const keepIndex = gallery.findIndex((url) => galleryUrlsEqual(url, prev));
      return keepIndex >= 0 ? gallery[keepIndex] : gallery[0];
    });
    setCurrentImageIndex((prev) => {
      if (prev < gallery.length) return prev;
      return 0;
    });

    setProduct({
      id: resolvedPageProductId,
      name: productName,
      garment_image: gallery[0] || decodedImage,
      category: 'auto'
    });
  }, [garmentImage, productId, productName, productImages, messageProductImages, apiProductImages]);

  React.useEffect(() => {
    if (availableImages.length > 0) {
      setSelectedProductImage(availableImages[currentImageIndex]);
    }
  }, [currentImageIndex, availableImages]);

  // ═══════════════════════════════════════════════════════════════════
  // 🎯 SISTEMA DE RECOMENDAÇÃO DE TAMANHOS - ARQUITETURA EM 5 BLOCOS
  // ═══════════════════════════════════════════════════════════════════
  // 🔹 BLOCO 1: CAPTURA E VALIDAÇÃO DA FOTO (MediaPipe)
  //    → Executado ANTES desta função (em SizeCalculator.tsx)
  //    → Detecta keypoints, valida postura, extrai medidas em pixels
  //    → Normaliza e converte para centímetros reais
  //
  // 🔹 BLOCO 2: CONSTRUÇÃO DO MODELO CORPORAL
  //    → Aplica perfil corporal + IMC para refinar medidas
  //    → Corpo é modelado UMA VEZ, SEM aplicar fit
  //
  // 🔹 BLOCO 3: CONFIGURAÇÃO DO PRODUTO
  //    → Identifica tipo de peça, tabela, pesos de medidas
  //
  // 🔹 BLOCO 4: CÁLCULO DE COMPATIBILIDADE
  //    → Compara corpo com cada tamanho
  //    → Aplica FIT na COMPARAÇÃO (não no corpo)
  //
  // 🔹 BLOCO 5: ZONA LIMÍTROFE (DESEMPATE)
  //    → Detecta scores próximos e usa fit como desempate
  // ═══════════════════════════════════════════════════════════════════

  const calculateRecommendedSize = (measurements: SizeCalculatorData | any, chart: SizeChartEntry[]) => {
    const height = Number(measurements?.height) || 0;
    const weight = Number(measurements?.weight) || 0;
    const gender = measurements?.gender === 'female' ? 'female' : 'male';
    const photoUsed = Boolean(measurements?.photo_used) || measurements?.measurement_method === 'photo+imc';
    const estimate = estimateBody({
      heightCm: height > 0 ? height : 170,
      weightKg: weight > 0 ? weight : 70,
      gender,
      ageYears: typeof measurements?.ageYears === 'number' ? measurements.ageYears : null,
      bodyTypeIndex: measurements?.bodyTypeIndex,
      collectionType: localCollectionType || 'upper',
    });
    if (photoUsed && Number(measurements?.chest) > 0 && Number(measurements?.waist) > 0 && Number(measurements?.hip) > 0) {
      const uncertainty = measurements.uncertainty_cm || {};
      estimate.method = 'photo+imc';
      estimate.photoUsed = true;
      estimate.quality = {
        accepted: true,
        flags: Array.isArray(measurements.quality_flags) ? measurements.quality_flags : [],
        retakeMessage: null,
      };
      const take = (key: 'chest' | 'waist' | 'hip' | 'shoulder', value: number) => {
        if (!(value > 0)) return;
        estimate.measurements[key] = {
          cm: value,
          uncertaintyCm: Number(uncertainty[key]) > 0 ? Number(uncertainty[key]) : estimate.measurements[key].uncertaintyCm,
        };
      };
      take('chest', Number(measurements.chest));
      take('waist', Number(measurements.waist));
      take('hip', Number(measurements.hip));
      take('shoulder', Number(measurements.shoulder ?? measurements.shoulder_width));
    }
    const lengthRef = resolveBodyLengthReference({
      heightCm: height > 0 ? height : estimate.heightCm,
      gender,
      collectionType: localCollectionType || 'upper',
      legLengthCm: Number(measurements?.legLength) > 0 ? Number(measurements.legLength) : undefined,
      torsoLengthCm: Number(measurements?.torsoLength) > 0 ? Number(measurements.torsoLength) : undefined,
    });
    const recommendation = recommendSize({
      estimate,
      chart,
      fitIndex: measurements?.fitIndex,
      elasticity: localCollectionElasticity,
      weights: measurementWeights,
      length: { cm: lengthRef.valueCm, uncertaintyCm: Math.max(3, lengthRef.valueCm * 0.08) },
      locale: currentLanguage,
      photoAttemptFailed: Boolean(measurements?.retake_message) && !photoUsed,
    });
    setFinalBodyMeasurements({
      chest: Math.round(estimate.measurements.chest.cm * 10) / 10,
      waist: Math.round(estimate.measurements.waist.cm * 10) / 10,
      hip: Math.round(estimate.measurements.hip.cm * 10) / 10,
    });
    setConfidenceLevel(recommendation.mode === 'single' ? 'high' : recommendation.mode === 'between' ? 'medium' : 'low');
    setConfidenceScore(recommendation.probabilities[0]?.probability ?? 0);
    sizeRecommendationRef.current = recommendation;
    shopperChosenSizeRef.current = null;
    setPendingSizeChoice(null);
    setSizeRecommendation(recommendation);
    const chosen = recommendation.mode === 'single' ? recommendation.primarySize : null;
    tryOnAlgorithmSizeRef.current = chosen;
    console.log('✅ Recomendação:', recommendation.mode, recommendation.fullText);
    return {
      size: chosen,
      measurements: {
        chest: estimate.measurements.chest.cm,
        waist: estimate.measurements.waist.cm,
        hip: estimate.measurements.hip.cm,
        shoulder: estimate.measurements.shoulder.cm,
      },
      uncertaintyCm: {
        chest: Math.round(estimate.measurements.chest.uncertaintyCm * 10) / 10,
        waist: Math.round(estimate.measurements.waist.uncertaintyCm * 10) / 10,
        hip: Math.round(estimate.measurements.hip.uncertaintyCm * 10) / 10,
        shoulder: Math.round(estimate.measurements.shoulder.uncertaintyCm * 10) / 10,
      },
      recommendation,
    };
  };

  const handleCalculatorContinueWithoutPhoto = (data: SizeCalculatorData) => {
    const cleanData: SizeCalculatorData = {
      gender: data.gender,
      height: data.height,
      weight: data.weight,
      bodyType: data.bodyType,
      fit: data.fit,
      bodyTypeIndex: data.bodyTypeIndex,
      fitIndex: data.fitIndex,
      ageYears: data.ageYears,
      confirmedAdult: data.confirmedAdult,
    };
    skipFormOnlySizingPayloadRef.current = cleanData;
    formOnlySizingAfterChartRef.current = true;
    invalidatePreparedModelAssets();
    revokePreviewObjectUrl();
    setModelImage(null);
    setImagePreview(null);
    setFinalBodyMeasurements(null);
    setResult(null);
    anchorPdpGarmentDisplayRef.current = null;
    tryOnSubmitMetaRef.current = null;
    setPredictionId(null);
    setError('');
    setLoading(false);
    setSizeData(cleanData);
    setFormOnlySizingRequestSeq((n) => n + 1);
  };

  const {
    shopperProfileLoading,
    showRestorePrompt,
    shopperSaveConsent,
    shopperProfileSaving,
    shopperSaveError,
    shopperForgetting,
    whatsappPhone,
    setWhatsappPhone,
    whatsappConsent,
    setWhatsappConsent,
    whatsappPhotoConsent,
    setWhatsappPhotoConsent,
    whatsappSaving,
    whatsappSaved,
    whatsappRevoking,
    whatsappError,
    setWhatsappDismissed,
    handleAcceptShopperRestore,
    handleUpdateShopperMeasurements,
    handleForgetShopperProfile,
    handleShopperSaveConsentChange,
    handleDismissShopperSave,
    shouldShowShopperSavePrompt,
    shopperSavePromptShowsSaved,
    shouldShowWhatsappOptIn,
    shouldShowWhatsappManage,
    handleSaveWhatsappOptIn,
    handleRevokeWhatsappOptIn,
    resetShopperUi,
  } = useShopperProfileController({
    t,
    effectiveShopDomain,
    publicId,
    publicIdRef,
    shopperDeviceId: shopperDeviceIdProp,
    whatsappMarketingEnabled,
    tryOnEnabled,
    sizeData,
    setSizeData,
    setStep,
    chartGenderScope,
    defaultGender,
    recommendedSize,
    calculatedSize,
    result,
    analyticsSessionId,
    localProductHandle,
    productHandle,
    sessionModelImageUrlRef,
    setError,
    step,
    loadShopperProfileRef,
    tryonHistoryRecordedRef,
    onContinueWithoutPhoto: handleCalculatorContinueWithoutPhoto,
  });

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
  const effectiveCaptureEmailEnabled =
    typeof captureEmailEnabledProp === 'boolean' ? captureEmailEnabledProp : captureEmailEnabledState;
  const effectiveCaptureWhatsappEnabled =
    typeof captureWhatsappEnabledProp === 'boolean' ? captureWhatsappEnabledProp : captureWhatsappEnabledState;
  const shopperCaptureDisabled = !effectiveCaptureEmailEnabled && !effectiveCaptureWhatsappEnabled;
  const shopperAccountResolvedRef = useRef(false);
  const verifiedShopperFirstNameRef = useRef<string | null>(null);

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
    verifiedShopperFirstNameRef.current = sanitizeShopperFirstName(verifiedShopperAccount?.first_name);
    if (verifiedShopperAccount || shopperAccountSkipped || shopperCaptureDisabled) {
      shopperAccountResolvedRef.current = true;
      if (shopperCaptureDisabled && resultReadyPendingAccount) {
        setResultReadyPendingAccount(false);
        setStep('result');
      }
    }
  }, [verifiedShopperAccount, shopperAccountSkipped, shopperCaptureDisabled, resultReadyPendingAccount]);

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
    const loadSizeChart = async () => {
      console.log('🔍 ===== TRYON WIDGET: CARREGANDO SIZE CHART =====');

      const finalizeFormOnlyIfPending = (chartRows: SizeChartEntry[]) => {
        if (!formOnlySizingAfterChartRef.current) return;
        const payload = skipFormOnlySizingPayloadRef.current;
        formOnlySizingAfterChartRef.current = false;
        skipFormOnlySizingPayloadRef.current = null;
        if (!payload?.gender) return;
        const sizeResult = calculateRecommendedSize(payload, chartRows);
        const size = sizeResult?.size ?? null;
        tryOnAlgorithmSizeRef.current = size;
        setRecommendedSize(size);
        setCalculatedSize(size);
        setStep('result');
      };

      if (!sizeData?.gender) {
        console.log('❌ BLOQUEADO: Não há gender no sizeData');
        console.log('   - sizeData completo:', sizeData);
        return;
      }

      if (!effectiveShopDomain) {
        console.log('❌ BLOQUEADO: Não há shopDomain');
        finalizeFormOnlyIfPending([]);
        return;
      }

      // SEMPRE usar o gender escolhido pelo usuário no widget
      const searchGender = sizeData.gender;

      const candidateHandles = Array.from(
        new Set(
          [...(collectionHandles || []), collectionHandle]
            .map((h) => String(h || '').trim())
            .filter(Boolean)
        )
      );
      let handleForChart = (collectionHandle || '').trim();
      if (candidateHandles.length > 0 && effectiveShopDomain) {
        const ordered = sortHandlesBySpecificityDesc(candidateHandles);
        const resolvedWithChart = await resolveCollectionHandleWithSavedSizeChart(
          supabase,
          effectiveShopDomain,
          ordered,
          searchGender
        );
        if (resolvedWithChart) {
          handleForChart = resolvedWithChart;
          console.log(
            '🧭 collection_handle usado (mais específico entre os que têm size chart salva):',
            resolvedWithChart
          );
        }
      }

      console.log('📊 Parâmetros de busca no TryOnWidget:');
      console.log('   - Gender escolhido pelo usuário (sizeData):', sizeData.gender);
      console.log('   - Default Gender (props, não usado na busca):', defaultGender);
      console.log('   - Shop Domain:', effectiveShopDomain);
      console.log('   - Collection ID (UUID interno):', collectionId || 'null');
      console.log('   - Collection Handle (prop):', collectionHandle || 'null (tabela global)');
      console.log('   - Handles candidatos (Shopify):', candidateHandles.length ? candidateHandles.join(', ') : '(nenhum)');
      console.log('   - Collection handle efetivo (busca):', handleForChart || 'null (tabela global / collection_id)');
      console.log('   - Product ID:', productId);
      console.log('   - Product Handle:', localProductHandle || productHandle || 'null');
      console.log('   - 🎯 Gender FINAL para busca (sempre do usuário):', searchGender);

      try {
        // Cascata: produto → coleção → padrão; gender → unisex
        console.log('🔍 ===== BUSCANDO SIZE_CHART =====');
        const effectiveProductHandle = (localProductHandle || productHandle || '').trim();
        console.log('   cascade product → collection → default');
        console.log('   product_handle:', effectiveProductHandle || '(vazio)');
        console.log('   collection_handle:', handleForChart || '(vazio)');
        console.log('   gender:', searchGender);

        const { record: sizeChartRecord, error: chartError } = await resolveSizeChartRecord(supabase, {
          shopDomain: effectiveShopDomain,
          gender: searchGender,
          productHandle: effectiveProductHandle,
          collectionHandle: handleForChart,
          collectionId,
        });

        if (chartError) {
          console.error('❌ Erro ao buscar size_chart:', chartError);
          finalizeFormOnlyIfPending([]);
          return;
        }

        console.log('📊 Resultado da busca de size_chart:');
        if (sizeChartRecord) {
          console.log('✅ SIZE_CHART ENCONTRADO:');
          console.log('   - ID:', sizeChartRecord.id);
          console.log('   - Product Handle:', sizeChartRecord.product_handle || 'null');
          console.log('   - Collection Handle:', sizeChartRecord.collection_handle || 'null (global)');
          console.log('   - Gender:', sizeChartRecord.gender);
          console.log('   - Shop Domain:', sizeChartRecord.shop_domain);
        } else {
          console.log('❌ SIZE_CHART NÃO ENCONTRADO');
        }

        let sizeChartData: any[] | null = null;

        // Definir measurement weights baseado no collectionType
        if (collectionType && ['upper', 'lower', 'full'].includes(collectionType)) {
          console.log('⚖️ Usando collectionType da prop:', collectionType);
          const defaultWeights = {
            'upper': { Busto: 2.0, Peito: 2.0, Cintura: 1.0, Quadril: 1.0, Comprimento: 1.0, Ombro: 1.0 },
            'lower': { Busto: 1.0, Peito: 1.0, Cintura: 2.0, Quadril: 2.0, Comprimento: 1.0, Tornozelo: 1.0 },
            'full': { Busto: 1.0, Peito: 1.0, Cintura: 1.0, Quadril: 1.0, Comprimento: 1.0, Ombro: 1.0 }
          };
          const weights = defaultWeights[collectionType];
          setMeasurementWeights(weights);
          console.log('✅ Pesos aplicados pelo collectionType:', weights);
        }

        if (sizeChartRecord) {
          // 1) Preferir size_chart_entries (normalizado)
          console.log('🔍 ===== BUSCANDO SIZE_CHART_ENTRIES =====');
          console.log('   WHERE size_chart_id =', sizeChartRecord.id);

          const { data: entries, error: entriesError } = await supabase
            .from('size_chart_entries')
            .select('size_name, measurements, bust, waist, hips, order')
            .eq('size_chart_id', sizeChartRecord.id)
            .order('order', { ascending: true });

          if (entriesError) {
            console.warn('⚠️ Erro ao buscar entries (tentando coluna sizes):', entriesError);
          }

          if (entries && entries.length > 0) {
            sizeChartData = entries.map((entry: any) => {
              let measurements = entry.measurements || {};
              if (Object.keys(measurements).length === 0) {
                measurements = {
                  bust: entry.bust,
                  waist: entry.waist,
                  hips: entry.hips
                };
              }

              return {
                size: entry.size_name,
                peito: measurements.peito?.toString() || measurements.bust?.toString() || measurements.chest?.toString(),
                chest: measurements.peito?.toString() || measurements.bust?.toString() || measurements.chest?.toString(),
                cintura: measurements.cintura?.toString() || measurements.waist?.toString(),
                waist: measurements.cintura?.toString() || measurements.waist?.toString(),
                quadril: measurements.quadril?.toString() || measurements.hips?.toString() || measurements.hip?.toString(),
                hip: measurements.quadril?.toString() || measurements.hips?.toString() || measurements.hip?.toString(),
                comprimento: measurements.comprimento?.toString() || measurements.length?.toString(),
                length: measurements.comprimento?.toString() || measurements.length?.toString()
              };
            });
            console.log('✅ SIZE_CHART_DATA via entries:', sizeChartData.length, 'tamanhos');
          }

          // 2) Fallback: coluna JSONB sizes (fonte do admin Shopify)
          if (!sizeChartData || sizeChartData.length === 0) {
            sizeChartData = mapSizeChartSizesToEntries(sizeChartRecord.sizes);
            if (sizeChartData.length > 0) {
              console.log('✅ SIZE_CHART_DATA via coluna sizes:', sizeChartData.length, 'tamanhos');
            }
          }
        }

        if (sizeChartData && sizeChartData.length > 0) {
          setSizeChart(sizeChartData);
          console.log('✅ setSizeChart() chamado com sucesso');
          console.log('   - Tamanhos disponíveis:', sizeChartData.map((s: any) => s.size).join(', '));
          console.log('⏳ Aguardando foto do usuário para calcular tamanho com MediaPipe...');
        } else {
          console.log('❌ PROBLEMA: Nenhum chart encontrado!');
          console.log('   - Shop Domain:', effectiveShopDomain);
          console.log('   - Collection Handle (Shopify):', handleForChart || collectionHandle || 'null');
          console.log('   - Collection ID (UUID):', collectionId || 'null');
          console.log('   - Gender:', searchGender);
          console.log('   - Tentou unisex: Sim');
          console.log('   ⚠️ AÇÃO: Verifique se a tabela existe no banco com esses critérios');
        }

        const chartRowsForFinalize: SizeChartEntry[] =
          sizeChartData && sizeChartData.length > 0 ? sizeChartData : [];
        finalizeFormOnlyIfPending(chartRowsForFinalize);
      } catch (error) {
        console.error('❌ ERRO CRÍTICO ao carregar size chart:', error);
        finalizeFormOnlyIfPending([]);
      }

      console.log('🔍 ===== FIM DO CARREGAMENTO DE SIZE CHART =====');
    };

    loadSizeChart();
  }, [
    sizeData?.gender,
    formOnlySizingRequestSeq,
    effectiveShopDomain,
    collectionId,
    collectionHandle,
    collectionHandles?.join(','),
    localProductHandle,
    productHandle,
  ]);

const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
  const file = e.target.files?.[0];
  if (file) {
    console.log('📸 Arquivo selecionado:', file.name, file.size, 'bytes');

    if (file.size > 5 * 1024 * 1024) {
      setError(t('maxFileSize'));
      return;
    }

    if (!file.type.startsWith('image/')) {
      setError(t('onlyImages'));
      return;
    }

    invalidatePreparedModelAssets();
    setModelImage(file);
    const jobId = activeModelImageJobRef.current;
    revokePreviewObjectUrl();
    const previewObjectUrl = URL.createObjectURL(file);
    previewObjectUrlRef.current = previewObjectUrl;

    if (activeModelImageJobRef.current === jobId) {
      setImagePreview(previewObjectUrl);
      setError('');
      console.log('📍 Upload concluído — iniciando try-on (sem passo de confirmação)');
      void handleSubmit(file);
    }
  }
};

const validatePhotoForCollection = (
  landmarks: Array<{ x: number; y: number; z: number; visibility?: number }>,
  collectionTypeToValidate: 'upper' | 'lower' | 'full' = localCollectionType || 'upper'
): { valid: boolean; message?: string } => {
  const getPoint = (index: number) => landmarks[index];
  const hasPoint = (index: number, minVisibility: number = 0.25) =>
    !!getPoint(index) && (getPoint(index).visibility ?? 0) >= minVisibility;

  const noPoseMessage = {
    pt: 'Não conseguimos detectar seu corpo na foto. Envie outra imagem com melhor iluminação e enquadramento.',
    es: 'No pudimos detectar tu cuerpo en la foto. Envía otra imagen con mejor iluminación y encuadre.',
    en: 'We could not detect your body in the photo. Please upload another image with better lighting and framing.'
  };

  if (!landmarks || landmarks.length < 29) {
    return { valid: false, message: noPoseMessage[currentLanguage] };
  }

  const nose = getPoint(0);
  const leftShoulder = getPoint(11);
  const rightShoulder = getPoint(12);
  const leftHip = getPoint(23);
  const rightHip = getPoint(24);
  const leftKnee = getPoint(25);
  const rightKnee = getPoint(26);
  const leftAnkle = getPoint(27);
  const rightAnkle = getPoint(28);

  const avgShoulderY = ((leftShoulder?.y ?? 0) + (rightShoulder?.y ?? 0)) / 2;
  const avgHipY = ((leftHip?.y ?? 0) + (rightHip?.y ?? 0)) / 2;
  const avgKneeY = ((leftKnee?.y ?? 0) + (rightKnee?.y ?? 0)) / 2;
  const avgAnkleY = ((leftAnkle?.y ?? 0) + (rightAnkle?.y ?? 0)) / 2;

  const messagesByType = {
    upper: {
      pt: 'Para peças superiores, envie uma foto frontal com cabeça, ombros e tronco visíveis (até a cintura/quadril).',
      es: 'Para prendas superiores, envía una foto frontal con cabeza, hombros y torso visibles (hasta cintura/cadera).',
      en: 'For upper garments, upload a front-facing photo with head, shoulders, and torso visible (down to waist/hips).'
    },
    lower: {
      pt: 'Para peças inferiores, envie uma foto frontal mostrando quadril, joelhos e pernas completas até os tornozelos/pés.',
      es: 'Para prendas inferiores, envía una foto frontal mostrando cadera, rodillas y piernas completas hasta tobillos/pies.',
      en: 'For lower garments, upload a front-facing photo showing hips, knees, and full legs down to ankles/feet.'
    },
    full: {
      pt: 'Para peças de corpo inteiro, envie uma foto frontal de corpo inteiro (da cabeça aos pés).',
      es: 'Para prendas de cuerpo completo, envía una foto frontal de cuerpo entero (de la cabeza a los pies).',
      en: 'For full-body garments, upload a full front-facing body photo (head to feet).'
    }
  };

  if (collectionTypeToValidate === 'upper') {
    const requiredPointsVisible =
      hasPoint(0, 0.2) &&
      hasPoint(11, 0.2) &&
      hasPoint(12, 0.2) &&
      hasPoint(23, 0.2) &&
      hasPoint(24, 0.2);

    const torsoSpan = avgHipY - avgShoulderY;
    const torsoLooksValid = torsoSpan > 0.05 && avgShoulderY < avgHipY + 0.1;

    if (!requiredPointsVisible || !torsoLooksValid) {
      return { valid: false, message: messagesByType.upper[currentLanguage] };
    }
  } else if (collectionTypeToValidate === 'lower') {
    const requiredPointsVisible =
      hasPoint(23, 0.2) &&
      hasPoint(24, 0.2) &&
      hasPoint(25, 0.2) &&
      hasPoint(26, 0.2) &&
      hasPoint(27, 0.2) &&
      hasPoint(28, 0.2);

    const legSpan = avgAnkleY - avgHipY;
    const legLooksValid = legSpan > 0.10 && avgHipY < avgAnkleY + 0.15;

    if (!requiredPointsVisible || !legLooksValid) {
      return { valid: false, message: messagesByType.lower[currentLanguage] };
    }
  } else {
    const requiredPointsVisible =
      hasPoint(0, 0.2) &&
      hasPoint(11, 0.2) &&
      hasPoint(12, 0.2) &&
      hasPoint(23, 0.2) &&
      hasPoint(24, 0.2) &&
      hasPoint(27, 0.2) &&
      hasPoint(28, 0.2);

    const fullSpan = avgAnkleY - (nose?.y ?? 0);
    const fullBodyLooksValid = fullSpan > 0.30 && (nose?.y ?? 1) < avgAnkleY + 0.2;

    if (!requiredPointsVisible || !fullBodyLooksValid) {
      return { valid: false, message: messagesByType.full[currentLanguage] };
    }
  }

  return { valid: true };
};

  const clearEmbedTryOnChatLoading = () => {
    if (!embedTryOnInChatActiveRef.current) return;
    embedTryOnInChatActiveRef.current = false;
    setTryOnLoadingInChat(false);
  };

  /** Após erro no try-on: volta à foto ou mantém no resultado (fluxo embutido no chat). */
  const leaveTryOnErrorStep = () => {
    pendingEmbedTryOnChatCompletionRef.current = false;
    if (embedTryOnInChatActiveRef.current) {
      embedTryOnInChatActiveRef.current = false;
      setTryOnLoadingInChat(false);
      setStep('result');
    } else {
      setStep('photo');
    }
  };

  /** Dispara catalog-search Omafit para o mesmo query do fluxo add_to_cart (em paralelo ao job de try-on). */
  const beginStylistCatalogPrefetch = React.useCallback(() => {
    if (!stylistEnabled) return;
    const { baseUrl: omafitBase, secret: omafitSecret, isReady } = getOmafitCatalogRuntimeConfig();
    const hasShopDomain = Boolean(String(effectiveShopDomain || '').trim());
    const hasPublicId = Boolean(String(publicId || '').trim());
    if (!isReady || !omafitBase || !omafitSecret || !hasShopDomain || !hasPublicId) return;

    const collectionHandlesLine = mergeCatalogCollectionHandles().join(', ');
    const ctx = collectionHandlesLine ? ` | coleções Shopify: ${collectionHandlesLine}` : '';
    const autoQuery = [
      `Combinar outfit com ${localProductName || 'esta peça'}`,
      localProductDescription,
      `Coleção tipo ${localCollectionType || 'upper'}`,
      'calça jeans casaco camisa calçado acessórios cores neutras',
    ]
      .filter((s) => String(s || '').trim())
      .join(' | ') + ctx;

    stylistCatalogPrefetchPromiseRef.current = (async () => {
      const handles = await ensureCatalogCollectionHandles();
      const brief = buildStylistBrief({
        shopDomain: effectiveShopDomain,
        userMessage: autoQuery,
        shopperGender: sizeData?.gender || 'unisex',
        chartGenderScope,
        storeProfile:
          stylistStoreProfileRef.current ?? fallbackStoreProfile(chartGenderScope),
        excludeHandles: [(localProductHandle || productHandle || '').trim().toLowerCase()].filter(
          Boolean
        ),
      });
      const res = await fetchOmafitCatalogSearch({
        baseUrl: omafitBase,
        secret: omafitSecret,
        shopDomain: effectiveShopDomain,
        publicId,
        userMessage: autoQuery,
        excludeHandle: (localProductHandle || productHandle || '').trim(),
        productName: localProductName,
        collectionType: localCollectionType || 'upper',
        shopperGender: sizeData?.gender || 'unisex',
        chartGenderScope,
        collectionHandles: handles,
        stylistBrief: brief,
      });
      return res.candidates;
    })().catch(() => []);
  }, [
    effectiveShopDomain,
    publicId,
    ensureCatalogCollectionHandles,
    mergeCatalogCollectionHandles,
    localProductHandle,
    productHandle,
    localProductName,
    localProductDescription,
    localCollectionType,
    sizeData?.gender,
    chartGenderScope,
    stylistEnabled,
  ]);

const handleSubmit = async (
  modelFileOverride?: File | null,
  tryOnOpts?: {
    embedTryOnInChat?: boolean;
    /** Evita estado React stale ao disparar try-on logo após trocar para produto sugerido (Omafit). */
    overrideGarmentImageUrl?: string;
    overrideProductId?: string;
    overrideProductName?: string;
    /** upper / lower / full alinhado ao produto sugerido (evita mesmo modelo/payload da PDP). */
    overrideCollectionType?: 'upper' | 'lower' | 'full';
    /**
     * Usa o último resultado do try-on como imagem da «pessoa» (cadeia 2.º/3.º experimento).
     * MediaPipe recalcula medidas na nova imagem; validação de foto mais permissiva (render sintético).
     */
    priorTryOnOutputAsPerson?: boolean;
    priorTryOnOutputUrl?: string | null;
    /** Try-on em camadas: usa a foto original mesmo havendo resultado anterior. */
    forceOriginalPersonPhoto?: boolean;
  }
) => {
  let modelFile: File | null = modelFileOverride ?? modelImage ?? null;

  const priorTryOnUrl = resolvePriorTryOnBaseUrl(
    tryOnOpts?.priorTryOnOutputUrl ?? chainTryOnOutputUrlRef.current,
    resultImage,
  );
  const usePriorTryOnOutput =
    Boolean(tryOnOpts?.priorTryOnOutputAsPerson) &&
    Boolean(priorTryOnUrl) &&
    !tryOnOpts?.forceOriginalPersonPhoto;

  if (usePriorTryOnOutput && priorTryOnUrl) {
    invalidatePreparedModelAssets();
    try {
      modelFile = await fetchUrlAsTryOnModelFile(priorTryOnUrl);
    } catch (fetchErr) {
      console.error('❌ Imagem encadeada do try-on:', fetchErr);
      const chainErr =
        currentLanguage === 'es'
          ? 'No pudimos cargar tu último resultado de prueba. Intenta de nuevo.'
          : currentLanguage === 'en'
            ? 'Could not load your last try-on image. Please try again.'
            : 'Não foi possível carregar o último resultado do try-on. Tente novamente.';
      if (layeredTryOnRef.current?.settle) {
        layeredTryOnRef.current.settle(null);
        setLoading(false);
        return;
      }
      setError(chainErr);
      setLoading(false);
      leaveTryOnErrorStep();
      return;
    }
  }

  const relaxPoseForChain = usePriorTryOnOutput;

  if (!modelFile || !product) {
    if (layeredTryOnRef.current?.settle) {
      layeredTryOnRef.current.settle(null);
      return;
    }
    setError(t('selectProductAndPhoto'));
    return;
  }

  setLoading(true);
  embedTryOnInChatActiveRef.current = Boolean(tryOnOpts?.embedTryOnInChat);
  pendingEmbedTryOnChatCompletionRef.current = embedTryOnInChatActiveRef.current;
  if (embedTryOnInChatActiveRef.current) {
    setTryOnLoadingInChat(true);
  } else {
    setStep('processing');
  }
  setError('');
  setProcessingMessage(layeredTryOnRef.current ? t('layeredTryOnLoading') : t('sendingImages'));

  try {
    const resolvedGarmentImageUrlRaw =
      (tryOnOpts?.overrideGarmentImageUrl && String(tryOnOpts.overrideGarmentImageUrl).trim()) ||
      selectedProductImage ||
      product.garment_image;
    const resolvedProductId =
      (tryOnOpts?.overrideProductId && String(tryOnOpts.overrideProductId).trim()) || String(product.id);
    const resolvedProductName =
      (tryOnOpts?.overrideProductName && String(tryOnOpts.overrideProductName).trim()) || product.name;

    const resolvedCollectionType: 'upper' | 'lower' | 'full' =
      tryOnOpts?.overrideCollectionType ?? localCollectionType ?? 'upper';

    tryOnSubmitMetaRef.current = { productName: resolvedProductName };

    const currentJobId = activeModelImageJobRef.current;
    const optimizedImage = preparedModelImageRef.current
      ?? await (modelImagePreparationPromiseRef.current ||
        startModelImagePreparation(modelFile, currentJobId, resolvedCollectionType, relaxPoseForChain));

    if (!optimizedImage || activeModelImageJobRef.current !== currentJobId) {
      throw new Error(t('processingError'));
    }

    const modelImageUploadPromise = modelImageUploadPromiseRef.current
      || startModelImageUploadPreparation(optimizedImage, modelFile.name || 'tryon-model.jpg', currentJobId);

    console.log('🗜️ Imagem do modelo otimizada:', {
      originalSizeBytes: modelFile.size,
      optimizedSizeBytes: optimizedImage.blob.size,
      width: optimizedImage.width,
      height: optimizedImage.height,
    });

    // 🎯 DETECTAR LANDMARKS COM MEDIAPIPE (FRONTEND)
    let detectedLandmarks = null;
    let detectedMeasurements = null;

    const preparedPoseAnalysis = preparedPoseAnalysisRef.current
      ?? await (posePreparationPromiseRef.current ||
        startPosePreparation(optimizedImage, currentJobId, resolvedCollectionType, relaxPoseForChain));

    if (activeModelImageJobRef.current !== currentJobId) {
      throw new Error(t('processingError'));
    }

    if (preparedPoseAnalysis?.validationMessage) {
      console.warn('⚠️ Foto reprovada no validador contextual:', resolvedCollectionType);
      if (layeredTryOnRef.current?.settle) {
        layeredTryOnRef.current.settle(null);
        setLoading(false);
        return;
      }
      setError(preparedPoseAnalysis.validationMessage);
      setLoading(false);
      leaveTryOnErrorStep();
      return;
    }

    if (preparedPoseAnalysis?.detectedLandmarks?.length) {
      console.log('✅ Reutilizando landmarks pré-processados do upload');
      detectedLandmarks = preparedPoseAnalysis.detectedLandmarks;
      detectedMeasurements = preparedPoseAnalysis.detectedMeasurements;
      console.log('✅ Medidas reutilizadas do pré-processamento:', detectedMeasurements);
    } else if (preparedPoseAnalysis?.mediapipeError || mediapipeError) {
      console.warn('⚠️ MediaPipe indisponível no navegador — seguindo com estimativa IMC (sem detecção no servidor):', {
        mediapipeLoading,
        mediapipeError: preparedPoseAnalysis?.mediapipeError || mediapipeError,
      });
    } else {
      console.warn('⚠️ Nenhuma pose detectada na foto — seguindo com estimativa IMC (sem detecção no servidor)');
    }

    // 🔹 Altura/peso obrigatórios para gerar try-on; com try-on desativado só precisamos de registar sessão (track-footwear-tryon).
    if (tryOnEnabled !== false) {
      if (!sizeData || !sizeData.height || !sizeData.weight) {
        if (layeredTryOnRef.current?.settle) {
          layeredTryOnRef.current.settle(null);
          setLoading(false);
          return;
        }
        console.error('❌ ERRO: Dados do usuário incompletos!');
        console.error('   sizeData completo:', sizeData);
        console.error('   height:', sizeData?.height);
        console.error('   weight:', sizeData?.weight);
        setError(t('requiredBodyData'));
        setLoading(false);
        leaveTryOnErrorStep();
        return;
      }
    }

    const detectedRecord = (detectedMeasurements ?? null) as Record<string, unknown> | null;
    const hasDetectedBodyMeasurements = Boolean(
      detectedRecord &&
      Number(detectedRecord.chest) > 0 &&
      Number(detectedRecord.waist) > 0 &&
      Number(detectedRecord.hip) > 0
    );

    const measurementsForProvisionalCalc = detectedRecord && hasDetectedBodyMeasurements
      ? {
          ...sizeData,
          chest: Number(detectedRecord.chest),
          waist: Number(detectedRecord.waist),
          hip: Number(detectedRecord.hip),
          shoulder: Number(detectedRecord.shoulder_width ?? detectedRecord.shoulderWidth ?? 0) || undefined,
          legLength: Number(detectedRecord.legLength ?? 0) || undefined,
          torsoLength: Number(detectedRecord.torsoLength ?? 0) || undefined,
          measurement_method: detectedRecord.measurement_method,
          photo_used: detectedRecord.photo_used,
          uncertainty_cm: detectedRecord.uncertainty_cm,
          quality_flags: detectedRecord.quality_flags,
          retake_message: detectedRecord.retake_message,
          confidence: detectedRecord.confidence,
          ageYears: (sizeData as { ageYears?: number } | null)?.ageYears,
        }
      : ((sizeData as any) || {});

    if (hasDetectedBodyMeasurements) {
      console.log('✅ Provisional size usando medidas reais detectadas (pré-processamento):', {
        chest: measurementsForProvisionalCalc.chest,
        waist: measurementsForProvisionalCalc.waist,
        hip: measurementsForProvisionalCalc.hip,
        method: detectedMeasurements.measurement_method || 'desconhecido',
      });
    }

    const provisionalResult = calculateRecommendedSize(measurementsForProvisionalCalc as any, sizeChart);
    const provisionalSize = provisionalResult?.size ?? null;

    tryOnAlgorithmSizeRef.current = provisionalSize;

    setRecommendedSize(provisionalSize);
    setCalculatedSize(provisionalSize);

    const uploadedModelImageUrl = await modelImageUploadPromise;
    if (uploadedModelImageUrl) {
      sessionModelImageUrlRef.current = uploadedModelImageUrl;
    }

    const trackGarmentMediapipeSession = async () => {
      const supabaseUrl = getSupabaseProjectUrl();
      const supabaseAnonKey = getSupabaseAnonKey();
      if (!publicId || !supabaseUrl || !supabaseAnonKey || !product) {
        console.warn('⚠️ Não foi possível registar sessão de medição (publicId/Supabase/produto ausente).');
        return;
      }
      try {
        const trackPayload = {
          session_id: analyticsSessionId,
          track_usage: true,
          public_id: publicId,
          shop_domain: effectiveShopDomain || null,
          shop_name: localStoreName || null,
          product_id: resolvedProductId,
          product_name: resolvedProductName,
          collection_handle: collectionHandle || null,
          model_image: uploadedModelImageUrl || 'garment-widget-mediapipe',
          user_measurements: {
            measurement_type: 'garment',
            recommended_size: provisionalSize,
            measurement_method: (measurementsForProvisionalCalc as { photo_used?: boolean }).photo_used ? 'photo+imc' : 'imc_only',
            recommendation_mode: provisionalResult?.recommendation.mode ?? null,
            recommendation_probability: provisionalResult?.recommendation.probabilities[0]?.probability ?? null,
            fit_breakdown: provisionalResult?.recommendation.breakdown ?? null,
            gender: sizeData?.gender || 'unisex',
            height: sizeData?.height ?? null,
            weight: sizeData?.weight ?? null,
            body_type_index: sizeData?.bodyTypeIndex ?? 0,
            fit_preference_index: sizeData?.fitIndex ?? 0,
            chest: measurementsForProvisionalCalc?.chest,
            waist: measurementsForProvisionalCalc?.waist,
            hip: measurementsForProvisionalCalc?.hip,
            mediapipe_source: 'frontend',
          },
        };
        const response = await fetch(getSupabaseFunctionUrl('track-footwear-tryon'), {
          method: 'POST',
          headers: getSupabaseFunctionHeaders({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(trackPayload),
        });
        if (!response.ok) {
          const errText = await response.text();
          console.warn('⚠️ track-footwear-tryon (garment/MediaPipe):', response.status, errText);
          return;
        }
        const data = await response.json();
        if (data?.session_id) {
          const sid = String(data.session_id);
          analyticsSessionIdRef.current = sid;
          setAnalyticsSessionId(sid);
        }
        console.log('✅ tryon_sessions contabilizada (mediapipe, sem geração de try-on):', data?.session_id);
      } catch (err) {
        console.warn('⚠️ Erro ao registar sessão garment/MediaPipe:', err);
      }
    };

    if (tryOnEnabled === false) {
      console.log('⚠️ Try-on desativado para esta loja (tryon_enabled=false). Pulando /functions/v1/tryon.');
      await trackGarmentMediapipeSession();
      pendingEmbedTryOnChatCompletionRef.current = false;
      setPredictionId(null);
      setResult(null);
      anchorPdpGarmentDisplayRef.current = null;
      setError('');
      setStep('result');
      setLoading(false);
      clearEmbedTryOnChatLoading();
      return;
    }

    setProcessingMessage(layeredTryOnRef.current ? t('layeredTryOnLoading') : t('creatingTryOn'));
    const optimizedGarmentImageUrl = getOptimizedRemoteTryOnImageUrl(resolvedGarmentImageUrlRaw);
    const modelImageHash = await computeBlobSha256(optimizedImage.blob);
    const payload = {
      shop_domain: effectiveShopDomain,
      // Hint explícito para o backend escolher o modelo correto do try-on.
      // upper/lower/full (do nosso UI) deve virar tops/bottoms/one-pieces no backend.
      collection_type: resolvedCollectionType,
      model_image: uploadedModelImageUrl || '',
      ...(modelImageHash ? { model_image_hash: modelImageHash } : {}),
      garment_image: optimizedGarmentImageUrl,
      product_name: resolvedProductName,
      product_id: resolvedProductId,
      public_id: publicId,
      shopper_session_token: shopperAccountToken || null,
      user_measurements: {
        gender: sizeData.gender || 'unisex',
        height: sizeData.height,
        weight: sizeData.weight,
        body_type_index: sizeData.bodyTypeIndex || 0,
        fit_preference_index: sizeData.fitIndex || 0,
        recommended_size: provisionalSize,
        measurement_method: (measurementsForProvisionalCalc as { photo_used?: boolean }).photo_used ? 'photo+imc' : 'imc_only',
        recommendation_mode: provisionalResult?.recommendation.mode ?? null,
        recommendation_probability: provisionalResult?.recommendation.probabilities[0]?.probability ?? null,
        uncertainty_cm:
          (measurementsForProvisionalCalc as { uncertainty_cm?: unknown }).uncertainty_cm ??
          provisionalResult?.uncertaintyCm ??
          null,
        photo_used: Boolean((measurementsForProvisionalCalc as { photo_used?: boolean }).photo_used),
        quality_flags: Array.isArray((measurementsForProvisionalCalc as { quality_flags?: unknown }).quality_flags)
          ? (measurementsForProvisionalCalc as { quality_flags?: string[] }).quality_flags
          : null,
        mediapipe_error: preparedPoseAnalysis?.mediapipeError || getMediaPipeLastError() || mediapipeError || null,
        age_years: (sizeData as { ageYears?: number } | null)?.ageYears ?? null,
        fit_breakdown: provisionalResult?.recommendation.breakdown ?? null,
      },
      // 🎯 NOVOS CAMPOS: Landmarks e medidas detectadas pelo MediaPipe no frontend
      pose_landmarks: detectedLandmarks,
      detected_measurements: detectedMeasurements
    };

    console.log('📤 Enviando try-on para backend:', {
      productId: payload.product_id,
      hasUploadedModelImage: Boolean(uploadedModelImageUrl),
      optimizedModelBytes: optimizedImage.blob.size,
      hasPoseLandmarks: Boolean(detectedLandmarks?.length),
      hasDetectedMeasurements: Boolean(detectedMeasurements),
      recommendedSize: payload.user_measurements.recommended_size,
      collectionType: payload.collection_type,
    });
    logVerboseTryOn('🔑 publicId:', publicId);
    logVerboseTryOn('👕 garment_image:', payload.garment_image);

    beginStylistCatalogPrefetch();

    let response: Response;
    if (uploadedModelImageUrl) {
      response = await fetch(getSupabaseFunctionUrl('tryon'), {
        method: 'POST',
        headers: getSupabaseFunctionHeaders({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(payload),
      });
    } else {
      const formData = new FormData();
      formData.append('model_image_file', optimizedImage.blob, modelFile.name || 'tryon-model.jpg');
      if (modelImageHash) {
        formData.append('model_image_hash', modelImageHash);
      }
      formData.append('shop_domain', payload.shop_domain);
      formData.append('collection_type', String(payload.collection_type || 'upper'));
      formData.append('garment_image', payload.garment_image);
      formData.append('product_name', payload.product_name);
      formData.append('product_id', payload.product_id);
      formData.append('public_id', payload.public_id || '');
      if (payload.shopper_session_token) {
        formData.append('shopper_session_token', payload.shopper_session_token);
      }
      formData.append('user_measurements', JSON.stringify(payload.user_measurements ?? null));
      formData.append('pose_landmarks', JSON.stringify(payload.pose_landmarks ?? null));
      formData.append('detected_measurements', JSON.stringify(payload.detected_measurements ?? null));
      response = await fetch(getSupabaseFunctionUrl('tryon'), {
        method: 'POST',
        headers: getSupabaseFunctionHeaders(),
        body: formData,
      });
    }

    if (!response.ok) {
      stylistCatalogPrefetchPromiseRef.current = null;
    }

    const tryonParsed = await readHttpJsonResponse<{
      success?: boolean;
      error?: string;
      prediction_id?: string;
      fal_request_id?: string;
      tryon_disabled?: boolean;
      body_measurements?: Record<string, unknown>;
      debug?: Record<string, unknown>;
      timings?: unknown;
    }>(response);

    if (!tryonParsed.ok || !tryonParsed.data) {
      stylistCatalogPrefetchPromiseRef.current = null;
      throw new Error(tryonParsed.error || tryonParsed.data?.error || t('processingError'));
    }

    const result = tryonParsed.data;
    if (result.prediction_id) {
      const sid = String(result.prediction_id);
      analyticsSessionIdRef.current = sid;
      setAnalyticsSessionId(sid);
    }

    console.log('📦 Resposta inicial do try-on:', {
      requestId: result.fal_request_id,
      hasBodyMeasurements: Boolean(result.body_measurements),
      provider: result.debug?.provider || 'N/A',
      providerStatus: result.debug?.provider_status || 'N/A',
      mediaPipeStatus: result.debug?.mediapipe_status || 'N/A',
      mediaPipeSource: result.debug?.mediapipe_source || 'N/A',
    });
    logTryOnTimings('Resposta inicial do /tryon', result.timings || null);

    if (result.debug) {
      logVerboseTryOn('🔍 DEBUG INFO DA EDGE FUNCTION:', result.debug);
    }

    if (result.body_measurements) {
      logVerboseTryOn('🔍 FRONTEND - body_measurements COMPLETO:', result.body_measurements);

      console.log('📊 MediaPipe recebido do backend:', {
        source: result.body_measurements.source || 'N/A',
        confidence: result.body_measurements.confidence
          ? `${(result.body_measurements.confidence * 100).toFixed(1)}%`
          : 'N/A',
      });

      if (result.body_measurements.bodyHeight) {
        logVerboseTryOn('📐 Medidas corporais detectadas:', {
          height: result.body_measurements.bodyHeight,
          shoulder: result.body_measurements.shoulderWidth,
          chest: result.body_measurements.chestCircumference,
          waist: result.body_measurements.waistCircumference,
          hip: result.body_measurements.hipCircumference,
          arm: result.body_measurements.armLength,
          leg: result.body_measurements.legLength,
        });
      }
    } else {
      console.log('⚠️ Nenhum dado do MediaPipe retornado');
    }

    // Se o backend bloqueou a geração de try-on (por config da loja),
    // mantemos o fluxo funcionando sem imagem (mostra chat/cart com base no tamanho).
    if (result?.tryon_disabled === true) {
      if (layeredTryOnRef.current?.settle) {
        layeredTryOnRef.current.settle(null);
        setLoading(false);
        return;
      }
      console.log('⚠️ Try-on desativado pelo backend. Pulando polling.');
      stylistCatalogPrefetchPromiseRef.current = null;
      await trackGarmentMediapipeSession();
      pendingEmbedTryOnChatCompletionRef.current = false;
      setPredictionId(null);
      setResult(null);
      anchorPdpGarmentDisplayRef.current = null;
      setError('');
      setStep('result');
      setLoading(false);
      clearEmbedTryOnChatLoading();
      return;
    }

    if (result.success && result.fal_request_id) {
      setPredictionId(result.fal_request_id);
      setProcessingMessage(layeredTryOnRef.current ? t('layeredTryOnLoading') : t('generating'));
      console.log('🚦 Iniciando polling do self-hosted:', result.fal_request_id);

      const bm = result.body_measurements;
      const source = bm?.source || '';
      const mediaPipeConfidence = bm?.confidence || 0;
      const isUserInput = source === 'user_input' || source === 'user_input_fallback';
      const userRecommendedSize = bm?.userInput?.recommended_size;

      if (isUserInput && userRecommendedSize) {
        tryOnAlgorithmSizeRef.current = String(userRecommendedSize).trim() || tryOnAlgorithmSizeRef.current;
        setRecommendedSize(userRecommendedSize);
        setCalculatedSize(userRecommendedSize);
        console.log('');
        console.log('✅ TAMANHO do formulário (user_input):', userRecommendedSize);
      } else if (bm && sizeChart.length > 0 && mediaPipeConfidence > 0) {
        console.log('');
        console.log('🧮 CALCULANDO TAMANHO com medidas REAIS do MediaPipe...');
        console.log('   Confiança:', (mediaPipeConfidence * 100).toFixed(1) + '%');

        const realMeasurements = {
          height: bm.bodyHeight,
          weight: sizeData?.weight || 70,
          bodyTypeIndex: sizeData?.bodyTypeIndex || 0,
          fitIndex: sizeData?.fitIndex || 0,
          gender: sizeData?.gender || 'unisex',
          chest: bm.chestCircumference,
          waist: bm.waistCircumference,
          hip: bm.hipCircumference,
          shoulder: bm.shoulderWidth
        };

        const sizeResult = calculateRecommendedSize(realMeasurements as any, sizeChart);
        console.log('');
        if (sizeResult) {
          tryOnAlgorithmSizeRef.current =
            String(sizeResult.size || '').trim() || tryOnAlgorithmSizeRef.current;
          setRecommendedSize(sizeResult.size);
          setCalculatedSize(sizeResult.size);
          console.log('✅ TAMANHO CALCULADO COM SUCESSO:', sizeResult.size, sizeResult.recommendation?.mode);
        } else {
          console.log('❌ ERRO: calculateRecommendedSize retornou null');
        }
      } else if (!isUserInput && mediaPipeConfidence === 0) {
        console.log('');
        console.log('⚠️ MEDIAPIPE: Dados sem confiança (confiança = 0)');
      } else if (!bm) {
        console.log('');
        console.log('⚠️ MEDIAPIPE: Nenhuma medida retornada');
      }

      pendingTryOnPollingContextRef.current = {
        resolvedProductId: String(resolvedProductId),
        resolvedProductName,
        garmentDisplaySnapUrl: String(resolvedGarmentImageUrlRaw || '').trim(),
        catalogSnapshot: cloneProductCatalogSnapshot(productCatalogRef.current),
        selectedVariantOptionsSnapshot: { ...selectedVariantOptionsRef.current },
        selectedVariantIdSnapshot: selectedVariantIdRef.current,
        selectedProductImageSnapshot: selectedProductImageRef.current,
        selectedColorHexSnapshot: selectedColorHexRef.current,
        isChainedSuggestedTryOn: usePriorTryOnOutput,
      };

      startPolling(result.fal_request_id);
    } else {
      stylistCatalogPrefetchPromiseRef.current = null;
      throw new Error(result.error || t('processingError'));
    }
  } catch (error: any) {
    console.error('Erro no try-on:', error);
    stylistCatalogPrefetchPromiseRef.current = null;
    if (layeredTryOnRef.current?.settle) {
      layeredTryOnRef.current.settle(null);
      setLoading(false);
      return;
    }
    setError(formatTryOnUserError(String(error?.message || '')));
    leaveTryOnErrorStep();
    setLoading(false);
  }
};

  const openFinalStepWithoutImage = () => {
    if (layeredTryOnRef.current?.settle) {
      layeredTryOnRef.current.settle(null);
      setLoading(false);
      return;
    }
    pendingEmbedTryOnChatCompletionRef.current = false;
    clearEmbedTryOnChatLoading();
    setError('');
    setResult(null);
    anchorPdpGarmentDisplayRef.current = null;
    setStep('result');
    setLoading(false);
  };

  const startPolling = (predictionId: string) => {
    clearPollingTimers();
    let pollCount = 0;
    pollingDeadlineRef.current = Date.now() + TRYON_MAX_POLL_MS;
    console.log('🛰️ Polling configurado para prediction:', predictionId, '| timeout_ms:', TRYON_MAX_POLL_MS);

      const scheduleNextPoll = (delay: number) => {
      console.log('⏳ Próximo polling em', delay, 'ms', '| tentativa atual:', pollCount);
      pollingTimeoutRef.current = window.setTimeout(runPoll, delay);
    };

    const runPoll = async () => {
      pollCount++;

      if (pollingDeadlineRef.current && Date.now() > pollingDeadlineRef.current) {
        clearPollingTimers();
        openFinalStepWithoutImage();
        return;
      }

      try {
        const statusResponse = await fetch(
          `${getSupabaseFunctionUrl('tryon-status', predictionId)}?public_id=${encodeURIComponent(String(publicIdRef.current || publicId || '').trim())}`,
          {
            headers: getSupabaseFunctionHeaders(),
          }
        );

        if (!statusResponse.ok) {
          console.error('❌ Status check failed:', statusResponse.status);

          const statusErrParsed = await readHttpJsonResponse<{
            status?: string;
            error?: string;
          }>(statusResponse);

          if (statusErrParsed.data) {
            console.error('Error details:', statusErrParsed.data);

            if (
              statusErrParsed.data.status === 'error' ||
              statusErrParsed.data.status === 'failed'
            ) {
              clearPollingTimers();
              openFinalStepWithoutImage();
              return;
            }
          } else if (statusErrParsed.error) {
            console.error('Failed to parse error response:', statusErrParsed.error);
          }

          if (statusResponse.status >= 500) {
            clearPollingTimers();
            openFinalStepWithoutImage();
            return;
          }

          scheduleNextPoll(getPollingDelayMs(pollCount));
          return;
        }

        const statusParsed = await readHttpJsonResponse<{
          status?: string;
          stage?: string;
          fal_status?: string;
          output?: string | string[];
          timings?: unknown;
        }>(statusResponse);

        if (!statusParsed.ok || !statusParsed.data) {
          console.error('❌ Status response inválida:', statusParsed.error);
          if (statusResponse.status >= 500) {
            clearPollingTimers();
            openFinalStepWithoutImage();
            return;
          }
          scheduleNextPoll(getPollingDelayMs(pollCount));
          return;
        }

        const statusData = statusParsed.data;
        console.log('📦 TRY-ON STATUS:', {
          predictionId,
          pollCount,
          status: statusData.status,
          stage: statusData.stage || 'N/A',
          fal_status: statusData.fal_status || 'N/A',
        });
        logVerboseTryOn('📊 Status data:', statusData);
        logTryOnTimings(`Polling #${pollCount}`, statusData.timings || null);

        if (statusData.status === 'completed' && statusData.output) {
          const imageUrl = Array.isArray(statusData.output) ? statusData.output[0] : statusData.output;
          if (imageUrl) {
            clearPollingTimers();
            console.log('✅ Setting result image:', imageUrl);
            console.log('✅ TRY-ON concluído com timings finais:');
            logTryOnTimings('Job concluído', statusData.timings || null);
            const embeddedInChat = pendingEmbedTryOnChatCompletionRef.current;
            const jobCtx = pendingTryOnPollingContextRef.current;

            if (layeredTryOnRef.current?.suppressIntermediate && layeredTryOnRef.current.settle) {
              const settleInner = layeredTryOnRef.current.settle;
              layeredTryOnRef.current.settle = null;
              setLoading(false);
              settleInner(String(imageUrl || '').trim() || null);
              return;
            }
            if (layeredTryOnRef.current?.settle) {
              const settleOuter = layeredTryOnRef.current.settle;
              layeredTryOnRef.current.settle = null;
              settleOuter(String(imageUrl || '').trim() || null);
            }

            chainTryOnOutputUrlRef.current = String(imageUrl || '').trim() || chainTryOnOutputUrlRef.current;

            {
              const snapGarmentUrl =
                (jobCtx?.garmentDisplaySnapUrl && String(jobCtx.garmentDisplaySnapUrl).trim()) ||
                (selectedProductImage && String(selectedProductImage).trim()) ||
                (product?.garment_image && String(product.garment_image).trim()) ||
                '';
              if (!jobCtx?.isChainedSuggestedTryOn) {
                const outerTitle = resolveDisplayProductName(
                  jobCtx?.resolvedProductName,
                  tryOnSubmitMetaRef.current?.productName,
                  product?.name,
                  localProductName,
                  productName,
                );
                currentOuterLayerRef.current = {
                  title: outerTitle,
                  handle: (localProductHandle || productHandle || '').trim(),
                  garmentUrl: snapGarmentUrl,
                  productId: String(jobCtx?.resolvedProductId || product?.id || '').trim(),
                  collectionType: localCollectionType ?? 'upper',
                };
              } else if (pendingSuggestedGarmentRef.current) {
                const suggestedGarment = pendingSuggestedGarmentRef.current;
                pendingSuggestedGarmentRef.current = null;
                if (classifyLayerSlot(suggestedGarment) === 'outerwear') {
                  currentOuterLayerRef.current = suggestedGarment;
                }
              }
            }

            // Linha guardada só com recomendação real (única, ou 'entre' com tamanho final); sem ela (ou fallback "M"),
            // o produto não entra no carrinho por aqui.
            const algoSize = String(
              sizeRecommendationRef.current?.mode === 'single' || sizeRecommendationRef.current?.mode === 'between'
                ? sizeRecommendationRef.current.finalSize || ''
                : '',
            ).trim();

            if (jobCtx && algoSize) {
              const vid = resolveWidgetCartVariantId({
                catalog: jobCtx.catalogSnapshot,
                selectedVariantOptions: jobCtx.selectedVariantOptionsSnapshot,
                selectedVariantId: jobCtx.selectedVariantIdSnapshot,
                selectedProductImage: jobCtx.selectedProductImageSnapshot,
                selectedColorHex: jobCtx.selectedColorHexSnapshot,
                algorithmSize: algoSize,
              });
              if (vid) {
                tryOnCartLinesByProductRef.current[jobCtx.resolvedProductId] = {
                  productId: jobCtx.resolvedProductId,
                  productName: jobCtx.resolvedProductName,
                  variantId: vid,
                };
              }
            }

            if (!embeddedInChat) {
              setResult(imageUrl);
              const snapUrl =
                (jobCtx?.garmentDisplaySnapUrl && String(jobCtx.garmentDisplaySnapUrl).trim()) ||
                (selectedProductImage && String(selectedProductImage).trim()) ||
                (product?.garment_image && String(product.garment_image).trim()) ||
                '';
              const anchorName = resolveDisplayProductName(
                jobCtx?.resolvedProductName,
                tryOnSubmitMetaRef.current?.productName,
                product?.name,
                localProductName,
                productName
              );
              anchorPdpGarmentDisplayRef.current = {
                imageUrl: snapUrl,
                productName: anchorName,
              };
              if (anchorName) {
                setLocalProductName(anchorName);
                setProduct((prev) => (prev ? { ...prev, name: anchorName } : prev));
              }
              setChatMessages((prev) => [
                ...prev,
                {
                  role: 'assistant',
                  content: t('congratsMessage'),
                  timestamp: Date.now(),
                  tryOnImageUrl: imageUrl,
                  tryOnResultVariant: 'primary',
                },
              ]);
            }

            console.log('📏 Tamanho já foi calculado com MediaPipe no handleSubmit');
            console.log('   - recommendedSize:', recommendedSize);
            console.log('   - calculatedSize:', calculatedSize);

            console.log('🎯 Setting step to result, loading to false');
            if (shopperAccountResolvedRef.current || !(effectiveShopDomain && publicId) || (stylistEnabled && embeddedInChat)) {
              setResultReadyPendingAccount(false);
              setStep('result');
            } else {
              setResultReadyPendingAccount(true);
            }
            setLoading(false);
            if (stylistEnabled && embeddedInChat && jobCtx?.isChainedSuggestedTryOn) {
              const suggestedPn = String(tryOnSubmitMetaRef.current?.productName || product?.name || '').trim();
              const anchorPn = String(localProductName || '').trim();
              const fallbackSuggested =
                currentLanguage === 'es'
                  ? 'esta prenda sugerida'
                  : currentLanguage === 'en'
                    ? 'this suggested piece'
                    : 'esta peça sugerida';
              const fallbackAnchor =
                currentLanguage === 'es'
                  ? 'tu pieza principal'
                  : currentLanguage === 'en'
                    ? 'your main piece'
                    : 'a sua peça principal';

              const captionTs = Date.now();
              gptAssistSeqRef.current += 1;
              if (initialGptScheduleRef.current) {
                clearTimeout(initialGptScheduleRef.current);
                initialGptScheduleRef.current = null;
              }
              setChatMessages((prev) => [
                ...prev,
                {
                  role: 'assistant',
                  content: '',
                  timestamp: captionTs,
                  tryOnImageUrl: imageUrl,
                  tryOnResultVariant: 'suggested',
                },
              ]);

              const buildPairingFallbackCaption = () =>
                t('embeddedSuggestionTryOnCaption')
                  .replace(/\{suggestedProduct\}/g, suggestedPn || fallbackSuggested)
                  .replace(/\{anchorProduct\}/g, anchorPn || fallbackAnchor);

              const applyCaptionFallback = () => {
                const caption = buildPairingFallbackCaption();
                setChatMessages((prev) =>
                  prev.map((m) => (m.timestamp === captionTs ? { ...m, content: caption } : m)),
                );
                suppressCartGptNudgeRef.current = false;
              };

              void (async () => {
                const supabaseUrl = getSupabaseProjectUrl();
                const supabaseAnonKey = getSupabaseAnonKey();
                if (!supabaseUrl || !supabaseAnonKey || !sizeData) {
                  applyCaptionFallback();
                  return;
                }
                try {
                  const torso = computeTorsoCmForValidate(sizeData, finalBodyMeasurements);
                  const algoSz =
                    String(
                      tryOnAlgorithmSizeRef.current || calculatedSize || recommendedSize || '',
                    ).trim();

                  const captionPayload = {
                    altura_cm: sizeData.height,
                    peso_kg: sizeData.weight,
                    peito_cm: torso.peito_cm,
                    cintura_cm: torso.cintura_cm,
                    quadril_cm: torso.quadril_cm,
                    tipo_corpo: sizeData.bodyType || 'regular',
                    ajuste_preferido: sizeData.fit || 'regular',
                    genero: sizeData.gender || 'unisex',
                    chart_gender_scope: chartGenderScope,
                    elasticidade: localCollectionElasticity || 'light_flex',
                    categoria: localCollectionType || 'upper',
                    tamanho_calculado_algoritmo: algoSz,
                    recommendation_mode: sizeRecommendationRef.current?.mode,
                    recommendation_text: sizeRecommendationRef.current?.fullText,
                    fit_breakdown: sizeRecommendationRef.current?.breakdown,
                    recommendation_confidence: sizeRecommendationRef.current?.probabilities[0]?.probability,
                    intencao_usuario: 'legenda_tryon_secundario',
                    skip_user_message_validation: true,
                    session_id: analyticsSessionId || sessionId,
                    interaction_count: interactionCount,
                    shop_name: localStoreName,
                    shop_domain: effectiveShopDomain,
                    language: currentLanguage,
                    product_name: suggestedPn || product?.name || 'Produto',
                    anchor_product_name: anchorPn,
                    available_sizes: productCatalog.sizes,
                    available_colors: productCatalog.colors,
                  };

                  const res = await fetch(getSupabaseFunctionUrl('validate-size'), {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${supabaseAnonKey}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(captionPayload),
                  });
                  const raw = await res.text();
                  let parsed: { success?: boolean; data?: { explicacao?: string } };
                  try {
                    parsed = raw ? (JSON.parse(raw) as typeof parsed) : {};
                  } catch {
                    applyCaptionFallback();
                    return;
                  }
                  const expl = String(parsed?.data?.explicacao || '').trim();
                  if (!res.ok || !parsed.success || !expl) {
                    applyCaptionFallback();
                    return;
                  }
                  const pairingCaption = resolvePairingCaptionForChat(
                    expl,
                    buildPairingFallbackCaption(),
                  );
                  setChatMessages((prev) =>
                    prev.map((m) =>
                      m.timestamp === captionTs ? { ...m, content: pairingCaption } : m,
                    ),
                  );
                  suppressCartGptNudgeRef.current = false;
                } catch {
                  applyCaptionFallback();
                }
              })();
            }
            pendingEmbedTryOnChatCompletionRef.current = false;
            clearEmbedTryOnChatLoading();
            return;
          }
        }

        if (statusData.status === 'failed' || statusData.status === 'error' || statusData.status === 'not_found') {
          console.error('❌ TRY-ON falhou ou não foi encontrado:', {
            predictionId,
            pollCount,
            status: statusData.status,
            stage: statusData.stage || 'N/A',
            error: statusData.error || 'N/A',
          });
          logTryOnTimings('Job com falha', statusData.timings || null);
          clearPollingTimers();
          openFinalStepWithoutImage();
          return;
        }

        const messages = [
          t('sendingImages'),
          t('scanningBody'),
          t('finalizingResult')
        ];

        const messageIndex = Math.min(pollCount - 1, messages.length - 1);
        setProcessingMessage(layeredTryOnRef.current ? t('layeredTryOnLoading') : messages[messageIndex]);
        scheduleNextPoll(getPollingDelayMs(pollCount, statusData.status, statusData.stage));
      } catch (error) {
        console.error('❌ Polling error:', error);
        clearPollingTimers();
        openFinalStepWithoutImage();
      }
    };

    scheduleNextPoll(TRYON_INITIAL_POLL_DELAY_MS);
  };

  const resetWidget = () => {
    clearPollingTimers();
    invalidatePreparedModelAssets();
    revokePreviewObjectUrl();
    setStep('info');
    setModelImage(null);
    setImagePreview(null);
    setSizeData(null);
    setCalculatedSize(null);
    setRecommendedSize(null);
    setSizeRecommendation(null);
    sizeRecommendationRef.current = null;
    setFitFeedbackSent(null);
    setFinalBodyMeasurements(null);
    setResult(null);
    anchorPdpGarmentDisplayRef.current = null;
    tryOnSubmitMetaRef.current = null;
    tryOnAlgorithmSizeRef.current = null;
    chainTryOnOutputUrlRef.current = null;
    currentOuterLayerRef.current = null;
    pendingSuggestedGarmentRef.current = null;
    layeredTryOnRef.current = null;
    tryOnCartLinesByProductRef.current = {};
    pendingTryOnPollingContextRef.current = null;
    setError('');
    setLoading(false);
    setGptLoading(false);
    setIsAddingToCart(false);
    setAddToCartFeedback('');
    setProcessingMessage(t('generating'));
    setPredictionId(null);
    setCurrentImageIndex(0);
    setChatMessages([]);
    setInteractionCount(0);
    setPendingSuggestedHandle(null);
    lastStylistSuggestionsRef.current = [];
    suggestedHandlesHistoryRef.current = [];
    lastStylistImpressionMetaRef.current = null;
    suggestionAttributionRef.current = null;
    stylistCatalogPrefetchPromiseRef.current = null;
    stylistSearchAnchorRef.current = '';
    stylistImpressionSentRef.current = new Set();
    stylistOpeningExtrasConsumedRef.current = false;
    suppressCartGptNudgeRef.current = false;
    embedTryOnInChatActiveRef.current = false;
    pendingEmbedTryOnChatCompletionRef.current = false;
    setTryOnLoadingInChat(false);
    resetShopperUi();
  };

  useEffect(() => {
    return () => {
      clearPollingTimers();
      invalidatePreparedModelAssets();
      revokePreviewObjectUrl();
    };
  }, []);

  const handleSuggestedProductTryOn = async (
    handle: string,
    options?: {
      autoSubmitTryOn?: boolean;
      stylistImpressionId?: string;
      stylistAnchorHandle?: string;
    }
  ) => {
    if (!stylistEnabled) return;
    const { baseUrl: base, secret, isReady } = getOmafitCatalogRuntimeConfig();
    if (!isReady || !effectiveShopDomain || !publicId) {
      return;
    }
    const h = String(handle || '').trim();
    if (!h) return;

    const priorBaseUrl = resolvePriorTryOnBaseUrl(chainTryOnOutputUrlRef.current, resultImage);
    if (options?.autoSubmitTryOn && !modelImage && !priorBaseUrl) {
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: t('tryOnNeedsPhoto'), timestamp: Date.now() },
      ]);
      return;
    }

    suppressCartGptNudgeRef.current = true;
    gptAssistSeqRef.current += 1;
    if (initialGptScheduleRef.current) {
      clearTimeout(initialGptScheduleRef.current);
      initialGptScheduleRef.current = null;
    }

    const meta =
      options?.stylistImpressionId &&
      String(options.stylistImpressionId).trim() &&
      String(options.stylistAnchorHandle || stylistSearchAnchorRef.current || '').trim()
        ? {
            impressionId: String(options.stylistImpressionId).trim(),
            anchorHandle: String(
              options.stylistAnchorHandle || stylistSearchAnchorRef.current || ''
            ).trim(),
          }
        : lastStylistImpressionMetaRef.current;

    if (meta?.impressionId && meta.anchorHandle) {
      void postOmafitSuggestionEvent({
        baseUrl: base,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        event: 'stylist_click',
        impressionId: meta.impressionId,
        anchorHandle: meta.anchorHandle,
        suggestedHandle: h,
      }).catch(() => {});
    }

    setPendingSuggestedHandle(h);
    try {
      const { product, error } = await fetchOmafitProductByHandle({
        baseUrl: base,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        handle: h,
      });

      if (error || !product) {
        setChatMessages((prev) => [
          ...prev,
          { role: 'assistant', content: t('suggestedProductLoadError'), timestamp: Date.now() },
        ]);
        return;
      }

      if (meta?.impressionId && meta.anchorHandle) {
        suggestionAttributionRef.current = {
          impressionId: meta.impressionId,
          anchorHandle: meta.anchorHandle,
          suggestedHandle: String(product.handle || h).trim(),
          suggestedProductId: String(product.id || '').trim(),
        };
      } else {
        suggestionAttributionRef.current = null;
      }

      const inferredCollectionType = inferCollectionTypeFromOmafitProduct({
        product_type: product.product_type,
        title: product.title,
        handle: product.handle,
      });
      setLocalCollectionType(inferredCollectionType);

      const imgs = mergeProductImageGallery(
        String(product.image_url || '').trim(),
        product.images?.length ? product.images : []
      );
      const mainImg = imgs[0] || product.image_url || '';
      setAvailableImages(imgs);
      setCurrentImageIndex(0);
      setSelectedProductImage(mainImg);
      setProduct({
        id: product.id,
        name: product.title,
        garment_image: safeDecodeUriComponent(mainImg),
        category: 'auto',
      });

      const normalized = normalizeProductCatalog(product.catalog);
      setProductCatalog(normalized);
      logProductCatalogDebug('omafit-product-by-handle', normalized);

      const first =
        product.catalog.variants.find((v: { available?: boolean }) => v && v.available) ||
        product.catalog.variants[0];
      if (first) {
        setSelectedVariantId(String(first.id));
        setSelectedVariantOptions(normalizeSelectedVariantOptions(first.selectedOptions));
      } else {
        setSelectedVariantId('');
        setSelectedVariantOptions({});
      }

      invalidatePreparedModelAssets();
      if (options?.autoSubmitTryOn) {
        const garmentUrl = safeDecodeUriComponent(mainImg);
        const pid = String(product.id || '').trim();
        const pname = String(product.title || '').trim();
        const suggestedGarment = {
          title: pname,
          handle: String(product.handle || h).trim(),
          product_type: product.product_type,
          garmentUrl,
          productId: pid,
          collectionType: inferredCollectionType,
        };
        pendingSuggestedGarmentRef.current = suggestedGarment;

        const outerLayer =
          currentOuterLayerRef.current ||
          (anchorPdpGarmentDisplayRef.current?.imageUrl
            ? {
                title: anchorPdpGarmentDisplayRef.current.productName || localProductName,
                handle: (localProductHandle || productHandle || '').trim(),
                garmentUrl: anchorPdpGarmentDisplayRef.current.imageUrl,
                productId: String(productId || '').trim(),
                collectionType: (localCollectionType ?? 'upper') as 'upper' | 'lower' | 'full',
              }
            : null);

        const layered = shouldUseLayeredTryOn({
          currentOuter: outerLayer,
          suggested: suggestedGarment,
          hasPreviousResult: Boolean(priorBaseUrl),
          hasOriginalPhoto: Boolean(modelImage),
        });

        if (layered && outerLayer?.garmentUrl && modelImage) {
          const previousChainUrl = chainTryOnOutputUrlRef.current;
          const outerGarment = outerLayer;
          const submitAndWait = (
            opts: NonNullable<Parameters<typeof handleSubmit>[1]>,
            suppressIntermediate: boolean,
          ) =>
            new Promise<string | null>((resolve) => {
              layeredTryOnRef.current = { suppressIntermediate, settle: resolve };
              void handleSubmit(undefined, opts).catch(() => resolve(null));
            });

          window.setTimeout(() => {
            void (async () => {
              setTryOnLoadingInChat(true);
              setProcessingMessage(t('layeredTryOnLoading'));
              const outcome = await runLayeredTryOn({
                runInner: () => {
                  invalidatePreparedModelAssets();
                  return submitAndWait(
                    {
                      embedTryOnInChat: true,
                      overrideGarmentImageUrl: garmentUrl,
                      overrideProductId: pid,
                      overrideProductName: pname,
                      overrideCollectionType: inferredCollectionType,
                      forceOriginalPersonPhoto: true,
                    },
                    true,
                  );
                },
                runOuter: (innerResultUrl) => {
                  invalidatePreparedModelAssets();
                  return submitAndWait(
                    {
                      embedTryOnInChat: true,
                      overrideGarmentImageUrl: outerGarment.garmentUrl,
                      overrideProductId: pid,
                      overrideProductName: pname,
                      overrideCollectionType: inferredCollectionType,
                      priorTryOnOutputAsPerson: true,
                      priorTryOnOutputUrl: innerResultUrl,
                    },
                    false,
                  );
                },
              });
              layeredTryOnRef.current = null;
              if (!outcome.ok) {
                chainTryOnOutputUrlRef.current = previousChainUrl;
                pendingSuggestedGarmentRef.current = null;
                setTryOnLoadingInChat(false);
                setLoading(false);
                setError('');
                setChatMessages((prev) => [
                  ...prev,
                  { role: 'assistant', content: t('layeredTryOnError'), timestamp: Date.now() },
                ]);
              }
            })();
          }, 80);
          return;
        }

        window.setTimeout(() => {
          void handleSubmit(undefined, {
            embedTryOnInChat: true,
            overrideGarmentImageUrl: garmentUrl,
            overrideProductId: pid,
            overrideProductName: pname,
            overrideCollectionType: inferredCollectionType,
            priorTryOnOutputAsPerson: Boolean(priorBaseUrl),
            priorTryOnOutputUrl: priorBaseUrl,
          });
        }, 80);
      } else {
        setStep('photo');
      }
    } catch (e) {
      console.error('suggested product try-on', e);
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', content: t('suggestedProductLoadError'), timestamp: Date.now() },
      ]);
    } finally {
      setPendingSuggestedHandle(null);
    }
  };

  const handleSuggestedProductAddToCart = async (
    handle: string,
    options?: {
      stylistImpressionId?: string;
      stylistAnchorHandle?: string;
    },
    shopperSize?: string,
  ) => {
    if (!stylistEnabled) return;
    const { baseUrl: base, secret, isReady } = getOmafitCatalogRuntimeConfig();
    if (!isReady || !effectiveShopDomain || !publicId) {
      return;
    }
    const h = String(handle || '').trim();
    if (!h) return;

    const meta =
      options?.stylistImpressionId &&
      String(options.stylistImpressionId).trim() &&
      String(options.stylistAnchorHandle || stylistSearchAnchorRef.current || '').trim()
        ? {
            impressionId: String(options.stylistImpressionId).trim(),
            anchorHandle: String(
              options.stylistAnchorHandle || stylistSearchAnchorRef.current || '',
            ).trim(),
          }
        : lastStylistImpressionMetaRef.current;

    if (meta?.impressionId && meta.anchorHandle) {
      void postOmafitSuggestionEvent({
        baseUrl: base,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        event: 'stylist_click',
        impressionId: meta.impressionId,
        anchorHandle: meta.anchorHandle,
        suggestedHandle: h,
      }).catch(() => {});
    }

    setPendingSuggestedHandle(h);
    setIsAddingToCart(true);
    setAddToCartFeedback('');

    try {
      const { product, error } = await fetchOmafitProductByHandle({
        baseUrl: base,
        secret,
        shopDomain: effectiveShopDomain,
        publicId,
        handle: h,
      });

      if (error || !product) {
        setAddToCartFeedback(t('addToCartError'));
        return;
      }

      if (meta?.impressionId && meta.anchorHandle) {
        suggestionAttributionRef.current = {
          impressionId: meta.impressionId,
          anchorHandle: meta.anchorHandle,
          suggestedHandle: String(product.handle || h).trim(),
          suggestedProductId: String(product.id || '').trim(),
        };
      } else {
        suggestionAttributionRef.current = null;
      }

      const catalog = normalizeProductCatalog(product.catalog);
      const mainImg =
        (product.images?.length ? product.images[0] : product.image_url) || product.image_url || '';

      // Mesma regra do botão principal: sem recomendação única (ou tamanho recomendado
      // indisponível), o cliente escolhe o tamanho antes de ir ao carrinho.
      const sizeDecision = decideCartSize({
        catalog,
        selectedVariantOptions: {},
        recommendationMode: sizeRecommendationRef.current?.mode || null,
        recommendedSize: sizeRecommendationRef.current?.primarySize || null,
        alternateSize: sizeRecommendationRef.current?.alternateSize || null,
        finalSize: sizeRecommendationRef.current?.finalSize || null,
        shopperSelectedSize: shopperSize || null,
      });

      if (sizeDecision.action === 'choose') {
        setPendingSizeChoice({
          choices: sizeDecision.choices,
          suggested: sizeDecision.suggested,
          suggestedHandle: h,
          suggestedOptions: options,
        });
        setIsAddingToCart(false);
        setAddToCartFeedback('');
        return;
      }
      setPendingSizeChoice(null);

      const requestId = `cart_suggested_${sessionId}_${Date.now()}`;
      const recommendedCartSize = normalizeOptionValue(sizeDecision.size || '');
      const sizeOptionName =
        (catalog.variants || [])
          .flatMap((v) => Object.keys((v && v.selectedOptions) || {}))
          .find((optionName) => detectOptionKind(optionName) === 'size') || 'Tamanho';
      const selectedOptions: Record<string, string> = {};
      if (recommendedCartSize) {
        selectedOptions[sizeOptionName] = recommendedCartSize;
      }
      // Só usa uma variante do produto sugerido quando ele não tem tamanhos.
      const noSizeVariant =
        sizeDecision.source === 'no_size_option'
          ? (catalog.variants.find((v) => v && v.available !== false) || catalog.variants[0])
          : null;
      const variantId =
        sizeDecision.variantId || (noSizeVariant && noSizeVariant.id != null ? String(noSizeVariant.id) : null);

      const cartPayload = {
        type: 'omafit-add-to-cart-request',
        requestId,
        source: 'omafit-widget-suggested',
        product: {
          id: product.id,
          name: product.title,
          handle: product.handle || h,
        },
        selection: {
          image_url: safeDecodeUriComponent(mainImg),
          color_hex: selectedColorHex,
          recommended_size: recommendedCartSize || null,
          recommended_size_label: recommendedCartSize || null,
          variant_option_name: sizeOptionName,
          selected_options: selectedOptions,
          selected_variant_id: variantId,
          size_confirmed: sizeDecision.source !== 'no_size_option',
          size_source: sizeDecision.source,
        },
        quantity: 1,
        shop_domain: effectiveShopDomain,
        cart_variant_bundle: variantId
          ? [{ variant_id: Number(variantId), quantity: 1 }]
          : undefined,
        metadata: {
          session_id: analyticsSessionId || sessionId,
          language: currentLanguage,
          suggested_handle: h,
          stylist_impression_id: meta?.impressionId || null,
          stylist_anchor_handle: meta?.anchorHandle || null,
          size_source: sizeDecision.source,
        },
      };

      window.parent.postMessage(cartPayload, '*');

      window.setTimeout(() => {
        setIsAddingToCart((current) => {
          if (current) {
            const timeoutMessages = {
              pt: 'Ainda processando o carrinho... tente novamente em instantes.',
              es: 'Aún procesando el carrito... inténtalo de nuevo en instantes.',
              en: 'Still processing cart... please try again shortly.',
            };
            setAddToCartFeedback(timeoutMessages[currentLanguage]);
            return false;
          }
          return current;
        });
      }, 8000);
    } catch (e) {
      console.error('suggested product add to cart', e);
      setAddToCartFeedback(t('addToCartError'));
      setIsAddingToCart(false);
    } finally {
      setPendingSuggestedHandle(null);
    }
  };

  const callGPTAssistant = async (intention: string = 'add_to_cart', complementaryProduct?: any, customMessage?: string, explicitStyleIntent?: StylistStyleIntent) => {
    if (intention === 'add_to_cart' && suppressCartGptNudgeRef.current) {
      return;
    }

    const requestSeq = ++gptAssistSeqRef.current;

    if (interactionCount >= GPT_INTERACTION_LIMIT) {
      const limitMessages = {
        pt: 'Você atingiu o limite de interações por sessão.',
        es: 'Has alcanzado el límite de interacciones por sesión.',
        en: 'You have reached the interaction limit per session.'
      };

      setChatMessages(prev => [...prev, {
        role: 'assistant',
        content: limitMessages[currentLanguage],
        timestamp: Date.now()
      }]);
      return;
    }

    if (!sizeData) return;

    stylistSearchAnchorRef.current = (localProductHandle || productHandle || '').trim();

    setGptLoading(true);

    try {
      if (intention === 'custom' && customMessage && stylistEnabled) {
        const langClar: 'pt' | 'es' | 'en' =
          currentLanguage === 'es' ? 'es' : currentLanguage === 'en' ? 'en' : 'pt';
        const clar = evaluateStylistClarification(customMessage, langClar);
        if (clar.needsClarification) {
          if (requestSeq !== gptAssistSeqRef.current) return;
          setChatMessages((prev) => [
            ...prev,
            { role: 'assistant', content: clar.assistantMessage, timestamp: Date.now() },
          ]);
          setInteractionCount((c) => Math.min(c + 1, GPT_INTERACTION_LIMIT));
          return;
        }
      }

      if (intention === 'custom' && customMessage && userWantsTryOnGeneration(customMessage)) {
        const sug = lastStylistSuggestionsRef.current;
        if (sug.length > 0) {
          try {
            if (!modelImage) {
              setChatMessages((prev) => [
                ...prev,
                { role: 'assistant', content: t('tryOnNeedsPhoto'), timestamp: Date.now() },
              ]);
              return;
            }
            const { isReady } = getOmafitCatalogRuntimeConfig();
            if (!isReady || !effectiveShopDomain || !publicId) {
              return;
            }
            const pickedHandle = pickSuggestedHandleFromUserText(customMessage, sug) || sug[0].handle;
            await handleSuggestedProductTryOn(pickedHandle, { autoSubmitTryOn: true });
          } finally {
            setGptLoading(false);
          }
          return;
        }
      }

      const supabaseUrl = getSupabaseProjectUrl();
      const supabaseAnonKey = getSupabaseAnonKey();

      const torso = computeTorsoCmForValidate(sizeData, finalBodyMeasurements);
      const chestValue = torso.peito_cm;
      const waistValue = torso.cintura_cm;
      const hipValue = torso.quadril_cm;
      if (finalBodyMeasurements) {
        console.log('✅ Usando medidas do MODELO CORPORAL FINAL para GPT:', {
          peito: chestValue,
          cintura: waistValue,
          quadril: hipValue
        });
      } else {
        console.log('⚠️ Usando medidas ESTIMADAS (fallback) para GPT:', {
          peito: chestValue,
          cintura: waistValue,
          quadril: hipValue
        });
      }

      let candidate_products: OmafitCatalogCandidate[] | undefined;
      let catalogStyleMatchStatus: 'exact' | 'closest_available' | 'no_match' | undefined;
      const { baseUrl: omafitBase, secret: omafitSecret } = getOmafitCatalogRuntimeConfig();

      let intencaoForPayload:
        | 'custom_message'
        | 'consultor_outfit_inicial'
        | 'sugerir_combinacoes'
        | 'induzir_adicionar_carrinho' =
        intention === 'custom'
          ? 'custom_message'
          : intention === 'complementary'
            ? 'sugerir_combinacoes'
            : 'induzir_adicionar_carrinho';
      let customMessageForPayload: string | undefined = customMessage;
      let skipUserMessageValidation = false;

      const hasOmafitUrl = Boolean(String(omafitBase || '').trim());
      const hasOmafitSecret = Boolean(String(omafitSecret || '').trim());
      const hasShopDomain = Boolean(String(effectiveShopDomain || '').trim());
      const hasPublicId = Boolean(String(publicId || '').trim());
      const canOmafitSearch =
        hasOmafitUrl && hasOmafitSecret && hasShopDomain && hasPublicId;

      let shopifyCollectionHandles = mergeCatalogCollectionHandles();

      let lastCatalogSearch: {
        diagnostic?: string;
        error: string | null;
        httpStatus: number;
        debug?: Record<string, unknown>;
      } | null = null;

      const buildStylistBriefForSearch = (userMessageForSearch: string) => {
        const anchor = (localProductHandle || productHandle || '').trim().toLowerCase();
        const previous = [
          ...suggestedHandlesHistoryRef.current,
          ...lastStylistSuggestionsRef.current.map((s) => String(s.handle || '').trim().toLowerCase()),
        ].filter(Boolean);
        const excludeHandles = [...new Set([anchor, ...previous].filter(Boolean))];
        return buildStylistBrief({
          shopDomain: effectiveShopDomain,
          userMessage: userMessageForSearch,
          shopperGender: sizeData?.gender || 'unisex',
          chartGenderScope,
          storeProfile:
            stylistStoreProfileRef.current ?? fallbackStoreProfile(chartGenderScope),
          excludeHandles,
          styleIntent: explicitStyleIntent ?? null,
        });
      };

      const runOmafitCatalogSearch = async (userMessageForSearch: string) => {
        if (!canOmafitSearch) return;
        const brief = stylistEnabled ? buildStylistBriefForSearch(userMessageForSearch) : undefined;
        let searchRes: Awaited<ReturnType<typeof fetchOmafitCatalogSearch>>;
        try {
          searchRes = await fetchOmafitCatalogSearch({
          baseUrl: omafitBase,
          secret: omafitSecret,
          shopDomain: effectiveShopDomain,
          publicId,
          userMessage: userMessageForSearch,
          excludeHandle: (localProductHandle || productHandle || '').trim(),
          productName: localProductName,
          collectionType: localCollectionType || 'upper',
          shopperGender: sizeData?.gender || 'unisex',
          chartGenderScope,
          collectionHandles: shopifyCollectionHandles,
          stylistBrief: brief,
        });
        } catch (catalogErr) {
          console.warn('[Omafit catalog-search] fetch falhou (rede/CORS):', catalogErr);
          return;
        }
        lastCatalogSearch = {
          diagnostic: searchRes.diagnostic,
          error: searchRes.error,
          httpStatus: searchRes.httpStatus,
          debug: searchRes.debug,
        };
        if (searchRes.error === 'no_session') {
          console.warn(
            '[Omafit catalog-search] no_session — a app Omafit no Railway não tem sessão Shopify para esta loja. Abra o app no admin Shopify da loja (produção).',
            searchRes.debug || ''
          );
        }
        if (searchRes.store_profile) {
          stylistStoreProfileRef.current = searchRes.store_profile;
        }
        if (searchRes.style_match_status) {
          catalogStyleMatchStatus = searchRes.style_match_status;
        }
        if (searchRes.candidates.length) {
          candidate_products = searchRes.candidates;
        } else if (
          stylistEnabled &&
          intention === 'custom' &&
          searchRes.error &&
          searchRes.error !== 'no_session'
        ) {
          console.warn('[Omafit catalog-search] sem candidatos para pedido custom:', searchRes);
        }
        if (searchRes.error && searchRes.error !== 'no_session') {
          console.warn('[Omafit catalog-search]', searchRes.error, searchRes.diagnostic || '');
        }
      };

      const effectiveProductName = resolveDisplayProductName(
        localProductName,
        tryOnSubmitMetaRef.current?.productName,
        anchorPdpGarmentDisplayRef.current?.productName,
        product?.name,
        productName
      );
      const langForDisplay: 'pt' | 'es' | 'en' =
        currentLanguage === 'es' ? 'es' : currentLanguage === 'en' ? 'en' : 'pt';
      const selectedColorLabel = resolveSelectedColorLabel({
        hex: selectedColorHex,
        catalogColors: productCatalog.colors,
        variantOptions: selectedVariantOptions,
        language: langForDisplay,
      });

      if (
        stylistEnabled &&
        canOmafitSearch &&
        (intention === 'custom' || intention === 'add_to_cart')
      ) {
        shopifyCollectionHandles = await ensureCatalogCollectionHandles();
      }
      const collectionHandlesLine = shopifyCollectionHandles.join(', ');

      const allowStylistCards = wantsStylistProductSuggestions({
        message: customMessage,
        styleIntent: explicitStyleIntent,
        intencaoUsuario: intention === 'add_to_cart' ? 'consultor_outfit_inicial' : 'custom_message',
        interactionCount,
      });

      if (stylistEnabled && intention === 'custom' && customMessage && canOmafitSearch && allowStylistCards) {
        const ctx = collectionHandlesLine ? ` | coleções Shopify: ${collectionHandlesLine}` : '';
        const enrichedQuery = [customMessage, localProductName, localProductDescription]
          .filter((s) => String(s || '').trim())
          .join(' | ') + ctx;
        await runOmafitCatalogSearch(enrichedQuery);
      } else if (stylistEnabled && intention === 'add_to_cart' && canOmafitSearch) {
        const ctx = collectionHandlesLine ? ` | coleções Shopify: ${collectionHandlesLine}` : '';
        const autoQuery = [
          `Combinar outfit com ${localProductName || 'esta peça'}`,
          localProductDescription,
          `Coleção tipo ${localCollectionType || 'upper'}`,
          'calça jeans casaco camisa calçado acessórios cores neutras',
        ]
          .filter((s) => String(s || '').trim())
          .join(' | ') + ctx;

        const prefetchPromise = stylistCatalogPrefetchPromiseRef.current;
        stylistCatalogPrefetchPromiseRef.current = null;
        let fromPrefetch: OmafitCatalogCandidate[] | undefined;
        if (prefetchPromise) {
          try {
            fromPrefetch = await prefetchPromise;
          } catch {
            fromPrefetch = undefined;
          }
        }
        if (fromPrefetch && fromPrefetch.length > 0) {
          candidate_products = fromPrefetch;
        } else {
          await runOmafitCatalogSearch(autoQuery);
        }
        if (candidate_products?.length) {
          intencaoForPayload = 'consultor_outfit_inicial';
          customMessageForPayload = t('stylistInitialOutfitAsk').replace(
            /\{productName\}/g,
            effectiveProductName || localProductName || 'esta peça'
          );
          skipUserMessageValidation = true;
        }
      }

      const nOmafitCandidates = candidate_products?.length ?? 0;
      if (!canOmafitSearch) {
        console.warn('[Omafit] Pesquisa de catálogo desligada no bundle do widget.', {
          VITE_OMAFIT_APP_URL_definida: hasOmafitUrl,
          VITE_OMAFIT_WIDGET_HMAC_SECRET_ou_VITE_WIDGET_CATALOG_HMAC_SECRET: hasOmafitSecret,
          shopDomain_presente: hasShopDomain,
          publicId_presente: hasPublicId,
          dica:
            'No .env à raiz do projeto: VITE_OMAFIT_APP_URL (URL pública da app, sem / final) e o mesmo segredo HMAC que na app Omafit (Railway: WIDGET_CATALOG_HMAC_SECRET). Depois: npm run build e volte a publicar o JS do widget. O shopDomain e publicId vêm das props do embed.',
        });
      } else if (
        nOmafitCandidates === 0 &&
        (intention === 'custom' || intention === 'add_to_cart')
      ) {
        console.warn('[Omafit] catalog-search devolveu 0 candidatos.', {
          shopDomain: effectiveShopDomain,
          publicId,
          excludeHandle: (localProductHandle || productHandle || '').trim(),
          collectionHandlesEnviados: shopifyCollectionHandles,
          colecoesInferidasApi: lastCatalogSearch?.debug?.resolved_collection_handles,
          targetGender: lastCatalogSearch?.debug?.target_gender,
          effectiveSearchGender: lastCatalogSearch?.debug?.effective_search_gender,
          counts: lastCatalogSearch?.debug?.counts,
          hint: lastCatalogSearch?.debug?.hint,
          resposta: lastCatalogSearch,
          checklist:
            '1) Produto em pelo menos uma coleção Shopify com outras peças. 2) Redeploy app Omafit (Railway). 3) Tema com data-collection-handles ou product-by-handle com coleções. 4) Imagem destacada nos candidatos. 5) target_gender no debug — tabela só masculina/feminina pode filtrar tudo.',
        });
      } else {
        console.log('🛍️ Omafit candidatos para o consultor:', nOmafitCandidates);
      }

      const anchorPrice = resolveAnchorProductPrice(productCatalog, selectedVariantId);
      const previouslySuggestedProducts = lastStylistSuggestionsRef.current
        .map((s) => ({
          handle: s.handle,
          title: s.title,
          price_amount: s.price_amount ?? null,
          currency_code: s.currency_code ?? null,
        }))
        .filter((s) => s.handle);

      const payload = {
        altura_cm: sizeData.height,
        peso_kg: sizeData.weight,
        peito_cm: chestValue,
        cintura_cm: waistValue,
        quadril_cm: hipValue,
        tipo_corpo: sizeData.bodyType || 'regular',
        ajuste_preferido: sizeData.fit || 'regular',
        genero: sizeData.gender || 'unisex',
        chart_gender_scope: chartGenderScope,
        elasticidade: localCollectionElasticity || 'light_flex',
        categoria: localCollectionType || 'upper',
        tamanho_calculado_algoritmo:
          String(tryOnAlgorithmSizeRef.current || '').trim(),
        recommendation_mode: sizeRecommendationRef.current?.mode || undefined,
        tamanho_alternativo: sizeRecommendationRef.current?.alternateSize || undefined,
        fit_breakdown: sizeRecommendationRef.current?.breakdown || undefined,
        recommendation_text: sizeRecommendationRef.current?.fullText || undefined,
        recommendation_confidence: sizeRecommendationRef.current?.probabilities[0]?.probability,
        intencao_usuario: intencaoForPayload,
        custom_message: customMessageForPayload,
        session_id: analyticsSessionId || sessionId,
        interaction_count: interactionCount,
        skip_user_message_validation: skipUserMessageValidation,
        shopper_first_name: verifiedShopperFirstNameRef.current || undefined,
        shop_name: localStoreName,
        shop_domain: effectiveShopDomain,
        language: currentLanguage,
        product_name: effectiveProductName || undefined,
        product_description: localProductDescription,
        available_sizes: productCatalog.sizes,
        available_colors: productCatalog.colors,
        selected_image: selectedProductImage,
        selected_color: selectedColorLabel || selectedColorHex,
        selected_color_hex: selectedColorHex,
        variant_catalog: productCatalog.variants.slice(0, 55),
        complementary_product: complementaryProduct,
        chat_history: (() => {
          const base = chatMessages
            .slice(-12)
            .filter(m => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim().length > 0)
            .map(m => ({ role: m.role, content: String(m.content || '').trim() }));
          const q =
            (intencaoForPayload === 'custom_message' ||
              intencaoForPayload === 'consultor_outfit_inicial') &&
            customMessageForPayload
              ? String(customMessageForPayload).trim()
              : '';
          if (q) {
            const last = base[base.length - 1];
            if (!last || last.role !== 'user' || last.content !== q) {
              base.push({ role: 'user', content: q });
            }
          }
          return base;
        })(),
        ...(candidate_products ? { candidate_products } : {}),
        ...(anchorPrice.price_amount != null
          ? {
              anchor_product_price_amount: anchorPrice.price_amount,
              anchor_product_currency_code: anchorPrice.currency_code || undefined,
            }
          : {}),
        ...(previouslySuggestedProducts.length
          ? { previously_suggested_products: previouslySuggestedProducts }
          : {}),
        ...((analyticsSessionIdRef.current || analyticsSessionId) ? { tryon_session_id: analyticsSessionIdRef.current || analyticsSessionId } : {}),
        ...(() => {
          if (!stylistEnabled) return {};
          const brief = buildStylistBriefForSearch(
            String(customMessageForPayload || customMessage || '').trim() ||
              `Combinar outfit com ${effectiveProductName || localProductName || 'esta peça'}`
          );
          return {
            ...(canOmafitSearch ? { stylist_brief: brief } : {}),
            ...(brief.style_intent ? { style_intent: brief.style_intent } : {}),
            ...(brief.exclude_handles.length ? { exclude_handles: brief.exclude_handles } : {}),
            ...(catalogStyleMatchStatus ? { style_match_status: catalogStyleMatchStatus } : {}),
          };
        })(),
      };

      console.log('🤖 [GPT PAYLOAD] Catálogo enviado para validate-size:');
      console.log('   • tamanho_calculado_algoritmo (payload):', tryOnAlgorithmSizeRef.current || sizeRecommendationRef.current?.headline || '');
      console.log('   • available_sizes:', payload.available_sizes?.length || 0, payload.available_sizes);
      console.log('   • available_colors:', payload.available_colors?.length || 0, payload.available_colors);
      console.log('   • variant_catalog:', payload.variant_catalog?.length || 0);
      console.log('   • selected_color:', payload.selected_color || 'não definido');
      console.log('   • selected_image:', payload.selected_image ? `${String(payload.selected_image).substring(0, 120)}...` : 'não definido');

      console.log('📤 Enviando payload para validate-size:', payload);

      const response = await fetch(getSupabaseFunctionUrl('validate-size'), {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${supabaseAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Erro na resposta:', response.status, errorText);
        throw new Error('Erro ao chamar assistente');
      }

      const rawBody = await response.text();
      let result: { success?: boolean; data?: Record<string, unknown>; message?: string };
      try {
        result = rawBody ? (JSON.parse(rawBody) as typeof result) : {};
      } catch (parseErr) {
        console.error('❌ validate-size devolveu corpo não-JSON:', rawBody?.slice?.(0, 800) ?? rawBody, parseErr);
        throw new Error('Resposta inválida do assistente');
      }
      console.log('📥 Resposta validate-size:', rawBody?.slice?.(0, 2000) ?? rawBody);

      if (result.success && result.data && typeof result.data === 'object') {
        const data = result.data;
        const should_end_conversation = Boolean(data.should_end_conversation);
        const suggested_products = data.suggested_products;
        const tamanhoFinal = String(data.tamanho_final ?? '').trim();
        const allowOpeningExtras = !stylistOpeningExtrasConsumedRef.current;
        let explicacao = typeof data.explicacao === 'string' ? data.explicacao.trim() : '';
        if (!explicacao && tamanhoFinal && allowOpeningExtras) {
          const sizeFallback = {
            pt: `Tamanho sugerido: ${tamanhoFinal}. Veja o espelho virtual e adicione ao carrinho se quiser.`,
            es: `Talla sugerida: ${tamanhoFinal}. Mira el espejo virtual y añade al carrito si te encaja.`,
            en: `Suggested size: ${tamanhoFinal}. Check the mirror and add to cart if you like it.`,
          };
          explicacao = sizeFallback[currentLanguage] || sizeFallback.en;
        }

        const langForLead: 'pt' | 'es' | 'en' =
          currentLanguage === 'es' ? 'es' : currentLanguage === 'en' ? 'en' : 'pt';
        if (!should_end_conversation && tamanhoFinal && allowOpeningExtras) {
          explicacao = prependIdealSizeLeadIfMissing(
            explicacao,
            tamanhoFinal,
            effectiveProductName || localProductName,
            langForLead
          );
        }

        if (!explicacao && !should_end_conversation && !allowOpeningExtras) {
          const neutralFollowUp = {
            pt: 'Se quiser, diga como podemos ajudar com esta peça ou use o botão para adicionar ao carrinho.',
            es: 'Si quieres, dime cómo te ayudo con esta prenda o usa el botón para añadir al carrito.',
            en: 'Tell me how we can help with this piece, or use the button to add it to your cart.',
          };
          explicacao = neutralFollowUp[currentLanguage] || neutralFollowUp.en;
        }

        if (!explicacao) {
          console.error('❌ validate-size sem explicacao/tamanho:', result);
          throw new Error('Resposta do assistente sem texto');
        }

        // Se a conversa deve ser encerrada (conteúdo inadequado), mostrar mensagem e bloquear
        if (should_end_conversation) {
          if (requestSeq !== gptAssistSeqRef.current) return;
          setChatMessages(prev => [...prev, {
            role: 'assistant',
            content: explicacao,
            timestamp: Date.now()
          }]);
          stylistOpeningExtrasConsumedRef.current = true;
          setInteractionCount(5); // Bloquear novas interações
          return;
        }

        let suggestedProductsBlock: ChatMessage['suggestedProducts'];
        if (stylistEnabled && allowStylistCards && candidate_products?.length) {
          const cmap = new Map(candidate_products.map((c) => [c.handle.toLowerCase(), c]));
          const resolveCardCandidate = (token: string) => {
            const raw = String(token || '').trim();
            if (!raw) return null;
            const slug = raw
              .replace(/^https?:\/\/[^/]+\/products\//i, '')
              .split('?')[0]
              .trim()
              .toLowerCase();
            for (const key of [raw.toLowerCase(), slug]) {
              if (key && cmap.has(key)) return cmap.get(key)!;
            }
            const norm = raw.toLowerCase();
            for (const c of candidate_products) {
              const title = String(c.title || '').trim().toLowerCase();
              if (title && (title === norm || title.includes(norm) || norm.includes(title))) {
                return c;
              }
            }
            return null;
          };
          const mapTokenToCard = (token: string, rationale?: string) => {
            const c = resolveCardCandidate(token);
            if (!c) return null;
            const price_label = formatCatalogPrice(
              c.price_amount,
              c.currency_code,
              langForDisplay
            );
            return {
              handle: c.handle,
              title: c.title,
              image_url: c.image_url,
              rationale: String(rationale || '').trim() || undefined,
              price_amount: c.price_amount,
              currency_code: c.currency_code,
              ...(price_label ? { price_label } : {}),
            };
          };

          const mappedFromGpt = (Array.isArray(suggested_products) ? suggested_products : [])
            .map((s: { handle?: string; rationale?: string; title?: string }) =>
              mapTokenToCard(
                String(s?.handle || s?.title || '').trim(),
                String(s?.rationale || '').trim()
              )
            )
            .filter(Boolean) as NonNullable<ChatMessage['suggestedProducts']>;

          const deduped: NonNullable<ChatMessage['suggestedProducts']> = [];
          const seen = new Set<string>();
          for (const card of mappedFromGpt) {
            const hk = card.handle.toLowerCase();
            if (seen.has(hk)) continue;
            seen.add(hk);
            deduped.push(card);
            if (deduped.length >= 3) break;
          }

          const neutralCardRationale =
            langForDisplay === 'es'
              ? 'Buena combinación con tu look actual.'
              : langForDisplay === 'en'
                ? 'Pairs well with your outfit.'
                : 'Combina bem com o seu look atual.';
          const diversifiedCards = diversifyStylistCards(
            deduped,
            candidate_products,
            (handle) => mapTokenToCard(handle, neutralCardRationale),
            mappedFromGpt,
          );
          suggestedProductsBlock = diversifiedCards.length > 0 ? diversifiedCards : undefined;
        }

        let stylistImpressionId: string | undefined;
        let anchorForStylistMsg: string | undefined;
        if (suggestedProductsBlock?.length && stylistSearchAnchorRef.current.trim()) {
          stylistImpressionId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `imp_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
          anchorForStylistMsg = stylistSearchAnchorRef.current.trim();
        }

        if (requestSeq !== gptAssistSeqRef.current) return;
        setChatMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: explicacao,
            timestamp: Date.now(),
            ...(stylistEnabled && suggestedProductsBlock?.length
              ? { suggestedProducts: suggestedProductsBlock }
              : {}),
            ...(stylistEnabled && suggestedProductsBlock?.length && stylistImpressionId && anchorForStylistMsg
              ? { stylistImpressionId, stylistAnchorHandle: anchorForStylistMsg }
              : {}),
          },
        ]);

        stylistOpeningExtrasConsumedRef.current = true;

        if (stylistEnabled && suggestedProductsBlock?.length) {
          lastStylistSuggestionsRef.current = suggestedProductsBlock;
          suggestedHandlesHistoryRef.current = [
            ...new Set([
              ...suggestedHandlesHistoryRef.current,
              ...suggestedProductsBlock.map((s) => String(s.handle || '').trim().toLowerCase()).filter(Boolean),
            ]),
          ];
          if (stylistImpressionId && anchorForStylistMsg) {
            lastStylistImpressionMetaRef.current = {
              impressionId: stylistImpressionId,
              anchorHandle: anchorForStylistMsg,
            };
          }
        } else if (allowOpeningExtras) {
          lastStylistImpressionMetaRef.current = null;
        }

        setInteractionCount(
          typeof result.interaction_count === 'number' ? result.interaction_count : interactionCount + 1
        );
      } else {
        console.error('❌ validate-size formato inesperado:', result);
        throw new Error(result.message || 'Erro ao processar resposta');
      }
    } catch (error) {
      console.error('Erro ao chamar GPT:', error);
      const sz = String(calculatedSize || recommendedSize || '').trim();
      const allowOpeningExtras = !stylistOpeningExtrasConsumedRef.current;
      const fallbackMessages = {
        pt: !allowOpeningExtras
          ? sz
            ? 'Assistência instável. Veja o espelho virtual e tente novamente em instantes.'
            : `${localProductName ? `${localProductName}: ` : ''}Ótima escolha para o seu perfil — adicione ao carrinho.`
          : sz
            ? `Assistência instável. Tamanho sugerido: ${sz}. Veja o espelho e adicione ao carrinho se quiser.`
            : `${localProductName ? `${localProductName}: ` : ''}Ótima escolha para o seu perfil — adicione ao carrinho.`,
        es: !allowOpeningExtras
          ? sz
            ? 'Sin asistente por ahora. Mira el espejo virtual e inténtalo de nuevo en unos instantes.'
            : `${localProductName ? `${localProductName}: ` : ''}Te queda muy bien — agrégalo al carrito.`
          : sz
            ? `Sin asistente por ahora. Talla sugerida: ${sz}. Mira el espejo y añade al carrito si te encaja.`
            : `${localProductName ? `${localProductName}: ` : ''}Te queda muy bien — agrégalo al carrito.`,
        en: !allowOpeningExtras
          ? sz
            ? 'Assistant unavailable. Check the virtual mirror and try again in a moment.'
            : `${localProductName ? `${localProductName}: ` : ''}Great fit for you — add to cart.`
          : sz
            ? `Assistant unavailable. Suggested size: ${sz}. Check the mirror and add to cart if you like it.`
            : `${localProductName ? `${localProductName}: ` : ''}Great fit for you — add to cart.`,
      };

      if (requestSeq !== gptAssistSeqRef.current) return;
      setChatMessages(prev => [...prev, {
        role: 'assistant',
        content: fallbackMessages[currentLanguage],
        timestamp: Date.now()
      }]);
      stylistOpeningExtrasConsumedRef.current = true;
    } finally {
      if (requestSeq === gptAssistSeqRef.current) {
        setGptLoading(false);
      }
    }
  };

  const submitFitFeedback = async (fitResult: 'small' | 'good' | 'large') => {
    setFitFeedbackSent(fitResult);
    try {
      await fetch(getSupabaseFunctionUrl('fit-feedback'), {
        method: 'POST',
        headers: getSupabaseFunctionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          shop_domain: effectiveShopDomain || null,
          tryon_session_id: analyticsSessionId || null,
          recommended_size: sizeRecommendationRef.current?.primarySize || null,
          alternate_size: sizeRecommendationRef.current?.alternateSize || null,
          recommendation_mode: sizeRecommendationRef.current?.mode || null,
          fit_result: fitResult,
        }),
      });
    } catch (feedbackError) {
      console.warn('Não foi possível guardar o retorno de caimento', feedbackError);
    }
  };

  const handleAddToCart = (shopperSize?: string) => {
    if (isAddingToCart) return;
    if (typeof shopperSize === 'string' && shopperSize.trim()) {
      shopperChosenSizeRef.current = shopperSize.trim();
    }
    const shopperChosenSize = shopperChosenSizeRef.current;

    const sizeDecision = decideCartSize({
      catalog: productCatalog,
      selectedVariantOptions,
      selectedVariantId,
      recommendationMode: sizeRecommendationRef.current?.mode || null,
      recommendedSize: sizeRecommendationRef.current?.primarySize || null,
      alternateSize: sizeRecommendationRef.current?.alternateSize || null,
      finalSize: sizeRecommendationRef.current?.finalSize || null,
      shopperSelectedSize: shopperChosenSize,
    });

    if (sizeDecision.action === 'choose') {
      // Sem recomendação única (ou recomendação sem variante disponível): pede o tamanho ao cliente.
      setPendingSizeChoice({ choices: sizeDecision.choices, suggested: sizeDecision.suggested });
      setAddToCartFeedback('');
      return;
    }
    setPendingSizeChoice(null);

    setIsAddingToCart(true);
    setAddToCartFeedback('');

    const requestId = "cart_" + sessionId + "_" + Date.now();
    const sizeOptionName =
      Object.keys(selectedVariantOptions).find((optionName) => detectOptionKind(optionName) === 'size') || 'Tamanho';
    const chosenSize = sizeDecision.size || '';
    const recommendedCartSize = normalizeOptionValue(chosenSize);
    const selectedOptions = Object.entries(selectedVariantOptions).reduce<Record<string, string>>((acc, [key, value]) => {
      const normalizedKey = normalizeOptionValue(key);
      const normalizedValue = normalizeOptionValue(value);
      if (!normalizedKey || !normalizedValue) return acc;
      acc[normalizedKey] = normalizedValue;
      return acc;
    }, {});

    const currentSelectedSize = normalizeOptionValue(selectedOptions[sizeOptionName] || '');
    const hasSizeOverride =
      Boolean(recommendedCartSize) &&
      normalizeSizeToken(recommendedCartSize) !== normalizeSizeToken(currentSelectedSize);

    if (recommendedCartSize) {
      selectedOptions[sizeOptionName] = recommendedCartSize;
      const chosenNote = currentLanguage === 'es'
        ? "Talla elegida: " + recommendedCartSize
        : currentLanguage === 'en'
          ? "Selected size: " + recommendedCartSize
          : "Tamanho escolhido: " + recommendedCartSize;
      setAddToCartFeedback(chosenNote);
    }

    // Variante do tamanho decidido. Sem id confiável, o script da loja resolve pelo tamanho enviado.
    const primaryVariantIdResolved = sizeDecision.variantId
      || (sizeDecision.source === 'no_size_option' ? (selectedVariantId || null) : null);

    const cartVariantBundle: Array<{ variant_id: number; quantity: number }> = [];
    const seenVariantNums = new Set<number>();
    const pushVariantToBundle = (raw: string | null | undefined) => {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 1 || seenVariantNums.has(n)) return;
      seenVariantNums.add(n);
      cartVariantBundle.push({ variant_id: n, quantity: 1 });
    };

    pushVariantToBundle(primaryVariantIdResolved);
    // O produto atual entra só com o tamanho decidido acima; a linha guardada no try-on
    // pode ter sido resolvida com outro tamanho (ou com o padrão da página).
    const currentProductId = String(product?.id || productId || '').trim();
    for (const row of Object.values(tryOnCartLinesByProductRef.current)) {
      if (currentProductId && String(row.productId || '').trim() === currentProductId) continue;
      pushVariantToBundle(row.variantId);
    }

    const cartPayload = {
      type: 'omafit-add-to-cart-request',
      requestId,
      source: 'omafit-widget',
      product: {
        id: product?.id || productId,
        name: localProductName || productName
      },
      selection: {
        image_url: selectedProductImage,
        color_hex: selectedColorHex,
        recommended_size: recommendedCartSize || null,
        recommended_size_label: recommendedCartSize || null,
        variant_option_name: sizeOptionName,
        selected_options: selectedOptions,
        // Só envia a variante da página quando o produto não tem tamanhos.
        selected_variant_id: sizeDecision.source === 'no_size_option' ? (selectedVariantId || null) : (sizeDecision.variantId || null),
        /** Tamanho definido pela recomendação única ou escolhido pelo cliente no provador. */
        size_confirmed: sizeDecision.source !== 'no_size_option',
        size_source: sizeDecision.source,
      },
      quantity: 1,
      shop_domain: effectiveShopDomain,
      /** Pacote: produto atual no provador + todos os que tiveram try-on nesta sessão (Shopify /cart/add.js items). */
      cart_variant_bundle: cartVariantBundle.length > 0 ? cartVariantBundle.slice(0, 15) : undefined,
      metadata: {
        session_id: analyticsSessionId || sessionId,
        language: currentLanguage,
        recommended_size_label: recommendedCartSize || null,
        variant_option_name: sizeOptionName,
        selected_variant_id: sizeDecision.source === 'no_size_option' ? (selectedVariantId || null) : (sizeDecision.variantId || null),
        variant_catalog_count: productCatalog.variants.length,
        try_on_bundle_count: cartVariantBundle.length,
        size_source: sizeDecision.source,
      }
    };

    console.log('🛒 Solicitando add to cart ao parent:', cartPayload);

    window.parent.postMessage(cartPayload, '*');

    setTimeout(() => {
      setIsAddingToCart((current) => {
        if (current) {
          const timeoutMessages = {
            pt: 'Ainda processando o carrinho... tente novamente em instantes.',
            es: 'Aún procesando el carrito... inténtalo de nuevo en instantes.',
            en: 'Still processing cart... please try again shortly.'
          };
          setAddToCartFeedback(timeoutMessages[currentLanguage]);
          return false;
        }
        return current;
      });
    }, 8000);
  };

  const nextImage = () => {
    setCurrentImageIndex((prev) => (prev + 1) % availableImages.length);
  };

  const prevImage = () => {
    setCurrentImageIndex((prev) => (prev - 1 + availableImages.length) % availableImages.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = () => {
    if (touchStartX.current - touchEndX.current > 50) {
      nextImage();
    }
    if (touchEndX.current - touchStartX.current > 50) {
      prevImage();
    }
    touchStartX.current = 0;
    touchEndX.current = 0;
  };

  const goBack = () => {
    switch (step) {
      case 'calculator':
        setStep('info');
        break;
      case 'photo':
        formOnlySizingAfterChartRef.current = false;
        skipFormOnlySizingPayloadRef.current = null;
        setError('');
        setStep('calculator');
        break;
      default:
        break;
    }
  };

  /** Hero: só revelar fundo marca+foto quando UI/fontes estiverem prontos — evita flash vermelho+foto antes do texto alinhado. */
  const heroPresentationGateActive =
    Boolean(product) && tryonLayout !== 'pending' && tryonLayout === 'hero' && step !== 'result';

  const [heroPresentationReady, setHeroPresentationReady] = useState(false);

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

  // Verificar se o produto foi carregado
  if (!product) {
    return (
      <div
        className="w-full h-full bg-white flex items-center justify-center rounded-2xl"
        onContextMenu={(e) => e.preventDefault()}
      >
        <motion.div
          className="text-center"
          variants={tryonTextStaggerParent}
          initial="hidden"
          animate="show"
        >
          <motion.div variants={tryonTextStaggerChild} className="flex items-center justify-center gap-1 mb-4">
            <span
              className="inline-block w-2 h-2 rounded-full animate-bounce"
              style={{
                backgroundColor: effectivePrimaryColor,
                animationDelay: '0ms',
                animationDuration: '1.4s'
              }}
            />
            <span
              className="inline-block w-2 h-2 rounded-full animate-bounce"
              style={{
                backgroundColor: effectivePrimaryColor,
                animationDelay: '200ms',
                animationDuration: '1.4s'
              }}
            />
            <span
              className="inline-block w-2 h-2 rounded-full animate-bounce"
              style={{
                backgroundColor: effectivePrimaryColor,
                animationDelay: '400ms',
                animationDuration: '1.4s'
              }}
            />
          </motion.div>
          <motion.p variants={tryonTextStaggerChild} className="text-gray-700 text-base">
            {t('loadingProduct')}
          </motion.p>
        </motion.div>
      </div>
    );
  }

  /** Evita layout default e flash de idioma/cor antes do fetch inicial do widget_config. */
  if (tryonLayout === 'pending' || widgetConfigPending) {
    return (
      <div className="omafit-tryon-root h-full min-h-0 w-full flex-1" onContextMenu={(e) => e.preventDefault()}>
        <TryonLayoutPendingSplash
          primaryColor={localPrimaryColor}
          label={languageResolved ? t('loadingProduct') : ''}
        />
      </div>
    );
  }

  const displayImage = (() => {
    if (step === 'result' && anchorPdpGarmentDisplayRef.current?.imageUrl) {
      return anchorPdpGarmentDisplayRef.current.imageUrl;
    }
    return step === 'photo' ? selectedProductImage : product.garment_image;
  })();

  const displayProductLabel =
    step === 'result' && anchorPdpGarmentDisplayRef.current?.productName
      ? anchorPdpGarmentDisplayRef.current.productName
      : product.name;

  console.log('🎨 Estilos aplicados no widget:', { effectiveFontFamily, effectivePrimaryColor });

  const isSidebarLayout = tryonLayout === 'sidebar';
  const isHeroLayout = tryonLayout === 'hero';
  const embed = isSidebarLayout || isHeroLayout;
  /** Hero visual (fundo + logos + texto claro): desligado no chat/resultado para ficar como layout default. */
  const heroChromeActive = isHeroLayout && step !== 'result';
  const heroPrimaryContrast = getContrastTextColor(effectivePrimaryColor);
  const heroHasLightPrimary = heroPrimaryContrast === '#111827';
  const heroOutsideTextColor = heroHasLightPrimary ? '#111827' : '#FFFFFF';
  const heroOutsideMutedTextColor = heroHasLightPrimary
    ? 'rgba(17, 24, 39, 0.72)'
    : 'rgba(255, 255, 255, 0.82)';
  const heroOutsideTextShadow = heroHasLightPrimary
    ? undefined
    : '0 1px 3px rgba(0, 0, 0, 0.45)';

  return (
    <>
    <motion.div
      className={`omafit-tryon-root w-full min-h-0${
        embed ? ' flex h-full min-h-0 w-full flex-1 flex-col' : ''
      }${heroChromeActive ? ' omafit-tryon-hero' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
      initial={false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.52, ease: [0.22, 1, 0.36, 1] }}
    >
      <style>{`
        ${widgetFontCss}

        .omafit-tryon-apple {
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        .omafit-tryon-apple h1,
        .omafit-tryon-apple h2,
        .omafit-tryon-apple h3,
        .omafit-tryon-apple h4 {
          letter-spacing: -0.025em;
        }
        @media (prefers-reduced-motion: reduce) {
          .omafit-tryon-apple *,
          .omafit-tryon-apple *::before,
          .omafit-tryon-apple *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
            scroll-behavior: auto !important;
          }
        }

        .bg-primary { background-color: ${effectivePrimaryColor} !important; }
        .text-primary { color: ${effectivePrimaryColor} !important; }
        .border-primary { border-color: ${effectivePrimaryColor} !important; }
        .hover\\:bg-primary-dark:hover { background-color: ${hoverColor} !important; }
        .hover\\:border-primary:hover { border-color: ${effectivePrimaryColor} !important; }
        .focus\\:ring-primary:focus { --tw-ring-color: ${effectivePrimaryColor} !important; }

        .omafit-apple-block {
          background-color: #FFFFFF;
          border: 1px solid rgba(0, 0, 0, 0.08);
          border-radius: 22px;
          box-shadow: 0 12px 32px -12px rgba(0, 0, 0, 0.08);
          color: #1D1D1F;
        }
        @keyframes omafit-scan-float {
          0% {
            transform: translateY(0px) rotateX(5deg) rotateY(-12deg);
          }
          50% {
            transform: translateY(-5px) rotateX(-4deg) rotateY(12deg);
          }
          100% {
            transform: translateY(0px) rotateX(5deg) rotateY(-12deg);
          }
        }
        @keyframes omafit-scan-sweep {
          0% {
            transform: translateY(-8px) translateZ(14px);
            opacity: 0;
          }
          12% {
            opacity: 1;
          }
          50% {
            transform: translateY(84px) translateZ(14px);
            opacity: 1;
          }
          88% {
            opacity: 1;
          }
          100% {
            transform: translateY(-8px) translateZ(14px);
            opacity: 0;
          }
        }
        @keyframes omafit-scan-ring-pulse {
          0%, 100% {
            transform: translate(-50%, -50%) rotateX(74deg) scale(0.94);
            opacity: 0.34;
          }
          50% {
            transform: translate(-50%, -50%) rotateX(74deg) scale(1.06);
            opacity: 0.72;
          }
        }
        @keyframes omafit-scan-shadow {
          0%, 100% {
            transform: translateX(-50%) scale(1);
            opacity: 0.24;
          }
          50% {
            transform: translateX(-50%) scale(0.84);
            opacity: 0.14;
          }
        }
        .omafit-scan-stage {
          position: relative;
          width: 132px;
          height: 112px;
          margin: 0 auto;
          perspective: 680px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .omafit-scan-aura {
          position: absolute;
          width: 96px;
          height: 96px;
          border-radius: 9999px;
          background: radial-gradient(circle, color-mix(in srgb, ${effectivePrimaryColor} 22%, transparent) 0%, transparent 72%);
          filter: blur(14px);
          pointer-events: none;
        }
        .omafit-scan-stage--complete .omafit-scan-aura {
          background: radial-gradient(circle, rgba(16, 185, 129, 0.32) 0%, transparent 72%);
        }
        .omafit-scan-rig {
          position: relative;
          width: 74px;
          height: 94px;
          transform-style: preserve-3d;
          animation: omafit-scan-float 4.8s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
          will-change: transform;
        }
        .omafit-scan-stage--complete .omafit-scan-rig {
          animation: none;
          transform: translateY(-2px) rotateX(0deg) rotateY(0deg);
          transition: transform 480ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .omafit-scan-ring {
          position: absolute;
          left: 50%;
          width: 112px;
          height: 112px;
          border-radius: 9999px;
          border: 1.5px solid color-mix(in srgb, ${effectivePrimaryColor} 45%, rgba(255, 255, 255, 0.65));
          box-shadow: 0 0 12px color-mix(in srgb, ${effectivePrimaryColor} 22%, transparent);
          pointer-events: none;
          animation: omafit-scan-ring-pulse 3.2s ease-in-out infinite;
        }
        .omafit-scan-ring--upper {
          top: 34%;
        }
        .omafit-scan-ring--lower {
          top: 68%;
          width: 102px;
          height: 102px;
          animation-delay: -1.6s;
        }
        .omafit-scan-stage--complete .omafit-scan-ring {
          animation: none;
          border-color: rgba(16, 185, 129, 0.5);
          box-shadow: 0 0 14px rgba(16, 185, 129, 0.25);
          transform: translate(-50%, -50%) rotateX(74deg) scale(1);
          opacity: 0.6;
        }
        .omafit-scan-card {
          position: relative;
          width: 100%;
          height: 100%;
          border-radius: 18px;
          overflow: hidden;
          border: 1px solid rgba(255, 255, 255, 0.85);
          background: linear-gradient(
            155deg,
            rgba(255, 255, 255, 0.92) 0%,
            rgba(245, 245, 247, 0.82) 100%
          );
          box-shadow:
            0 14px 28px -12px rgba(15, 23, 42, 0.24),
            inset 0 1px 1px rgba(255, 255, 255, 0.95);
          transform: translateZ(4px);
        }
        .omafit-scan-stage--complete .omafit-scan-card {
          border-color: rgba(16, 185, 129, 0.55);
          box-shadow:
            0 14px 28px -10px rgba(16, 185, 129, 0.28),
            inset 0 1px 1px rgba(255, 255, 255, 0.95);
        }
        .omafit-scan-garment {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
          filter: saturate(0.95) contrast(1.02);
        }
        .omafit-scan-garment-fallback {
          width: 100%;
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          background: radial-gradient(circle at 50% 35%, rgba(255,255,255,0.9), color-mix(in srgb, ${effectivePrimaryColor} 12%, #f5f5f7));
        }
        .omafit-scan-silhouette {
          width: 44px;
          height: 54px;
          border-radius: 12px 12px 10px 10px;
          background: linear-gradient(180deg, color-mix(in srgb, ${effectivePrimaryColor} 32%, white), color-mix(in srgb, ${effectivePrimaryColor} 16%, #e5e7eb));
          clip-path: polygon(28% 0%, 72% 0%, 100% 24%, 84% 38%, 76% 28%, 76% 100%, 24% 100%, 24% 28%, 16% 38%, 0% 24%);
        }
        .omafit-scan-grid {
          position: absolute;
          inset: 0;
          background-image:
            linear-gradient(to right, rgba(255, 255, 255, 0.24) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(255, 255, 255, 0.24) 1px, transparent 1px);
          background-size: 16px 16px;
          pointer-events: none;
        }
        .omafit-scan-beam {
          position: absolute;
          left: -6px;
          right: -6px;
          top: 0;
          height: 22px;
          background: linear-gradient(
            180deg,
            transparent 0%,
            color-mix(in srgb, ${effectivePrimaryColor} 32%, transparent) 48%,
            ${effectivePrimaryColor} 52%,
            color-mix(in srgb, ${effectivePrimaryColor} 28%, transparent) 58%,
            transparent 100%
          );
          filter: drop-shadow(0 0 8px color-mix(in srgb, ${effectivePrimaryColor} 65%, transparent));
          animation: omafit-scan-sweep 2.8s cubic-bezier(0.65, 0, 0.35, 1) infinite;
          pointer-events: none;
          will-change: transform, opacity;
        }
        .omafit-scan-stage--complete .omafit-scan-beam {
          display: none;
        }
        .omafit-scan-shadow {
          position: absolute;
          bottom: 0;
          left: 50%;
          width: 66px;
          height: 10px;
          border-radius: 9999px;
          background: radial-gradient(ellipse at center, rgba(15, 23, 42, 0.42) 0%, transparent 72%);
          filter: blur(4px);
          animation: omafit-scan-shadow 4.8s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
          pointer-events: none;
        }
        .omafit-scan-stage--complete .omafit-scan-shadow {
          animation: none;
          transform: translateX(-50%) scale(0.95);
          opacity: 0.2;
        }
        @media (prefers-reduced-motion: reduce) {
          .omafit-scan-rig {
            animation: none;
            transform: rotateX(4deg) rotateY(-8deg);
          }
          .omafit-scan-ring {
            animation: none;
            opacity: 0.45;
          }
          .omafit-scan-beam {
            animation: none;
            transform: translateY(36px) translateZ(14px);
            opacity: 0.65;
          }
          .omafit-scan-shadow {
            animation: none;
            transform: translateX(-50%) scale(0.95);
            opacity: 0.2;
          }
        }
        .omafit-hero-glass {
          background-color: rgba(255, 255, 255, 0.84) !important;
          -webkit-backdrop-filter: blur(22px) saturate(180%);
          backdrop-filter: blur(22px) saturate(180%);
          border: 1px solid rgba(255, 255, 255, 0.55) !important;
          border-radius: 24px;
          box-shadow: 0 16px 40px -14px rgba(0, 0, 0, 0.14);
          color: #1D1D1F !important;
        }

        ${
          heroChromeActive
            ? `
        .omafit-tryon-hero .omafit-hero-glass,
        .omafit-tryon-hero .omafit-hero-glass h2,
        .omafit-tryon-hero .omafit-hero-glass h3,
        .omafit-tryon-hero .omafit-hero-glass h4,
        .omafit-tryon-hero .omafit-shopper-account-card,
        .omafit-tryon-hero .omafit-shopper-account-card h4,
        .omafit-tryon-hero .omafit-shopper-restore,
        .omafit-tryon-hero .omafit-shopper-save {
          color: #1D1D1F !important;
        }
        .omafit-tryon-hero .omafit-hero-glass p,
        .omafit-tryon-hero .omafit-hero-glass label,
        .omafit-tryon-hero .omafit-shopper-account-card p,
        .omafit-tryon-hero .omafit-shopper-account-card label {
          color: #6E6E73;
        }
        .omafit-tryon-hero button.omafit-hero-floating-back {
          background-color: rgba(255, 255, 255, 0.84) !important;
          -webkit-backdrop-filter: blur(16px) saturate(180%);
          backdrop-filter: blur(16px) saturate(180%);
          color: #1D1D1F !important;
          border-color: rgba(255, 255, 255, 0.55) !important;
        }
        .omafit-tryon-hero button.omafit-hero-floating-back:hover {
          background-color: rgba(255, 255, 255, 0.96) !important;
        }
        .omafit-tryon-hero button.omafit-product-gallery-arrow {
          color: #1D1D1F !important;
        }
        `
            : ''
        }
      `}</style>

      {/* Full Screen — layouts avançados usam chrome externo; `contents` evita wrapper extra no layout default */}
      <div className={embed ? `flex h-full min-h-0 w-full min-w-0 flex-1 flex-col md:flex-row ${step !== 'result' ? 'overflow-y-auto md:overflow-hidden' : ''} ${isHeroLayout ? 'relative' : ''}` : 'contents'}>
        {heroChromeActive && (
          <>

            <div
              className={`pointer-events-none absolute z-30 hidden md:block ${
                step === 'calculator' || step === 'photo' ? 'left-14 top-3' : 'left-4 top-3'
              }`}
            >
              <div className="pointer-events-auto">
                {localStoreLogo && localStoreLogo.trim() !== '' ? (
                  <img
                    src={localStoreLogo}
                    alt={localStoreName || storeName || t('storeLogoAlt')}
                    className="h-11 w-auto max-w-[min(280px,40vw)] object-contain object-left"
                  />
                ) : (localStoreName || storeName) ? (
                  <span
                    className="text-sm font-semibold tracking-tight"
                    style={{ color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }}
                  >
                    {localStoreName || storeName}
                  </span>
                ) : null}
              </div>
            </div>
          </>
        )}
        {isSidebarLayout && (
          <TryOnLayoutShellSidebar
            primaryColor={localPrimaryColor}
            storeName={localStoreName || storeName || ''}
            logoUrl={localStoreLogo || ''}
            language={currentLanguage}
            step={step}
            steps={TRYON_CLOTHING_SIDEBAR_STEPS}
          />
        )}
        <div className={embed ? `flex min-w-0 flex-1 flex-col ${step === 'result' ? 'min-h-0 overflow-hidden' : 'md:min-h-0 md:overflow-hidden'}` : 'contents'}>
      {step === 'result' ? (
        <motion.div
          className={
            embed
              ? `relative flex min-h-0 flex-1 flex-col overflow-hidden ${heroChromeActive ? 'bg-transparent z-10' : 'bg-white'}`
              : 'fixed inset-0 z-50 flex min-h-0 flex-col overflow-hidden bg-white'
          }
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        >
          {embed ? (
            <button
              type="button"
              onClick={resetWidget}
              className="absolute left-2 top-2 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-600 shadow-md transition-colors hover:bg-white hover:text-gray-800"
              aria-label={t('back')}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={resetWidget}
                className="absolute left-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-600 shadow-sm transition-colors hover:bg-white hover:text-gray-800 md:hidden"
                aria-label={t('back')}
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div
                className="hidden items-center justify-between border-b p-4 md:flex"
                style={{ borderColor: localPrimaryColor }}
              >
              <button
                onClick={resetWidget}
                className="text-gray-500 transition-colors hover:text-gray-700"
              >
                <ArrowLeft className="h-6 w-6" />
              </button>

              <div className="flex flex-1 justify-center">
                {localStoreLogo && (
                  <img src={localStoreLogo} alt={localStoreName} className="h-12 w-auto object-contain" />
                )}
              </div>

              <div className="w-10" />
              </div>
            </>
          )}

          {/* Chat Messages — uma coluna; imagens de try-on vêm nas bolhas da loja */}
          <div
            className={`flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto ${
              embed ? 'px-2.5 pb-2 pt-12 md:px-4 md:pb-2 md:pt-12' : 'px-2.5 pb-2 pt-12 md:p-4'
            }`}
          >
            {!isSidebarLayout && localStoreLogo && localStoreLogo.trim() !== '' && (
              <div className="flex justify-center pb-1 md:hidden">
                <img
                  src={localStoreLogo}
                  alt={localStoreName || storeName || t('storeLogoAlt')}
                  className="max-h-8 w-auto max-w-[min(190px,65vw)] object-contain object-center"
                />
              </div>
            )}
            <AnimatePresence initial={false}>
            {chatMessages.map((message, index) => {
              if (
                message.role === 'assistant' &&
                !message.content.trim() &&
                !(message.suggestedProducts?.length) &&
                !message.tryOnImageUrl
              ) {
                return null;
              }
              return (
              <motion.div
                key={`${message.timestamp}-${index}`}
                className={`flex gap-1.5 md:gap-2 ${message.role === 'assistant' ? 'justify-start' : 'justify-end'}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              >
                {message.role === 'assistant' && localStoreLogo && (
                  <div className="flex-shrink-0 w-6 h-6 md:w-7 md:h-7 rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center p-0.5">
                    <img
                      src={localStoreLogo}
                      alt={localStoreName}
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}
                <div
                  className={`rounded-2xl px-3.5 py-3 md:p-4 ${
                    message.role === 'assistant'
                      ? 'max-w-[90%] md:max-w-[85%] bg-gray-100 text-gray-900'
                      : 'max-w-[82%] text-white'
                  }`}
                  style={message.role === 'user' ? { backgroundColor: localPrimaryColor, color: getContrastTextColor(localPrimaryColor) } : {}}
                >
                  {(() => {
                    const suggestedChainLayout =
                      message.role === 'assistant' &&
                      Boolean(message.tryOnImageUrl) &&
                      message.tryOnResultVariant === 'suggested';

                    const renderTryOnThumb = () =>
                      message.tryOnImageUrl ? (
                        <div className="overflow-hidden rounded-xl bg-gray-100 shadow-sm ring-1 ring-black/5">
                          <div className="aspect-[3/4] w-full">
                            <img
                              src={message.tryOnImageUrl}
                              alt=""
                              className="h-full w-full object-cover object-center"
                              loading="lazy"
                            />
                          </div>
                        </div>
                      ) : null;

                    if (suggestedChainLayout && message.tryOnImageUrl) {
                      return (
                        <>
                          <div className="mr-auto w-full max-w-[min(204px,52vw)] md:max-w-[236px]">
                            {renderTryOnThumb()}
                          </div>
                          {message.content.trim() ? (
                            <p className="mt-3 text-sm md:text-base whitespace-pre-line">{message.content}</p>
                          ) : null}
                        </>
                      );
                    }

                    return (
                      <>
                        {message.content.trim() ? (
                          <p className="text-sm md:text-base whitespace-pre-line">{message.content}</p>
                        ) : null}
                        {message.tryOnImageUrl ? (
                          <div
                            className={`mr-auto w-full max-w-[min(204px,52vw)] md:max-w-[236px] ${
                              message.content.trim() ? 'mt-3' : ''
                            }`}
                          >
                            {renderTryOnThumb()}
                          </div>
                        ) : null}
                      </>
                    );
                  })()}
                  {stylistEnabled && message.role === 'assistant' && message.suggestedProducts?.length ? (
                    <div className="mt-3 flex flex-col gap-3 border-t border-gray-200 pt-3">
                      {message.suggestedProducts.map((sp) => {
                        const useCartCta = productLooksLikeNonGarmentForTryOn({
                          title: sp.title,
                          handle: sp.handle,
                        });
                        return (
                        <div
                          key={sp.handle}
                          className="flex gap-3 rounded-xl border border-gray-200 bg-white p-2 shadow-sm"
                        >
                          <div className="flex w-[5.25rem] shrink-0 flex-col items-stretch gap-1.5">
                            {sp.image_url ? (
                              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                                <img
                                  src={sp.image_url}
                                  alt=""
                                  className="h-full w-full object-cover"
                                  loading="lazy"
                                />
                              </div>
                            ) : (
                              <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-400">
                                …
                              </div>
                            )}
                            <button
                              type="button"
                              disabled={
                                tryOnLoadingInChat ||
                                Boolean(pendingSuggestedHandle) ||
                                loading ||
                                (useCartCta && isAddingToCart)
                              }
                              onClick={() =>
                                useCartCta
                                  ? void handleSuggestedProductAddToCart(sp.handle, {
                                      stylistImpressionId: message.stylistImpressionId,
                                      stylistAnchorHandle: message.stylistAnchorHandle,
                                    })
                                  : void handleSuggestedProductTryOn(sp.handle, {
                                      autoSubmitTryOn: true,
                                      stylistImpressionId: message.stylistImpressionId,
                                      stylistAnchorHandle: message.stylistAnchorHandle,
                                    })
                              }
                              className="w-full rounded-md border border-gray-300 bg-white px-1 py-1.5 text-center text-[11px] font-semibold leading-tight text-gray-800 shadow-sm transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {pendingSuggestedHandle === sp.handle
                                ? t('loadingSuggestedProduct')
                                : useCartCta
                                  ? t('suggestedAddToCartCta')
                                  : t('suggestedExperimentarCta')}
                            </button>
                          </div>
                          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                            <p className="text-sm font-semibold text-gray-900 line-clamp-2">{sp.title}</p>
                            {sp.price_label ? (
                              <p className="text-xs font-semibold text-gray-800">{sp.price_label}</p>
                            ) : null}
                            {sp.rationale ? (
                              <p className="text-xs text-gray-600 line-clamp-2">{sp.rationale}</p>
                            ) : null}
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </motion.div>
            );
            })}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {tryOnLoadingInChat && (
                <motion.div
                  key="chat-tryon-loading"
                  className="flex gap-2 justify-start"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.22, ease: 'easeOut' }}
                >
                  {localStoreLogo && (
                    <div className="flex-shrink-0 w-8 h-8 rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center p-1">
                      <img
                        src={localStoreLogo}
                        alt={localStoreName}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  )}
                  <div className="max-w-[85%] flex-1 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                    <div className="mb-3 flex items-center justify-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full animate-bounce"
                        style={{
                          backgroundColor: localPrimaryColor,
                          animationDelay: '0ms',
                          animationDuration: '1.4s',
                        }}
                      />
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full animate-bounce"
                        style={{
                          backgroundColor: localPrimaryColor,
                          animationDelay: '200ms',
                          animationDuration: '1.4s',
                        }}
                      />
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full animate-bounce"
                        style={{
                          backgroundColor: localPrimaryColor,
                          animationDelay: '400ms',
                          animationDuration: '1.4s',
                        }}
                      />
                    </div>
                    <p
                      className="text-center text-base font-semibold leading-snug md:text-lg"
                      style={{ color: localPrimaryColor }}
                    >
                      {processingMessage}
                    </p>
                    <div className="mt-3 rounded-lg border border-yellow-200 bg-yellow-50 p-2.5 md:p-3">
                      <p className="text-center text-xs font-medium leading-snug text-yellow-900 md:text-sm">
                        {t('estimatedTime')}
                      </p>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Loading Indicator */}
            <AnimatePresence>
            {gptLoading && (
              <motion.div
                className="flex gap-2 justify-start"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
              >
                {localStoreLogo && (
                  <div className="flex-shrink-0 w-8 h-8 rounded-full overflow-hidden bg-white shadow-sm flex items-center justify-center p-1">
                    <img
                      src={localStoreLogo}
                      alt={localStoreName}
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}
                <div className="max-w-[80%] rounded-2xl p-4 bg-gray-100">
                  <div className="flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-full animate-bounce"
                      style={{
                        backgroundColor: localPrimaryColor,
                        animationDelay: '0ms',
                        animationDuration: '1.4s'
                      }}
                    />
                    <span
                      className="inline-block w-2 h-2 rounded-full animate-bounce"
                      style={{
                        backgroundColor: localPrimaryColor,
                        animationDelay: '200ms',
                        animationDuration: '1.4s'
                      }}
                    />
                    <span
                      className="inline-block w-2 h-2 rounded-full animate-bounce"
                      style={{
                        backgroundColor: localPrimaryColor,
                        animationDelay: '400ms',
                        animationDuration: '1.4s'
                      }}
                    />
                  </div>
                </div>
              </motion.div>
            )}
            </AnimatePresence>

            {!gptLoading && sizeRecommendation?.fullText && (
              <div className="omafit-apple-block rounded-[22px] border border-black/[0.08] bg-white/95 px-5 py-3.5 text-sm leading-relaxed text-[#1D1D1F] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-full text-xs text-gray-500">{t('fitFeedbackPrompt')}</span>
                  {([
                    ['small', 'fitFeedbackSmall'],
                    ['good', 'fitFeedbackGood'],
                    ['large', 'fitFeedbackLarge'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      disabled={fitFeedbackSent !== null}
                      onClick={() => { void submitFitFeedback(value); }}
                      className="rounded-full bg-black/[0.06] px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-black/10 disabled:opacity-60"
                    >
                      {t(label)}
                    </button>
                  ))}
                  {fitFeedbackSent && <span className="text-xs text-gray-500">{t('fitFeedbackThanks')}</span>}
                </div>
              </div>
            )}

            <div className="pt-2 pb-1 text-center md:hidden">
              <a
                href="https://omafit.co"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="by Omafit"
                className="inline-block text-[11px] font-medium tracking-tight text-black/45 transition-opacity hover:text-black/70"
              >
                by <span className="font-bold">Omafit</span>
              </a>
            </div>
            <div ref={chatEndRef} />
          </div>

          {/* Input Area — chat disponível em todos os planos; chips/consultor de look só Growth+ */}
          {interactionCount < GPT_INTERACTION_LIMIT && chatMessages.length > 0 && !gptLoading && (
            <motion.div
              className="border-t bg-gray-50 p-2.5 md:p-4"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            >
              {pendingSizeChoice && (
                <div className="mb-3 rounded-xl border border-black/10 bg-white p-3" role="group" aria-label={cartSizeChoiceCopy(currentLanguage).title}>
                  <p className="text-sm font-semibold text-center text-gray-800">{cartSizeChoiceCopy(currentLanguage).title}</p>
                  <p className="text-xs text-center text-gray-500 mt-1 mb-2">{cartSizeChoiceHint(currentLanguage, pendingSizeChoice.suggested)}</p>
                  {pendingSizeChoice.choices.length > 0 ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      {pendingSizeChoice.choices.map((choice) => {
                        const suggested = pendingSizeChoice.suggested.includes(choice.label);
                        return (
                          <button
                            key={choice.label}
                            type="button"
                            onClick={() =>
                              pendingSizeChoice.suggestedHandle
                                ? void handleSuggestedProductAddToCart(
                                    pendingSizeChoice.suggestedHandle,
                                    pendingSizeChoice.suggestedOptions,
                                    choice.label,
                                  )
                                : handleAddToCart(choice.label)
                            }
                            className={"min-w-[44px] rounded-lg border px-3 py-2 text-sm font-semibold transition-colors " + (suggested ? 'border-black bg-black text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-100')}
                          >
                            {choice.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-center text-gray-600">{cartSizeChoiceCopy(currentLanguage).unavailable}</p>
                  )}
                  <button
                    type="button"
                    onClick={() => setPendingSizeChoice(null)}
                    className="mt-2 w-full text-xs text-gray-500 underline"
                  >
                    {cartSizeChoiceCopy(currentLanguage).cancel}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => handleAddToCart()}
                disabled={isAddingToCart}
                className="omafit-apple-cta-primary mb-2 flex h-11 w-full items-center justify-center rounded-full px-5 text-[15px] font-semibold shadow-sm transition-all duration-200 hover:brightness-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 md:mb-3 md:h-12 md:px-6"
                style={{
                  backgroundColor: localPrimaryColor,
                  color: getContrastTextColor(localPrimaryColor)
                }}
              >
                {isAddingToCart
                  ? (currentLanguage === 'pt' ? 'Adicionando ao carrinho...' : currentLanguage === 'es' ? 'Agregando al carrito...' : 'Adding to cart...')
                  : (currentLanguage === 'pt' ? 'Adicionar ao carrinho' : currentLanguage === 'es' ? 'Agregar al carrito' : 'Add to cart')}
              </button>

              {addToCartFeedback && (
                <p className="text-xs text-center text-gray-600 mb-3">{addToCartFeedback}</p>
              )}

              <p className="mb-2 text-center text-xs text-gray-600 md:mb-3 md:text-sm">
                {stylistEnabled ? t('chatStylingHint') : t('chatHint')}
              </p>

              {stylistEnabled && (
                <div className="mb-3 hidden flex-wrap justify-center gap-2 md:flex">
                  {(
                    currentLanguage === 'es'
                      ? [
                          {
                            label: 'Más formal',
                            message: 'Busco un look más formal para ocasión especial',
                          },
                          {
                            label: 'Otra opción',
                            message:
                              'No me gustaron las sugerencias, quiero otra opción diferente',
                          },
                          {
                            label: 'Más casual',
                            message: 'Quiero algo casual para el día a día',
                          },
                        ]
                      : currentLanguage === 'en'
                        ? [
                            {
                              label: 'More formal',
                              message: 'I want a more formal look for a special occasion',
                              styleIntent: 'more_formal' as StylistStyleIntent,
                            },
                            {
                              label: 'Other style',
                              message: 'Show me another style different from the previous suggestions',
                              styleIntent: 'other_style' as StylistStyleIntent,
                            },
                            {
                              label: 'More casual',
                              message: 'Something casual for everyday wear',
                              styleIntent: 'more_casual' as StylistStyleIntent,
                            },
                          ]
                        : [
                            {
                              label: 'Mais formal',
                              message: 'Quero um look mais formal para ocasião especial',
                              styleIntent: 'more_formal' as StylistStyleIntent,
                            },
                            {
                              label: 'Outro estilo',
                              message: 'Quero outro estilo diferente das sugestões anteriores',
                              styleIntent: 'other_style' as StylistStyleIntent,
                            },
                            {
                              label: 'Mais casual',
                              message: 'Quero algo casual para o dia a dia',
                              styleIntent: 'more_casual' as StylistStyleIntent,
                            },
                          ]
                  ).map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={gptLoading || interactionCount >= GPT_INTERACTION_LIMIT}
                      onClick={() => {
                        setChatMessages((prev) => [
                          ...prev,
                          { role: 'user', content: chip.message, timestamp: Date.now() },
                        ]);
                        void callGPTAssistant('custom', undefined, chip.message, chip.styleIntent);
                      }}
                      className="rounded-full bg-black/[0.06] px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}

              <input
                ref={chatPhotoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleImageChange}
              />

              <div className="flex gap-2 items-stretch">
                <button
                  type="button"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#1D1D1F] transition-colors hover:bg-black/10"
                  aria-label={t('chatNewPhotoAria')}
                  title={t('chatNewPhotoAria')}
                  onClick={() => chatPhotoInputRef.current?.click()}
                >
                  <Plus className="h-5 w-5" />
                </button>
                <input
                  type="text"
                  placeholder={stylistEnabled ? t('chatPlaceholderStylist') : t('chatPlaceholder')}
                  className="min-w-0 flex-1 rounded-full border border-black/[0.08] bg-[#F5F5F7] px-4 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 focus:border-black/25 focus:bg-white focus:outline-none"
                  style={{ focusRing: localPrimaryColor }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                      const message = e.currentTarget.value.trim();
                      setChatMessages(prev => [...prev, {
                        role: 'user',
                        content: message,
                        timestamp: Date.now()
                      }]);
                      callGPTAssistant('custom', undefined, message);
                      e.currentTarget.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-medium shadow-sm transition-all duration-200 hover:brightness-95"
                  style={{ backgroundColor: localPrimaryColor, color: getContrastTextColor(localPrimaryColor) }}
                  onClick={(e) => {
                    const wrap = e.currentTarget.parentElement;
                    const input = wrap?.querySelector('input[type="text"]') as HTMLInputElement | null;
                    if (input && input.value.trim()) {
                      const message = input.value.trim();
                      setChatMessages(prev => [...prev, {
                        role: 'user',
                        content: message,
                        timestamp: Date.now()
                      }]);
                      callGPTAssistant('custom', undefined, message);
                      input.value = '';
                    }
                  }}
                >
                  <ArrowRight className="w-5 h-5" />
                </button>
              </div>
            </motion.div>
          )}

          {/* Mensagem de agradecimento quando limite for atingido */}
          {interactionCount >= GPT_INTERACTION_LIMIT && chatMessages.length > 0 && !gptLoading && (
            <motion.div
              className="p-4 border-t bg-gray-50"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="text-sm text-gray-600 text-center">
                {currentLanguage === 'pt' && `Obrigado por usar o assistente da ${localStoreName}! Clique no X e adicione o produto ao carrinho.`}
                {currentLanguage === 'es' && `¡Gracias por usar el asistente de ${localStoreName}! Haz clic en la X y agrega el producto al carrito.`}
                {currentLanguage === 'en' && `Thank you for using ${localStoreName}'s assistant! Click the X and add the product to cart.`}
              </p>
            </motion.div>
          )}
        </motion.div>
      ) : (
        <div
          className={
            embed
              ? `relative flex min-h-0 flex-1 flex-col animate-fade-in transition-all duration-400 ease-in-out ${isVisible ? 'opacity-100' : 'opacity-0'} ${isHeroLayout ? 'bg-transparent' : 'bg-white'}`
              : `fixed inset-0 z-50 flex flex-col bg-white animate-fade-in transition-all duration-400 ease-in-out ${isVisible ? 'opacity-100' : 'opacity-0'}`
          }
        >
      {/* Embed sidebar: sem barra branca com voltar — botão flutuante (barra colorida do shell não inclui voltar). */}
      {embed && (step === 'calculator' || step === 'photo') && (
        <button
          type="button"
          onClick={goBack}
          className={`absolute left-2 top-2 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-600 shadow-md transition-colors hover:bg-white hover:text-gray-800${isHeroLayout ? ' omafit-hero-floating-back' : ''}`}
          aria-label={t('back')}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}

      {/* Layout clássico: barra superior completa (desktop); no mobile o logo rola com o conteúdo */}
      {!embed && step !== 'info' && step !== 'processing' && step !== 'result' && (
        <button
          type="button"
          onClick={goBack}
          className="absolute left-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-600 shadow-sm transition-colors hover:bg-white hover:text-gray-800 md:hidden"
          aria-label={t('back')}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      )}
      {!embed && (
        <div
          className="hidden items-center justify-between border-b p-4 md:flex"
          style={{ borderColor: localPrimaryColor }}
        >
          {step !== 'info' && step !== 'processing' && step !== 'result' ? (
            <button
              onClick={goBack}
              className="text-gray-500 transition-colors hover:text-gray-700"
            >
              <ArrowLeft className="h-6 w-6" />
            </button>
          ) : (
            <div className="w-6" />
          )}

          <div className="flex flex-1 justify-center">
            {localStoreLogo && localStoreLogo.trim() !== '' && (
              <img
                src={localStoreLogo}
                alt={localStoreName || t('storeLogoAlt')}
                className="h-12 w-auto object-contain"
                onLoad={() => console.log('✅ Logo carregado com sucesso:', localStoreLogo)}
                onError={(e) => {
                  console.error('❌ Erro ao carregar logo:', localStoreLogo);
                  console.error('❌ Erro detalhado:', e);
                }}
              />
            )}
          </div>

          <div className="w-6" />
        </div>
      )}

      {/* Layout: em embed sidebar — colunas nas etapas 1 e 3; clássico — duas colunas em md+ na etapa info */}
      <div
        className={
          embed
            ? `flex min-h-0 flex-1 flex-col overflow-hidden ${isHeroLayout ? 'relative z-10' : ''}`
            : 'flex flex-1 flex-col overflow-hidden md:flex-row'
        }
      >
        {/* Coluna da imagem (só layout clássico desktop, etapa info) */}
        {step === 'info' && !embed && (
          <div className="hidden md:flex md:w-1/2 bg-gray-50 p-4 md:p-8 items-center justify-center">
            <div className="w-full flex items-center justify-center">
              <div className="w-full max-w-md rounded-2xl overflow-hidden bg-gray-100">
              <img
                src={displayImage}
                alt={displayProductLabel}
                className="w-full h-auto object-contain"
              />
              </div>
            </div>
          </div>
        )}

        {/* Coluna do conteúdo — z-10 no hero para ficar acima do fundo absoluto (TryOnLayoutShellHero) */}
        <div
          className={`flex-1 transition-all duration-300 ease-in-out ${
            embed && isHeroLayout ? 'relative z-10 md:pt-14 ' : ''
          }${
            embed && (step === 'info' || step === 'photo')
              ? `flex min-h-0 min-w-0 flex-col overflow-hidden overflow-y-auto p-2 sm:px-3${
                  step === 'photo' ? ' md:pt-11' : ''
                }`
              : embed
                ? `min-h-0 overflow-y-auto px-2 py-2 sm:px-3${
                    step === 'calculator' ? ' pt-11' : ''
                  }`
                : `overflow-y-auto p-2 md:p-4${step !== 'info' ? ' md:w-full' : ''}`
          }`}
        >
          {!isSidebarLayout && (localStoreLogo?.trim() || (heroChromeActive && (localStoreName || storeName))) && (
            <div className="mb-1.5 flex justify-center pt-1 md:hidden">
              {localStoreLogo && localStoreLogo.trim() !== '' ? (
                <img
                  src={localStoreLogo}
                  alt={localStoreName || storeName || t('storeLogoAlt')}
                  className={`max-h-8 w-auto max-w-[min(190px,65vw)] object-contain object-center ${
                    heroChromeActive ? '[filter:drop-shadow(0_1px_3px_rgba(0,0,0,0.45))]' : ''
                  }`}
                />
              ) : (
                <div
                  className="text-center text-sm font-semibold tracking-tight"
                  style={
                    heroChromeActive
                      ? { color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }
                      : undefined
                  }
                >
                  {localStoreName || storeName}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="mb-3 rounded-[20px] border border-[#FF3B30]/20 bg-[#FF3B30]/10 px-3.5 py-2.5 text-left backdrop-blur-md md:mb-4 md:px-4 md:py-3">
              <p className="text-sm font-medium text-[#C81E1E]">{error}</p>
            </div>
          )}

        {/* Step 1: Info — mobile igual ao layout clássico; desktop+embed = coluna compacta */}
        {step === 'info' && (
          <>
            <div
              className={
                embed
                  ? isHeroLayout
                    ? 'flex min-h-0 flex-1 flex-col md:hidden'
                    : 'md:hidden'
                  : 'contents'
              }
            >
          <motion.div
            className={
              embed && isHeroLayout
                ? 'flex flex-1 flex-col items-center justify-end space-y-2.5 pb-3 pt-1 text-center'
                : 'space-y-2.5 md:flex md:h-full md:flex-col md:justify-center md:space-y-4'
            }
            variants={tryonTextStaggerParent}
            initial={embed && isHeroLayout ? 'show' : 'hidden'}
            animate="show"
          >
            {!isHeroLayout && (
              <motion.div variants={tryonTextStaggerChild} className="rounded-xl bg-gray-50 p-2 md:hidden">
                <div className="flex h-44 max-h-[190px] w-full items-center justify-center overflow-hidden rounded-2xl bg-gray-100 p-1">
                  <img
                    src={displayImage}
                    alt={displayProductLabel}
                    decoding="async"
                    className="omafit-img-fade h-full w-full object-contain"
                  />
                </div>
              </motion.div>
            )}

            <motion.div
              variants={tryonTextStaggerChild}
              className={
                isHeroLayout
                  ? 'omafit-hero-glass w-full max-w-sm p-4 text-center'
                  : 'w-full text-center'
              }
            >
              <h3
                className={`mb-1 font-semibold tracking-[-0.025em] ${isHeroLayout ? 'text-lg text-[#1D1D1F] md:text-xl' : 'text-xl md:text-3xl text-[#1D1D1F]'}`}
              >
                {t('visualExperience')}
              </h3>
              <p className={`text-[#6E6E73] ${isHeroLayout ? 'text-xs leading-snug md:text-sm md:leading-relaxed' : 'text-sm leading-snug md:text-lg md:leading-relaxed'}`}>
                {t('visualExperienceDesc')}
              </p>
            </motion.div>

            <motion.div variants={tryonTextStaggerChild} className={isHeroLayout ? 'w-full max-w-sm' : ''}>
              <TryOnInfoStartActions
                variant="stacked"
                isHeroLayout={isHeroLayout}
                primaryColor={localPrimaryColor}
                contrastText={getContrastTextColor(localPrimaryColor)}
                t={t}
                shopperProfileLoading={shopperProfileLoading}
                showRestorePrompt={showRestorePrompt}
                onContinueRestore={handleAcceptShopperRestore}
                onUpdateMeasurements={handleUpdateShopperMeasurements}
                onForgetProfile={handleForgetShopperProfile}
                forgetting={shopperForgetting}
                onStart={() => setStep('calculator')}
              />
            </motion.div>
          </motion.div>
            </div>
            {embed && (
              <motion.div
                className={
                  isHeroLayout
                    ? 'hidden min-h-0 w-full max-w-lg flex-1 flex-col items-start justify-center gap-3 overflow-x-hidden overflow-y-auto px-3 py-2 text-left sm:gap-4 md:flex md:pl-5 md:pr-4'
                    : 'mx-auto hidden min-h-0 w-full max-w-md flex-1 flex-col items-center justify-center gap-3 overflow-x-hidden overflow-y-auto px-1 py-1 text-center sm:gap-4 md:flex'
                }
                variants={tryonTextStaggerParent}
                initial={isHeroLayout ? 'show' : 'hidden'}
                animate="show"
              >
                {!isHeroLayout && (
                  <motion.div variants={tryonTextStaggerChild} className="flex w-full shrink-0 justify-center">
                    <div className="max-w-[10rem] overflow-hidden rounded-2xl bg-gray-100 ring-1 ring-gray-200/70 sm:max-w-[11.5rem]">
                      <img
                        src={displayImage}
                        alt={displayProductLabel}
                        className="block max-h-[min(20dvh,150px)] w-full rounded-2xl object-contain object-center sm:max-h-[min(22dvh,170px)]"
                      />
                    </div>
                  </motion.div>
                )}
                <motion.div
                  variants={tryonTextStaggerChild}
                  className={
                    isHeroLayout
                      ? 'omafit-hero-glass flex w-full min-w-0 max-w-md flex-col items-start gap-4 p-6'
                      : 'flex w-full max-w-sm min-w-0 flex-col items-center justify-center gap-4 sm:max-w-md'
                  }
                >
                  <div className={isHeroLayout ? 'text-left' : ''}>
                    <h3 className="mb-1.5 text-xl font-semibold tracking-[-0.025em] text-[#1D1D1F] sm:text-2xl">
                      {t('visualExperience')}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#6E6E73] sm:text-base">{t('visualExperienceDesc')}</p>
                  </div>
                  <TryOnInfoStartActions
                    variant="embed"
                    isHeroLayout={isHeroLayout}
                    primaryColor={localPrimaryColor}
                    contrastText={getContrastTextColor(localPrimaryColor)}
                    t={t}
                    shopperProfileLoading={shopperProfileLoading}
                    showRestorePrompt={showRestorePrompt}
                    onContinueRestore={handleAcceptShopperRestore}
                    onUpdateMeasurements={handleUpdateShopperMeasurements}
                    onForgetProfile={handleForgetShopperProfile}
                    forgetting={shopperForgetting}
                    onStart={() => setStep('calculator')}
                  />
                </motion.div>
              </motion.div>
            )}
          </>
        )}

        {/* Step 2: Size Calculator */}
        {step === 'calculator' && !chartGenderScopeResolved && (
          <motion.div
            initial={tryonFadeUp.initial}
            animate={tryonFadeUp.animate}
            transition={tryonFadeUp.transition}
            className="flex min-h-[280px] items-center justify-center"
            aria-busy="true"
          >
            <Loader2
              className="h-8 w-8 animate-spin"
              style={{ color: heroChromeActive ? heroOutsideTextColor : primaryColor }}
              aria-hidden="true"
            />
          </motion.div>
        )}

        {step === 'calculator' && chartGenderScopeResolved && (
          <motion.div
            initial={tryonFadeUp.initial}
            animate={tryonFadeUp.animate}
            transition={tryonFadeUp.transition}
          >
          <SizeCalculator
            key={`calculator-${chartGenderScope}`}
            initialData={sizeData}
            heroFooterCTAs={isHeroLayout}
            onComplete={(data) => {
              console.log('🎯 SizeCalculator onComplete - Dados recebidos:', data);
              console.log('   - height:', data.height);
              console.log('   - weight:', data.weight);
              console.log('   - bodyTypeIndex:', data.bodyTypeIndex);
              console.log('   - bodyType factor:', data.bodyType);
              console.log('   - fitIndex:', data.fitIndex);
              console.log('   - fit factor:', data.fit);
              console.log('   - gender:', data.gender);

              // CRITICAL: Garantir que não há medidas antigas do MediaPipe
              const cleanData = {
                gender: data.gender,
                height: data.height,
                weight: data.weight,
                bodyType: data.bodyType,
                fit: data.fit,
                bodyTypeIndex: data.bodyTypeIndex,
                fitIndex: data.fitIndex,
                ageYears: data.ageYears,
                confirmedAdult: data.confirmedAdult,
              };

              console.log('✅ setSizeData com dados LIMPOS (sem MediaPipe):', cleanData);
              setSizeData(cleanData);
              setStep('photo');
            }}
            onContinueWithoutPhoto={handleCalculatorContinueWithoutPhoto}
            primaryColor={effectivePrimaryColor}
            defaultGender={defaultGender as 'male' | 'female' | 'unisex'}
            forcedGender={resolveForcedCalculatorGender(chartGenderScope, defaultGender)}
            language={currentLanguage}
          />
          </motion.div>
        )}

        {/* Step 3: foto — mobile igual ao layout clássico; desktop !embed = split; desktop embed sidebar = fila compacta; desktop embed hero = duas colunas como !embed */}
        {step === 'photo' && (
          <motion.div
            className="space-y-4"
            initial={tryonFadeUp.initial}
            animate={tryonFadeUp.animate}
            transition={tryonFadeUp.transition}
          >
            <div className="space-y-2.5 md:hidden">
              {/* Sempre mostrar imagem do produto no mobile */}
              <div className="mb-1.5 w-full">
                <motion.div
                  className="mb-1.5 text-center"
                  variants={tryonTextStaggerParent}
                  initial="hidden"
                  animate="show"
                >
                  <motion.h4
                    variants={tryonTextStaggerChild}
                    className="text-sm font-semibold text-gray-900"
                    style={
                      heroChromeActive
                        ? { color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }
                        : undefined
                    }
                  >
                    {t('productImage')}
                  </motion.h4>
                  {availableImages.length > 1 && (
                    <motion.p
                      variants={tryonTextStaggerChild}
                      className="text-xs text-gray-600"
                      style={
                        heroChromeActive
                          ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                          : undefined
                      }
                    >
                      {t('chooseImageNote')}
                    </motion.p>
                  )}
                </motion.div>

                <div className="flex w-full justify-center">
                  <div
                    className="relative inline-flex w-fit max-w-full items-center justify-center overflow-hidden rounded-xl border border-gray-200 bg-gray-50 p-1.5"
                    onTouchStart={handleTouchStart}
                    onTouchMove={handleTouchMove}
                    onTouchEnd={handleTouchEnd}
                  >
                    <img
                      src={selectedProductImage}
                      alt="Produto"
                      decoding="async"
                      className="omafit-img-fade block max-h-[340px] w-auto max-w-full rounded-lg object-contain"
                    />

                    {availableImages.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={prevImage}
                          className="omafit-product-gallery-arrow absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow-lg transition hover:bg-white"
                          style={{ color: effectivePrimaryColor }}
                        >
                          <ArrowLeft className="h-5 w-5" />
                        </button>

                        <button
                          type="button"
                          onClick={nextImage}
                          className="omafit-product-gallery-arrow absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow-lg transition hover:bg-white"
                          style={{ color: effectivePrimaryColor }}
                        >
                          <ArrowRight className="h-5 w-5" />
                        </button>

                        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
                          {availableImages.map((_, index) => (
                            <button
                              key={index}
                              type="button"
                              onClick={() => setCurrentImageIndex(index)}
                              className={`h-2 w-2 rounded-full transition-all ${
                                index === currentImageIndex ? 'w-6' : 'bg-white/70 hover:bg-white'
                              }`}
                              style={
                                index === currentImageIndex
                                  ? { backgroundColor: effectivePrimaryColor }
                                  : undefined
                              }
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <motion.div
                className="mb-1.5 text-center"
                variants={tryonTextStaggerParent}
                initial="hidden"
                animate="show"
              >
                <motion.h3
                  variants={tryonTextStaggerChild}
                  className={`mb-1 text-lg font-semibold ${heroChromeActive ? '' : 'text-primary'}`}
                  style={
                    heroChromeActive
                      ? { color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }
                      : undefined
                  }
                >
                  {t('yourPhoto')}
                </motion.h3>
                <motion.p
                  variants={tryonTextStaggerChild}
                  className="text-xs text-gray-700"
                  style={
                    heroChromeActive
                      ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                      : undefined
                  }
                >
                  {t('betterResults')}
                </motion.p>
              </motion.div>

              <motion.div
                className="mb-2 omafit-apple-block rounded-[18px] border border-black/[0.08] bg-white/90 p-3 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.36, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              >
                <div>
                  <h4 className="mb-2 flex items-center gap-2 text-base font-bold text-[#1D1D1F]">
                    {t('photoInstructions')}
                    <span className="rounded-full bg-[#1D1D1F] px-2 py-0.5 text-xs font-semibold text-white">
                      {t('importantBadge')}
                    </span>
                  </h4>
                  <ul className="mb-3 space-y-1.5 text-base text-[#1D1D1F]">
                    <li>
                      • <strong>{t('fullBody')}</strong> - {t('fullBodyDesc')}
                    </li>
                    <li>
                      • <strong>{t('frontFacing')}</strong> - {t('frontFacingDesc')}
                    </li>
                    <li>
                      • <strong>{t('noObstacles')}</strong> - {t('noObstaclesDesc')}
                    </li>
                    <li>
                      • <strong>{t('goodLighting')}</strong> - {t('goodLightingDesc')}
                    </li>
                    <li>
                      • <strong>{t('neutralBackground')}</strong> - {t('neutralBackgroundDesc')}
                    </li>
                  </ul>
                  <div className="mt-2 rounded rounded-xl bg-[#F5F5F7] px-3 py-2">
                    <p className="text-sm font-semibold text-[#1D1D1F]">{t('photoInstructionWarning')}</p>
                  </div>
                </div>
              </motion.div>

              <motion.div
                onClick={() => fileInputRef.current?.click()}
                className="cursor-pointer rounded-[22px] border border-dashed border-black/20 bg-white/90 p-8 text-center shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md transition-all duration-200 hover:border-black/40 hover:bg-white"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.34, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              >
                <p className="mb-2 text-lg text-gray-700">{t('clickToUpload')}</p>
                <p className="text-base text-gray-500">{t('imageFormats')}</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  className="hidden"
                />
              </motion.div>
              <p
                className="text-center text-xs text-gray-500 sm:text-sm"
                style={
                  heroChromeActive
                    ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                    : undefined
                }
              >{t('privacyNote')}</p>
            </div>

            {(!embed || (embed && isHeroLayout)) && (
            <div className="hidden md:flex md:gap-6">
              {/* Left Side: Product Carousel */}
              <div className="md:w-1/2">
                <motion.div
                  className="text-center mb-3"
                  variants={tryonTextStaggerParent}
                  initial="hidden"
                  animate="show"
                >
                  <motion.h4
                    variants={tryonTextStaggerChild}
                    className="text-xl font-semibold text-gray-900"
                    style={
                      heroChromeActive
                        ? { color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }
                        : undefined
                    }
                  >
                    {t('productImage')}
                  </motion.h4>
                  {availableImages.length > 1 && (
                    <motion.p
                      variants={tryonTextStaggerChild}
                      className="text-base text-gray-600"
                      style={
                        heroChromeActive
                          ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                          : undefined
                      }
                    >
                      {t('chooseImageNote')}
                    </motion.p>
                  )}
                </motion.div>

                {availableImages.length > 1 ? (
                  <div className="relative">
                    <div className="aspect-[2/3] bg-gray-50 border border-gray-200 rounded-lg overflow-hidden">
                      <img
                        src={selectedProductImage}
                        alt="Produto"
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={prevImage}
                      className="omafit-product-gallery-arrow absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white rounded-full p-2 shadow-lg transition-all"
                      style={{ color: effectivePrimaryColor }}
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={nextImage}
                      className="omafit-product-gallery-arrow absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white rounded-full p-2 shadow-lg transition-all"
                      style={{ color: effectivePrimaryColor }}
                    >
                      <ArrowRight className="w-5 h-5" />
                    </button>

                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
                      {availableImages.map((_, index) => (
                        <button
                          key={index}
                          type="button"
                          onClick={() => setCurrentImageIndex(index)}
                          className={`w-2 h-2 rounded-full transition-all ${
                            index === currentImageIndex ? 'w-6' : 'bg-white/70 hover:bg-white'
                          }`}
                          style={
                            index === currentImageIndex
                              ? { backgroundColor: effectivePrimaryColor }
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="aspect-[2/3] bg-gray-50 border border-gray-200 rounded-lg overflow-hidden">
                    <img
                      src={selectedProductImage}
                      alt="Produto"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
              </div>

              {/* Right Side: Photo Upload */}
              <div className="md:w-1/2 flex flex-col justify-center">
                <motion.div
                  className="text-center mb-3"
                  variants={tryonTextStaggerParent}
                  initial="hidden"
                  animate="show"
                >
                  <motion.h3
                    variants={tryonTextStaggerChild}
                    className={`text-2xl font-semibold mb-1 ${heroChromeActive ? '' : 'text-primary'}`}
                    style={
                      heroChromeActive
                        ? { color: heroOutsideTextColor, textShadow: heroOutsideTextShadow }
                        : undefined
                    }
                  >
                    {t('yourPhoto')}
                  </motion.h3>
                  <motion.p
                    variants={tryonTextStaggerChild}
                    className="text-gray-700 text-base"
                    style={
                      heroChromeActive
                        ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                        : undefined
                    }
                  >
                    {t('betterResults')}
                  </motion.p>
                </motion.div>

                <motion.div
                  className="omafit-apple-block rounded-[20px] border border-black/[0.08] bg-white/90 p-4 mb-3 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.36, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div>
                    <h4 className="font-bold text-[#1D1D1F] mb-1.5 text-sm flex items-center gap-2">
                      {t('photoInstructions')}
                      <span className="text-xs bg-[#1D1D1F] text-white px-2 py-0.5 rounded-full font-semibold">
                        {t('importantBadge')}
                      </span>
                    </h4>
                    <ul className="text-sm text-[#1D1D1F] space-y-0.5 mb-2">
                      <li>• <strong>{t('fullBody')}</strong> - {t('fullBodyDesc')}</li>
                      <li>• <strong>{t('frontFacing')}</strong> - {t('frontFacingDesc')}</li>
                      <li>• <strong>{t('noObstacles')}</strong> - {t('noObstaclesDesc')}</li>
                      <li>• <strong>{t('goodLighting')}</strong> - {t('goodLightingDesc')}</li>
                      <li>• <strong>{t('neutralBackground')}</strong> - {t('neutralBackgroundDesc')}</li>
                    </ul>
                    <div className="bg-blue-100 border-l-4 border-blue-700 p-2 rounded mt-2">
                      <p className="text-sm text-[#1D1D1F] font-semibold">
                         {t('photoInstructionWarning')}
                      </p>
                    </div>
                  </div>
                </motion.div>

                <motion.div
                  onClick={() => fileInputRef.current?.click()}
                  className={
                    heroChromeActive
                      ? 'cursor-pointer rounded-[22px] border border-dashed border-black/20 bg-white/90 p-8 text-center shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md transition-all duration-200 hover:border-black/40 hover:bg-white'
                      : 'border-2 border-dashed border-gray-300 rounded-lg p-8 text-center cursor-pointer hover:border-primary transition-all duration-300 ease-in-out'
                  }
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.34, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
                >
                  <p className="text-gray-700 mb-1 text-lg">{t('clickToUpload')}</p>
                  <p className="text-base text-gray-500">
                    {t('imageFormats')}
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageChange}
                    className="hidden"
                  />
                </motion.div>
                <p
                className="text-center text-xs text-gray-500 sm:text-sm"
                style={
                  heroChromeActive
                    ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                    : undefined
                }
              >{t('privacyNote')}</p>
              </div>
            </div>
            )}

            {embed && !isHeroLayout && (
              <div className="hidden min-h-0 w-full flex-1 flex-row gap-2 overflow-hidden sm:gap-3 md:flex">
                <div className="flex min-h-0 w-[min(56%,15.5rem)] shrink-0 flex-col justify-center border-r border-gray-100 pr-2 sm:w-[min(54%,18rem)] sm:pr-3">
                  <p className="mb-0.5 text-center text-[11px] font-semibold leading-tight text-gray-900 sm:text-xs">
                    {t('productImage')}
                  </p>
                  {availableImages.length > 1 && (
                    <p className="mb-1 text-center text-[10px] leading-tight text-gray-600 sm:text-[11px]">
                      {t('chooseImageNote')}
                    </p>
                  )}
                  <div className="relative mx-auto mt-1 w-full max-w-[14rem] sm:max-w-[17rem]">
                    <div
                      className="aspect-[2/3] overflow-hidden rounded-lg border border-gray-200 bg-gray-50"
                      onTouchStart={handleTouchStart}
                      onTouchMove={handleTouchMove}
                      onTouchEnd={handleTouchEnd}
                    >
                      <img
                        src={selectedProductImage}
                        alt="Produto"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    {availableImages.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={prevImage}
                          className="omafit-product-gallery-arrow absolute left-1 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow-md transition hover:bg-white"
                          style={{ color: effectivePrimaryColor }}
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={nextImage}
                          className="omafit-product-gallery-arrow absolute right-1 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow-md transition hover:bg-white"
                          style={{ color: effectivePrimaryColor }}
                        >
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1">
                          {availableImages.map((_, index) => (
                            <button
                              key={index}
                              type="button"
                              onClick={() => setCurrentImageIndex(index)}
                              className={`h-1.5 rounded-full transition-all ${
                                index === currentImageIndex ? 'w-5' : 'w-1.5 bg-white/80 hover:bg-white'
                              }`}
                              style={
                                index === currentImageIndex
                                  ? { backgroundColor: effectivePrimaryColor }
                                  : undefined
                              }
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center overflow-y-auto py-0.5">
                  <div className="flex w-full max-w-[9.75rem] flex-col gap-1.5 sm:max-w-[10.75rem] sm:gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-primary sm:text-base">{t('yourPhoto')}</h3>
                      <p className="text-[10px] leading-snug text-gray-700 sm:text-[11px]">{t('betterResults')}</p>
                    </div>
                    <div className="rounded-[16px] border border-black/[0.08] bg-white/90 p-2.5 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md sm:p-3">
                      <h4 className="mb-0.5 flex flex-wrap items-center gap-0.5 text-[10px] font-bold leading-tight text-[#1D1D1F] sm:text-[11px]">
                        {t('photoInstructions')}
                        <span className="rounded-full bg-[#1D1D1F] px-1 py-0.5 text-[8px] font-semibold text-white sm:text-[9px]">
                          {t('importantBadge')}
                        </span>
                      </h4>
                      <ul className="mb-0.5 space-y-0.5 text-[9px] leading-snug text-[#1D1D1F] sm:text-[10px]">
                        <li>
                          • <strong>{t('fullBody')}</strong> — {t('fullBodyDesc')}
                        </li>
                        <li>
                          • <strong>{t('frontFacing')}</strong> — {t('frontFacingDesc')}
                        </li>
                        <li>
                          • <strong>{t('noObstacles')}</strong> — {t('noObstaclesDesc')}
                        </li>
                        <li>
                          • <strong>{t('goodLighting')}</strong> — {t('goodLightingDesc')}
                        </li>
                        <li>
                          • <strong>{t('neutralBackground')}</strong> — {t('neutralBackgroundDesc')}
                        </li>
                      </ul>
                      <div className="rounded rounded-lg bg-[#F5F5F7] px-2 py-1.5">
                        <p className="text-[9px] font-semibold leading-snug text-[#1D1D1F] sm:text-[10px]">
                          {t('photoInstructionWarning')}
                        </p>
                      </div>
                    </div>
                    <motion.div
                      onClick={() => fileInputRef.current?.click()}
                      className="cursor-pointer rounded-[16px] border border-dashed border-black/20 bg-white/90 p-3 text-center shadow-[0_8px_24px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md transition-all duration-200 hover:border-black/40 hover:bg-white"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <p className="mb-0.5 text-[11px] font-medium leading-tight text-gray-800 sm:text-xs">{t('clickToUpload')}</p>
                      <p className="text-[9px] leading-tight text-gray-500 sm:text-[10px]">{t('imageFormats')}</p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleImageChange}
                        className="hidden"
                      />
                    </motion.div>
                    <p className="text-center text-[9px] leading-snug text-gray-500 sm:text-[10px]">
                      {t('privacyNote')}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* Processing */}
        {step === 'processing' && (
          <motion.div
            className={`mx-auto max-w-lg py-4 text-center md:py-10 ${isHeroLayout ? 'omafit-hero-glass my-2 px-4 md:my-4 md:px-5' : 'px-2'}`}
            variants={tryonTextStaggerParent}
            initial="hidden"
            animate="show"
          >
            <motion.div
              variants={tryonTextStaggerChild}
              className="mb-5 flex flex-col items-center justify-center"
              role="status"
              aria-live="polite"
              aria-label={resultReadyPendingAccount ? 'Pronto' : processingMessage}
            >
              <div
                className={
                  resultReadyPendingAccount
                    ? 'omafit-scan-stage omafit-scan-stage--complete'
                    : 'omafit-scan-stage'
                }
                aria-hidden="true"
              >
                <div className="omafit-scan-aura" />
                <div className="omafit-scan-rig">
                  <span className="omafit-scan-ring omafit-scan-ring--upper" />
                  <span className="omafit-scan-ring omafit-scan-ring--lower" />
                  <div className="omafit-scan-card">
                    {(selectedProductImage || garmentImage) ? (
                      <img
                        src={selectedProductImage || garmentImage}
                        alt=""
                        className="omafit-scan-garment"
                      />
                    ) : (
                      <div className="omafit-scan-garment-fallback">
                        <span className="omafit-scan-silhouette" />
                      </div>
                    )}
                    <div className="omafit-scan-grid" />
                  </div>
                  <div className="omafit-scan-beam" />
                </div>
                <div className="omafit-scan-shadow" />
              </div>
            </motion.div>
            <motion.h3 variants={tryonTextStaggerChild} className="mb-2 text-xl font-semibold text-primary md:mb-3 md:text-3xl">
              {resultReadyPendingAccount
                ? (currentLanguage === 'en' ? 'Your virtual try-on is ready!' : currentLanguage === 'es' ? '¡Tu probador virtual está listo!' : 'Seu provador virtual ficou pronto!')
                : processingMessage}
            </motion.h3>
            {resultReadyPendingAccount ? (
              <motion.div variants={tryonTextStaggerChild} className="rounded-[18px] border border-emerald-500/20 bg-emerald-50/90 px-4 py-3 md:p-4">
                <p className="text-emerald-800 text-sm md:text-base" style={{ color: '#065f46' }}>
                  {currentLanguage === 'en'
                    ? 'Save your account or click Continue without saving to view your result.'
                    : currentLanguage === 'es'
                      ? 'Guarda tu cuenta o haz clic en Continuar sin guardar para ver tu resultado.'
                      : 'Salve sua conta ou clique em Continuar sem salvar para ver o resultado.'}
                </p>
              </motion.div>
            ) : (
              <motion.div variants={tryonTextStaggerChild} className="rounded-[18px] border border-black/[0.08] bg-[#F5F5F7] px-4 py-3 md:p-4">
                <p className="text-sm font-medium text-[#6E6E73] md:text-base">
                  {t('estimatedTime')}
                </p>
              </motion.div>
            )}
            {!shopperAccountSkipped && !shopperCaptureDisabled && effectiveShopDomain && publicId ? (
              <div>
                <ShopperAccountPrompt
                  language={currentLanguage}
                  primaryColor={effectivePrimaryColor}
                  shopDomain={effectiveShopDomain}
                  publicId={publicId}
                  deviceId={shopperDeviceIdProp || sessionId}
                  platform="shopify"
                  tryonSessionId={analyticsSessionId || null}
                  captureEmailEnabled={effectiveCaptureEmailEnabled}
                  captureWhatsappEnabled={effectiveCaptureWhatsappEnabled}
                  verifiedShopper={verifiedShopperAccount}
                  onVerified={(shopper, token) => {
                    shopperAccountResolvedRef.current = true;
                    const safeFirstName = sanitizeShopperFirstName(shopper?.first_name);
                    verifiedShopperFirstNameRef.current = safeFirstName;
                    setShopperAccountToken(token);
                    setVerifiedShopperAccount(shopper);
                    if (safeFirstName) {
                      setChatMessages((prev) => {
                        let updated = false;
                        return prev.map((msg) => {
                          if (updated || msg.role !== 'assistant' || !msg.content?.trim()) return msg;
                          updated = true;
                          return {
                            ...msg,
                            content: prependShopperFirstNameGreeting(
                              msg.content,
                              safeFirstName,
                              currentLanguage,
                            ),
                          };
                        });
                      });
                    }
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('result');
                    }
                  }}
                  onEmailSaved={() => {
                    shopperAccountResolvedRef.current = true;
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('result');
                    }
                  }}
                  onSkip={() => {
                    shopperAccountResolvedRef.current = true;
                    setShopperAccountSkipped(true);
                    if (resultReadyPendingAccount) {
                      setResultReadyPendingAccount(false);
                      setStep('result');
                    }
                  }}
                />
              </div>
            ) : null}
          </motion.div>
        )}

          <div className="mt-3 flex justify-center pb-2 pt-1 md:hidden">
            <a
              href="https://omafit.co"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="by Omafit"
              className={`text-[11px] font-medium tracking-tight transition-opacity ${
                heroChromeActive
                  ? 'hover:opacity-100'
                  : 'text-black/45 hover:text-black/70'
              }`}
              style={
                heroChromeActive
                  ? { color: heroOutsideMutedTextColor, textShadow: heroOutsideTextShadow }
                  : undefined
              }
            >
              by <span className="font-bold">Omafit</span>
            </a>
          </div>
        </div>
        {heroChromeActive && (
          <TryOnLayoutShellHero
            primaryColor={localPrimaryColor}
            backgroundImage={localHeroBackgroundImage || (heroBackgroundResolved ? displayImage : '')}
            blurBackground={step !== 'info'}
            presentationLocked={!heroPresentationReady}
          />
        )}
      </div>
    </div>
      )}
        </div>
      </div>
    </motion.div>
    {shouldShowWhatsappOptIn ? (
      <ShopperWhatsAppOptInPrompt
        primaryColor={localPrimaryColor}
        t={t}
        phone={whatsappPhone}
        onPhoneChange={setWhatsappPhone}
        consentChecked={whatsappConsent}
        onConsentChange={setWhatsappConsent}
        showPhotoConsent={Boolean(sessionModelImageUrlRef.current?.startsWith('http'))}
        photoConsentChecked={whatsappPhotoConsent}
        onPhotoConsentChange={setWhatsappPhotoConsent}
        onSubmit={() => void handleSaveWhatsappOptIn()}
        onDismiss={() => setWhatsappDismissed(true)}
        saving={whatsappSaving}
        saved={whatsappSaved}
        error={whatsappError}
      />
    ) : null}
    {shouldShowWhatsappManage ? (
      <ShopperWhatsAppOptInPrompt
        mode="manage"
        primaryColor={localPrimaryColor}
        t={t}
        onRevoke={() => void handleRevokeWhatsappOptIn()}
        revoking={whatsappRevoking}
        error={whatsappError}
      />
    ) : null}
    </>
  );
}