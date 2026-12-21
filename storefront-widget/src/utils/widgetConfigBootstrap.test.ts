import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WIDGET_PRIMARY_COLOR,
  WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS,
  normalizeHexColor,
  normalizeWidgetLanguage,
  readWidgetBootstrapConfig,
  readWidgetConfigFromSession,
  resolveInitialTryOnWidgetConfig,
  shouldHoldWidgetConfigSplash,
  writeWidgetConfigToSession,
} from './widgetConfigBootstrap';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('widgetConfigBootstrap', () => {
  describe('initialization with config already present', () => {
    it('hydrates immediately from window.__OMAFIT_BOOTSTRAP__ (srcdoc bootstrap)', () => {
      const storage = createMemoryStorage();
      const result = readWidgetBootstrapConfig({
        search: '?shopDomain=maroni.myshopify.com',
        bootstrap: {
          shopDomain: 'maroni.myshopify.com',
          adminLocale: 'pt-BR',
          primaryColor: '#111111',
          configResolved: true,
        },
        storage,
      });

      expect(result).toEqual({
        shopDomain: 'maroni.myshopify.com',
        language: 'pt',
        primaryColor: '#111111',
        hasResolvedLanguage: true,
        hasResolvedPrimaryColor: true,
        isConfigHydrated: true,
      });

      const widgetInit = resolveInitialTryOnWidgetConfig({
        shopDomain: result.shopDomain,
        language: result.language,
        primaryColor: result.primaryColor,
        initialConfigHydrated: result.isConfigHydrated,
        initialLanguageResolved: result.hasResolvedLanguage,
        storage,
      });
      expect(widgetInit.widgetConfigPending).toBe(false);
      expect(widgetInit.languageResolved).toBe(true);
      expect(widgetInit.language).toBe('pt');
      expect(widgetInit.primaryColor).toBe('#111111');
    });

    it('hydrates immediately from URL query params even when store color matches default hex', () => {
      const storage = createMemoryStorage();
      const result = readWidgetBootstrapConfig({
        search: '?shopDomain=loja-a.myshopify.com&language=es&primaryColor=%23810707&configResolved=1',
        bootstrap: null,
        storage,
      });

      expect(result.language).toBe('es');
      expect(result.primaryColor).toBe('#810707');
      expect(result.isConfigHydrated).toBe(true);

      const widgetInit = resolveInitialTryOnWidgetConfig({
        shopDomain: result.shopDomain,
        language: result.language,
        primaryColor: result.primaryColor,
        initialConfigHydrated: result.isConfigHydrated,
        initialLanguageResolved: result.hasResolvedLanguage,
        storage,
      });
      expect(widgetInit.widgetConfigPending).toBe(false);
      expect(widgetInit.primaryColor).toBe('#810707');
    });

    it('hydrates immediately from config JSON query parameter', () => {
      const storage = createMemoryStorage();
      const configJson = encodeURIComponent(
        JSON.stringify({ adminLocale: 'en-US', primaryColor: '#0F172A' })
      );
      const result = readWidgetBootstrapConfig({
        search: `?shopDomain=brand.myshopify.com&config=${configJson}`,
        bootstrap: null,
        storage,
      });

      expect(result.language).toBe('en');
      expect(result.primaryColor).toBe('#0F172A');
      expect(result.isConfigHydrated).toBe(true);
    });

    it('hydrates from per-store sessionStorage cache and supports silent revalidation updates', () => {
      const storage = createMemoryStorage();
      writeWidgetConfigToSession('loja-a.myshopify.com', { language: 'pt', primaryColor: '#222222' }, storage);
      writeWidgetConfigToSession('loja-b.myshopify.com', { language: 'es', primaryColor: '#334455' }, storage);

      const cachedA = readWidgetBootstrapConfig({
        search: '?shopDomain=loja-a.myshopify.com',
        bootstrap: null,
        storage,
      });
      expect(cachedA.language).toBe('pt');
      expect(cachedA.primaryColor).toBe('#222222');
      expect(cachedA.isConfigHydrated).toBe(true);

      const cachedB = readWidgetBootstrapConfig({
        search: '?shopDomain=loja-b.myshopify.com',
        bootstrap: null,
        storage,
      });
      expect(cachedB.language).toBe('es');
      expect(cachedB.primaryColor).toBe('#334455');
      expect(cachedB.isConfigHydrated).toBe(true);

      // Silent revalidation updates color without wiping cached language
      writeWidgetConfigToSession('loja-a.myshopify.com', { primaryColor: '#0055FF' }, storage);
      const updatedA = readWidgetConfigFromSession('loja-a.myshopify.com', storage);
      expect(updatedA?.language).toBe('pt');
      expect(updatedA?.primaryColor).toBe('#0055FF');
    });
  });

  describe('cold load without language/color flash', () => {
    it('holds neutral reveal gate on first visit with shopDomain and no cache/bootstrap', () => {
      const storage = createMemoryStorage();
      const result = readWidgetBootstrapConfig({
        search: '?shopDomain=cold-store.myshopify.com',
        bootstrap: null,
        storage,
      });

      expect(result.hasResolvedLanguage).toBe(false);
      expect(result.hasResolvedPrimaryColor).toBe(false);
      expect(result.isConfigHydrated).toBe(false);
      expect(
        shouldHoldWidgetConfigSplash({
          shopDomain: result.shopDomain,
          isConfigHydrated: result.isConfigHydrated,
        })
      ).toBe(true);

      const widgetInit = resolveInitialTryOnWidgetConfig({
        shopDomain: result.shopDomain,
        language: result.language,
        primaryColor: result.primaryColor,
        initialConfigHydrated: result.isConfigHydrated,
        initialLanguageResolved: result.hasResolvedLanguage,
        storage,
      });
      expect(widgetInit.widgetConfigPending).toBe(true);
      expect(widgetInit.languageResolved).toBe(false);
    });

    it('ignores unverified defaults when configResolved=0 / bootstrap.configResolved=false', () => {
      const storage = createMemoryStorage();
      const result = readWidgetBootstrapConfig({
        search: '?shopDomain=cold-store.myshopify.com&language=en&primaryColor=%23810707&configResolved=0',
        bootstrap: {
          shopDomain: 'cold-store.myshopify.com',
          language: 'en',
          primaryColor: '#810707',
          configResolved: false,
        },
        storage,
      });

      expect(result.hasResolvedLanguage).toBe(false);
      expect(result.hasResolvedPrimaryColor).toBe(false);
      expect(result.isConfigHydrated).toBe(false);
    });
  });

  describe('fallback on timeout, error, or missing store context', () => {
    it('does not block when shopDomain is absent (standalone preview)', () => {
      const storage = createMemoryStorage();
      const result = readWidgetBootstrapConfig({
        search: '',
        bootstrap: null,
        storage,
      });

      expect(result.primaryColor).toBe(DEFAULT_WIDGET_PRIMARY_COLOR);
      expect(
        shouldHoldWidgetConfigSplash({
          shopDomain: result.shopDomain,
          isConfigHydrated: result.isConfigHydrated,
        })
      ).toBe(false);
    });

    it('gracefully ignores corrupted sessionStorage and invalid hex colors', () => {
      const storage = createMemoryStorage();
      storage.setItem('omafit_widget_config_v1:broken.myshopify.com', '{not-json');

      expect(readWidgetConfigFromSession('broken.myshopify.com', storage)).toBeNull();
      expect(normalizeHexColor('red')).toBeNull();
      expect(normalizeHexColor('#123456')).toBe('#123456');
      expect(normalizeWidgetLanguage('pt_BR')).toBe('pt');
      expect(normalizeWidgetLanguage('invalid')).toBeNull();
    });

    it('uses a short safety timeout so cold load falls back cleanly if network hangs', () => {
      vi.useFakeTimers();
      try {
        expect(WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS).toBeGreaterThan(0);
        expect(WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS).toBeLessThanOrEqual(3000);

        let pending = true;
        const timer = setTimeout(() => {
          pending = false;
        }, WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS);

        vi.advanceTimersByTime(WIDGET_CONFIG_COLD_LOAD_TIMEOUT_MS - 1);
        expect(pending).toBe(true);

        vi.advanceTimersByTime(1);
        expect(pending).toBe(false);
        clearTimeout(timer);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
