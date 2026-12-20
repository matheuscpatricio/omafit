import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  new URL('../extensions/omafit-theme/assets/omafit-widget.js', import.meta.url),
  'utf8'
);

// Extract normalizeLanguageTag, detectStorefrontExplicitLanguage, and resolveStorefrontLanguage
const start = source.indexOf('  function detectStorefrontExplicitLanguage()');
const end = source.indexOf('  function normalizeOptionName(value)');
assert.ok(start > 0 && end > start, 'Expected locale helpers in omafit-widget.js');
const snippet = source.slice(start, end);

function runResolver({ shopifyLocale = '', shopifyLang = '', htmlLang = '', adminLocale = '', navLang = '' }) {
  const sandbox = {
    window: {
      Shopify: {
        locale: shopifyLocale,
        language: shopifyLang,
      },
    },
    document: {
      documentElement: { lang: htmlLang },
    },
    navigator: {
      language: navLang,
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);
  return sandbox.resolveStorefrontLanguage(adminLocale);
}

// 1. window.Shopify.locale wins over admin_locale and <html lang>
assert.equal(
  runResolver({ shopifyLocale: 'en', htmlLang: 'es', adminLocale: 'pt-BR', navLang: 'pt-BR' }),
  'en'
);

// 2. <html lang> wins over admin_locale when Shopify.locale/language are absent
assert.equal(
  runResolver({ htmlLang: 'en-US', adminLocale: 'pt-BR', navLang: 'pt-BR' }),
  'en-US'
);

// 3. admin_locale is used as fallback when storefront exposes no explicit locale
assert.equal(
  runResolver({ adminLocale: 'pt-BR', navLang: 'en-US' }),
  'pt-BR'
);

// 4. navigator.language is used if neither storefront nor admin_locale is set
assert.equal(
  runResolver({ navLang: 'es-ES' }),
  'es-ES'
);

// 5. Final fallback is pt-BR
assert.equal(runResolver({}), 'pt-BR');

// 6. No unused eager CSS preload in omafitTryOnPreconnect
assert.doesNotMatch(
  source,
  /rel:\s*'preload',\s*as:\s*'style'/,
  'omafit-widget.js must not inject eager rel="preload" as="style" for storefront CSS'
);

console.log('storefront-widget-locale.test.mjs: OK');
