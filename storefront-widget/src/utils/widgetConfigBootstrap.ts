import { detectWidgetLanguage } from '../locales/widget-translations';

export type WidgetLanguage = 'pt' | 'es' | 'en';

export type CachedWidgetConfig = {
  language?: WidgetLanguage;
  primaryColor?: string;
  updatedAt?: number;
};

export type OmafitWindowBootstrap = {
  shopDomain?: string;
  language?: string;
  adminLocale?: string;
  primaryColor?: string;
  configResolved?: boolean;
};

export type WidgetBootstrapConfig = {
  shopDomain: string;
  language: WidgetLanguage;
  primaryColor: string;
  hasResolvedLanguage: boolean;
  hasResolvedPrimaryColor: boolean;
  isConfigHydrated: boolean;
};

export const DEFAULT_WIDGET_PRIMARY_COLOR = '#810707';
export const WIDGET_CONFIG_SESSION_PREFIX = 'omafit_widget_config_v1:';
export const WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS = 1800;

function tryDecodeUrlParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeWidgetLanguage(value: unknown): WidgetLanguage | null {
  const raw = String(value || '').trim().toLowerCase().replace('_', '-');
  if (!raw) return null;
  const base = raw.split('-')[0];
  if (base === 'pt' || base === 'es' || base === 'en') return base;
  if (raw === 'portuguese' || raw === 'portugues') return 'pt';
  if (raw === 'spanish' || raw === 'espanol' || raw === 'español') return 'es';
  if (raw === 'english' || raw === 'ingles' || raw === 'inglês') return 'en';
  return null;
}

export function normalizeHexColor(value: unknown): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw)) {
    return raw;
  }
  return null;
}

function getDefaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readWidgetConfigFromSession(
  shopDomain: string,
  storage?: Storage | null
): CachedWidgetConfig | null {
  const key = String(shopDomain || '').trim();
  if (!key) return null;
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  if (!targetStorage) return null;
  try {
    const raw = targetStorage.getItem(`${WIDGET_CONFIG_SESSION_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const language = normalizeWidgetLanguage(parsed.language);
    const primaryColor = normalizeHexColor(parsed.primaryColor);
    if (!language && !primaryColor) return null;
    return {
      ...(language ? { language } : {}),
      ...(primaryColor ? { primaryColor } : {}),
      ...(typeof parsed.updatedAt === 'number' ? { updatedAt: parsed.updatedAt } : {}),
    };
  } catch {
    return null;
  }
}

export function writeWidgetConfigToSession(
  shopDomain: string,
  patch: { language?: unknown; primaryColor?: unknown },
  storage?: Storage | null
): void {
  const key = String(shopDomain || '').trim();
  if (!key) return;
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  if (!targetStorage) return;
  try {
    const existing = readWidgetConfigFromSession(key, targetStorage) || {};
    const nextLanguage = normalizeWidgetLanguage(patch.language) || existing.language;
    const nextPrimaryColor = normalizeHexColor(patch.primaryColor) || existing.primaryColor;
    if (!nextLanguage && !nextPrimaryColor) return;
    const payload: CachedWidgetConfig = {
      ...(nextLanguage ? { language: nextLanguage } : {}),
      ...(nextPrimaryColor ? { primaryColor: nextPrimaryColor } : {}),
      updatedAt: Date.now(),
    };
    targetStorage.setItem(`${WIDGET_CONFIG_SESSION_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

function parseExplicitResolvedFlag(raw: string | null): boolean | null {
  if (raw === null || String(raw).trim() === '') return null;
  const v = String(raw).trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'no') return false;
  if (v === '1' || v === 'true' || v === 'yes') return true;
  return null;
}

export type ReadWidgetBootstrapOptions = {
  search?: string;
  bootstrap?: OmafitWindowBootstrap | null;
  storage?: Storage | null;
};

export function readWidgetBootstrapConfig(
  options?: ReadWidgetBootstrapOptions
): WidgetBootstrapConfig {
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as {
          __OMAFIT_SEARCH__?: string;
          __OMAFIT_BOOTSTRAP__?: OmafitWindowBootstrap;
          location?: { search?: string };
        })
      : undefined;

  const search =
    options?.search !== undefined
      ? options.search
      : (typeof win?.__OMAFIT_SEARCH__ === 'string' && win.__OMAFIT_SEARCH__) ||
        win?.location?.search ||
        '';

  const bootstrap =
    options?.bootstrap !== undefined ? options.bootstrap : win?.__OMAFIT_BOOTSTRAP__ || null;

  const params = new URLSearchParams(search);
  const explicitQueryResolved = parseExplicitResolvedFlag(
    params.get('configResolved') ?? params.get('config_resolved')
  );
  const queryAuthoritative = explicitQueryResolved !== false;
  const bootstrapAuthoritative = bootstrap?.configResolved !== false;

  const storeIdParam = (params.get('store_id') || params.get('storeId') || '').trim();
  const shopDomain = String(
    bootstrap?.shopDomain ||
      params.get('shopDomain') ||
      params.get('shop_domain') ||
      (storeIdParam ? `nuvemshop/${storeIdParam}` : '')
  ).trim();

  const cached = readWidgetConfigFromSession(shopDomain, options?.storage);

  let configJson: Record<string, unknown> | null = null;
  const configParam = params.get('config');
  if (configParam) {
    try {
      const parsed = JSON.parse(tryDecodeUrlParam(configParam));
      if (parsed && typeof parsed === 'object') {
        configJson = parsed as Record<string, unknown>;
      }
    } catch {
      /* ignore */
    }
  }

  // 1. Resolve language
  const bootstrapLanguage = bootstrapAuthoritative
    ? normalizeWidgetLanguage(bootstrap?.adminLocale ?? bootstrap?.language)
    : null;

  const queryLanguage = queryAuthoritative
    ? normalizeWidgetLanguage(
        params.get('adminLocale') ||
          params.get('admin_locale') ||
          params.get('language') ||
          params.get('lang') ||
          params.get('storeLanguage') ||
          params.get('locale')
      )
    : null;

  const configLanguage = queryAuthoritative
    ? normalizeWidgetLanguage(
        configJson?.adminLocale ??
          configJson?.admin_locale ??
          configJson?.language ??
          configJson?.storeLanguage ??
          configJson?.store_language
      )
    : null;

  const resolvedLanguage =
    bootstrapLanguage || queryLanguage || configLanguage || cached?.language || null;
  const hasResolvedLanguage = resolvedLanguage !== null;
  const language: WidgetLanguage = resolvedLanguage || detectWidgetLanguage(undefined);

  // 2. Resolve primaryColor
  const bootstrapColor = bootstrapAuthoritative
    ? normalizeHexColor(bootstrap?.primaryColor)
    : null;

  const pickQueryColor = (): string | null => {
    if (!queryAuthoritative) return null;
    for (const key of ['primaryColor', 'primary_color', 'primary', 'brandColor', 'brand_color']) {
      const raw = params.get(key);
      if (raw && raw.trim()) {
        const normalized = normalizeHexColor(tryDecodeUrlParam(raw.trim()));
        if (normalized) return normalized;
      }
    }
    return null;
  };

  const queryColor = pickQueryColor();
  const configColor = queryAuthoritative
    ? normalizeHexColor(
        configJson?.primaryColor ??
          configJson?.primary_color ??
          (configJson?.colors as { primary?: unknown } | undefined)?.primary
      )
    : null;

  const resolvedPrimaryColor =
    bootstrapColor || queryColor || configColor || cached?.primaryColor || null;
  const hasResolvedPrimaryColor = resolvedPrimaryColor !== null;
  const primaryColor = resolvedPrimaryColor || DEFAULT_WIDGET_PRIMARY_COLOR;

  return {
    shopDomain,
    language,
    primaryColor,
    hasResolvedLanguage,
    hasResolvedPrimaryColor,
    isConfigHydrated: hasResolvedLanguage && hasResolvedPrimaryColor,
  };
}

export function shouldHoldWidgetConfigSplash(params: {
  shopDomain: string;
  isConfigHydrated: boolean;
}): boolean {
  return Boolean(String(params.shopDomain || '').trim()) && !params.isConfigHydrated;
}

export function resolveInitialTryOnWidgetConfig(params: {
  shopDomain?: string;
  language?: WidgetLanguage;
  primaryColor?: string;
  initialConfigHydrated?: boolean;
  initialLanguageResolved?: boolean;
  storage?: Storage | null;
}): {
  language: WidgetLanguage;
  primaryColor: string;
  languageResolved: boolean;
  widgetConfigPending: boolean;
} {
  const sd = String(params.shopDomain || '').trim();
  const cached = readWidgetConfigFromSession(sd, params.storage);
  const propColor = normalizeHexColor(params.primaryColor);
  const propLang = normalizeWidgetLanguage(params.language);

  const hasAuthoritativeColor =
    Boolean(params.initialConfigHydrated) ||
    Boolean(cached?.primaryColor) ||
    Boolean(propColor && propColor.toLowerCase() !== DEFAULT_WIDGET_PRIMARY_COLOR.toLowerCase());

  const hasAuthoritativeLanguage =
    Boolean(params.initialConfigHydrated) ||
    Boolean(params.initialLanguageResolved) ||
    Boolean(cached?.language);

  const isHydrated =
    params.initialConfigHydrated === true || (hasAuthoritativeColor && hasAuthoritativeLanguage);

  const language: WidgetLanguage =
    (params.initialLanguageResolved || params.initialConfigHydrated ? propLang : null) ||
    cached?.language ||
    propLang ||
    detectWidgetLanguage(undefined);

  const primaryColor =
    (params.initialConfigHydrated ? propColor : null) ||
    cached?.primaryColor ||
    propColor ||
    DEFAULT_WIDGET_PRIMARY_COLOR;

  return {
    language,
    primaryColor,
    languageResolved: hasAuthoritativeLanguage,
    widgetConfigPending: shouldHoldWidgetConfigSplash({
      shopDomain: sd,
      isConfigHydrated: isHydrated,
    }),
  };
}
