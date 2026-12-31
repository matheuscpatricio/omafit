// Omafit - Widget oficial adaptado para Theme App Extension
(function () {
  const OMAFIT_WIDGET_ORIGIN = 'https://omafit.netlify.app';
  const OMAFIT_APP_ORIGIN = 'https://omafit-production.up.railway.app';
  /**
   * srcdoc sem sandbox herda a origem da loja. O postMessage de saída usa '*'.
   * O iframe ativo é conferido nas mensagens de entrada.
   */
  const OMAFIT_FRAME_TARGET = '*';
  var OMAFIT_ACTIVE_IFRAME = null;
  function omafitReplyOrigin(origin) {
    return !origin || origin === 'null' ? '*' : origin;
  }
  const OMAFIT_DEBUG = typeof window !== 'undefined' && (window.omafitDebug === true || /[?&]omafit_debug=1/.test(window.location.search));
  const OMAFIT_SHOPPER_DEVICE_KEY = 'omafit_device_id_v1';

  function createOmafitShopperDeviceId() {
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function readOmafitShopperDeviceId() {
    try {
      var existing = localStorage.getItem(OMAFIT_SHOPPER_DEVICE_KEY);
      if (existing && String(existing).trim()) return String(existing).trim();
    } catch (e) {}
    return null;
  }

  function adoptOmafitShopperDeviceId(deviceId) {
    var id = deviceId && String(deviceId).trim();
    if (!id) return;
    try {
      localStorage.setItem(OMAFIT_SHOPPER_DEVICE_KEY, id);
    } catch (e) {}
  }

  var OMAFIT_GROWTH_PLUS_PLANS = { growth: 1, pro: 1, professional: 1, enterprise: 1 };
  function omafitHasGrowthPlusPlan(plan) {
    return !!OMAFIT_GROWTH_PLUS_PLANS[String(plan || '').trim().toLowerCase()];
  }

  /** Tipo/tags Shopify (Analytics/meta) ou JSON-LD — fallback quando o bloco AR não está no HTML. */
  function isLikelyEyewearFromShopifyDom() {
    var re =
      /eyewear|sunglass|óculos|oculos|gafa|gafas|eyeglass|eyeglasses|spectacle|optical|optica|optics|lunette|lunettes|brille|brillen|armaç|arma[cç]ao|armação|reading\s*glass/i;
    try {
      var w = typeof window !== 'undefined' ? window : {};
      var sap = w.ShopifyAnalytics && w.ShopifyAnalytics.meta && w.ShopifyAnalytics.meta.product;
      if (sap) {
        var type = String(sap.type || '').toLowerCase();
        var tags = Array.isArray(sap.tags) ? sap.tags.join(' ').toLowerCase() : String(sap.tags || '').toLowerCase();
        if (re.test(type + ' ' + tags)) return true;
      }
    } catch (e) {}
    try {
      var mp = typeof window !== 'undefined' && window.meta && window.meta.product;
      if (mp) {
        var t = String(mp.type || '').toLowerCase();
        var tg = Array.isArray(mp.tags) ? mp.tags.join(' ').toLowerCase() : String(mp.tags || '').toLowerCase();
        if (re.test(t + ' ' + tg)) return true;
      }
    } catch (e) {}
    try {
      var scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < scripts.length; i++) {
        var raw = scripts[i].textContent || '';
        if (!/product/i.test(raw)) continue;
        if (re.test(raw)) return true;
      }
    } catch (e) {}
    return false;
  }

  /**
   * Bloquear provador de roupa: bloco tema AR, GLB no DOM, ou produto/coleção claramente óculos.
   */
  function isOmafitArEyewearPage() {
    if (document.getElementById('omafit-ar-block-placed')) return true;
    if (document.getElementById('omafit-suppress-clothing-widget')) return true;
    if (document.querySelector('.omafit-ar-try-on-link')) return true;
    var ar = document.getElementById('omafit-ar-root');
    if (ar) {
      var glbAttr = (ar.getAttribute('data-glb-url') || '').trim();
      if (glbAttr.length > 0) return true;
      var d = ar.dataset && ar.dataset.glbUrl != null ? String(ar.dataset.glbUrl).trim() : '';
      if (d.length > 0) return true;
    }
    if (isLikelyEyewearFromShopifyDom()) return true;
    return false;
  }

  function getOmafitArGlbUrlFromDom() {
    var ar = document.getElementById("omafit-ar-root");
    if (ar) {
      var fromAttr = (ar.getAttribute("data-glb-url") || "").trim();
      if (fromAttr) return fromAttr;
      var ds = ar.dataset && ar.dataset.glbUrl != null ? String(ar.dataset.glbUrl).trim() : "";
      if (ds) return ds;
    }
    try {
      if (typeof window !== "undefined" && window.__OMAFIT_AR_GLB_URL__) {
        var w = String(window.__OMAFIT_AR_GLB_URL__).trim();
        if (w) return w;
      }
    } catch (e) {}
    return "";
  }

  /** Remove iframe / link de roupa injetados por este ficheiro (se AR óculos ficou ativo depois). */
  function removeClothingOmafitUi() {
    try {
      document.querySelectorAll('.omafit-modal-overlay').forEach(function (el) {
        el.remove();
      });
      document.querySelectorAll('.omafit-widget').forEach(function (w) {
        if (w.closest('#omafit-ar-root')) return;
        if (w.querySelector('.omafit-ar-try-on-link')) return;
        if (w.querySelector('.omafit-try-on-link') || w.querySelector('.omafit-try-on-cta')) w.remove();
      });
    } catch (e) {
      if (OMAFIT_DEBUG) console.warn('removeClothingOmafitUi', e);
    }
  }

  function removeInjectedOmafitCtaOnly() {
    try {
      document.querySelectorAll('.omafit-widget').forEach(function (w) {
        if (w.closest('#omafit-ar-root')) return;
        if (w.querySelector('.omafit-ar-try-on-link')) return;
        w.remove();
      });
    } catch (_e) {
      // non-blocking
    }
  }

  function applyOmafitArEyewearSuppression() {
    if (!isOmafitArEyewearPage()) return;
    if (getOmafitArGlbUrlFromDom()) return;
    removeClothingOmafitUi();
  }

  var _omafitSuppressRaf = null;
  function applyOmafitArEyewearSuppressionRaf() {
    if (_omafitSuppressRaf != null) return;
    _omafitSuppressRaf = requestAnimationFrame(function () {
      _omafitSuppressRaf = null;
      applyOmafitArEyewearSuppression();
    });
  }

  /** Corrida: roupa pode injetar antes do DOM AR estar estável — revalidar várias vezes e observar mutações. */
  function scheduleArEyewearSuppression() {
    var delays = [0, 50, 150, 400, 1000, 2500, 5000, 8000, 12000];
    for (var i = 0; i < delays.length; i++) {
      setTimeout(applyOmafitArEyewearSuppression, delays[i]);
    }
    function attachObserver() {
      if (!document.body) return;
      applyOmafitArEyewearSuppression();
      var mo = new MutationObserver(function () {
        applyOmafitArEyewearSuppressionRaf();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    if (document.body) attachObserver();
    else document.addEventListener('DOMContentLoaded', attachObserver);
  }

  scheduleArEyewearSuppression();

  // Configuração global (será preenchida pela API)
  let OMAFIT_CONFIG = null;
  let OMAFIT_WARMUP_STARTED = false;
  const OMAFIT_WARM_POOL = Object.create(null);
  const OMAFIT_WARM_PATHS = ['/widget', '/widget-shoes'];

  function getWarmupContainer() {
    let host = document.getElementById('omafit-iframe-warmup-host');
    if (host) return host;
    host = document.createElement('div');
    host.id = 'omafit-iframe-warmup-host';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
      'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
    document.body.appendChild(host);
    return host;
  }

  function ensureWarmIframe(path) {
    if (!path || OMAFIT_WARM_POOL[path]) return;
    let iframe = document.createElement('iframe');
    iframe.setAttribute('title', 'omafit-warmup');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText = 'width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
    iframe.setAttribute('allow', 'camera *; microphone *; fullscreen *; identity-credentials-get');
    iframe.addEventListener('load', function () {
      const entry = OMAFIT_WARM_POOL[path];
      if (entry) entry.ready = true;
    });
    iframe.src = OMAFIT_WIDGET_ORIGIN + path + '?omafit_warmup=1';
    OMAFIT_WARM_POOL[path] = { iframe: iframe, ready: false };
    getWarmupContainer().appendChild(iframe);
  }

  function scheduleOmafitWidgetWarmup() {
    // Warmup por iframe oculto desativado para não pesar a PDP.
    return;
  }

  function takeWarmIframe(path) {
    const entry = OMAFIT_WARM_POOL[path];
    if (!entry || !entry.ready || !entry.iframe) return null;
    const iframe = entry.iframe;
    entry.iframe = null;
    entry.ready = false;
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    return iframe;
  }

  /** Expõe cor / texto / logo do admin no #omafit-widget-root para o MindAR (omafit-ar-widget.js) ler. */
  function syncAdminBrandingToWidgetRoot(cfg) {
    try {
      if (!cfg) return;
      var el = document.getElementById('omafit-widget-root');
      if (!el) return;
      var primary =
        (cfg.colors && (cfg.colors.primary || cfg.colors.text)) || '#810707';
      primary = String(primary || '').trim() || '#810707';
      var link = String(cfg.linkText || '').trim() || 'Experimentar virtualmente';
      var raw = cfg.storeLogo != null ? String(cfg.storeLogo).trim() : '';
      var logo = '';
      if (raw && /^https?:\/\//i.test(raw)) logo = raw;
      el.setAttribute('data-omafit-admin-primary', primary);
      el.setAttribute('data-omafit-admin-link-text', link);
      if (logo) el.setAttribute('data-omafit-admin-store-logo', logo);
      else el.removeAttribute('data-omafit-admin-store-logo');
      var ep = String(cfg.embedPosition || cfg.embed_position || '').trim().toLowerCase();
      el.setAttribute(
        'data-omafit-embed-position',
        ep === 'above_buy_buttons' ? 'above_buy_buttons' : 'below_buy_buttons'
      );
      var ct = String(cfg.ctaType || cfg.cta_type || '').trim().toLowerCase();
      el.setAttribute('data-omafit-cta-type', ct === 'button' ? 'button' : 'link');
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('omafit:widget-config', {
            detail: { primary: primary, linkText: link, storeLogo: logo },
          })
        );
      }
    } catch (e) {}
  }

  // Carregar fontes do Google Fonts apenas quando o modal for aberto (evita bloquear carregamento inicial)
  const fontsToLoad = [
    'Outfit:wght@100..900',
    'Playfair+Display:wght@400..900',
    'Raleway:wght@100..900',
    'Inter:opsz,wght@14..32,100..900'
  ];

  function loadOmafitFontsWhenNeeded() {
    fontsToLoad.forEach((font) => {
      const fontName = font.split(':')[0];
      if (!document.querySelector('link[href*="' + fontName + '"]')) {
        const link = document.createElement('link');
        link.href = 'https://fonts.googleapis.com/css2?family=' + font + '&display=swap';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
      }
    });
  }

  // Normalizar URLs
  function normalizeUrl(url) {
    if (!url) return null;
    var s = String(url).trim();
    if (s.startsWith('//')) {
      return 'https:' + s;
    }
    if (/^http:\/\/cdn\.shopify\.com\//i.test(s)) {
      return 'https://' + s.slice('http://'.length);
    }
    try {
      var u = new URL(s);
      if (u.protocol === 'http:' && /\.shopify\.com$/i.test(u.hostname)) {
        u.protocol = 'https:';
        return u.toString();
      }
    } catch (e) {
      /* ignore */
    }
    return url;
  }

  function decodeHtmlEntities(value) {
    const raw = String(value || '');
    if (!raw) return '';
    const textarea = document.createElement('textarea');
    textarea.innerHTML = raw;
    return textarea.value || '';
  }

  function normalizeProductDescriptionText(value) {
    const raw = String(value || '');
    if (!raw) return '';
    const withoutHtml = raw.replace(/<[^>]*>/g, ' ');
    const decoded = decodeHtmlEntities(withoutHtml);
    return decoded.replace(/\s+/g, ' ').trim();
  }

  function sanitizeProductHandle(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    return raw.split('?')[0].split('#')[0].trim();
  }

  function extractProductHandleFromPathname() {
    try {
      const pathname = String(window.location.pathname || '');
      const marker = '/products/';
      const idx = pathname.indexOf(marker);
      if (idx === -1) return '';
      const rest = pathname.slice(idx + marker.length);
      const handle = rest.split('/')[0];
      return sanitizeProductHandle(decodeURIComponent(handle));
    } catch (_err) {
      return '';
    }
  }

  function extractDescriptionFromJsonLd() {
    try {
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (const script of scripts) {
        const raw = script.textContent || '';
        if (!raw.trim()) continue;
        let data;
        try {
          data = JSON.parse(raw);
        } catch (_err) {
          continue;
        }
        const nodes = Array.isArray(data) ? data : [data];
        for (const node of nodes) {
          if (!node || typeof node !== 'object') continue;
          const typeValue = Array.isArray(node['@type']) ? node['@type'].join(',') : String(node['@type'] || '');
          if (typeValue.toLowerCase().indexOf('product') === -1) continue;
          const desc = String(node.description || '').trim();
          if (desc) return desc;
        }
      }
    } catch (_err) {
      // non-blocking
    }
    return '';
  }

  function pushProductGalleryUrl(bucket, rawUrl) {
    const normalized = normalizeUrl(rawUrl);
    if (normalized) bucket.push(normalized);
  }

  function extractImagesFromProductRecord(record) {
    const imgs = [];
    if (!record || typeof record !== 'object') return imgs;

    if (Array.isArray(record.media)) {
      record.media.forEach(function (m) {
        if (!m) return;
        if (m.src) pushProductGalleryUrl(imgs, m.src);
        else if (m.preview_image && m.preview_image.src) pushProductGalleryUrl(imgs, m.preview_image.src);
      });
    }

    if (Array.isArray(record.images)) {
      record.images.forEach(function (i) {
        if (typeof i === 'string') pushProductGalleryUrl(imgs, i);
        else if (i && (i.src || i.url)) pushProductGalleryUrl(imgs, i.src || i.url);
      });
    }

    return imgs;
  }

  function pushUrlsFromSrcset(bucket, srcsetValue) {
    if (!srcsetValue) return;
    String(srcsetValue)
      .split(',')
      .forEach(function (part) {
        var url = part.trim().split(/\s+/)[0];
        if (url) pushProductGalleryUrl(bucket, url);
      });
  }

  function extractImagesFromProductJsonScripts() {
    const imgs = [];
    var scripts = document.querySelectorAll(
      'script[type="application/json"][id*="Product"], script[type="application/json"][data-product-json], script[type="application/json"][data-product]'
    );
    scripts.forEach(function (script) {
      try {
        var data = JSON.parse(script.textContent || '');
        if (!data || typeof data !== 'object') return;
        imgs.push.apply(imgs, extractImagesFromProductRecord(data));
        if (data.product && typeof data.product === 'object') {
          imgs.push.apply(imgs, extractImagesFromProductRecord(data.product));
        }
      } catch (_err) {
        /* ignore */
      }
    });
    return imgs;
  }

  function collectProductImagesFromDom() {
    const imgs = [];
    const selectors = [
      '.product__media img[src*="cdn.shopify.com"]',
      '.product__media-wrapper img[src*="cdn.shopify.com"]',
      '.product-single__photo img[src*="cdn.shopify.com"]',
      '[data-product-featured-media] img',
      '.product-media img[src*="cdn.shopify.com"]',
      'media-gallery img[src*="cdn.shopify.com"]',
      'slideshow-component img[src*="cdn.shopify.com"]',
      '.product__media img',
      '.product img[src*="cdn.shopify.com"]',
      'a[href*="cdn.shopify.com/s/files"]'
    ];

    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (node) {
        if (!node) return;
        if (node.tagName === 'A' && node.href) {
          pushProductGalleryUrl(imgs, node.href);
          return;
        }
        if (node.tagName !== 'IMG') return;
        var img = node;
        if (img.src) pushProductGalleryUrl(imgs, img.src);
        if (img.currentSrc) pushProductGalleryUrl(imgs, img.currentSrc);
        if (img.dataset && img.dataset.src) pushProductGalleryUrl(imgs, img.dataset.src);
        var dataSrc = img.getAttribute('data-src');
        if (dataSrc) pushProductGalleryUrl(imgs, dataSrc);
        pushUrlsFromSrcset(imgs, img.getAttribute('srcset'));
        pushUrlsFromSrcset(imgs, img.dataset && img.dataset.srcset);
      });
    });

    imgs.push.apply(imgs, extractImagesFromProductJsonScripts());

    return imgs;
  }

  function mergeUniqueProductImages() {
    var lists = Array.prototype.slice.call(arguments);
    var merged = [];
    var seen = new Set();
    lists.forEach(function (list) {
      if (!Array.isArray(list)) return;
      list.forEach(function (url) {
        var normalized = normalizeUrl(url);
        if (!normalized || seen.has(normalized)) return;
        seen.add(normalized);
        merged.push(normalized);
      });
    });
    return merged;
  }

  // Obter imagens do produto fundindo meta, analytics, product.js e DOM da página
  async function getOnlyProductImages(handleHint) {
    const buckets = [];

    if (window.meta && window.meta.product) {
      buckets.push(extractImagesFromProductRecord(window.meta.product));
    }

    if (
      window.ShopifyAnalytics &&
      window.ShopifyAnalytics.meta &&
      window.ShopifyAnalytics.meta.product
    ) {
      const analyticsProduct = window.ShopifyAnalytics.meta.product;
      buckets.push(extractImagesFromProductRecord(analyticsProduct));
      if (Array.isArray(analyticsProduct.images)) {
        buckets.push(analyticsProduct.images.map(function (i) { return normalizeUrl(i); }).filter(Boolean));
      }
    }

    var handle =
      (handleHint && String(handleHint).trim()) ||
      (window.location.pathname.split('/products/')[1] || '').split('/')[0];
    if (handle) {
      try {
        const res = await fetch('/products/' + encodeURIComponent(handle) + '.js');
        if (res.ok) {
          const product = await res.json();
          buckets.push(extractImagesFromProductRecord(product));
        }
      } catch (e) {
        console.error('Erro ao buscar imagens via product.js:', e);
      }
    }

    buckets.push(collectProductImagesFromDom());

    const merged = mergeUniqueProductImages.apply(null, buckets);
    console.log('✅ Imagens do produto (merge):', merged.length);
    return merged;
  }

  // Tentar encontrar imagem do produto na página
  function getProductImageFromPage() {
    // 1. Elemento #omafit-featured-image (se loja quiser configurar)
    const omafitImage = document.querySelector('#omafit-featured-image');
    if (omafitImage) {
      if (omafitImage.dataset && omafitImage.dataset.src) {
        console.log('✅ Imagem via #omafit-featured-image[data-src]');
        return normalizeUrl(omafitImage.dataset.src);
      }
      if (omafitImage.src) {
        console.log('✅ Imagem via #omafit-featured-image[src]');
        return normalizeUrl(omafitImage.src);
      }
      const dataSrcAttr = omafitImage.getAttribute('data-src');
      if (dataSrcAttr) {
        console.log('✅ Imagem via #omafit-featured-image[data-src] (getAttribute)');
        return normalizeUrl(dataSrcAttr);
      }
    }

    // 2. Meta og:image
    const ogImage = document.querySelector('meta[property="og:image"]');
    if (ogImage) {
      const content = ogImage.getAttribute('content');
      if (content) {
        console.log('✅ Imagem via og:image');
        return normalizeUrl(content);
      }
    }

    // 3. Selectores comuns de tema Shopify
    const shopifySelectors = [
      '.product__media--featured img',
      '.product__media img[src*="cdn.shopify.com"]',
      '.product-single__photo img',
      '[data-product-featured-media] img'
    ];

    for (const selector of shopifySelectors) {
      const img = document.querySelector(selector);
      if (img && img.src) {
        console.log('✅ Imagem via seletor Shopify:', selector);
        return normalizeUrl(img.src);
      }
    }

    // 4. Fallback: primeira imagem grande
    const allImages = document.querySelectorAll('.product__media img, .product img, [class*="product"] img');
    for (const img of allImages) {
      if (img.naturalWidth > 300 && img.naturalHeight > 300) {
        console.log('✅ Imagem via fallback (imagem grande)');
        return normalizeUrl(img.src);
      }
    }

    console.warn('⚠️ Nenhuma imagem de produto encontrada');
    return null;
  }

  // Capturar info do produto
  function getProductInfo() {
    let productId = '';
    let productName = '';
    let productDescription = '';
    let productDescriptionHtml = '';
    let productHandle = '';

    // Pegar do elemento omafit-widget-root primeiro (prioridade)
    const rootElement = document.getElementById('omafit-widget-root');
    if (rootElement) {
      productId = rootElement.dataset.productId || '';
      productHandle = rootElement.dataset.productHandle || '';
      productName = rootElement.dataset.productTitle || '';
      productDescription = rootElement.dataset.productDescription || '';
      productDescriptionHtml = rootElement.dataset.productDescriptionHtml || '';
    }

    // Complementar dados por window.meta.product (mesmo quando productId já existe)
    if (window.meta && window.meta.product) {
      productId = productId || window.meta.product.id;
      productName = productName || window.meta.product.title;
      productDescription = productDescription || window.meta.product.description || '';
      productDescriptionHtml = productDescriptionHtml || window.meta.product.description || '';
    } else if (
      window.ShopifyAnalytics &&
      window.ShopifyAnalytics.meta &&
      window.ShopifyAnalytics.meta.product
    ) {
      productId = productId || window.ShopifyAnalytics.meta.product.id;
      productName = productName || window.ShopifyAnalytics.meta.product.name;
    }

    // Nome do produto
    if (!productName) {
      const nameEl = document.querySelector(
        '.product-single__title, h1.product__title, .product__title, [itemprop="name"]'
      );
      if (nameEl) productName = nameEl.textContent.trim();
    }

    // Descrição do produto
    if (!productDescription) {
      const descEl = document.querySelector(
        '.product__description, .product-single__description, [itemprop="description"]'
      );
      if (descEl) {
        productDescription = (descEl.textContent || '').trim();
        productDescriptionHtml = productDescriptionHtml || (descEl.innerHTML || '');
      }
    }

    if (!productDescription) {
      const jsonLdDescription = extractDescriptionFromJsonLd();
      if (jsonLdDescription) {
        productDescription = jsonLdDescription;
      }
    }

    if (!productDescription) {
      const ogDescription = document.querySelector('meta[property="og:description"]');
      if (ogDescription && ogDescription.content) {
        productDescription = ogDescription.content.trim();
      }
    }

    // Handle do produto
    if (!productHandle) {
      productHandle = extractProductHandleFromPathname();
    }

    productHandle = sanitizeProductHandle(productHandle);
    const finalDescriptionText = normalizeProductDescriptionText(productDescription);
    const finalDescriptionHtml = String(productDescriptionHtml || '').trim();
    return {
      productId,
      productName,
      productDescription: finalDescriptionText,
      productDescriptionHtml: finalDescriptionHtml,
      productHandle
    };
  }

  async function enrichProductInfo(productInfo) {
    try {
      const info = productInfo || {};
      const handle = info.productHandle ? String(info.productHandle).trim() : '';
      if (!handle) return info;

      // Só consulta o endpoint da Shopify se faltar algum campo-chave
      if (info.productName && info.productDescription) return info;

      const response = await fetch(`/products/${encodeURIComponent(handle)}.js`);
      if (!response.ok) return info;

      const data = await response.json();
      const shopifyDescriptionHtml = typeof data?.description === 'string' ? data.description : '';
      const shopifyDescriptionText = normalizeProductDescriptionText(shopifyDescriptionHtml);
      const currentDescriptionText = normalizeProductDescriptionText(info.productDescription || '');
      const currentDescriptionHtml = String(info.productDescriptionHtml || '').trim();
      return {
        productId: info.productId || data?.id || '',
        productName: info.productName || data?.title || '',
        productDescription: shopifyDescriptionText || currentDescriptionText,
        productDescriptionHtml: shopifyDescriptionHtml || currentDescriptionHtml,
        productHandle: handle
      };
    } catch (_err) {
      return productInfo;
    }
  }

  function detectStoreDisplayName(shopDomain) {
    try {
      // 1) Meta OG costuma refletir o nome comercial da loja
      const ogSiteName = document.querySelector('meta[property="og:site_name"]');
      if (ogSiteName && ogSiteName.content && ogSiteName.content.trim()) {
        return ogSiteName.content.trim();
      }

      // 2) application-name (quando definido pelo tema)
      const appName = document.querySelector('meta[name="application-name"]');
      if (appName && appName.content && appName.content.trim()) {
        return appName.content.trim();
      }

      // 3) Título da página: "Produto - Nome da loja"
      if (document.title && document.title.trim()) {
        const title = document.title.trim();
        const parts = title.split(' - ').map(function (p) { return p.trim(); }).filter(Boolean);
        if (parts.length > 1) return parts[parts.length - 1];
      }

    } catch (_err) {
      // non-blocking
    }

    return '';
  }

  function ensureStoreName(configObj) {
    try {
      const cfg = configObj || {};
      const current = cfg.storeName ? String(cfg.storeName).trim() : '';
      if (current) return current;

      const domain = cfg.shopDomain ? String(cfg.shopDomain).trim() : '';
      const detected = detectStoreDisplayName(domain);
      if (detected && String(detected).trim()) return String(detected).trim();
    } catch (_err) {
      // non-blocking
    }
    return '';
  }

  function detectStorefrontExplicitLanguage() {
    try {
      var candidates = [
        window.Shopify && window.Shopify.locale ? String(window.Shopify.locale) : '',
        window.Shopify && window.Shopify.language ? String(window.Shopify.language) : '',
        document.documentElement && document.documentElement.lang ? String(document.documentElement.lang) : ''
      ].map(function (v) { return String(v || '').trim(); }).filter(Boolean);

      for (var i = 0; i < candidates.length; i += 1) {
        var normalized = normalizeLanguageTag(candidates[i]);
        if (normalized) return normalized;
      }
    } catch (_err) {
      // non-blocking
    }
    return '';
  }

  function resolveStorefrontLanguage(adminLocale) {
    return (
      normalizeLanguageTag(adminLocale) ||
      normalizeLanguageTag(detectStorefrontExplicitLanguage()) ||
      normalizeLanguageTag(typeof navigator !== 'undefined' ? navigator.language : '') ||
      'pt-BR'
    );
  }

  function detectStoreLanguage() {
    return resolveStorefrontLanguage('');
  }

  function normalizeLanguageTag(value) {
    try {
      var raw = String(value || '').trim().replace('_', '-');
      if (!raw) return '';
      if (!/^[a-z]{2}(-[A-Z]{2})?$/i.test(raw)) return '';
      var parts = raw.split('-');
      var lang = (parts[0] || '').toLowerCase();
      var region = parts[1] ? parts[1].toUpperCase() : '';
      return region ? (lang + '-' + region) : lang;
    } catch (_e) {
      return '';
    }
  }

  function normalizeOptionName(value) {
    return String(value || '').trim().toLowerCase();
  }

  function isSizeOptionName(name) {
    const n = normalizeOptionName(name);
    return (
      n === 'size' ||
      n === 'tamanho' ||
      n === 'talla' ||
      n === 'taille' ||
      n.indexOf('size') !== -1 ||
      n.indexOf('tamanho') !== -1 ||
      n.indexOf('talla') !== -1 ||
      n.indexOf('taille') !== -1
    );
  }

  function isColorOptionName(name) {
    const n = normalizeOptionName(name);
    return n === 'color' || n === 'cor' || n === 'colour' || n === 'couleur';
  }

  function inferSizeValue(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const n = raw.toLowerCase();
    if (/^(pp|p|m|g|gg|xg|xs|s|l|xl|xxl|xxxl)$/.test(n)) return raw;
    if (/^\d{1,3}(\s?(br|eu|us))?$/i.test(raw)) return raw;
    return '';
  }

  async function fetchProductJsonByHandle(productHandle) {
    const handle = sanitizeProductHandle(productHandle);
    if (!handle) return null;
    try {
      const res = await fetch('/products/' + encodeURIComponent(handle) + '.js');
      if (!res.ok) return null;
      return await res.json();
    } catch (_err) {
      return null;
    }
  }

  async function getCurrentProductData(productInfo) {
    const info = productInfo || getProductInfo();
    const handle = sanitizeProductHandle(info && info.productHandle ? info.productHandle : '');
    const byHandle = await fetchProductJsonByHandle(handle);
    if (byHandle && Array.isArray(byHandle.variants) && byHandle.variants.length > 0) {
      return byHandle;
    }

    if (window.meta && window.meta.product && Array.isArray(window.meta.product.variants)) {
      const p = window.meta.product;
      return {
        id: p.id,
        title: p.title || '',
        description: p.description || '',
        options: p.options || [],
        variants: p.variants || []
      };
    }

    if (
      window.ShopifyAnalytics &&
      window.ShopifyAnalytics.meta &&
      window.ShopifyAnalytics.meta.product &&
      Array.isArray(window.ShopifyAnalytics.meta.product.variants)
    ) {
      const p = window.ShopifyAnalytics.meta.product;
      return {
        id: p.id,
        title: p.name || '',
        description: '',
        options: p.options || [],
        variants: p.variants || []
      };
    }

    return null;
  }

  function buildProductVariantCatalog(productData) {
    const emptyCatalog = { sizes: [], colors: [], variants: [] };
    if (!productData || !Array.isArray(productData.variants) || productData.variants.length === 0) {
      return emptyCatalog;
    }

    const options = Array.isArray(productData.options) ? productData.options : [];
    const optionNames = options.map(function (opt) {
      return typeof opt === 'string' ? opt : (opt && opt.name ? String(opt.name) : '');
    });
    const sizeOptionIndex = optionNames.findIndex(isSizeOptionName);
    const colorOptionIndex = optionNames.findIndex(isColorOptionName);
    const sizeSet = new Set();
    const colorSet = new Set();

    const variants = productData.variants.map(function (variant) {
      const values = [variant.option1, variant.option2, variant.option3]
        .map(function (v) { return String(v || '').trim(); });

      const namedOptions = {};
      for (let i = 0; i < values.length; i += 1) {
        if (!values[i]) continue;
        const key = optionNames[i] || ('option' + (i + 1));
        namedOptions[key] = values[i];
      }

      if (sizeOptionIndex >= 0 && values[sizeOptionIndex]) {
        sizeSet.add(values[sizeOptionIndex]);
      }
      if (colorOptionIndex >= 0 && values[colorOptionIndex]) {
        colorSet.add(values[colorOptionIndex]);
      }

      if (sizeOptionIndex < 0) {
        values.forEach(function (v) {
          const inferred = inferSizeValue(v);
          if (inferred) sizeSet.add(inferred);
        });
      }

      if (colorOptionIndex < 0) {
        values.forEach(function (v) {
          if (!v) return;
          const inferredSize = inferSizeValue(v);
          if (!inferredSize) colorSet.add(v);
        });
      }

      return {
        id: variant.id,
        title: variant.title || '',
        available: !!variant.available,
        options: namedOptions,
        price_amount: variant.price != null && variant.price !== '' ? Number(variant.price) / 100 : null,
        currency_code: (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || null
      };
    });

    return {
      sizes: Array.from(sizeSet),
      colors: Array.from(colorSet),
      variants: variants
    };
  }

  function getSelectedVariantIdFromPage() {
    try {
      var variantFromUrl = new URLSearchParams(window.location.search).get('variant');
      if (variantFromUrl && String(variantFromUrl).trim()) {
        return String(variantFromUrl).trim();
      }
    } catch (_err) {
      // non-blocking
    }

    try {
      var variantInput = document.querySelector(
        'form[action*="/cart/add"] [name="id"], .product-form [name="id"], form.product-form [name="id"]'
      );
      if (variantInput && variantInput.value && String(variantInput.value).trim()) {
        return String(variantInput.value).trim();
      }
    } catch (_err) {
      // non-blocking
    }

    return '';
  }

  function getSelectedVariantContext(productData) {
    var emptyContext = { selectedVariantId: '', selectedVariantOptions: {} };
    if (!productData || !Array.isArray(productData.variants) || productData.variants.length === 0) {
      return emptyContext;
    }

    var selectedVariantId = getSelectedVariantIdFromPage();
    var selectedVariant = productData.variants.find(function (variant) {
      return String(variant && variant.id ? variant.id : '') === selectedVariantId;
    }) || null;

    if (!selectedVariant && productData.variants.length === 1) {
      selectedVariant = productData.variants[0];
      selectedVariantId = String(selectedVariant && selectedVariant.id ? selectedVariant.id : '');
    }

    if (!selectedVariant) {
      return emptyContext;
    }

    var optionNames = Array.isArray(productData.options)
      ? productData.options.map(function (opt) {
          return typeof opt === 'string' ? String(opt) : (opt && opt.name ? String(opt.name) : '');
        })
      : [];

    var selectedVariantOptions = {};
    [selectedVariant.option1, selectedVariant.option2, selectedVariant.option3].forEach(function (value, index) {
      var normalizedValue = String(value || '').trim();
      var optionName = String(optionNames[index] || ('option' + (index + 1))).trim();
      if (!normalizedValue || !optionName) return;
      selectedVariantOptions[optionName] = normalizedValue;
    });

    return {
      selectedVariantId: selectedVariantId,
      selectedVariantOptions: selectedVariantOptions
    };
  }

  async function getCurrentProductVariantCatalog(productInfo) {
    const productData = await getCurrentProductData(productInfo);
    return buildProductVariantCatalog(productData);
  }

  // Buscar um produto complementar da MESMA coleção do produto atual
  async function getComplementaryProduct(currentCollectionHandle) {
    try {
      if (!currentCollectionHandle) {
        console.warn('⚠️ Collection handle atual não informado; não será sugerido produto de outra coleção.');
        return null;
      }

      const productInfo = getProductInfo();
      const currentProductHandle = productInfo && productInfo.productHandle ? productInfo.productHandle : '';

      // Buscar produtos apenas da coleção atual
      const collectionProductsResponse = await fetch(`/collections/${currentCollectionHandle}/products.json?limit=20`);
      if (!collectionProductsResponse.ok) {
        console.warn('⚠️ Não foi possível buscar produtos da coleção atual');
        return null;
      }

      const collectionProductsData = await collectionProductsResponse.json();
      const products = collectionProductsData.products || [];

      if (products.length === 0) {
        console.log('⚠️ Nenhum produto encontrado na coleção atual');
        return null;
      }

      // Evitar recomendar o próprio produto atual
      var candidateProducts = products.filter(function (p) {
        return p && p.handle && p.handle !== currentProductHandle;
      });

      if (candidateProducts.length === 0) {
        console.log('⚠️ Não há produto complementar na mesma coleção (apenas o produto atual).');
        return null;
      }

      // Selecionar um produto aleatório da mesma coleção
      const randomProduct = candidateProducts[Math.floor(Math.random() * candidateProducts.length)];
      const productUrl = `/products/${randomProduct.handle}`;
      const fullProductUrl = window.location.origin + productUrl;

      console.log('✅ Produto complementar encontrado na mesma coleção:', {
        title: randomProduct.title,
        handle: randomProduct.handle,
        url: fullProductUrl,
        collectionHandle: currentCollectionHandle
      });

      return {
        title: randomProduct.title,
        handle: randomProduct.handle,
        url: fullProductUrl,
        collectionTitle: currentCollectionHandle
      };
    } catch (error) {
      console.error('❌ Erro geral ao buscar produto complementar:', error);
      return null;
    }
  }

  // Buscar configuração do Omafit diretamente do Supabase
  async function fetchOmafitConfig() {
    try {
      const rootElement = document.getElementById('omafit-widget-root');
      let shopDomain = '';
      let publicId = '';
      let shopNameFromRoot = '';

      if (rootElement) {
        shopDomain = rootElement.dataset.shopDomain || '';
        publicId = rootElement.dataset.publicId || '';
        shopNameFromRoot = rootElement.dataset.shopName || '';
        
        // Se shop.domain retornar apenas o nome da loja (sem .myshopify.com), adicionar
        if (shopDomain && !shopDomain.includes('.')) {
          shopDomain = shopDomain + '.myshopify.com';
        }

        // Se o tema estiver passando um domínio "público" concatenado com ".myshopify.com"
        // (ex: allenboxers.com.br.myshopify.com), desconsideramos para buscar o domínio canônico.
        // O canônico esperado em Supabase é *.myshopify.com (ex: allenstorebr.myshopify.com).
        if (shopDomain && shopDomain.endsWith('.myshopify.com')) {
          const shopPart = shopDomain.replace(/\.myshopify\.com$/, '');
          if (shopPart.includes('.')) {
            shopDomain = '';
          }
        }
      }

      // Tentar detectar shop domain do Shopify
      if (!shopDomain && window.Shopify && window.Shopify.shop) {
        shopDomain = window.Shopify.shop;
        console.log('✅ Shop domain obtido do window.Shopify.shop:', shopDomain);
      }
      
      // Tentar obter do window.Shopify.myshop
      if (!shopDomain && window.Shopify && window.Shopify.myshop) {
        shopDomain = window.Shopify.myshop;
        console.log('✅ Shop domain obtido do window.Shopify.myshop:', shopDomain);
      }

      // Tentar extrair do meta tag
      if (!shopDomain) {
        const shopMeta = document.querySelector('meta[name="shopify-checkout-api-token"]');
        if (shopMeta && shopMeta.content) {
          try {
            const tokenData = JSON.parse(atob(shopMeta.content.split('.')[1]));
            if (tokenData.iss) {
              shopDomain = tokenData.iss.replace('https://', '').replace('http://', '');
            }
          } catch (e) {
            // Ignorar erro
          }
        }
      }

      // Tentar extrair da URL
      if (!shopDomain) {
        const urlMatch = window.location.hostname.match(/([a-zA-Z0-9-]+\.myshopify\.com)/);
        if (urlMatch) {
          shopDomain = urlMatch[1];
        }
      }

      // Fallback final: usar hostname atual (suporta domínio customizado da loja)
      if (!shopDomain && window.location && window.location.hostname) {
        shopDomain = window.location.hostname;
      }

      console.log('🔍 Shop domain detectado:', shopDomain);

      try {
        var cachedRaw = window.__OMAFIT_CONFIG_CACHE__ || sessionStorage.getItem('omafit-store-config:v1:' + shopDomain);
        if (cachedRaw) {
          var cachedCfg = JSON.parse(cachedRaw);
          if (cachedCfg && cachedCfg.shopDomain === shopDomain && cachedCfg.publicId) {
            if (!cachedCfg.storeLogo) {
              var cachedLogo = (window.__OMAFIT_EARLY_RAW__ && window.__OMAFIT_EARLY_RAW__.logo) || null;
              if (cachedLogo) {
                try {
                  var cachedLogoResponse = await cachedLogo;
                  var cachedLogoRows = cachedLogoResponse && cachedLogoResponse.ok ? await cachedLogoResponse.json() : null;
                  var cachedLogoValue = cachedLogoRows && cachedLogoRows[0] && cachedLogoRows[0].store_logo;
                  if (cachedLogoValue) cachedCfg.storeLogo = cachedLogoValue;
                } catch (_cachedLogoErr) {}
              }
            }
            return cachedCfg;
          }
        }
      } catch (_cacheRead) {}

      if (!shopDomain) {
        console.warn('⚠️ Shop domain não encontrado, usando configuração padrão');
        // Retornar configuração padrão mas continuar funcionando
        return {
          publicId: publicId || 'wgt_pub_default',
          linkText: 'Experimentar virtualmente',
          storeName: shopNameFromRoot || '',
          storeLogo: '',
          fontFamily: 'inherit',
          colors: {
            primary: '#810707',
            background: '#ffffff',
            text: '#810707',
            overlay: '#810707CC'
          },
          shopDomain: '',
          widgetEnabled: true,
          isActive: true,
          embedPosition: 'below_buy_buttons',
          ctaType: 'link'
        };
      }

      // Buscar configuração diretamente do Supabase REST API
      const supabaseUrl = 'https://lhkgnirolvbmomeduoaj.supabase.co';
      const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxoa2duaXJvbHZibW9tZWR1b2FqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDc3NjE2NDYsImV4cCI6MjA2MzMzNzY0Nn0.aSBMJMT8TiAqvdO_Z9D_oINLaQrFMZIK5IEQJG6KaOI';

      // Buscar widget_configurations com fallback para bancos sem excluded_collections
      const configHeaders = {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json'
      };
      var selectWidgetCfgFull =
        'id,shop_domain,link_text,primary_color,widget_enabled,excluded_collections,admin_locale,embed_position,cta_type,cta_button_border_radius,tryon_layout,tryon_layout_background_image,font_mode';
      var selectWidgetCfgLegacy =
        'id,shop_domain,link_text,store_logo,primary_color,widget_enabled,excluded_collections,admin_locale,cta_button_border_radius,created_at,updated_at';
      var selectWidgetCfgNoExcluded =
        'id,shop_domain,link_text,store_logo,primary_color,widget_enabled,admin_locale,created_at,updated_at';

      var earlyRaw = window.__OMAFIT_EARLY_RAW__;
      var useEarly = earlyRaw && earlyRaw.shop === shopDomain && earlyRaw.config && earlyRaw.key;
      let configResponse;
      let widgetKeyResponse;
      var logoResponsePromise = earlyRaw && earlyRaw.logo ? earlyRaw.logo : null;
      if (useEarly) {
        var earlyPair = await Promise.all([earlyRaw.config, earlyRaw.key]);
        configResponse = earlyPair[0];
        widgetKeyResponse = earlyPair[1];
        window.__OMAFIT_EARLY_RAW__ = null;
      } else {
        logoResponsePromise = fetch(
          `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=store_logo&limit=1`,
          { headers: configHeaders }
        );
        var freshPair = await Promise.all([
          fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgFull}&limit=1`,
            { headers: configHeaders }
          ),
          fetch(
            `${supabaseUrl}/rest/v1/rpc/get_widget_public_id_by_shop`,
            {
              method: 'POST',
              headers: configHeaders,
              body: JSON.stringify({ p_shop_domain: shopDomain })
            }
          )
        ]);
        configResponse = freshPair[0];
        widgetKeyResponse = freshPair[1];
      }
      if (!configResponse.ok) {
        var errT = await configResponse.text().catch(function () { return ''; });
        if (
          configResponse.status === 400 &&
          errT &&
          errT.indexOf('font_mode') !== -1 &&
          selectWidgetCfgFull.indexOf('font_mode') !== -1
        ) {
          console.warn('⚠️ Coluna font_mode ausente no Supabase. Repetindo busca sem ela.');
          selectWidgetCfgFull = selectWidgetCfgFull.replace(',font_mode', '');
          configResponse = await fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgFull}&order=updated_at.desc&limit=1`,
            { headers: configHeaders }
          );
          errT = await configResponse.text().catch(function () { return ''; });
        }
        if (
          configResponse.status === 400 &&
          errT &&
          errT.indexOf('tryon_layout_background_image') !== -1 &&
          selectWidgetCfgFull.indexOf('tryon_layout_background_image') !== -1
        ) {
          console.warn('⚠️ Coluna tryon_layout_background_image ausente no Supabase. Repetindo busca sem ela.');
          selectWidgetCfgFull = selectWidgetCfgFull.replace(',tryon_layout_background_image', '');
          configResponse = await fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgFull}&order=updated_at.desc&limit=1`,
            { headers: configHeaders }
          );
          errT = await configResponse.text().catch(function () { return ''; });
        }
        if (
          configResponse.status === 400 &&
          errT &&
          errT.indexOf('tryon_layout') !== -1 &&
          selectWidgetCfgFull.indexOf('tryon_layout') !== -1
        ) {
          console.warn('⚠️ Coluna tryon_layout ausente no Supabase. Repetindo busca sem ela.');
          selectWidgetCfgFull = selectWidgetCfgFull.replace(',tryon_layout', '');
          configResponse = await fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgFull}&order=updated_at.desc&limit=1`,
            { headers: configHeaders }
          );
          errT = await configResponse.text().catch(function () { return ''; });
        }
        if (
          configResponse.status === 400 &&
          errT &&
          (errT.indexOf('embed_position') !== -1 || errT.indexOf('cta_type') !== -1)
        ) {
          console.warn('⚠️ Colunas embed_position/cta_type ausentes. Repetindo busca sem elas.');
          configResponse = await fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgLegacy}&order=updated_at.desc&limit=1`,
            { headers: configHeaders }
          );
          if (!configResponse.ok) {
            errT = await configResponse.text().catch(function () { return ''; });
          }
        }
        if (!configResponse.ok && configResponse.status === 400 && errT && errT.indexOf('excluded_collections') !== -1) {
          console.warn('⚠️ Coluna excluded_collections não encontrada no banco. Repetindo busca sem essa coluna.');
          configResponse = await fetch(
            `${supabaseUrl}/rest/v1/widget_configurations?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=${selectWidgetCfgNoExcluded}&order=updated_at.desc&limit=1`,
            { headers: configHeaders }
          );
          if (!configResponse.ok) {
            errT = await configResponse.text().catch(function () { return ''; });
          }
        }
        if (!configResponse.ok) {
          console.warn('⚠️ Não foi possível buscar configuração do Supabase. Status:', configResponse.status, errT);
        }
      }

      // Resolver publicId e flags de plano via RPC (sem expor widget_keys.key / shopify_shops)
      const rpcHeaders = {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json'
      };

      let config = null;
      let validPublicId = publicId || 'wgt_pub_default';
      if (publicId && publicId.startsWith('wgt_pub_') && publicId !== 'wgt_pub_default') {
        validPublicId = publicId;
      }
      let shopBillingPlan = null;
      let stylistModeEnabled = false;

      let isWidgetActive = true;
      let widgetKeyFound = false;

      if (widgetKeyResponse.ok) {
        try {
          const widgetKeyText = await widgetKeyResponse.text();
          if (widgetKeyText && widgetKeyText.trim().length > 0) {
            const widgetKeyData = JSON.parse(widgetKeyText);
            if (widgetKeyData && widgetKeyData.length > 0) {
              widgetKeyFound = true;

              if (widgetKeyData[0].public_id) {
                validPublicId = widgetKeyData[0].public_id;
              }

              if (widgetKeyData[0].status === 'inactive') {
                isWidgetActive = false;
                console.warn('⚠️ Widget encontrado mas status=inactive');
              } else {
                isWidgetActive = true;
                console.log('✅ Widget ativo. PublicId:', validPublicId);
              }
            } else {
              console.log('ℹ️ Nenhum widget ativo para esta loja.');
            }
          }
        } catch (e) {
          console.warn('⚠️ Erro ao obter publicId via RPC:', e);
          isWidgetActive = true;
        }
      } else {
        console.log('ℹ️ RPC get_widget_public_id_by_shop falhou. Status:', widgetKeyResponse.status);
      }

      var flagsPromise = null;
      if (validPublicId && validPublicId !== 'wgt_pub_default') {
        flagsPromise = fetch(
          `${supabaseUrl}/rest/v1/rpc/get_shop_widget_flags`,
          {
            method: 'POST',
            headers: rpcHeaders,
            body: JSON.stringify({
              p_shop_domain: shopDomain,
              p_public_id: validPublicId
            })
          }
        ).then(function (flagsResponse) {
          if (!flagsResponse.ok) return null;
          return flagsResponse.json();
        }).then(function (flagsData) {
          if (!flagsData || !flagsData.length) return null;
          return {
            stylist: Boolean(flagsData[0].stylist_enabled),
            plan: flagsData[0].stylist_enabled ? 'growth' : null
          };
        }).catch(function () { return null; });
      }
      
      if (configResponse.ok) {
        const responseText = await configResponse.text();
        if (responseText && responseText.trim().length > 0) {
          try {
            const configData = JSON.parse(responseText);
            if (configData && configData.length > 0) {
              config = configData[0];
            } else if (configData && !Array.isArray(configData)) {
              config = configData;
            }
          } catch (e) {
            console.error('❌ Erro ao fazer parse da configuração:', e);
          }
        }
      } else {
        console.warn('⚠️ Não foi possível buscar configuração do Supabase. Status:', configResponse.status);
      }

      console.log('✅ Configuração do Omafit carregada do banco:', config);
      console.log('📋 Detalhes da configuração:', {
        link_text: config?.link_text,
        store_logo: config?.store_logo ? '✅ Presente (' + (config.store_logo.length) + ' chars, tipo: ' + (config.store_logo.substring(0, 20)) + '...)' : '❌ Ausente',
        primary_color: config?.primary_color || '#810707',
        shop_domain: shopDomain
      });
      
      // Log detalhado do logo se existir
      if (config?.store_logo) {
        const logoPreview = config.store_logo.substring(0, 100);
        console.log('🖼️ Logo carregado do banco:', {
          tamanho: config.store_logo.length + ' caracteres',
          preview: logoPreview,
          tipo: config.store_logo.startsWith('data:image') ? 'Base64' : (config.store_logo.startsWith('http') ? 'URL' : 'Desconhecido'),
          valido: (config.store_logo.startsWith('data:image/') || config.store_logo.startsWith('http')) ? '✅' : '⚠️ Formato pode estar incorreto'
        });
      }
      
      const normalizeExcludedCollections = (value) => {
        if (Array.isArray(value)) {
          return value.map(function (item) { return String(item || '').trim(); }).filter(Boolean);
        }
        if (typeof value === 'string' && value.trim()) {
          try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
              return parsed.map(function (item) { return String(item || '').trim(); }).filter(Boolean);
            }
          } catch (_err) {
            return value.split(',').map(function (item) { return item.trim(); }).filter(Boolean);
          }
        }
        return [];
      };

      const excludedCollections = normalizeExcludedCollections(config && config.excluded_collections);
      const currentCollectionHandle = rootElement && rootElement.dataset ? (rootElement.dataset.collectionHandle || '') : '';
      const productCollectionHandles = rootElement && rootElement.dataset && rootElement.dataset.collectionHandles
        ? rootElement.dataset.collectionHandles.split(',').map(function (item) { return item.trim(); }).filter(Boolean)
        : [];
      const hasExcludedProductCollection = productCollectionHandles.some(function (handle) {
        return excludedCollections.indexOf(handle) !== -1;
      });
      const isCollectionExcluded =
        (!!currentCollectionHandle && excludedCollections.indexOf(currentCollectionHandle) !== -1) ||
        hasExcludedProductCollection;

      // Verificar se widget está habilitado na configuração
      // Se não houver configuração, considerar habilitado por padrão
      const widgetEnabled = config ? (config.widget_enabled !== false) : true;
      
      // Widget só está desabilitado se:
      // 1. widget_enabled explicitamente false NA CONFIGURAÇÃO, OU
      // 2. widget_keys foi encontrado E is_active é explicitamente false
      // Se widget_keys não foi encontrado, permitir funcionar (primeira instalação)
      const finalWidgetEnabled = widgetEnabled && (widgetKeyFound ? isWidgetActive : true) && !isCollectionExcluded;
      
      console.log('📊 Status do widget:', {
        configExists: !!config,
        widgetKeysFound: widgetKeyFound,
        widgetEnabledInConfig: widgetEnabled,
        isActiveInWidgetKeys: widgetKeyFound ? isWidgetActive : 'N/A (não encontrado)',
        currentCollectionHandle: currentCollectionHandle || '(vazio)',
        productCollectionHandles: productCollectionHandles,
        excludedCollections: excludedCollections,
        isCollectionExcluded: isCollectionExcluded,
        finalStatus: finalWidgetEnabled ? '✅ HABILITADO' : '❌ DESABILITADO',
        motivo: !finalWidgetEnabled ? 
          (!widgetEnabled ? 'widget_enabled=false na configuração' : 
           (widgetKeyFound && !isWidgetActive ? 'is_active=false em widget_keys' :
            (isCollectionExcluded ? 'coleção atual está na lista de exclusão' : 'desconhecido'))) : 
          'Widget habilitado'
      });
      
      // Mapear campos do banco de dados para o formato esperado pelo widget
      var rawEmbed = config && (config.embed_position != null ? config.embed_position : config.embedPosition);
      var rawCta = config && (config.cta_type != null ? config.cta_type : config.ctaType);
      var normEmbed =
        String(rawEmbed || '')
          .trim()
          .toLowerCase() === 'above_buy_buttons'
          ? 'above_buy_buttons'
          : 'below_buy_buttons';
      var normCta = String(rawCta || '').trim().toLowerCase() === 'button' ? 'button' : 'link';
      var normTryonLayout =
        (function () {
          var rawLayout = config && String(config.tryon_layout != null ? config.tryon_layout : '').trim().toLowerCase();
          if (rawLayout === 'hero') return 'hero';
          if (rawLayout === 'sidebar') return 'sidebar';
          return 'default';
        })();
      var normFontMode =
        config && String(config.font_mode != null ? config.font_mode : '').trim().toLowerCase() === 'omafit'
          ? 'omafit'
          : 'store';

      const mappedConfig = {
        publicId: validPublicId,
        linkText: config?.link_text || 'Experimentar virtualmente',
        storeName:
          shopNameFromRoot ||
          config?.store_name ||
          config?.storeName ||
          config?.shop_name ||
          config?.name ||
          '',
        storeLogo: '',
        fontFamily: 'inherit', // Usar fonte da loja automaticamente
        colors: {
          primary: config?.primary_color || '#810707',
          background: '#ffffff',
          text: config?.primary_color || '#810707',
          overlay: (config?.primary_color || '#810707') + 'CC'
        },
        adminLocale: config?.admin_locale || '',
        shopDomain: shopDomain,
        widgetEnabled: finalWidgetEnabled,
        isActive: isWidgetActive,
        excludedCollections: excludedCollections,
        embedPosition: normEmbed,
        ctaType: normCta,
        ctaButtonBorderRadius:
          Number.isFinite(Number(config?.cta_button_border_radius))
            ? Number(config?.cta_button_border_radius)
            : null,
        fontMode: normFontMode,
        font_mode: normFontMode,
        tryonLayout: normTryonLayout,
        tryonLayoutBackgroundImage: config?.tryon_layout_background_image || '',
        tryon_layout_background_image: config?.tryon_layout_background_image || '',
        billingPlan: shopBillingPlan,
        stylistModeEnabled: stylistModeEnabled,
        configResolved: true,
      };
      mappedConfig.storeName = ensureStoreName(mappedConfig);
      if (flagsPromise) {
        flagsPromise.then(function (flags) {
          if (!flags) return;
          mappedConfig.stylistModeEnabled = flags.stylist;
          mappedConfig.billingPlan = flags.plan;
          if (OMAFIT_CONFIG && OMAFIT_CONFIG.publicId === mappedConfig.publicId) {
            OMAFIT_CONFIG.stylistModeEnabled = flags.stylist;
            OMAFIT_CONFIG.billingPlan = flags.plan;
          }
        });
      }
      if (logoResponsePromise) {
        try {
          var logoResponse = await logoResponsePromise;
          var logoRows = logoResponse && logoResponse.ok ? await logoResponse.json() : null;
          var logoValue = logoRows && logoRows[0] && logoRows[0].store_logo;
          if (logoValue) mappedConfig.storeLogo = logoValue;
        } catch (_logoErr) {}
      }
      try {
        sessionStorage.setItem('omafit-store-config:v1:' + shopDomain, JSON.stringify(mappedConfig));
      } catch (_cacheWrite) {}
      
      console.log('✅ Configuração mapeada:', {
        linkText: mappedConfig.linkText,
        storeLogo: mappedConfig.storeLogo ? '✅ Presente' : '❌ Ausente',
        primaryColor: mappedConfig.colors.primary,
        shopDomain: mappedConfig.shopDomain
      });
      
      return mappedConfig;
    } catch (error) {
      console.error('❌ Erro ao buscar configuração:', error);
      var fallbackName = '';
      try {
        var nameRoot = document.getElementById('omafit-widget-root');
        fallbackName = (nameRoot && nameRoot.getAttribute('data-shop-name')) || '';
      } catch (_nameErr) {}
      return {
        configResolved: false,
        publicId: 'wgt_pub_default',
        linkText: 'Experimentar virtualmente',
        storeName: fallbackName,
        storeLogo: '',
        fontFamily: 'inherit', // Usar fonte da loja automaticamente
        colors: {
          primary: '#810707',
          background: '#ffffff',
          text: '#810707',
          overlay: '#810707CC'
        },
        shopDomain: '',
        widgetEnabled: true,
        isActive: true,
        embedPosition: 'below_buy_buttons',
        ctaType: 'link',
        ctaButtonBorderRadius: null,
        fontMode: 'store',
        font_mode: 'store',
        tryonLayout: 'default',
        tryonLayoutBackgroundImage: '',
        tryon_layout_background_image: ''
      };
    }
  }

  // Buscar tabela de medidas do Supabase: produto → coleção → padrão da loja
  // product_handle preenchido = tabela por produto (collection_handle fica '').
  // Sem filtrar product_handle=eq.'' nas queries de coleção/padrão, linhas por produto
  // (collection_handle='') “contaminam” o resultado e o widget pega data[0] errado.
  async function fetchSizeCharts(shopDomain, collectionHandle, gender, productHandle) {
    try {
      if (!shopDomain) return null;

      const supabaseUrl = 'https://lhkgnirolvbmomeduoaj.supabase.co';
      const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxoa2duaXJvbHZibW9tZWR1b2FqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDc3NjE2NDYsImV4cCI6MjA2MzMzNzY0Nn0.aSBMJMT8TiAqvdO_Z9D_oINLaQrFMZIK5IEQJG6KaOI';

      const coll = typeof collectionHandle === 'string' ? collectionHandle : '';
      const product = typeof productHandle === 'string' ? productHandle.trim() : '';
      let genderToFetch = gender;
      if (gender !== 'male' && gender !== 'female') genderToFetch = 'unisex';

      const headers = {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json'
      };

      const normalizeMeasurementRefs = function (refs, collectionType) {
        if (collectionType === 'footwear') {
          return Array.isArray(refs) && refs.length === 1 ? refs : ['tamanho_pe'];
        }
        return Array.isArray(refs) && refs.length === 3 ? refs : ['peito', 'cintura', 'quadril'];
      };

      const mapChartRow = function (row) {
        if (!row || !row.sizes) return null;
        return {
          sizes: row.sizes,
          collectionType: row.collection_type || '',
          collectionElasticity: row.collection_elasticity || '',
          measurementRefs: normalizeMeasurementRefs(row.measurement_refs, row.collection_type || '')
        };
      };

      const queryChart = async function (params) {
        const qs = Object.keys(params)
          .map(function (key) {
            return key + '=' + params[key];
          })
          .join('&');
        const response = await fetch(
          `${supabaseUrl}/rest/v1/size_charts?${qs}&select=sizes,measurement_refs,collection_type,collection_elasticity&limit=1`,
          { headers: headers }
        );
        if (!response.ok) return null;
        const data = await response.json();
        if (data && data.length > 0) return mapChartRow(data[0]);
        return null;
      };

      const tryGender = async function (genderValue) {
        // 1) Tabela por produto (prioridade)
        if (product) {
          const byProduct = await queryChart({
            shop_domain: 'eq.' + encodeURIComponent(shopDomain),
            product_handle: 'eq.' + encodeURIComponent(product),
            gender: 'eq.' + genderValue
          });
          if (byProduct) return byProduct;
        }
        // 2) Tabela por coleção (exclui linhas product-scoped)
        if (coll) {
          const byCollection = await queryChart({
            shop_domain: 'eq.' + encodeURIComponent(shopDomain),
            collection_handle: 'eq.' + encodeURIComponent(coll),
            product_handle: 'eq.',
            gender: 'eq.' + genderValue
          });
          if (byCollection) return byCollection;
        }
        // 3) Tabela padrão da loja
        return queryChart({
          shop_domain: 'eq.' + encodeURIComponent(shopDomain),
          collection_handle: 'eq.',
          product_handle: 'eq.',
          gender: 'eq.' + genderValue
        });
      };

      const primary = await tryGender(genderToFetch);
      if (primary) return primary;

      if (genderToFetch !== 'unisex') {
        return tryGender('unisex');
      }

      return null;
    } catch (error) {
      console.error('❌ Erro ao buscar tabelas de medidas:', error);
      return null;
    }
  }

  async function fetchCollectionType(shopDomain, collectionHandle, productHandle) {
    try {
      if (!shopDomain) return '';
      const supabaseUrl = 'https://lhkgnirolvbmomeduoaj.supabase.co';
      const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxoa2duaXJvbHZibW9tZWR1b2FqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDc3NjE2NDYsImV4cCI6MjA2MzMzNzY0Nn0.aSBMJMT8TiAqvdO_Z9D_oINLaQrFMZIK5IEQJG6KaOI';
      const coll = typeof collectionHandle === 'string' ? collectionHandle : '';
      const product = typeof productHandle === 'string' ? productHandle.trim() : '';

      const headers = {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json'
      };

      const parseCollectionType = function (rows) {
        if (!Array.isArray(rows) || rows.length === 0) return '';
        const validTypes = ['upper', 'lower', 'full', 'footwear'];
        for (const row of rows) {
          if (row && validTypes.indexOf(row.collection_type) !== -1) {
            return row.collection_type;
          }
        }
        return '';
      };

      const queryType = async function (params) {
        const qs = Object.keys(params)
          .map(function (key) {
            return key + '=' + params[key];
          })
          .join('&');
        const response = await fetch(
          `${supabaseUrl}/rest/v1/size_charts?${qs}&select=collection_type&limit=5`,
          { headers: headers }
        );
        if (!response.ok) {
          const errorText = await response.text().catch(function () { return ''; });
          const missingColumn = errorText.indexOf('collection_type') !== -1 && (errorText.indexOf('column') !== -1 || errorText.indexOf('42703') !== -1);
          if (missingColumn) return '';
          return '';
        }
        return parseCollectionType(await response.json());
      };

      var lookups = [];
      if (product) {
        lookups.push(queryType({
          shop_domain: 'eq.' + encodeURIComponent(shopDomain),
          product_handle: 'eq.' + encodeURIComponent(product)
        }));
      }
      if (coll) {
        lookups.push(queryType({
          shop_domain: 'eq.' + encodeURIComponent(shopDomain),
          collection_handle: 'eq.' + encodeURIComponent(coll),
          product_handle: 'eq.'
        }));
      }
      lookups.push(queryType({
        shop_domain: 'eq.' + encodeURIComponent(shopDomain),
        collection_handle: 'eq.',
        product_handle: 'eq.'
      }));
      var found = await Promise.all(lookups);
      for (var i = 0; i < found.length; i++) {
        if (found[i]) return found[i];
      }
      return '';
    } catch (_error) {
      return '';
    }
  }

  // Buscar nome/título da coleção atual a partir do handle
  async function fetchCollectionTitle(collectionHandle) {
    try {
      const coll = typeof collectionHandle === 'string' ? collectionHandle : '';
      if (!coll) return '';

      const response = await fetch(`/collections/${encodeURIComponent(coll)}.json`);
      if (!response.ok) return '';

      const data = await response.json();
      return (data && data.collection && data.collection.title) ? String(data.collection.title) : '';
    } catch (_err) {
      return '';
    }
  }

  async function fetchCollectionElasticity(shopDomain, collectionHandle, productHandle) {
    try {
      if (!shopDomain) return '';
      const supabaseUrl = 'https://lhkgnirolvbmomeduoaj.supabase.co';
      const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxoa2duaXJvbHZibW9tZWR1b2FqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDc3NjE2NDYsImV4cCI6MjA2MzMzNzY0Nn0.aSBMJMT8TiAqvdO_Z9D_oINLaQrFMZIK5IEQJG6KaOI';
      const coll = typeof collectionHandle === 'string' ? collectionHandle : '';
      const product = typeof productHandle === 'string' ? productHandle.trim() : '';

      const headers = {
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json'
      };

      const parseCollectionElasticity = function (rows) {
        if (!Array.isArray(rows) || rows.length === 0) return '';
        const validElasticities = ['structured', 'light_flex', 'flexible', 'high_elasticity'];
        for (const row of rows) {
          if (row && validElasticities.indexOf(row.collection_elasticity) !== -1) {
            return row.collection_elasticity;
          }
        }
        return '';
      };

      const queryElasticity = async function (params) {
        const qs = Object.keys(params)
          .map(function (key) {
            return key + '=' + params[key];
          })
          .join('&');
        const response = await fetch(
          `${supabaseUrl}/rest/v1/size_charts?${qs}&select=collection_elasticity&limit=5`,
          { headers: headers }
        );
        if (!response.ok) {
          const errorText = await response.text().catch(function () { return ''; });
          const missingColumn = errorText.indexOf('collection_elasticity') !== -1 && (errorText.indexOf('column') !== -1 || errorText.indexOf('42703') !== -1);
          if (missingColumn) return '';
          return '';
        }
        return parseCollectionElasticity(await response.json());
      };

      if (product) {
        const byProduct = await queryElasticity({
          shop_domain: 'eq.' + encodeURIComponent(shopDomain),
          product_handle: 'eq.' + encodeURIComponent(product)
        });
        if (byProduct) return byProduct;
      }

      if (coll) {
        const byCollection = await queryElasticity({
          shop_domain: 'eq.' + encodeURIComponent(shopDomain),
          collection_handle: 'eq.' + encodeURIComponent(coll),
          product_handle: 'eq.'
        });
        if (byCollection) return byCollection;
      }

      return queryElasticity({
        shop_domain: 'eq.' + encodeURIComponent(shopDomain),
        collection_handle: 'eq.',
        product_handle: 'eq.'
      });
    } catch (_error) {
      return '';
    }
  }

  // Estimar valor de uma referência de medida a partir de altura, peso, bodyType e fit
  function estimateMeasurement(ref, height, weight, bodyType, fit) {
    const h = parseFloat(height) || 170;
    const w = parseFloat(weight) || 70;
    const b = parseFloat(bodyType) || 1;
    const f = parseFloat(fit) || 1;
    switch (ref) {
      case 'peito': return h * 0.45 * b * f;
      case 'cintura': return h * 0.35 * b * f;
      case 'quadril': return h * 0.50 * b * f;
      case 'comprimento': return h * 0.42 * b * f;
      case 'tornozelo': return Math.min(30, Math.max(18, 20 + (w / 70) * 4));
      default: return 0;
    }
  }

  // Calcular tamanho recomendado: produto → coleção → padrão; usa as referências configuradas
  async function calculateRecommendedSize(userMeasurements, shopDomain, collectionHandle, productHandle) {
    try {
      const { gender, height, weight, bodyType, fit } = userMeasurements;
      const coll = typeof collectionHandle === 'string' ? collectionHandle : '';
      const product = typeof productHandle === 'string' ? productHandle : '';

      const chart = await fetchSizeCharts(shopDomain, coll, gender, product);
      if (!chart || !chart.sizes || chart.sizes.length === 0) {
        console.warn('⚠️ Nenhuma tabela de medidas encontrada para esta coleção/gênero');
        return null;
      }

      const refs = chart.measurementRefs || ['peito', 'cintura', 'quadril'];
      const userValues = refs.map(function (ref) {
        return estimateMeasurement(ref, height, weight, bodyType, fit);
      });

      let bestMatch = null;
      let smallestDifference = Infinity;

      chart.sizes.forEach(function (size) {
        const tableValues = refs.map(function (ref) {
          return parseFloat(size[ref]) || 0;
        });
        const allValid = tableValues.every(function (v) { return v > 0; });
        if (!allValid) return;

        let diff = 0;
        for (let i = 0; i < refs.length; i++) {
          diff += Math.pow(tableValues[i] - userValues[i], 2);
        }
        diff = Math.sqrt(diff);
        if (diff < smallestDifference) {
          smallestDifference = diff;
          bestMatch = size.size;
        }
      });

      console.log('✅ Tamanho recomendado:', bestMatch, 'Diferença:', smallestDifference);
      return bestMatch;
    } catch (error) {
      console.error('❌ Erro ao calcular tamanho recomendado:', error);
      return null;
    }
  }

  function omafitEmailCaptureCopy(productName) {
    var lang = String(detectStoreLanguage() || 'pt').slice(0, 2);
    var name = String(productName || '').trim();
    var packs = {
      es: {
        title: name ? '¿Te gustó ' + name + '?' : '¿Te gustó esta prenda?',
        hint: 'Deja tu correo y la tienda puede avisarte sobre esta pieza. No guardamos la foto del probador.',
        consent: 'Al guardar, aceptas recibir correos de la tienda sobre esta pieza.',
        placeholder: 'tu@email.com',
        button: 'Guardar correo',
        dismiss: 'Ahora no',
        success: 'Correo guardado.',
        invalid: 'Escribe un correo válido.',
        error: 'No se pudo guardar ahora.',
        consentRequired: 'Marca que aceptas recibir correos de la tienda para guardar.'
      },
      en: {
        title: name ? 'Like ' + name + '?' : 'Like this piece?',
        hint: 'Leave your email so the store can follow up on this item. We do not save the try-on photo.',
        consent: 'By saving, you agree to hear from the store about this item.',
        placeholder: 'you@email.com',
        button: 'Save email',
        dismiss: 'Not now',
        success: 'Email saved.',
        invalid: 'Enter a valid email.',
        error: 'Could not save right now.',
        consentRequired: 'Check that you agree to hear from the store before saving.'
      }
    };
    var pt = {
      title: name ? 'Gostou de ' + name + '?' : 'Gostou desta peça?',
      hint: 'Deixe seu e-mail e a loja pode te avisar sobre esta peça. A foto do provador não é guardada.',
      consent: 'Ao salvar, você aceita receber e-mails da loja sobre esta peça.',
      placeholder: 'voce@email.com',
      button: 'Salvar e-mail',
      dismiss: 'Agora não',
      success: 'E-mail salvo.',
      invalid: 'Digite um e-mail válido.',
      error: 'Não foi possível salvar agora.',
      consentRequired: 'Marque que você aceita receber e-mails da loja para salvar.'
    };
    return packs[lang] || pt;
  }

  function omafitRememberEmailCapture(storage, key) {
    try { storage.setItem(key, '1'); } catch (_err) {}
  }

  async function omafitOfferEmailCapture() {
    if (!OMAFIT_CONFIG || !OMAFIT_CONFIG.shopDomain) return;
    if (document.getElementById('omafit-email-capture')) return;

    var info = typeof getProductInfo === 'function' ? getProductInfo() : {};
    var handle = info && info.productHandle ? String(info.productHandle).trim() : '';
    var shop = String(OMAFIT_CONFIG.shopDomain || '').trim().toLowerCase();
    var productKey = handle || 'product';
    var savedKey = 'omafit_email_saved_v1:' + shop + ':' + productKey;
    var dismissKey = 'omafit_email_dismiss_v1:' + shop + ':' + productKey;
    try {
      if (localStorage.getItem(savedKey) === '1') return;
      if (sessionStorage.getItem(dismissKey) === '1') return;
    } catch (_err) {}

    var enabled = false;
    try {
      var statusRes = await fetch(
        '/apps/omafit/api/widget/email-capture?shop_domain=' + encodeURIComponent(shop),
        { method: 'GET', credentials: 'omit', mode: 'cors' }
      );
      var statusJson = await statusRes.json();
      enabled = !!(statusJson && statusJson.enabled);
    } catch (_err) {
      return;
    }
    if (!enabled || document.getElementById('omafit-email-capture')) return;
    if (document.querySelector('.omafit-modal-overlay')) return;

    var copy = omafitEmailCaptureCopy(info && info.productName ? String(info.productName).slice(0, 80) : '');
    var primary = (OMAFIT_CONFIG.colors && OMAFIT_CONFIG.colors.primary) || '#810707';
    var card = document.createElement('aside');
    card.id = 'omafit-email-capture';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', copy.title);
    card.style.cssText =
      'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:min(420px,calc(100% - 24px));' +
      'background:#fff;color:#1a1a1a;border-radius:16px;box-shadow:0 16px 40px rgba(0,0,0,.22);' +
      'z-index:1000003;padding:16px;box-sizing:border-box;font-family:inherit;';

    var title = document.createElement('div');
    title.textContent = copy.title;
    title.style.cssText = 'font-size:16px;font-weight:650;line-height:1.3;margin:0 28px 6px 0;';

    var hint = document.createElement('p');
    hint.textContent = copy.hint;
    hint.style.cssText = 'margin:0 0 10px;font-size:13px;line-height:1.4;color:#3d3d3d;';

    var form = document.createElement('form');
    form.style.cssText = 'display:flex;gap:8px;align-items:center;';

    var trap = document.createElement('input');
    trap.type = 'text';
    trap.tabIndex = -1;
    trap.autocomplete = 'off';
    trap.setAttribute('aria-hidden', 'true');
    trap.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0;';

    var input = document.createElement('input');
    input.type = 'email';
    input.required = true;
    input.placeholder = copy.placeholder;
    input.autocomplete = 'email';
    input.style.cssText =
      'flex:1;min-width:0;height:42px;border:1px solid #d0d0d0;border-radius:10px;padding:0 12px;font:inherit;font-size:14px;';

    var submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = copy.button;
    submit.style.cssText =
      'height:42px;border:0;border-radius:10px;padding:0 14px;background:' + primary +
      ';color:#fff;font:inherit;font-size:14px;font-weight:650;cursor:pointer;white-space:nowrap;';

    var consent = document.createElement('label');
    consent.style.cssText = 'display:flex;gap:8px;align-items:flex-start;margin:8px 0 0;font-size:11px;line-height:1.35;color:#666;cursor:pointer;';
    var consentBox = document.createElement('input');
    consentBox.type = 'checkbox';
    consentBox.required = true;
    consentBox.name = 'consent';
    consentBox.style.cssText = 'margin-top:2px;';
    var consentText = document.createElement('span');
    consentText.textContent = copy.consent;
    consent.appendChild(consentBox);
    consent.appendChild(consentText);

    var feedback = document.createElement('p');
    feedback.style.cssText = 'margin:8px 0 0;font-size:13px;line-height:1.3;min-height:0;';

    var dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', copy.dismiss);
    dismiss.style.cssText =
      'position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;background:transparent;' +
      'font-size:24px;line-height:1;cursor:pointer;color:#444;';

    function closeCard(rememberDismiss) {
      if (rememberDismiss) omafitRememberEmailCapture(sessionStorage, dismissKey);
      if (card.parentNode) card.parentNode.removeChild(card);
    }

    dismiss.addEventListener('click', function () { closeCard(true); });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var email = String(input.value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        feedback.textContent = copy.invalid;
        feedback.style.color = '#8a1f11';
        return;
      }
      if (!consentBox.checked) {
        feedback.textContent = copy.consentRequired;
        feedback.style.color = '#8a1f11';
        return;
      }
      if (String(trap.value || '').trim()) {
        omafitRememberEmailCapture(localStorage, savedKey);
        closeCard(false);
        return;
      }
      submit.disabled = true;
      feedback.textContent = '';
      try {
        var response = await fetch('/apps/omafit/api/widget/email-capture', {
          method: 'POST',
          credentials: 'omit',
          mode: 'cors',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({
            shop_domain: shop,
            email: email,
            product_handle: handle,
            product_title: info && info.productName ? String(info.productName).slice(0, 200) : '',
            product_url: String(window.location.href || '').split('#')[0],
            company: trap.value || '',
            consent: consentBox.checked === true
          })
        });
        var payload = await response.json().catch(function () { return {}; });
        if (!response.ok || !payload.ok) {
          feedback.textContent = payload && payload.error === 'invalid_email' ? copy.invalid : copy.error;
          feedback.style.color = '#8a1f11';
          submit.disabled = false;
          return;
        }
        omafitRememberEmailCapture(localStorage, savedKey);
        feedback.textContent = copy.success;
        feedback.style.color = '#1f6b3a';
        setTimeout(function () { closeCard(false); }, 1400);
      } catch (_err) {
        feedback.textContent = copy.error;
        feedback.style.color = '#8a1f11';
        submit.disabled = false;
      }
    });

    form.appendChild(trap);
    form.appendChild(input);
    form.appendChild(submit);
    card.appendChild(dismiss);
    card.appendChild(title);
    card.appendChild(hint);
    card.appendChild(form);
    card.appendChild(consent);
    card.appendChild(feedback);
    document.body.appendChild(card);
    input.focus();
  }

  var OMAFIT_CONFIG_P = null;
  var OMAFIT_CONFIG_FROM_LIQUID = false;

  function loadOmafitConfigOnce() {
    if (!OMAFIT_CONFIG_P) OMAFIT_CONFIG_P = fetchOmafitConfig();
    return OMAFIT_CONFIG_P;
  }

  function ensureDefaultOmafitConfig() {
    if (OMAFIT_CONFIG) return;
    var root = document.getElementById('omafit-widget-root');
    OMAFIT_CONFIG = {
      publicId: 'wgt_pub_default',
      linkText: 'Experimentar virtualmente',
      storeName: (root && root.getAttribute('data-shop-name')) || '',
      storeLogo: '',
      fontFamily: 'inherit',
      colors: {
        primary: '#810707',
        background: '#ffffff',
        text: '#810707',
        overlay: '#810707CC'
      },
      shopDomain: (root && root.getAttribute('data-shop-domain')) || '',
      widgetEnabled: true,
      isActive: true,
      embedPosition: 'below_buy_buttons',
      ctaType: 'link'
    };
  }

  function bindVisibleOmafitCtas() {
    document.querySelectorAll('.omafit-try-on-link, .omafit-try-on-cta').forEach(function (el) {
      bindOmafitCta(el);
    });
  }

  function ensureOmafitModalStyles() {
    if (document.getElementById('omafit-modal-responsive-style')) return;
    const style = document.createElement('style');
    style.id = 'omafit-modal-responsive-style';
    const focusColor = (OMAFIT_CONFIG?.colors?.primary || OMAFIT_CONFIG?.colors?.text || '#810707');
    style.textContent =
      '@keyframes omafit-spin { to { transform: rotate(360deg); } }' +
      '.omafit-modal-overlay {' +
      '  position: fixed;' +
      '  inset: 0;' +
      '  width: 100%;' +
      '  height: 100%;' +
      '  padding: 20px;' +
      '  z-index: 999999;' +
      '  display: flex;' +
      '  align-items: center;' +
      '  justify-content: center;' +
      '  box-sizing: border-box;' +
      '  background: rgba(15, 23, 42, 0.52);' +
      '  backdrop-filter: blur(10px);' +
      '  -webkit-backdrop-filter: blur(10px);' +
      '  opacity: 0;' +
      '  will-change: opacity;' +
      '  transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);' +
      '}' +
      '.omafit-modal-overlay.is-open {' +
      '  opacity: 1;' +
      '}' +
      '.omafit-modal-overlay.is-closing {' +
      '  opacity: 0;' +
      '  transition-duration: 240ms;' +
      '}' +
      '.omafit-modal-overlay > .omafit-iframe-container {' +
      '  position: relative;' +
      '  width: 95vw;' +
      '  max-width: 1000px;' +
      '  height: 85vh;' +
      '  max-height: 800px;' +
      '  opacity: 0;' +
      '  transform: translate3d(0, 14px, 0) scale(0.975);' +
      '  will-change: opacity, transform;' +
      '  transition: opacity 300ms cubic-bezier(0.22, 1, 0.36, 1), transform 300ms cubic-bezier(0.22, 1, 0.36, 1);' +
      '}' +
      '.omafit-modal-overlay.is-open > .omafit-iframe-container {' +
      '  opacity: 1;' +
      '  transform: translate3d(0, 0, 0) scale(1);' +
      '}' +
      '.omafit-modal-overlay.is-closing > .omafit-iframe-container {' +
      '  opacity: 0;' +
      '  transform: translate3d(0, 14px, 0) scale(0.975);' +
      '  transition-duration: 240ms;' +
      '}' +
      '.omafit-modal-surface {' +
      '  position: relative;' +
      '  width: 100%;' +
      '  height: 100%;' +
      '  border-radius: 24px;' +
      '  overflow: hidden;' +
      '  box-shadow: 0 25px 50px rgba(0, 0, 0, 0.42);' +
      '}' +
      '.omafit-modal-loader {' +
      '  position: absolute;' +
      '  inset: 0;' +
      '  display: flex;' +
      '  flex-direction: column;' +
      '  align-items: center;' +
      '  justify-content: center;' +
      '  gap: 12px;' +
      '  z-index: 2;' +
      '  opacity: 1;' +
      '  will-change: opacity;' +
      '  transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1);' +
      '}' +
      '.omafit-modal-overlay.is-ready .omafit-modal-loader {' +
      '  opacity: 0;' +
      '  pointer-events: none;' +
      '}' +
      '.omafit-modal-spinner {' +
      '  width: 28px;' +
      '  height: 28px;' +
      '  border: 2.5px solid rgba(15, 23, 42, 0.12);' +
      '  border-top-color: rgba(15, 23, 42, 0.55);' +
      '  border-radius: 50%;' +
      '  animation: omafit-spin 0.75s linear infinite;' +
      '}' +
      '.omafit-modal-loader-label {' +
      '  font-size: 13px;' +
      '  font-weight: 500;' +
      '  letter-spacing: -0.01em;' +
      '  color: rgba(15, 23, 42, 0.58);' +
      '}' +
      '.omafit-modal-overlay iframe.omafit-modal-iframe {' +
      '  display: block;' +
      '  width: 100%;' +
      '  height: 100%;' +
      '  border: none;' +
      '  opacity: 0;' +
      '  transform: translate3d(0, 6px, 0);' +
      '  will-change: opacity, transform;' +
      '  transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1);' +
      '}' +
      '.omafit-modal-overlay.is-ready iframe.omafit-modal-iframe {' +
      '  opacity: 1;' +
      '  transform: translate3d(0, 0, 0);' +
      '}' +
      '@media (max-width: 768px) {' +
      '  .omafit-modal-overlay {' +
      '    position: fixed !important;' +
      '    inset: 0 !important;' +
      '    width: 100% !important;' +
      '    height: 100vh !important;' +
      '    height: 100dvh !important;' +
      '    max-width: none !important;' +
      '    max-height: none !important;' +
      '    margin: 0 !important;' +
      '    padding: 0 !important;' +
      '    background: rgba(15, 23, 42, 0.32) !important;' +
      '    backdrop-filter: none !important;' +
      '    -webkit-backdrop-filter: none !important;' +
      '  }' +
      '  .omafit-modal-overlay > .omafit-iframe-container,' +
      '  .omafit-modal-overlay > div:not([style*="transform: translate"]) {' +
      '    position: fixed !important;' +
      '    inset: 0 !important;' +
      '    width: 100% !important;' +
      '    height: 100% !important;' +
      '    max-width: none !important;' +
      '    max-height: none !important;' +
      '    margin: 0 !important;' +
      '    padding: 0 !important;' +
      '    border-radius: 0 !important;' +
      '    transform: translate3d(0, 24px, 0);' +
      '  }' +
      '  .omafit-modal-overlay.is-open > .omafit-iframe-container {' +
      '    transform: translate3d(0, 0, 0);' +
      '  }' +
      '  .omafit-modal-overlay.is-closing > .omafit-iframe-container {' +
      '    transform: translate3d(0, 24px, 0);' +
      '  }' +
      '  .omafit-modal-surface {' +
      '    border-radius: 0 !important;' +
      '    box-shadow: none !important;' +
      '  }' +
      '  .omafit-modal-overlay iframe {' +
      '    display: block !important;' +
      '    width: 100% !important;' +
      '    height: 100% !important;' +
      '    max-width: none !important;' +
      '    max-height: none !important;' +
      '    margin: 0 !important;' +
      '    padding: 0 !important;' +
      '    border-radius: 0 !important;' +
      '    box-shadow: none !important;' +
      '  }' +
      '  .omafit-byline {' +
      '    display: none !important;' +
      '  }' +
      '  .omafit-modal-overlay > div > button {' +
      '    position: fixed !important;' +
      '    top: calc(12px + env(safe-area-inset-top, 0px)) !important;' +
      '    right: 12px !important;' +
      '    z-index: 1000002 !important;' +
      '    background: rgba(255, 255, 255, 0.92) !important;' +
      '    border-radius: 9999px !important;' +
      '    width: 36px !important;' +
      '    height: 36px !important;' +
      '    box-shadow: 0 2px 8px rgba(0,0,0,0.18) !important;' +
      '  }' +
      '}' +
      '@media (prefers-reduced-motion: reduce) {' +
      '  .omafit-modal-overlay,' +
      '  .omafit-modal-overlay > .omafit-iframe-container,' +
      '  .omafit-modal-loader,' +
      '  .omafit-modal-overlay iframe.omafit-modal-iframe {' +
      '    transition: none !important;' +
      '    transform: none !important;' +
      '  }' +
      '  .omafit-modal-spinner {' +
      '    animation: none !important;' +
      '  }' +
      '}' +
      '.omafit-try-on-link:focus,' +
      '.omafit-try-on-cta:focus {' +
      '  outline: 2px solid ' + focusColor + ';' +
      '  outline-offset: 2px;' +
      '}';
    document.head.appendChild(style);
  }

  // Função que abre o modal do Omafit
  window.openOmafitModal = async function () {
    ensureOmafitModalStyles();
    if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) {
      if (OMAFIT_DEBUG) {
        console.log('Omafit: modal de roupa bloqueado (AR óculos sem GLB no DOM).');
      }
      return;
    }
    if (window.__OMAFIT_MODAL_LOCK || document.querySelector('.omafit-modal-overlay')) return;
    window.__OMAFIT_MODAL_LOCK = true;
    if (typeof omafitTryOnPreconnect === 'function') {
      omafitTryOnPreconnect();
    }
    // Carregar fontes após o próximo tick: não compete com a primeira pintura do modal.
    setTimeout(function () {
      loadOmafitFontsWhenNeeded();
    }, 0);

    if (!OMAFIT_CONFIG_FROM_LIQUID) {
      var loadedConfig = await loadOmafitConfigOnce();
      if (loadedConfig) OMAFIT_CONFIG = loadedConfig;
    }
    ensureDefaultOmafitConfig();
    if (OMAFIT_CONFIG.widgetEnabled === false || OMAFIT_CONFIG.isActive === false) {
      window.__OMAFIT_MODAL_LOCK = false;
      return;
    }

    OMAFIT_CONFIG.storeName = ensureStoreName(OMAFIT_CONFIG);
    syncAdminBrandingToWidgetRoot(OMAFIT_CONFIG);

    console.log('📦 OMAFIT_CONFIG antes de abrir modal:', OMAFIT_CONFIG);

    const productImage = getProductImageFromPage();

    if (!productImage) {
      alert(
        'Não foi possível detectar a imagem do produto nesta página.\nVerifique se você está em uma página de produto.'
      );
      return;
    }

    const isMobile =
      (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches) ||
      window.innerWidth <= 768;
    const modalBg =
      OMAFIT_CONFIG.colors && OMAFIT_CONFIG.colors.background ? OMAFIT_CONFIG.colors.background : '#ffffff';

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Modal visível de imediato com abertura GPU-composited e crossfade limpo para o iframe pronto.
    const overlay = document.createElement('div');
    overlay.className = 'omafit-modal-overlay';

    const iframe = document.createElement('iframe');
    iframe.className = 'omafit-modal-iframe';
    (function setIframeCameraDelegationEarly() {
      var allowVal = 'camera *; microphone *; fullscreen *; identity-credentials-get';
      iframe.setAttribute('allow', allowVal);
      iframe.allow = allowVal;
    })();
    iframe.style.background = modalBg;

    const loadingContainer = document.createElement('div');
    loadingContainer.className = 'omafit-modal-loader';
    loadingContainer.style.background = modalBg;

    const spinner = document.createElement('div');
    spinner.className = 'omafit-modal-spinner';

    const loadingText = document.createElement('div');
    loadingText.className = 'omafit-modal-loader-label';
    loadingText.style.fontFamily = OMAFIT_CONFIG.fontFamily || 'inherit';
    loadingText.textContent = 'Carregando provador...';

    loadingContainer.appendChild(spinner);
    loadingContainer.appendChild(loadingText);

    const iframeContainer = document.createElement('div');
    iframeContainer.className = 'omafit-iframe-container';

    const modalSurface = document.createElement('div');
    modalSurface.className = 'omafit-modal-surface';
    modalSurface.style.background = modalBg;

    const closeButton = document.createElement('button');
    closeButton.innerHTML = '×';
    closeButton.style.cssText =
      'position: absolute;' +
      'top: 12px;' +
      'right: 12px;' +
      'width: 32px;' +
      'height: 32px;' +
      'border: 1px solid rgba(0, 0, 0, 0.08);' +
      'border-radius: 9999px;' +
      'background: rgba(255, 255, 255, 0.84);' +
      'backdrop-filter: blur(12px);' +
      '-webkit-backdrop-filter: blur(12px);' +
      'color: #1D1D1F;' +
      'font-size: 20px;' +
      'cursor: pointer;' +
      'display: flex;' +
      'align-items: center;' +
      'justify-content: center;' +
      'z-index: 1000001;' +
      'font-weight: 300;' +
      'line-height: 1;' +
      'padding: 4px;' +
      'transition: opacity 0.2s ease;' +
      'opacity: 0.7;';

    let prevBodyOverflow = '';
    let prevHtmlOverflow = '';
    let isClosingModal = false;
    let revealFallbackTimer = null;
    let revealSafetyTimer = null;

    const handleEscape = function (e) {
      if (e.key === 'Escape') {
        closeModal();
      }
    };

    const closeModal = function () {
      if (isClosingModal) return;
      isClosingModal = true;
      window.__OMAFIT_MODAL_LOCK = false;
      window.removeEventListener('message', onEmbedReady);
      document.removeEventListener('keydown', handleEscape);
      if (revealFallbackTimer) {
        clearTimeout(revealFallbackTimer);
        revealFallbackTimer = null;
      }
      if (revealSafetyTimer) {
        clearTimeout(revealSafetyTimer);
        revealSafetyTimer = null;
      }
      if (document.body.contains(overlay)) {
        overlay.classList.remove('is-open');
        overlay.classList.add('is-closing');

        const cleanupOverlay = function () {
          if (document.body.contains(overlay)) {
            document.body.removeChild(overlay);
            document.body.style.overflow = prevBodyOverflow || '';
            document.documentElement.style.overflow = prevHtmlOverflow || '';
            if (OMAFIT_ACTIVE_IFRAME === iframe) OMAFIT_ACTIVE_IFRAME = null;
            scheduleOmafitWidgetWarmup();
            omafitOfferEmailCapture().catch(function () {});
          }
        };

        if (prefersReducedMotion) {
          cleanupOverlay();
        } else {
          setTimeout(cleanupOverlay, 250);
        }
      }
    };

    closeButton.addEventListener('mouseenter', function () {
      this.style.opacity = '1';
    });
    closeButton.addEventListener('mouseleave', function () {
      this.style.opacity = '0.7';
    });

    closeButton.addEventListener('click', closeModal);

    if (!isMobile) {
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) {
          closeModal();
        }
      });
    }

    document.addEventListener('keydown', handleEscape);

    if (!document.getElementById('omafit-rasbora-font')) {
      var rasbora = document.createElement('link');
      rasbora.id = 'omafit-rasbora-font';
      rasbora.rel = 'stylesheet';
      rasbora.href = 'https://fonts.cdnfonts.com/css/jhc-rasbora';
      document.head.appendChild(rasbora);
    }

    var byOmafit = document.createElement('a');
    byOmafit.className = 'omafit-byline';
    byOmafit.href = 'https://omafit.co';
    byOmafit.target = '_blank';
    byOmafit.rel = 'noopener noreferrer';
    byOmafit.setAttribute('aria-label', 'by Omafit');
    byOmafit.appendChild(document.createTextNode('by '));
    var omafitWord = document.createElement('span');
    omafitWord.className = 'omafit-wordmark';
    omafitWord.textContent = 'Omafit';
    byOmafit.appendChild(omafitWord);
    byOmafit.style.cssText =
      'position:absolute;' +
      (isMobile ? 'left:12px;bottom:calc(12px + env(safe-area-inset-bottom, 0px));z-index:2;' : 'left:2px;bottom:-26px;') +
      'margin:0;' +
      'padding:0;' +
      'font-family:inherit;' +
      'font-size:12px;' +
      'font-weight:500;' +
      'line-height:1;' +
      'letter-spacing:0.01em;' +
      'color:rgba(255,255,255,0.9);' +
      'text-shadow:0 1px 2px rgba(0,0,0,0.35);' +
      'text-decoration:none;' +
      'cursor:pointer;' +
      'pointer-events:auto;' +
      'user-select:none;' +
      'z-index:1000001;';
    omafitWord.style.cssText =
      'font-family:"JHC Rasbora",Georgia,serif;' +
      'font-weight:800;' +
      'font-style:normal;' +
      'letter-spacing:-0.02em;' +
      'color:#F6F0E2;';

    modalSurface.appendChild(loadingContainer);
    modalSurface.appendChild(iframe);
    iframeContainer.appendChild(modalSurface);
    iframeContainer.appendChild(closeButton);
    iframeContainer.appendChild(byOmafit);
    overlay.appendChild(iframeContainer);
    prevBodyOverflow = document.body.style.overflow;
    prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    if (prefersReducedMotion) {
      overlay.classList.add('is-open');
    } else {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          if (!isClosingModal) {
            overlay.classList.add('is-open');
          }
        });
      });
    }

    try {
    let productInfo = getProductInfo();
    var allProductImages;
    var currentProductData;

    // Detectar fonte da loja do CSS computado
    function getStoreFontFamily() {
      try {
        // Tentar obter do body ou elemento principal
        const body = document.body;
        if (body) {
          const computedStyle = window.getComputedStyle(body);
          const fontFamily = computedStyle.fontFamily;
          if (fontFamily && fontFamily !== 'inherit') {
            // Pegar a primeira fonte da lista (remover aspas se houver)
            console.log('🎨 Fonte da loja detectada:', fontFamily);
            return fontFamily;
          }
        }
      } catch (e) {
        console.warn('⚠️ Erro ao detectar fonte da loja:', e);
      }
      return 'inherit';
    }

    const detectedFontFamily = getStoreFontFamily();

    function getStoreFontStack() {
      try {
        var b = document.body;
        if (b) {
          var ff = window.getComputedStyle(b).fontFamily;
          if (ff && ff !== 'inherit') return ff;
        }
      } catch (e) {}
      return detectedFontFamily;
    }

    var widgetRootBrand = document.getElementById('omafit-widget-root');
    var widgetAdminLogo =
      widgetRootBrand && widgetRootBrand.getAttribute('data-omafit-admin-store-logo')
        ? String(widgetRootBrand.getAttribute('data-omafit-admin-store-logo')).trim()
        : '';
    var arRootForBranding = document.getElementById('omafit-ar-root');
    var arLogoFromDom =
      widgetAdminLogo ||
      (arRootForBranding && arRootForBranding.dataset && arRootForBranding.dataset.storeLogo
        ? String(arRootForBranding.dataset.storeLogo).trim()
        : '');
    var arFontFromDom =
      arRootForBranding && arRootForBranding.dataset && arRootForBranding.dataset.fontFamily
        ? String(arRootForBranding.dataset.fontFamily).trim()
        : '';

    var storeLogoUrlForConfig = '';
    var cfgLogo = OMAFIT_CONFIG.storeLogo ? String(OMAFIT_CONFIG.storeLogo) : '';
    var cfgLogoNormalized = normalizeUrl(cfgLogo);
    var arLogoNormalized = normalizeUrl(arLogoFromDom);
    if (cfgLogoNormalized && /^https?:\/\//i.test(cfgLogoNormalized)) {
      storeLogoUrlForConfig = cfgLogoNormalized;
    } else if (arLogoNormalized && /^https?:\/\//i.test(arLogoNormalized)) {
      storeLogoUrlForConfig = arLogoNormalized;
    }

    // Montar configuração — inclui storeLogo só se for URL (para o provador AR no iframe ler do config)
    // Base64 continua só via postMessage para o TryOn de roupa.
    const OMAFIT_DEFAULT_FONT_FAMILY = 'Plus Jakarta Sans';
    const isOmafitFontMode =
      String(OMAFIT_CONFIG.fontMode || OMAFIT_CONFIG.font_mode || '').trim().toLowerCase() === 'omafit';
    const resolvedWidgetFontFamily = isOmafitFontMode
      ? OMAFIT_DEFAULT_FONT_FAMILY
      : (arFontFromDom || getStoreFontStack());
    const resolvedPostMessageFontFamily = isOmafitFontMode
      ? OMAFIT_DEFAULT_FONT_FAMILY
      : detectedFontFamily;

    const config = {
      storeName: OMAFIT_CONFIG.storeName || '',
      primaryColor: OMAFIT_CONFIG.colors?.primary || '#810707',
      storeLogo: storeLogoUrlForConfig,
      fontMode: isOmafitFontMode ? 'omafit' : 'store',
      fontFamily: resolvedWidgetFontFamily,
      fontWeight: OMAFIT_CONFIG.fontWeight || '',
      fontStyle: OMAFIT_CONFIG.fontStyle || ''
    };

    // Garantir que shopDomain está disponível
    const shopDomain = OMAFIT_CONFIG.shopDomain || '';
    const storeLanguage = resolveStorefrontLanguage(OMAFIT_CONFIG.adminLocale);
    try {
      var arRootForLocale = document.getElementById('omafit-ar-root');
      if (arRootForLocale && storeLanguage) {
        arRootForLocale.setAttribute('data-locale', storeLanguage);
      }
      if (widgetRootBrand && storeLanguage) {
        widgetRootBrand.setAttribute('data-omafit-admin-locale', storeLanguage);
      }
    } catch (_localeSync) {
      /* non-blocking */
    }
    const detectedStoreName = detectStoreDisplayName(shopDomain);
    const resolvedStoreName =
      (OMAFIT_CONFIG.storeName && String(OMAFIT_CONFIG.storeName).trim()) ||
      (detectedStoreName && String(detectedStoreName).trim()) ||
      '';
    config.storeName = resolvedStoreName;
    const rootEl = document.getElementById('omafit-widget-root');
    const currentCollectionHandle = (rootEl && rootEl.dataset && rootEl.dataset.collectionHandle) ? rootEl.dataset.collectionHandle : '';
    const productCollectionHandles = (rootEl && rootEl.dataset && rootEl.dataset.collectionHandles)
      ? rootEl.dataset.collectionHandles.split(',').map(function (item) { return item.trim(); }).filter(Boolean)
      : [];
    const pickPreferredCollectionHandle = function (handles, fallbackHandle) {
      const all = []
        .concat(Array.isArray(handles) ? handles : [])
        .concat(fallbackHandle ? [fallbackHandle] : [])
        .map(function (h) { return String(h || '').trim(); })
        .filter(Boolean);
      if (all.length === 0) return '';

      const unique = [];
      all.forEach(function (h) {
        if (unique.indexOf(h) === -1) unique.push(h);
      });

      const lower = function (s) {
        return String(s || '').toLowerCase();
      };

      // Se existe "cuecas-slips", descarta "cuecas" (refinamento por prefixo + - ou _)
      const isRefinementOf = function (maybeRefined, base) {
        const x = lower(maybeRefined);
        const b = lower(base);
        if (!b.length || b === x) return false;
        return x.indexOf(b + '-') === 0 || x.indexOf(b + '_') === 0;
      };

      const filtered = unique.filter(function (h) {
        for (var i = 0; i < unique.length; i++) {
          var other = unique[i];
          if (other === h) continue;
          if (isRefinementOf(other, h)) return false;
        }
        return true;
      });

      const candidates = filtered.length > 0 ? filtered : unique;

      // Mais segmentos (-/_), maior comprimento; empate mantém ordem de aparição.
      const scored = candidates.map(function (h, idx) {
        const normalized = lower(h);
        const tokenCount = normalized.split(/[-_]+/).filter(Boolean).length;
        const isComposed = tokenCount > 1 ? 1 : 0;
        return {
          handle: h,
          idx: idx,
          scoreA: isComposed,
          scoreB: tokenCount,
          scoreC: normalized.length
        };
      });

      scored.sort(function (a, b) {
        if (b.scoreA !== a.scoreA) return b.scoreA - a.scoreA;
        if (b.scoreB !== a.scoreB) return b.scoreB - a.scoreB;
        if (b.scoreC !== a.scoreC) return b.scoreC - a.scoreC;
        return a.idx - b.idx;
      });

      return scored[0].handle || fallbackHandle || '';
    };
    let collectionHandle = pickPreferredCollectionHandle(productCollectionHandles, currentCollectionHandle);
    console.log('🧭 CollectionHandle resolvido para size_chart:', {
      currentCollectionHandle: currentCollectionHandle || '',
      productCollectionHandles: productCollectionHandles,
      selected: collectionHandle || ''
    });
    let collectionTitle = (rootEl && rootEl.dataset && rootEl.dataset.collectionTitle) ? rootEl.dataset.collectionTitle : '';
    const defaultGender = (rootEl && rootEl.dataset && rootEl.dataset.defaultGender) ? rootEl.dataset.defaultGender : '';
    var collectionTitlePromise =
      !collectionTitle && collectionHandle
        ? fetchCollectionTitle(collectionHandle)
        : Promise.resolve(collectionTitle);
    var FAST_CONTEXT_TIMEOUT_MS = 280;
    var withFastTimeout = function (promise, fallbackValue) {
      return Promise.race([
        promise,
        new Promise(function (resolve) {
          setTimeout(function () { resolve(fallbackValue); }, FAST_CONTEXT_TIMEOUT_MS);
        }),
      ]);
    };

    var resolvedHandleForImages =
      (productInfo && productInfo.productHandle ? String(productInfo.productHandle).trim() : '') ||
      (window.location.pathname.split('/products/')[1] || '').split('/')[0];

    // ⚡ BOOT RÁPIDO DO IFRAME
    // Dispara todas as buscas em paralelo e só aguarda o tipo de coleção (que
    // decide a rota /widget vs /widget-shoes). Imagens, catálogo, descrição e
    // contexto seguem por postMessage assim que ficarem prontos — sem atrasar
    // o download/boot do app React dentro do iframe.
    var __omafitImagesP = getOnlyProductImages(resolvedHandleForImages);
    var __omafitProductDataP = getCurrentProductData(productInfo);
    var __omafitCollTitleP = withFastTimeout(collectionTitlePromise, collectionTitle || '');
    var __omafitCollTypeP = withFastTimeout(
      prefetchOmafitCollectionType(shopDomain, collectionHandle, resolvedHandleForImages),
      ''
    );
    var __omafitElasticityP = withFastTimeout(fetchCollectionElasticity(shopDomain, collectionHandle, resolvedHandleForImages), '');
    var __omafitComplementaryP = withFastTimeout(getComplementaryProduct(collectionHandle), null);

    var collectionType = await __omafitCollTypeP;

    // Construir URL apenas com dados essenciais (evitar 414 URI Too Long)
    const publicIdToUse = OMAFIT_CONFIG.publicId || 'wgt_pub_default';
    console.log('🔑 PublicId sendo usado:', publicIdToUse);
    var omafitShopperDeviceId = readOmafitShopperDeviceId();
    if (omafitShopperDeviceId) {
      console.log('🆔 Shopper device id (loja):', omafitShopperDeviceId);
    }

    const resolvedProductHandle =
      (productInfo && productInfo.productHandle ? String(productInfo.productHandle).trim() : '') ||
      String(resolvedHandleForImages || '').trim();
    var omafitIframeTryonLayout =
      OMAFIT_CONFIG && OMAFIT_CONFIG.tryonLayout === 'hero'
        ? 'hero'
        : OMAFIT_CONFIG && OMAFIT_CONFIG.tryonLayout === 'sidebar'
          ? 'sidebar'
          : 'default';
    var omafitIframeTryonLayoutBackground =
      OMAFIT_CONFIG && OMAFIT_CONFIG.tryonLayoutBackgroundImage
        ? String(OMAFIT_CONFIG.tryonLayoutBackgroundImage)
        : '';

    const widgetPath = collectionType === 'footwear' ? '/widget-shoes' : '/widget';

    // Só a query. O provador não abre um site: o HTML entra no iframe e o JS vem do CDN da Shopify.
    // Dados ricos (descrição, catálogo, coleções, logo, config completa) seguem via postMessage após load.
    let widgetUrl =
      '?productImage=' + encodeURIComponent(productImage) +
      '&productId=' + encodeURIComponent(productInfo.productId || 'unknown') +
      '&productName=' + encodeURIComponent(productInfo.productName || 'Produto') +
      (resolvedProductHandle ? '&productHandle=' + encodeURIComponent(resolvedProductHandle) : '') +
      '&publicId=' + encodeURIComponent(publicIdToUse) +
      '&shopDomain=' + encodeURIComponent(shopDomain) +
      '&language=' + encodeURIComponent(storeLanguage) +
      '&locale=' + encodeURIComponent(storeLanguage) +
      (OMAFIT_CONFIG && OMAFIT_CONFIG.adminLocale ? '&adminLocale=' + encodeURIComponent(String(OMAFIT_CONFIG.adminLocale).trim()) : '') +
      '&configResolved=' + (OMAFIT_CONFIG && OMAFIT_CONFIG.configResolved !== false && OMAFIT_CONFIG.publicId && OMAFIT_CONFIG.publicId !== 'wgt_pub_default' ? '1' : '0') +
      '&tryon_layout=' + encodeURIComponent(omafitIframeTryonLayout) +
      '&tryonLayout=' + encodeURIComponent(omafitIframeTryonLayout);
    if (omafitShopperDeviceId) {
      widgetUrl += '&omafitDeviceId=' + encodeURIComponent(omafitShopperDeviceId);
    }

    /** Dados da loja na query — o provador AR (iframe /widget) lê o bootstrap só pela URL antes do postMessage. */
    if (config && config.primaryColor && String(config.primaryColor).trim()) {
      widgetUrl += '&primaryColor=' + encodeURIComponent(String(config.primaryColor).trim());
    }
    if (resolvedStoreName && String(resolvedStoreName).trim()) {
      var _omafitStoreDisp = String(resolvedStoreName).trim();
      widgetUrl += '&shopName=' + encodeURIComponent(_omafitStoreDisp);
      widgetUrl += '&shop_name=' + encodeURIComponent(_omafitStoreDisp);
      widgetUrl += '&storeName=' + encodeURIComponent(_omafitStoreDisp);
      widgetUrl += '&store_name=' + encodeURIComponent(_omafitStoreDisp);
    }
    var _omafitFontUrl =
      (config.fontFamily && String(config.fontFamily).trim()) ||
      (typeof detectedFontFamily !== 'undefined' && detectedFontFamily
        ? String(detectedFontFamily).trim()
        : '');
    if (_omafitFontUrl && _omafitFontUrl !== 'inherit') {
      widgetUrl += '&fontFamily=' + encodeURIComponent(_omafitFontUrl);
    }
    if (OMAFIT_CONFIG && OMAFIT_CONFIG.linkText && String(OMAFIT_CONFIG.linkText).trim()) {
      widgetUrl += '&linkText=' + encodeURIComponent(String(OMAFIT_CONFIG.linkText).trim());
    }
    if (storeLogoUrlForConfig) {
      var _omafitUrlWithLogo = widgetUrl + '&storeLogo=' + encodeURIComponent(storeLogoUrlForConfig);
      if (_omafitUrlWithLogo.length < 2400) {
        widgetUrl = _omafitUrlWithLogo;
      }
    }
    
    if (omafitIframeTryonLayoutBackground) {
      widgetUrl += '&tryon_layout_background_image=' + encodeURIComponent(omafitIframeTryonLayoutBackground);
      widgetUrl += '&tryonLayoutBackgroundImage=' + encodeURIComponent(omafitIframeTryonLayoutBackground);
    }

    if (Array.isArray(allProductImages) && allProductImages.length > 1) {
      try {
        var _galleryQuery = '&productImages=' + encodeURIComponent(JSON.stringify(allProductImages));
        if (widgetUrl.length + _galleryQuery.length < 11000) {
          widgetUrl += _galleryQuery;
        }
      } catch (_galleryUrlErr) {
        /* non-blocking */
      }
    }
    
    var omafitStorefrontJs =
      (document.getElementById('omafit-widget-root') &&
        document.getElementById('omafit-widget-root').getAttribute('data-storefront-js')) ||
      '';
    console.log(
      '[Omafit] provador no CDN da Shopify (' + widgetUrl.length + ' caracteres de parâmetros):',
      omafitStorefrontJs || '(arquivo omafit-storefront.js ausente no tema)'
    );
    
    // Mantém payload pesado fora da query; fallback de segurança.
    if (widgetUrl.length > 2000) {
      console.warn('⚠️ Parâmetros do provador ainda longos; mantendo a versão mínima.');
    }

    var glbPass = getOmafitArGlbUrlFromDom();
    if (glbPass) {
      widgetUrl += '&arGlbUrl=' + encodeURIComponent(glbPass);
      /**
       * `omafit_mode=eyewear_ar` = provador face (óculos **ou** colar); bloqueia TryOn roupa.
       * Não enviar para **watch/bracelet** (stack mão). Colar mantém `necklace` no widget.
       */
      try {
        var arRootMode = document.getElementById('omafit-ar-root');
        var accMode = (arRootMode && arRootMode.getAttribute('data-ar-accessory-type')) || '';
        accMode = String(accMode).trim().toLowerCase();
        var stackMode = (arRootMode && arRootMode.getAttribute('data-ar-tracking-stack')) || '';
        stackMode = String(stackMode).trim().toLowerCase();
        var skipEyewearArMode =
          accMode === 'watch' || accMode === 'bracelet' || stackMode === 'hand';
        if (!skipEyewearArMode) {
          widgetUrl += '&omafit_mode=eyewear_ar';
        }
      } catch (_skipMode) {
        widgetUrl += '&omafit_mode=eyewear_ar';
      }
      try {
        var vSelAr =
          currentVariantSelection &&
          currentVariantSelection.selectedVariantId &&
          String(currentVariantSelection.selectedVariantId).trim();
        if (vSelAr) {
          widgetUrl += '&variant=' + encodeURIComponent(vSelAr);
        }
      } catch (_eAr) {
        /* non-blocking */
      }
      /**
       * Handle Shopify — o AR no iframe usa `products/{handle}.js` para listar
       * variantes. Sem isto no URL / `data-product-handle`, o Netlify só vê
       * `variant` + GLB e pode não enriquecer o catálogo.
       */
      try {
        var phAr =
          (productInfo && productInfo.productHandle && String(productInfo.productHandle).trim()) ||
          String(resolvedProductHandle || '').trim() ||
          '';
        if (phAr) {
          widgetUrl += '&productHandle=' + encodeURIComponent(phAr);
        }
      } catch (_phAr) {
        /* non-blocking */
      }
      /**
       * Propaga ao iframe Netlify todos os `data-ar-*` emitidos pelo Liquid —
       * sem eles o widget interno cai em `glasses` por default e mostra
       * textos de óculos para relógios/pulseiras/colares. Ler `arRoot` em
       * vez de `rootEl` porque o bloco AR é independente do bloco tamanho.
       */
      try {
        var arRoot = document.getElementById('omafit-ar-root');
        if (arRoot) {
          var passAttr = function (queryKey, dataKey) {
            var v = (arRoot.getAttribute(dataKey) || '').trim();
            if (v) widgetUrl += '&' + queryKey + '=' + encodeURIComponent(v);
          };
          passAttr('productHandle', 'data-product-handle');
          passAttr('arAccessoryType', 'data-ar-accessory-type');
          passAttr('arCategoryPath', 'data-ar-category-path');
          passAttr('arProductType', 'data-ar-product-type');
          passAttr('arProductTags', 'data-ar-product-tags');
          passAttr('arTrackingStack', 'data-ar-tracking-stack');
          passAttr('arPreferredCamera', 'data-ar-preferred-camera');
          passAttr('arMindarAnchor', 'data-ar-mindar-anchor');
          passAttr('arGlassesLocalFineXyz', 'data-ar-glasses-local-fine-xyz');
          passAttr('arGlassesManualCalibOffset', 'data-ar-glasses-manual-calib-offset');
          passAttr('arGlassesManualCalibScale', 'data-ar-glasses-manual-calib-scale');
          passAttr('arGlassesManualCalibUi', 'data-ar-glasses-manual-calib-ui');
          passAttr('arGlassesPivotRotDeg', 'data-ar-glasses-pivot-rot-deg');
          passAttr('arGlassesNoseAlignOffsetXM', 'data-ar-glasses-nose-align-offset-x-m');
          passAttr('arGlassesModelCenterOffsetM', 'data-ar-glasses-model-center-offset-m');
          passAttr('arGlassesEmpiricalAlignM', 'data-ar-glasses-empirical-align-m');
          passAttr('arGlassesBaseOrientDeg', 'data-ar-glasses-base-orient-deg');
          passAttr('arGlassesEyeMidpointAlign', 'data-ar-glasses-eye-midpoint-align');
          passAttr('arGlassesEyeMidDebugVisual', 'data-ar-glasses-eye-mid-debug-visual');
          passAttr('arGlassesManualMindarRig', 'data-ar-glasses-manual-mindar-rig');
          passAttr('arOmafitCalibration', 'data-ar-omafit-calibration');
          passAttr('arNecklaceScaleMul', 'data-ar-necklace-scale-mul');
          passAttr('arManifestJson', 'data-ar-manifest-json');
          passAttr('arManifestUrl', 'data-ar-manifest-url');
          passAttr('arBraceletRadial', 'data-ar-bracelet-radial');
          passAttr('locale', 'data-locale');
        }
      } catch (e) {
        if (OMAFIT_DEBUG) console.warn('Omafit: propagar data-ar-* para iframe falhou', e);
      }
      /**
       * Serializa as variantes com GLB URL para o iframe.
       * Inclui id, glbUrl (g), calibration (c), imageUrl (i) e title (t) para
       * que o iframe exiba miniaturas corretas sem depender de fetch cross-domain
       * para /products/{handle}.js (que falha no domínio Netlify).
       * Filtra variantes sem glbUrl (não têm AR próprio).
       * Limite de segurança: se o JSON ultrapassar 2000 chars, trunca para as
       * 10 primeiras com GLB.
       */
      try {
        var rawVars = window.__OMAFIT_AR_VARIANTS__;
        if (Array.isArray(rawVars) && rawVars.length > 0) {
          var glbVars = rawVars
            .filter(function (v) {
              return v && String(v.glbUrl || v.glb_url || '').trim();
            })
            .map(function (v) {
              return {
                id: v.id,
                g: String(v.glbUrl || v.glb_url || '').trim(),
                c: v.calibration || null,
                i: String(v.imageUrl || v.image_url || '').trim() || null,
                t: String(v.title || '').trim() || null,
              };
            });
          if (glbVars.length > 0) {
            var glbVarsJson = JSON.stringify(glbVars);
            if (glbVarsJson.length > 2000) {
              glbVarsJson = JSON.stringify(glbVars.slice(0, 10));
            }
            widgetUrl += '&arVariantsGlb=' + encodeURIComponent(glbVarsJson);
            if (OMAFIT_DEBUG) {
              console.log('[omafit] arVariantsGlb:', glbVars.length, 'variantes com GLB');
            }
          }
        }
      } catch (_eVarGlb) {
        /* non-blocking */
      }
    }

    // ⚡ Dispara o download/boot do iframe JÁ — em paralelo às buscas restantes.
    var __omafitIframeLoaded = false;
    var __omafitIframeRevealed = false;
    var __omafitDispatch = null;
    function revealOmafitIframe() {
      if (__omafitIframeRevealed || isClosingModal) return;
      __omafitIframeRevealed = true;
      if (revealFallbackTimer) {
        clearTimeout(revealFallbackTimer);
        revealFallbackTimer = null;
      }
      if (revealSafetyTimer) {
        clearTimeout(revealSafetyTimer);
        revealSafetyTimer = null;
      }
      const applyReveal = function () {
        if (isClosingModal) return;
        overlay.classList.add('is-ready');
        const removeLoader = function () {
          if (loadingContainer.parentNode) loadingContainer.parentNode.removeChild(loadingContainer);
        };
        if (prefersReducedMotion) {
          removeLoader();
        } else {
          setTimeout(removeLoader, 240);
        }
      };
      if (prefersReducedMotion) {
        applyReveal();
      } else {
        requestAnimationFrame(applyReveal);
      }
    }
    function onEmbedReady(event) {
      if (!event || !event.data || event.data.type !== 'omafit-embed-ready') return;
      try {
        if (event.source !== iframe.contentWindow) return;
      } catch (e) {
        return;
      }
      revealOmafitIframe();
    }
    window.addEventListener('message', onEmbedReady);
    iframe.addEventListener('load', function () {
      __omafitIframeLoaded = true;
      if (__omafitDispatch) __omafitDispatch();
      if (!__omafitIframeRevealed && !revealFallbackTimer) {
        revealFallbackTimer = setTimeout(revealOmafitIframe, 180);
      }
    });
    revealSafetyTimer = setTimeout(revealOmafitIframe, 3500);
    iframe.addEventListener('error', function () {
      if (loadingContainer.parentNode) {
        loadingContainer.innerHTML =
          '<div style="padding: 20px; text-align: center; background: white; border-radius: 12px; font-family: ' +
          OMAFIT_CONFIG.fontFamily +
          ';">' +
          '<div style="font-size: 18px; margin-bottom: 10px;">⚠️ Erro ao carregar o widget</div>' +
          '<div style="font-size: 14px; opacity: 0.8; margin-top: 10px;">Tente novamente mais tarde</div>' +
          '</div>';
      }
    });
    OMAFIT_ACTIVE_IFRAME = iframe;
    var omafitBootstrapResolved = Boolean(
      OMAFIT_CONFIG &&
        OMAFIT_CONFIG.configResolved !== false &&
        OMAFIT_CONFIG.publicId &&
        OMAFIT_CONFIG.publicId !== 'wgt_pub_default'
    );
    iframe.srcdoc = buildOmafitStorefrontSrcdoc(
      widgetUrl,
      widgetPath,
      config.fontFamily || detectedFontFamily,
      {
        shopDomain: shopDomain,
        language: storeLanguage,
        adminLocale: (OMAFIT_CONFIG && OMAFIT_CONFIG.adminLocale) || '',
        primaryColor: config.primaryColor || '',
        configResolved: omafitBootstrapResolved
      }
    );

    // Buscas restantes (imagens, catálogo, descrição, contexto) — agora correm
    // em paralelo ao boot do iframe e seguem por postMessage quando prontas.
    var __omafitDataPack = await Promise.all([
      __omafitImagesP,
      __omafitProductDataP,
      __omafitCollTitleP,
      __omafitElasticityP,
      __omafitComplementaryP
    ]);
    allProductImages = __omafitDataPack[0] || [];
    currentProductData = __omafitDataPack[1];
    if (currentProductData) {
      allProductImages = mergeUniqueProductImages(
        allProductImages,
        extractImagesFromProductRecord(currentProductData)
      );
    }
    collectionTitle = String(__omafitDataPack[2] || collectionTitle || '').trim();
    var collectionElasticity = __omafitDataPack[3];
    var complementaryProduct = __omafitDataPack[4];
    if (collectionType === 'footwear') {
      collectionElasticity = '';
    }
    console.log('📸 Total de imagens encontradas:', allProductImages.length);
    if (currentProductData) {
      if (!productInfo.productId) {
        productInfo.productId = String(currentProductData.id || '');
      }
      if (!productInfo.productName) {
        productInfo.productName = String(currentProductData.title || '');
      }
      var descHtmlEarly = String(currentProductData.description || '').trim();
      if (descHtmlEarly) {
        if (!String(productInfo.productDescriptionHtml || '').trim()) {
          productInfo.productDescriptionHtml = descHtmlEarly;
        }
        if (!String(productInfo.productDescription || '').trim()) {
          productInfo.productDescription = normalizeProductDescriptionText(descHtmlEarly);
        }
      }
    }
    productInfo = await enrichProductInfo(productInfo);
    var productVariantCatalog = buildProductVariantCatalog(currentProductData);
    var currentVariantSelection = getSelectedVariantContext(currentProductData);
    if (!productInfo.productDescription && currentProductData && currentProductData.description) {
      productInfo.productDescription = normalizeProductDescriptionText(currentProductData.description);
      productInfo.productDescriptionHtml = String(currentProductData.description || '').trim();
    }
    var productDescriptionFull = normalizeProductDescriptionText(
      productInfo.productDescription ||
      (currentProductData && currentProductData.description ? currentProductData.description : '')
    );
    var productDescriptionHtml = String(
      productInfo.productDescriptionHtml ||
      (currentProductData && currentProductData.description ? currentProductData.description : '') ||
      ''
    ).trim();
    var variantCatalogList = Array.isArray(productVariantCatalog.variants) ? productVariantCatalog.variants : [];
    var availableSizesList = Array.isArray(productVariantCatalog.sizes) ? productVariantCatalog.sizes : [];
    var availableColorsList = Array.isArray(productVariantCatalog.colors) ? productVariantCatalog.colors : [];

    // Monta e despacha os payloads ricos por postMessage assim que o iframe carregar.
    {
      // Enviar dados grandes via postMessage para evitar URL muito longa
      try {
        // Enviar collectionHandle e defaultGender para o app Netlify usar ao buscar tabela de medidas no Supabase
        const sharedWidgetData = {
          productDescription: productDescriptionFull,
          product_description: productDescriptionFull,
          productDescriptionHtml: productDescriptionHtml,
          product_description_html: productDescriptionHtml,
          selectedImage: productImage || '',
          selected_image: productImage || '',
          productImage: productImage || '',
          product_image: productImage || '',
          /** Lista completa (URLs) — a URL do iframe não inclui `productImages` para não estourar tamanho. */
          productImages: Array.isArray(allProductImages) ? allProductImages : [],
          product_images: Array.isArray(allProductImages) ? allProductImages : [],
          productHandle: resolvedProductHandle,
          product_handle: resolvedProductHandle,
          variantCatalog: variantCatalogList,
          variant_catalog: variantCatalogList,
          availableSizes: availableSizesList,
          available_sizes: availableSizesList,
          availableColors: availableColorsList,
          available_colors: availableColorsList,
          sizes: availableSizesList,
          colors: availableColorsList,
          variants: variantCatalogList,
          productCatalog: productVariantCatalog,
          product_catalog: productVariantCatalog,
          selectedVariantId: currentVariantSelection.selectedVariantId,
          selected_variant_id: currentVariantSelection.selectedVariantId,
          selectedVariantOptions: currentVariantSelection.selectedVariantOptions,
          selected_variant_options: currentVariantSelection.selectedVariantOptions
        };

        const sendWidgetPayloads = function () {
          if (!iframe.contentWindow) return;

          iframe.contentWindow.postMessage({
          type: 'omafit-context',
          language: storeLanguage,
          locale: storeLanguage,
          storeLanguage: storeLanguage,
          shopDomain: shopDomain,
          shop_domain: shopDomain,
          omafitDeviceId: omafitShopperDeviceId || null,
          omafit_device_id: omafitShopperDeviceId || null,
          shopperDeviceId: omafitShopperDeviceId || null,
          shopName: resolvedStoreName,
          shop_name: resolvedStoreName,
          storeName: resolvedStoreName,
          store_name: resolvedStoreName,
          productName: productInfo.productName || '',
          product_name: productInfo.productName || '',
          ...sharedWidgetData,
          collectionHandle: typeof collectionHandle === 'string' ? collectionHandle : '',
          collectionHandles: productCollectionHandles,
          collectionTitle: typeof collectionTitle === 'string' ? collectionTitle : '',
          collectionName: typeof collectionTitle === 'string' ? collectionTitle : '',
          defaultGender: typeof defaultGender === 'string' ? defaultGender : '',
          collectionType: typeof collectionType === 'string' ? collectionType : '',
          collectionElasticity: typeof collectionElasticity === 'string' ? collectionElasticity : '',
          complementaryProduct: complementaryProduct || null,
          recommendedProductName: complementaryProduct ? complementaryProduct.title : '',
          recommendedProductUrl: complementaryProduct ? complementaryProduct.url : '',
          tryon_layout: omafitIframeTryonLayout,
          tryonLayout: omafitIframeTryonLayout,
          tryon_layout_background_image: omafitIframeTryonLayoutBackground,
          tryonLayoutBackgroundImage: omafitIframeTryonLayoutBackground,
          billing_plan: OMAFIT_CONFIG.billingPlan || null,
          billingPlan: OMAFIT_CONFIG.billingPlan || null,
          stylist_mode_enabled: !!OMAFIT_CONFIG.stylistModeEnabled,
          stylistModeEnabled: !!OMAFIT_CONFIG.stylistModeEnabled,
          primaryColor: config.primaryColor || '#810707',
          fontFamily: config.fontFamily || detectedFontFamily || ''
          }, OMAFIT_FRAME_TARGET);

          // Enviar produto complementar em mensagem dedicada (com nomes que o app Netlify usa)
          if (complementaryProduct) {
            iframe.contentWindow.postMessage({
              type: 'omafit-complementary-product',
              complementaryProduct: {
                title: complementaryProduct.title,
                handle: complementaryProduct.handle,
                url: complementaryProduct.url,
                collectionTitle: complementaryProduct.collectionTitle
              },
              recommendedProductName: complementaryProduct.title,
              recommendedProductUrl: complementaryProduct.url
            }, OMAFIT_FRAME_TARGET);
          }

          // Lista completa de imagens (a URL do iframe não inclui `productImages` para evitar 414).
          iframe.contentWindow.postMessage(
            {
              type: 'omafit-product-images',
              images: Array.isArray(allProductImages) ? allProductImages : [],
            },
            OMAFIT_FRAME_TARGET
          );

          // Enviar logo se existir (base64 pode ser muito grande para URL)
          if (OMAFIT_CONFIG.storeLogo) {
            const logoSize = OMAFIT_CONFIG.storeLogo.length;
            const logoPreview = OMAFIT_CONFIG.storeLogo.substring(0, 50) + '...';
            
            // Validar logo antes de enviar (aceita URL ou base64)
            const isUrl = OMAFIT_CONFIG.storeLogo.startsWith('http://') || 
                         OMAFIT_CONFIG.storeLogo.startsWith('https://');
            const isBase64 = OMAFIT_CONFIG.storeLogo.startsWith('data:image/') && 
                            OMAFIT_CONFIG.storeLogo.includes('base64,') &&
                            logoSize > 500; // Logo muito pequeno pode estar truncado
            const isValidLogo = isUrl || isBase64;
            
            if (isValidLogo) {
              // Enviar logo separadamente
              iframe.contentWindow.postMessage({
                type: 'omafit-store-logo',
                logo: OMAFIT_CONFIG.storeLogo
              }, OMAFIT_FRAME_TARGET);
              
              // Também incluir logo na atualização de configuração
              iframe.contentWindow.postMessage({
                type: 'omafit-config-update',
                language: storeLanguage,
                locale: storeLanguage,
                storeLanguage: storeLanguage,
                primaryColor: OMAFIT_CONFIG.colors?.primary || '#810707',
                storeName: resolvedStoreName,
                store_name: resolvedStoreName,
                shopName: resolvedStoreName,
                shop_name: resolvedStoreName,
                productName: productInfo.productName || '',
                product_name: productInfo.productName || '',
                ...sharedWidgetData,
                storeLogo: OMAFIT_CONFIG.storeLogo, // Incluir logo na configuração também
                fontFamily: resolvedPostMessageFontFamily,
                shopDomain: shopDomain,
                collectionHandle: collectionHandle || '',
                collectionHandles: productCollectionHandles,
                collectionTitle: collectionTitle || '',
                collectionName: collectionTitle || '',
                defaultGender: defaultGender || '',
                collectionType: collectionType || '',
                collectionElasticity: collectionElasticity || '',
                complementaryProduct: complementaryProduct || null,
                recommendedProductName: complementaryProduct ? complementaryProduct.title : '',
                recommendedProductUrl: complementaryProduct ? complementaryProduct.url : '',
                tryon_layout: omafitIframeTryonLayout,
                tryonLayout: omafitIframeTryonLayout,
                tryon_layout_background_image: omafitIframeTryonLayoutBackground,
                tryonLayoutBackgroundImage: omafitIframeTryonLayoutBackground
              }, OMAFIT_FRAME_TARGET);
            } else {
              // Enviar atualização de configuração sem logo (logo inválido)
              iframe.contentWindow.postMessage({
                type: 'omafit-config-update',
                language: storeLanguage,
                locale: storeLanguage,
                storeLanguage: storeLanguage,
                primaryColor: OMAFIT_CONFIG.colors?.primary || '#810707',
                storeName: resolvedStoreName,
                store_name: resolvedStoreName,
                shopName: resolvedStoreName,
                shop_name: resolvedStoreName,
                productName: productInfo.productName || '',
                product_name: productInfo.productName || '',
                ...sharedWidgetData,
                fontFamily: resolvedPostMessageFontFamily,
                shopDomain: shopDomain,
                collectionHandle: collectionHandle || '',
                collectionHandles: productCollectionHandles,
                collectionTitle: collectionTitle || '',
                collectionName: collectionTitle || '',
                defaultGender: defaultGender || '',
                collectionType: collectionType || '',
                collectionElasticity: collectionElasticity || '',
                complementaryProduct: complementaryProduct || null,
                recommendedProductName: complementaryProduct ? complementaryProduct.title : '',
                recommendedProductUrl: complementaryProduct ? complementaryProduct.url : '',
                tryon_layout: omafitIframeTryonLayout,
                tryonLayout: omafitIframeTryonLayout,
                tryon_layout_background_image: omafitIframeTryonLayoutBackground,
                tryonLayoutBackgroundImage: omafitIframeTryonLayoutBackground
              }, OMAFIT_FRAME_TARGET);
            }
          } else {
            // Enviar atualização de configuração sem logo
            iframe.contentWindow.postMessage({
              type: 'omafit-config-update',
              language: storeLanguage,
              locale: storeLanguage,
              storeLanguage: storeLanguage,
              primaryColor: OMAFIT_CONFIG.colors?.primary || '#810707',
              storeName: resolvedStoreName,
              store_name: resolvedStoreName,
              shopName: resolvedStoreName,
              shop_name: resolvedStoreName,
              productName: productInfo.productName || '',
              product_name: productInfo.productName || '',
              ...sharedWidgetData,
              fontFamily: resolvedPostMessageFontFamily,
              shopDomain: shopDomain,
              collectionHandle: collectionHandle || '',
              collectionHandles: productCollectionHandles,
              collectionTitle: collectionTitle || '',
              collectionName: collectionTitle || '',
              defaultGender: defaultGender || '',
              collectionType: collectionType || '',
              collectionElasticity: collectionElasticity || '',
              complementaryProduct: complementaryProduct || null,
              recommendedProductName: complementaryProduct ? complementaryProduct.title : '',
              recommendedProductUrl: complementaryProduct ? complementaryProduct.url : '',
              tryon_layout: omafitIframeTryonLayout,
              tryonLayout: omafitIframeTryonLayout,
              tryon_layout_background_image: omafitIframeTryonLayoutBackground,
              tryonLayoutBackgroundImage: omafitIframeTryonLayoutBackground
            }, OMAFIT_FRAME_TARGET);
          }
        };

        var resendProductImagesIfRicher = function () {
          if (!iframe.contentWindow) return;
          var handle =
            resolvedProductHandle ||
            (productInfo && productInfo.productHandle ? String(productInfo.productHandle).trim() : '') ||
            (window.location.pathname.split('/products/')[1] || '').split('/')[0];
          getOnlyProductImages(handle).then(function (fresh) {
            if (!Array.isArray(fresh) || fresh.length <= allProductImages.length) return;
            allProductImages = mergeUniqueProductImages(allProductImages, fresh);
            iframe.contentWindow.postMessage(
              { type: 'omafit-product-images', images: allProductImages },
              OMAFIT_FRAME_TARGET
            );
            iframe.contentWindow.postMessage(
              {
                type: 'omafit-context',
                productImages: allProductImages,
                product_images: allProductImages,
                productImage: productImage || '',
                product_image: productImage || '',
              },
              OMAFIT_FRAME_TARGET
            );
            console.log('📸 Galeria atualizada (retry):', allProductImages.length);
          }).catch(function () { /* non-blocking */ });
        };

        // Boot do iframe foi disparado cedo; entrega os payloads quando carregar
        // (ou já, se o load tiver ocorrido antes dos dados ficarem prontos).
        __omafitDispatch = function () {
          sendWidgetPayloads();
          setTimeout(sendWidgetPayloads, 350);
          setTimeout(sendWidgetPayloads, 1200);
          setTimeout(sendWidgetPayloads, 2500);
          setTimeout(resendProductImagesIfRicher, 1800);
          setTimeout(resendProductImagesIfRicher, 4000);
        };
        if (__omafitIframeLoaded) __omafitDispatch();

        console.log('📤 Payload completo enviado ao widget:', {
          variant_catalog: variantCatalogList.length,
          available_sizes: availableSizesList.length,
          available_colors: availableColorsList.length,
          product_description: productDescriptionFull ? '✅' : '❌'
        });

        if (collectionHandle || defaultGender || complementaryProduct) {
          console.log('📤 Contexto enviado via postMessage:', {
            collectionHandle: collectionHandle || '(vazio)',
            collectionTitle: collectionTitle || '(vazio)',
            defaultGender: defaultGender || '(vazio)',
            collectionType: collectionType || '(vazio)',
            collectionElasticity: collectionElasticity || '(vazio)',
            complementaryProduct: complementaryProduct ? complementaryProduct.url : '(nenhum)'
          });
        }
      } catch (e) {
        console.warn('⚠️ Erro ao enviar dados via postMessage:', e);
      }
    }
    } catch (modalErr) {
      console.error('❌ Omafit: erro ao montar modal do provador:', modalErr);
      closeModal();
      alert('Não foi possível abrir o provador. Tente novamente.');
      return;
    }
  };

  // --- Add to cart (mensagens do iframe) ---
  // Recebe type: "omafit-add-to-cart-request" e responde com "omafit-add-to-cart-result".
  // Origens permitidas: OMAFIT_CART_ALLOWED_ORIGINS. Idempotência por requestId.
  // Origens permitidas para add-to-cart (remover localhost em produção)
  const OMAFIT_CART_ALLOWED_ORIGINS = [
    'null',
    'https://omafit.netlify.app',
    'https://omafit.com',
    'http://localhost:3000',
    'http://127.0.0.1:3000'
  ];

  function isOmafitFrameMessage(event) {
    if (!event) return false;
    if (OMAFIT_CART_ALLOWED_ORIGINS.indexOf(event.origin) !== -1) return true;
    if (event.origin === OMAFIT_WIDGET_ORIGIN) return true;
    try {
      return (
        event.origin === window.location.origin &&
        !!OMAFIT_ACTIVE_IFRAME &&
        event.source === OMAFIT_ACTIVE_IFRAME.contentWindow
      );
    } catch (e) {
      return false;
    }
  }
  const OMAFIT_PROCESSED_REQUEST_IDS = new Set();
  const OMAFIT_REQUEST_ID_MAX_AGE_MS = 5 * 60 * 1000;
  let OMAFIT_LAST_REQUEST_ID_CLEANUP = 0;
  const OMAFIT_CART_SECTION_IDS = [
    'cart-drawer',
    'cart-icon-bubble',
    'cart-live-region-text',
    'main-cart-items',
    'main-cart-footer'
  ];

  function isValidAddToCartMessage(event) {
    if (!event || !event.data || event.data.type !== 'omafit-add-to-cart-request') {
      return false;
    }
    if (!isOmafitFrameMessage(event)) {
      console.warn('[OmafitCart] Origem não permitida:', event.origin);
      return false;
    }
    var p = event.data.payload && typeof event.data.payload === 'object' ? event.data.payload : event.data;
    var requestId = p && (p.requestId !== undefined ? p.requestId : event.data.requestId);
    if (!p || typeof requestId === 'undefined') {
      console.warn('[OmafitCart] Payload inválido: requestId obrigatório');
      return false;
    }

    var bundle = p.cart_variant_bundle;
    if (Array.isArray(bundle) && bundle.length > 0) {
      var anyVid = bundle.some(function (row) {
        var vid = Number(row && (row.variant_id !== undefined ? row.variant_id : row.id));
        return Number.isFinite(vid) && vid >= 1;
      });
      if (!anyVid) {
        console.warn('[OmafitCart] Payload inválido: cart_variant_bundle sem variant_id válido');
        return false;
      }
      if (p.shop_domain !== undefined && typeof p.shop_domain !== 'string') {
        return false;
      }
      return true;
    }

    if (!p.product || typeof p.product.id === 'undefined' || !p.product.name) {
      console.warn('[OmafitCart] Payload inválido: product.id e product.name obrigatórios');
      return false;
    }
    if (!p.selection || typeof p.selection !== 'object') {
      console.warn('[OmafitCart] Payload inválido: selection obrigatório');
      return false;
    }
    if (p.shop_domain !== undefined && typeof p.shop_domain !== 'string') {
      return false;
    }
    return true;
  }

  function normalizeText(value) {
    if (value == null) return '';
    return String(value).trim().toLowerCase();
  }

  function normalizeSize(size) {
    var n = normalizeText(size);
    if (!n) return '';
    n = n.replace(/(\d+)\s*br\s*$/i, '$1 br');
    const aliasMap = {
      'pp': 'pp', 'p': 'p', 'xs': 'xs', 's': 's', 'm': 'm', 'g': 'g', 'l': 'l', 'gg': 'gg', 'xg': 'xg',
      'xl': 'xl', 'xxl': 'xxl', 'xxxl': 'xxxl',
      '36': '36', '38': '38', '40': '40', '42': '42', '44': '44', '46': '46', '48': '48',
      '36 br': '36', '38 br': '38', '40 br': '40', '42 br': '42', '44 br': '44', '46 br': '46', '48 br': '48'
    };
    return aliasMap[n] || n;
  }

  function extractColorCandidatesFromVariant(variant) {
    const candidates = { optionValues: [], imageUrl: null };
    if (!variant) return candidates;
    [variant.option1, variant.option2, variant.option3].forEach(function (opt) {
      if (opt) candidates.optionValues.push(normalizeText(opt));
    });
    var img = variant.featured_image || variant.featured_image_url;
    if (img && (img.src || img.url)) {
      candidates.imageUrl = normalizeUrl(img.src || img.url) || null;
    }
    return candidates;
  }

  function getVariantsByImageFromProduct(productData, selectionImageUrl) {
    if (!productData || !selectionImageUrl) return [];
    var normalizedSel = normalizeUrl(selectionImageUrl);
    var variantIds = new Set();
    var images = productData.images || productData.media || [];
    images.forEach(function (img) {
      var src = (img.src || img.url || (img.preview_image && img.preview_image.src)) || '';
      if (normalizeUrl(src) === normalizedSel && Array.isArray(img.variant_ids)) {
        img.variant_ids.forEach(function (vid) { variantIds.add(vid); });
      }
    });
    return (productData.variants || []).filter(function (v) { return variantIds.has(v.id); });
  }

  function hexToColorNames(hex) {
    if (!hex || typeof hex !== 'string') return [];
    var h = hex.replace(/^#/, '').toLowerCase();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var map = {
      '000000': ['preto', 'black'], 'ffffff': ['branco', 'white'], 'fff': ['branco', 'white'],
      '808080': ['cinza', 'gray', 'grey'], 'c0c0c0': ['cinza', 'silver'],
      '800000': ['marrom', 'brown'], 'a52a2a': ['marrom', 'brown'],
      'ff0000': ['vermelho', 'red'], 'f00': ['vermelho', 'red'],
      'ffa500': ['laranja', 'orange'], 'ffd700': ['dourado', 'gold'],
      'ffff00': ['amarelo', 'yellow'], 'ff0': ['amarelo', 'yellow'],
      '008000': ['verde', 'green'], '00ff00': ['verde', 'green'],
      '0000ff': ['azul', 'blue'], '00f': ['azul', 'blue'],
      '4b0082': ['indigo'], '8b00ff': ['violeta', 'violet'],
      'ff00ff': ['magenta'], 'f0f': ['magenta'],
      'ffc0cb': ['rosa', 'pink'], 'deb887': ['bege', 'beige'], 'f5f5dc': ['bege', 'beige'],
      'daa520': ['dourado', 'gold'], '000080': ['azul marinho', 'navy']
    };
    return map[h] || [];
  }

  var OMAFIT_SIZE_MESSAGES = {
    pt: {
      unavailable: 'Tamanho indisponível. Escolha outro tamanho.',
      choose: 'Escolha um tamanho antes de adicionar ao carrinho.'
    },
    es: {
      unavailable: 'Talla no disponible. Elige otra talla.',
      choose: 'Elige una talla antes de agregar al carrito.'
    },
    en: {
      unavailable: 'Size unavailable. Please choose another size.',
      choose: 'Choose a size before adding to cart.'
    }
  };

  function omafitSizeMessage(key, language) {
    var lang = String(language || '').trim().toLowerCase().split(/[-_]/)[0];
    var dict = OMAFIT_SIZE_MESSAGES[lang] || OMAFIT_SIZE_MESSAGES.pt;
    return dict[key];
  }

  function resolveVariantFromSelection(productDataOrArg, selectionArg) {
    var productData = productDataOrArg;
    var selection = selectionArg;
    if (productDataOrArg && typeof productDataOrArg === 'object' && productDataOrArg.productData !== undefined) {
      productData = productDataOrArg.productData;
      selection = productDataOrArg.selection || {};
    }
    if (!productData || !Array.isArray(productData.variants) || productData.variants.length === 0) {
      return { variant: null, error: 'Produto sem variantes' };
    }
    selection = selection || {};
    var sizeMessageLanguage = productDataOrArg && typeof productDataOrArg === 'object' && productDataOrArg.language
      ? productDataOrArg.language
      : (selection.language || '');
    var variants = productData.variants;
    var options = productData.options || [];
    var currentVariantContext = getSelectedVariantContext(productData);
    var sizeOptionIndex = options.findIndex(function (o) {
      return isSizeOptionName(typeof o === 'string' ? o : (o && o.name));
    });
    var colorOptionIndex = options.findIndex(function (o) {
      var name = normalizeText(typeof o === 'string' ? o : (o && o.name));
      return name === 'color' || name === 'cor' || name === 'colour' || name === 'couleur';
    });

    var explicitOptionName = selection.variant_option_name || '';
    var requestedSelectedOptions = selection.selected_options && typeof selection.selected_options === 'object'
      ? selection.selected_options
      : {};
    var selectedOptions = Object.assign({}, currentVariantContext.selectedVariantOptions || {}, requestedSelectedOptions);
    var explicitOptionValue = explicitOptionName && selectedOptions[explicitOptionName] !== undefined
      ? selectedOptions[explicitOptionName]
      : '';
    if (!explicitOptionValue) {
      Object.keys(selectedOptions).some(function (key) {
        if (isSizeOptionName(key) && selectedOptions[key] !== undefined && selectedOptions[key] !== null && String(selectedOptions[key]).trim()) {
          explicitOptionValue = selectedOptions[key];
          return true;
        }
        return false;
      });
    }
    var wantedSize = normalizeSize(explicitOptionValue || selection.recommended_size || selection.recommended_size_label);
    var selectionImageUrl = selection.image_url ? normalizeUrl(selection.image_url) : null;
    var selectionColorHex = (selection.color_hex && String(selection.color_hex).trim()) ? String(selection.color_hex).trim().toLowerCase() : null;

    var bySize = variants;
    if (sizeOptionIndex >= 0 && wantedSize) {
      bySize = variants.filter(function (v) {
        var opt = v['option' + (sizeOptionIndex + 1)];
        return normalizeSize(opt) === wantedSize || normalizeText(opt) === wantedSize;
      });
      if (bySize.length === 0) {
        if (selection.size_confirmed === true) {
          // Tamanho confirmado pelo provador não existe neste produto: não cai no tamanho marcado na página.
          return { variant: null, error: omafitSizeMessage('unavailable', sizeMessageLanguage) };
        }
        bySize = variants;
      }
    }
    if (selection.size_confirmed === true && sizeOptionIndex >= 0 && !wantedSize) {
      return { variant: null, error: omafitSizeMessage('choose', sizeMessageLanguage) };
    }

    var byExplicitOptions = [];
    var explicitNonSizeOptionNames = Object.keys(selectedOptions).filter(function (key) {
      return !isSizeOptionName(key) && selectedOptions[key] !== undefined && selectedOptions[key] !== null && String(selectedOptions[key]).trim();
    });

    if (explicitNonSizeOptionNames.length > 0) {
      byExplicitOptions = bySize.filter(function (variant) {
        return explicitNonSizeOptionNames.every(function (optionName) {
          var optionIndex = options.findIndex(function (opt) {
            var candidate = typeof opt === 'string' ? opt : (opt && opt.name);
            return normalizeText(candidate) === normalizeText(optionName);
          });

          if (optionIndex < 0) return true;

          var variantValue = variant['option' + (optionIndex + 1)];
          return normalizeText(variantValue) === normalizeText(selectedOptions[optionName]);
        });
      });

      if (byExplicitOptions.length === 0) {
        byExplicitOptions = bySize;
      }
    }

    var pool = byExplicitOptions.length > 0 ? byExplicitOptions : bySize;

    var byImage = [];
    if (selectionImageUrl && pool.length > 0) {
      byImage = pool.filter(function (v) {
        var c = extractColorCandidatesFromVariant(v);
        return c.imageUrl && c.imageUrl === selectionImageUrl;
      });
      if (byImage.length === 0) {
        var byProductImage = getVariantsByImageFromProduct(productData, selectionImageUrl);
        byImage = pool.filter(function (v) { return byProductImage.some(function (vi) { return vi.id === v.id; }); });
      }
    }

    var byColorHex = [];
    if (byImage.length === 0 && selectionColorHex && colorOptionIndex >= 0 && pool.length > 0) {
      var inferredColorNames = hexToColorNames(selectionColorHex);
      if (inferredColorNames.length > 0) {
        var nameSet = new Set(inferredColorNames.map(normalizeText));
        byColorHex = pool.filter(function (v) {
          var colorVal = v['option' + (colorOptionIndex + 1)];
          return colorVal && nameSet.has(normalizeText(colorVal));
        });
      }
    }

    var chosen = null;
    if (byImage.length > 0) {
      chosen = byImage.find(function (v) { return v.available; }) || byImage[0];
    }
    if (!chosen && byColorHex.length > 0) {
      chosen = byColorHex.find(function (v) { return v.available; }) || byColorHex[0];
    }
    if (!chosen && pool.length > 0) {
      chosen = pool.find(function (v) { return v.available; }) || pool[0];
    }
    if (!chosen && variants.length > 0) {
      chosen = variants.find(function (v) { return v.available; }) || variants[0];
    }

    if (!chosen) {
      return { variant: null, error: 'Nenhuma variante disponível para a seleção' };
    }
    return { variant: chosen, error: null };
  }

  function addToCart(params) {
    var variantId = params.variantId;
    var quantity = Math.max(1, parseInt(params.quantity, 10) || 1);
    var properties = params.properties || {};
    const requestBody = {
      id: variantId,
      quantity: quantity,
      properties: properties,
      sections: OMAFIT_CART_SECTION_IDS,
      sections_url: window.location.pathname || '/'
    };
    return fetch('/cart/add.js', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    })
      .then(function (res) {
        return res.text().then(function (body) {
          console.log('[OmafitCart] /cart/add.js status:', res.status);
          console.log('[OmafitCart] /cart/add.js body:', body);
          var parsed = null;
          try { parsed = body ? JSON.parse(body) : {}; } catch (_) { parsed = {}; }
          if (res.ok) {
            return { success: true, cart: parsed, variantId: variantId };
          }
          var msg = (parsed && (parsed.description || parsed.message)) || ('Erro ao adicionar ao carrinho (HTTP ' + res.status + ')');
          return { success: false, message: msg, status: res.status, body: parsed };
        });
      })
      .catch(function (err) {
        return { success: false, message: 'Erro de rede ao adicionar ao carrinho', debug: { reason: err && err.message } };
      });
  }

  /** Vários itens num único POST (widget try-on em cadeia — PDP + produtos experimentados). */
  function addBulkVariantsToCart(items) {
    var cleaned = (items || [])
      .map(function (it) {
        var id = Number(it && it.id);
        var qty = it.quantity === undefined ? 1 : Math.max(1, parseInt(it.quantity, 10) || 1);
        return { id: id, quantity: qty };
      })
      .filter(function (row) {
        return Number.isFinite(row.id) && row.id >= 1;
      });

    var uniq = [];
    var seen = new Set();
    cleaned.forEach(function (row) {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      uniq.push({ id: row.id, quantity: row.quantity });
    });

    if (!uniq.length) {
      return Promise.resolve({ success: false, message: 'Nenhuma variante válida no pacote' });
    }

    var requestBody = {
      items: uniq,
      sections: OMAFIT_CART_SECTION_IDS,
      sections_url: window.location.pathname || '/'
    };

    return fetch('/cart/add.js', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    })
      .then(function (res) {
        return res.text().then(function (body) {
          console.log('[OmafitCart] bulk /cart/add.js status:', res.status);
          var parsed = null;
          try {
            parsed = body ? JSON.parse(body) : {};
          } catch (_) {
            parsed = {};
          }
          if (res.ok) {
            return { success: true, cart: parsed, variantIds: uniq.map(function (x) { return x.id; }) };
          }
          var msg =
            (parsed && (parsed.description || parsed.message)) ||
            ('Erro ao adicionar ao carrinho (HTTP ' + res.status + ')');
          return { success: false, message: msg, status: res.status, body: parsed };
        });
      })
      .catch(function (err) {
        return {
          success: false,
          message: 'Erro de rede ao adicionar ao carrinho',
          debug: { reason: err && err.message }
        };
      });
  }

  function waitMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function fetchUpdatedCart() {
    for (var attempt = 0; attempt < 3; attempt += 1) {
      try {
        var url = cartSectionRoot() + 'cart.js?_=' + Date.now() + '_' + attempt;
        var res = await fetch(url, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Accept': 'application/json' }
        });
        if (!res.ok) {
          console.warn('[OmafitCart] /cart.js status inválido:', res.status, 'tentativa', attempt + 1);
        } else {
          var cart = await res.json();
          // Em alguns temas o primeiro GET após add ainda pode vir desatualizado.
          if (cart && typeof cart.item_count === 'number' && cart.item_count > 0) return cart;
          if (attempt === 2) return cart || null;
        }
      } catch (e) {
        console.warn('[OmafitCart] Erro ao buscar /cart.js (tentativa ' + (attempt + 1) + '):', e);
      }
      await waitMs(180);
    }
    return null;
  }

  function cartSectionRoot() {
    try {
      var root = window.Shopify && window.Shopify.routes && window.Shopify.routes.root;
      if (typeof root === 'string' && root) return root.charAt(root.length - 1) === '/' ? root : root + '/';
    } catch (_) {}
    return '/';
  }

  /**
   * Sections do carrinho presentes na página: ids fixos conhecidos + qualquer
   * elemento id="shopify-section-..." cujo id contenha "cart" (temas com grupos de
   * sections usam ids como "sections--123__cart-drawer").
   */
  function discoverCartSectionIds() {
    var ids = [];
    function push(id) {
      if (id && ids.indexOf(id) === -1) ids.push(id);
    }
    OMAFIT_CART_SECTION_IDS.forEach(push);
    try {
      var nodes = document.querySelectorAll('[id^="shopify-section-"]');
      Array.prototype.forEach.call(nodes, function (node) {
        var id = String(node.id || '').slice('shopify-section-'.length);
        if (/cart/i.test(id)) push(id);
      });
    } catch (_) {}
    try {
      // Horizon e outros temas guardam o carrinho dentro do cabeçalho.
      var components = document.querySelectorAll('cart-drawer-component, cart-drawer, cart-icon, cart-items-component');
      var ancestors = [];
      function addAncestor(id) {
        if (id && ancestors.indexOf(id) === -1 && ancestors.length < 5) ancestors.push(id);
      }
      Array.prototype.forEach.call(components, function (component) {
        try {
          var section = component.closest ? component.closest('[id^="shopify-section-"]') : null;
          if (section) addAncestor(String(section.id || '').slice('shopify-section-'.length));
          var declared = component.getAttribute ? component.getAttribute('data-section-id') : null;
          if (declared && String(component.tagName || '').toLowerCase() === 'cart-items-component') addAncestor(declared);
        } catch (_) {}
      });
      ancestors.forEach(push);
    } catch (_) {}
    return ids;
  }

  function hasHorizonCart() {
    try {
      return !!document.querySelector('cart-drawer-component, cart-icon, cart-items-component');
    } catch (_) {
      return false;
    }
  }

  function setCartClass(el, name, enabled) {
    if (!el || !el.classList) return;
    if (enabled) el.classList.add(name);
    else el.classList.remove(name);
  }

  /**
   * Horizon: atualiza somente os componentes de carrinho, preservando o restante
   * da section (normalmente o cabeçalho). Só muda cart-drawer--empty depois de
   * substituir o conteúdo da gaveta pelo HTML da section.
   */
  function updateHorizonCartSection(currentSection, nextSection) {
    var changed = false;
    try {
      if (!currentSection || !nextSection || !nextSection.querySelectorAll) return false;
      var drawers = currentSection.querySelectorAll('cart-drawer-component');
      var nextDrawers = nextSection.querySelectorAll('cart-drawer-component');
      Array.prototype.forEach.call(drawers, function (drawer, index) {
        try {
          var nextDrawer = nextDrawers[index];
          if (!nextDrawer) return;
          var dialog = drawer.querySelector('.cart-drawer__dialog');
          var nextDialog = nextDrawer.querySelector('.cart-drawer__dialog');
          if (!dialog || !nextDialog) return;
          dialog.innerHTML = nextDialog.innerHTML;
          setCartClass(dialog, 'cart-drawer--empty', nextDialog.classList.contains('cart-drawer--empty'));
          var labelledBy = nextDialog.getAttribute('aria-labelledby');
          if (labelledBy) dialog.setAttribute('aria-labelledby', labelledBy);
          changed = true;
        } catch (e) {
          console.warn('[OmafitCart] Falha ao atualizar a gaveta do Horizon:', e);
        }
      });

      var icons = currentSection.querySelectorAll('cart-icon');
      var nextIcons = nextSection.querySelectorAll('cart-icon');
      Array.prototype.forEach.call(icons, function (icon, index) {
        try {
          var nextIcon = nextIcons[index];
          if (!nextIcon) return;
          icon.innerHTML = nextIcon.innerHTML;
          setCartClass(icon, 'header-actions__cart-icon--has-cart', nextIcon.classList.contains('header-actions__cart-icon--has-cart'));
          changed = true;
        } catch (_) {}
      });

      var items = currentSection.querySelectorAll('cart-items-component');
      var nextItems = nextSection.querySelectorAll('cart-items-component');
      Array.prototype.forEach.call(items, function (item, index) {
        try {
          if (item.closest && item.closest('cart-drawer-component')) return;
          if (!nextItems[index]) return;
          item.innerHTML = nextItems[index].innerHTML;
          changed = true;
        } catch (_) {}
      });
      // Recalcula as referências internas do Horizon, como ele faz ao receber uma section nova.
      if (changed) {
        Array.prototype.forEach.call(currentSection.querySelectorAll('cart-drawer-component, cart-icon, cart-items-component'), function (component) {
          try {
            if (typeof component.updatedCallback === 'function') component.updatedCallback();
          } catch (_) {}
        });
      }
    } catch (e) {
      console.warn('[OmafitCart] Falha ao atualizar o carrinho do Horizon:', e);
    }
    return changed;
  }

  function sectionInnerHtml(sectionHtml, sectionId) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(sectionHtml, 'text/html');
    var wrapper = doc.getElementById('shopify-section-' + sectionId);
    if (wrapper) return { inner: wrapper.innerHTML, wrapper: wrapper, doc: doc };
    return { inner: (doc.body && doc.body.innerHTML) ? doc.body.innerHTML : sectionHtml, wrapper: null, doc: doc };
  }

  function replaceSectionInDom(sectionId, sectionHtml) {
    if (!sectionHtml || typeof sectionHtml !== 'string') return false;
    try {
      var parsed = sectionInnerHtml(sectionHtml, sectionId);
      var currentSection = document.getElementById('shopify-section-' + sectionId);
      if (currentSection) {
        if (currentSection.querySelector && currentSection.querySelector('cart-drawer-component, cart-icon, cart-items-component')) {
          return updateHorizonCartSection(currentSection, parsed.wrapper);
        }
        // Section descoberta por conter o carrinho (ex.: cabeçalho): não substitui a section inteira.
        if (OMAFIT_CART_SECTION_IDS.indexOf(sectionId) === -1 && !/cart/i.test(sectionId)) {
          if (!parsed.wrapper || !currentSection.querySelectorAll) return false;
          var currentDrawers = currentSection.querySelectorAll('cart-drawer, cart-notification');
          var nextDrawers = parsed.wrapper.querySelectorAll('cart-drawer, cart-notification');
          var changedDrawers = false;
          Array.prototype.forEach.call(currentDrawers, function (drawer, index) {
            if (nextDrawers[index]) {
              drawer.innerHTML = nextDrawers[index].innerHTML;
              changedDrawers = true;
            }
          });
          return changedDrawers;
        }
        currentSection.innerHTML = parsed.inner;
        return true;
      }

      // Fallback para temas que retornam snippet sem wrapper da section.
      var fallbackTargets = {
        'cart-icon-bubble': '#cart-icon-bubble, .cart-count-bubble, [data-cart-icon-bubble]',
        'cart-live-region-text': '#cart-live-region-text, [data-cart-live-region-text]',
        'cart-drawer': 'cart-drawer, #CartDrawer, .drawer--cart, [data-cart-drawer]'
      };
      var targetSelector = fallbackTargets[sectionId];
      if (!targetSelector) return false;
      var target = document.querySelector(targetSelector);
      if (!target) return false;
      target.innerHTML = parsed.inner;
      return true;
    } catch (e) {
      console.warn('[OmafitCart] Falha ao atualizar a section', sectionId, e);
      return false;
    }
  }

  async function fetchCartSections(sectionIds) {
    var sections = {};
    var root = cartSectionRoot();
    // A API de Section Rendering aceita no máximo 5 sections por pedido.
    for (var i = 0; i < sectionIds.length; i += 5) {
      var chunk = sectionIds.slice(i, i + 5);
      try {
        var sectionsParam = chunk.map(function (id) { return encodeURIComponent(id); }).join(',');
        var res = await fetch(root + '?sections=' + sectionsParam + '&_=' + Date.now(), {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Accept': 'application/json' }
        });
        if (!res.ok) {
          console.warn('[OmafitCart] Falha ao buscar sections do carrinho:', res.status);
          continue;
        }
        var data = await res.json();
        if (data && typeof data === 'object') {
          chunk.forEach(function (id) {
            if (typeof data[id] === 'string') sections[id] = data[id];
          });
        }
      } catch (e) {
        console.warn('[OmafitCart] Erro ao buscar sections do carrinho:', e);
      }
    }
    return sections;
  }

  /**
   * Dawn e temas parecidos: entrega as sections ao cart-drawer / cart-notification,
   * que também religa os eventos internos do drawer.
   */
  function renderThemeCartSections(sections) {
    try {
      if (!sections || typeof sections !== 'object') return false;
      var cartUi = document.querySelector('cart-drawer') || document.querySelector('cart-notification');
      if (!cartUi || typeof cartUi.renderContents !== 'function') return false;
      var payload = {};
      Object.keys(sections).forEach(function (id) { payload[id] = sections[id]; });
      // Os componentes do Dawn procuram as sections pelos nomes padrão.
      ['cart-drawer', 'cart-icon-bubble', 'cart-notification-product', 'cart-notification-button'].forEach(function (name) {
        if (payload[name]) return;
        var match = Object.keys(payload).filter(function (id) { return id !== name && id.slice(-(name.length + 2)) === '__' + name; })[0];
        if (match) payload[name] = payload[match];
      });
      if (!payload['cart-drawer'] && !payload['cart-notification-product']) return false;
      // O Dawn lê as sections em parsedState.sections; a resposta do /cart/add.js já vem assim.
      cartUi.renderContents(sections.sections && typeof sections.sections === 'object' ? sections : { sections: payload });
      console.log('[OmafitCart] UI de carrinho atualizada via renderContents do tema.');
      return true;
    } catch (e) {
      console.warn('[OmafitCart] Falha ao usar renderContents do tema:', e);
      return false;
    }
  }

  function renderThemeCartFromResponse(addResponse) {
    if (!addResponse || !addResponse.sections) return false;
    return renderThemeCartSections(addResponse.sections);
  }

  async function refreshThemeCartSections() {
    try {
      var sectionIds = discoverCartSectionIds();
      var sections = await fetchCartSections(sectionIds);
      var replacedCount = 0;
      sectionIds.forEach(function (id) {
        if (sections[id] && replaceSectionInDom(id, sections[id])) replacedCount += 1;
      });
      console.log('[OmafitCart] Section Rendering aplicado. Sections atualizadas:', replacedCount);
      return sections;
    } catch (e) {
      console.warn('[OmafitCart] Erro ao aplicar Section Rendering API:', e);
      return null;
    }
  }

  /**
   * Horizon 3.3.1: assets/events.js, CartAddEvent / CartUpdateEvent.
   * cart-icon lê detail.data.itemCount; cart-items-component lê detail.data.sections[sectionId].
   */
  function dispatchHorizonCartUpdate(cart, sections) {
    try {
      if (!hasHorizonCart() || !cart || typeof cart.item_count !== 'number') return false;
      var relevant = {};
      if (sections && typeof sections === 'object') {
        var components = document.querySelectorAll('cart-drawer-component, cart-icon, cart-items-component');
        Array.prototype.forEach.call(components, function (component) {
          try {
            var section = component.closest ? component.closest('[id^="shopify-section-"]') : null;
            var id = section ? String(section.id || '').slice('shopify-section-'.length) : '';
            if (id && typeof sections[id] === 'string') relevant[id] = sections[id];
            var declared = component.getAttribute ? component.getAttribute('data-section-id') : null;
            if (declared && typeof sections[declared] === 'string') relevant[declared] = sections[declared];
          } catch (_) {}
        });
      }
      document.dispatchEvent(new CustomEvent('cart:update', {
        bubbles: true,
        detail: {
          resource: cart,
          sourceId: 'omafit-widget',
          data: {
            source: 'omafit-widget',
            itemCount: cart.item_count,
            sections: relevant
          }
        }
      }));
      return true;
    } catch (e) {
      console.warn('[OmafitCart] Falha ao avisar o tema Horizon:', e);
      return false;
    }
  }

  function updateHorizonCartBubble(cart) {
    try {
      if (!cart || typeof cart.item_count !== 'number') return 0;
      var count = cart.item_count;
      var updated = 0;
      Array.prototype.forEach.call(document.querySelectorAll('.cart-bubble__text-count'), function (node) {
        try {
          node.textContent = count < 100 ? String(count) : '';
          setCartClass(node, 'hidden', count === 0);
          updated += 1;
        } catch (_) {}
      });
      Array.prototype.forEach.call(document.querySelectorAll('.cart-bubble'), function (bubble) {
        try {
          setCartClass(bubble, 'visually-hidden', count === 0);
          Array.prototype.forEach.call(bubble.querySelectorAll('.cart-bubble__text > .visually-hidden'), function (label) {
            var text = String(label.textContent || '');
            if (/\d+\s*$/.test(text)) {
              label.textContent = text.replace(/\d+(\s*)$/, function (_, space) { return String(count) + space; });
            } else if (text.trim()) {
              label.textContent = text + ' ' + String(count);
            }
          });
        } catch (_) {}
      });
      Array.prototype.forEach.call(document.querySelectorAll('cart-icon'), function (icon) {
        try { setCartClass(icon, 'header-actions__cart-icon--has-cart', count > 0); } catch (_) {}
      });
      return updated;
    } catch (e) {
      console.warn('[OmafitCart] Falha ao atualizar o contador do Horizon:', e);
      return 0;
    }
  }

  /**
   * Atualiza contador do cabeçalho e drawer depois de adicionar. Melhor esforço:
   * sempre busca /cart.js e as sections do carrinho, mesmo quando o tema já
   * renderizou pela resposta do /cart/add.js. Nunca lança erro.
   */
  async function refreshThemeCartAfterAdd(addResponse) {
    var cart = null;
    try {
      try {
        renderThemeCartFromResponse(addResponse);
      } catch (_) {}
      try {
        cart = await fetchUpdatedCart();
      } catch (_) {
        cart = null;
      }
      var addCart = addResponse && typeof addResponse.item_count === 'number' ? addResponse : null;
      var countSource = cart && typeof cart.item_count === 'number' ? cart : addCart;
      var sections;
      if (hasHorizonCart()) {
        // O próprio Horizon redesenha a gaveta ao receber cart:update; o DOM abaixo é a reserva.
        sections = await fetchCartSections(discoverCartSectionIds());
        dispatchHorizonCartUpdate(countSource, sections);
        if (sections) {
          Object.keys(sections).forEach(function (id) {
            if (sections[id]) replaceSectionInDom(id, sections[id]);
          });
        }
        updateHorizonCartBubble(countSource);
      } else {
        sections = await refreshThemeCartSections();
      }
      if (sections) renderThemeCartSections(sections);
      updateThemeCartCountBadges(countSource);
      notifyThemeCartUpdate(countSource);
      dispatchCartUpdatedEvents(countSource);
    } catch (e) {
      console.warn('[OmafitCart] Falha ao atualizar o carrinho do tema:', e);
    }
    return cart;
  }

  function notifyThemeCartUpdate(cart) {
    try {
      if (window.Shopify && typeof window.Shopify.onCartUpdate === 'function') {
        window.Shopify.onCartUpdate(cart || null);
        console.log('[OmafitCart] Shopify.onCartUpdate disparado.');
      }
    } catch (e) {
      console.warn('[OmafitCart] Erro ao disparar Shopify.onCartUpdate:', e);
    }
  }

  /**
   * Atualiza o número do carrinho no cabeçalho do tema. Melhor esforço:
   * temas sem esses elementos simplesmente não mudam, e erros são ignorados.
   */
  function updateThemeCartCountBadges(cart) {
    try {
      if (!cart || typeof cart.item_count !== 'number') return 0;
      var count = cart.item_count;
      var updated = 0;
      var textSelectors = [
        '.cart-count-bubble span[aria-hidden="true"]',
        '[data-cart-count]',
        '[data-cart-item-count]',
        '[data-header-cart-count]',
        '.cart-count',
        '.cart-count__count',
        '.js-cart-count',
        '.header__cart-count',
        '.site-header__cart-count',
        '.cart-link__bubble-num',
        '#CartCount',
        '#cart-count',
        '#CartCount span',
        '.cart-link__bubble'
      ];
      var seen = [];
      textSelectors.forEach(function (selector) {
        var nodes;
        try { nodes = document.querySelectorAll(selector); } catch (_) { return; }
        Array.prototype.forEach.call(nodes, function (node) {
          try {
            if (seen.indexOf(node) !== -1) return;
            // Não sobrescreve contêineres que têm outros elementos dentro (ícones, etc.).
            if (node.children && node.children.length > 0 && !node.querySelector('span')) return;
            if (node.children && node.children.length > 0) return;
            seen.push(node);
            node.textContent = String(count);
            if (count > 0) {
              node.classList.remove('hidden');
              node.removeAttribute('hidden');
              if (node.parentElement && node.parentElement.classList.contains('cart-count-bubble')) {
                node.parentElement.classList.remove('hidden');
              }
            }
            updated += 1;
          } catch (_) { /* ignora */ }
        });
      });

      // Dawn e temas parecidos: quando o carrinho estava vazio, a bolha não existe no HTML.
      if (count > 0 && !document.querySelector('.cart-count-bubble')) {
        var bubbleHost = document.querySelector('#cart-icon-bubble');
        if (bubbleHost) {
          var bubble = document.createElement('div');
          bubble.className = 'cart-count-bubble';
          var visible = document.createElement('span');
          visible.setAttribute('aria-hidden', 'true');
          visible.textContent = String(count);
          bubble.appendChild(visible);
          bubbleHost.appendChild(bubble);
          updated += 1;
        }
      }
      console.log('[OmafitCart] Contador do carrinho atualizado em', updated, 'elemento(s):', count);
      return updated;
    } catch (e) {
      console.warn('[OmafitCart] Não foi possível atualizar o contador do carrinho:', e);
      return 0;
    }
  }

  function dispatchCartUpdatedEvents(cart) {
    var detail = { source: 'omafit_tryon', cart: cart || null };
    var eventNames = [
      'cart:refresh',
      'cart:updated',
      'cart-updated',
      'cart:change',
      'theme:cart:refresh'
    ];
    eventNames.forEach(function (name) {
      try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (_) {}
      try { window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (_) {}
    });
    console.log('[OmafitCart] Eventos de atualização de carrinho disparados:', eventNames);
  }

  function openCartDrawerIfRequested(shouldOpenDrawer) {
    if (!shouldOpenDrawer) return;
    try {
      document.dispatchEvent(new CustomEvent('cart:open', { detail: { source: 'omafit_tryon' } }));
      document.dispatchEvent(new CustomEvent('cart-drawer:open', { detail: { source: 'omafit_tryon' } }));
      window.dispatchEvent(new CustomEvent('cart:open', { detail: { source: 'omafit_tryon' } }));
      window.dispatchEvent(new CustomEvent('cart-drawer:open', { detail: { source: 'omafit_tryon' } }));
    } catch (_) {}

    var drawerToggle = document.querySelector(
      '[data-cart-drawer-toggle], [data-cart-toggle], .js-cart-toggle, button[aria-controls*="CartDrawer"], button[aria-label*="cart"], button[aria-label*="Cart"]'
    );
    if (drawerToggle && typeof drawerToggle.click === 'function') {
      drawerToggle.click();
      console.log('[OmafitCart] Drawer de carrinho aberto via toggle do tema.');
      return;
    }
    console.log('[OmafitCart] Solicitação para abrir drawer enviada, sem toggle detectado.');
  }

  function postResultToIframe(targetWindow, targetOrigin, resultPayload) {
    if (!targetWindow || !targetWindow.postMessage) return;
    var payload = resultPayload && typeof resultPayload === 'object' ? resultPayload : {};
    var finalMessage = {
      type: 'omafit-add-to-cart-result',
      payload: {
        requestId: payload.requestId,
        success: !!payload.success,
        message: payload.message || '',
        cart: payload.cart,
        variantId: payload.variantId,
        debug: payload.debug
      }
    };
    console.log('[OmafitCart] resultado enviado iframe:', finalMessage);
    try {
      targetWindow.postMessage(finalMessage, omafitReplyOrigin(targetOrigin));
    } catch (e) {
      console.warn('[OmafitCart] Erro ao enviar resultado ao iframe:', e);
    }
  }

  async function fetchProductWithVariants() {
    const info = getProductInfo();
    const handle = (info.productHandle || '').trim();
    if (!handle) return null;
    try {
      const res = await fetch('/products/' + encodeURIComponent(handle) + '.js');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.warn('[OmafitCart] Erro ao buscar produto:', e);
      return null;
    }
  }

  window.addEventListener('message', async function (event) {
    if (event && event.data && event.data.type === 'omafit-device-id-adopt') {
      if (!isOmafitFrameMessage(event)) return;
      adoptOmafitShopperDeviceId(event.data.deviceId);
      if (OMAFIT_DEBUG) {
        console.log('🆔 Shopper device id adoptado da loja iframe:', event.data.deviceId);
      }
      return;
    }

    /** Widget no iframe pede galeria completa — só a página do produto (mesma origem) acede a product.js/DOM. */
    if (event && event.data && event.data.type === 'omafit-request-product-images') {
      if (!isOmafitFrameMessage(event)) return;
      var reqHandle =
        (event.data.handle && String(event.data.handle).trim()) ||
        (window.location.pathname.split('/products/')[1] || '').split('/')[0];
      try {
        var galleryImgs = await getOnlyProductImages(reqHandle);
        if (event.source && event.source.postMessage && Array.isArray(galleryImgs) && galleryImgs.length > 0) {
          event.source.postMessage(
            { type: 'omafit-product-images', images: galleryImgs },
            omafitReplyOrigin(event.origin)
          );
          console.log('[Omafit] Galeria enviada ao widget (pedido do iframe):', galleryImgs.length);
        }
      } catch (_galleryErr) {
        /* non-blocking */
      }
      return;
    }

    /** Carrinho AR (variant id): iframe Netlify não pode `fetch` cross-origin a `/cart/add.js`. */
    if (event && event.data && event.data.type === 'omafit-ar-cart-add-variant') {
      if (!isOmafitFrameMessage(event)) {
        console.warn('[OmafitCart] AR cart: origem não permitida:', event.origin);
        return;
      }
      var arP = event.data.payload && typeof event.data.payload === 'object' ? event.data.payload : {};
      var arReqId = arP.requestId != null ? String(arP.requestId) : '';
      var arVid = Number(arP.variantId);
      var arQty = arP.quantity === undefined ? 1 : Math.max(1, parseInt(arP.quantity, 10) || 1);
      var arReply = function (ok, msg) {
        try {
          if (event.source && event.source.postMessage) {
            event.source.postMessage(
              {
                type: 'omafit-ar-cart-add-result',
                requestId: arReqId,
                success: !!ok,
                message: msg || ''
              },
              omafitReplyOrigin(event.origin)
            );
          }
        } catch (eAr) {
          console.warn('[OmafitCart] AR cart: resposta ao iframe falhou', eAr);
        }
      };
      if (!arReqId || !Number.isFinite(arVid) || arVid < 1) {
        arReply(false, 'payload_inválido');
        return;
      }
      var arAdd = await addToCart({ variantId: arVid, quantity: arQty, properties: {} });
      if (arAdd.success) {
        var arUpdatedCart = await refreshThemeCartAfterAdd(arAdd.cart);
        arReply(true, '');
      } else {
        arReply(false, arAdd.message || 'Erro ao adicionar ao carrinho');
      }
      return;
    }

    if (!isValidAddToCartMessage(event)) return;

    var payload = event.data.payload && typeof event.data.payload === 'object' ? event.data.payload : event.data;
    var requestId = payload.requestId !== undefined ? payload.requestId : event.data.requestId;
    var source = event.source;
    var origin = event.origin;

    if (OMAFIT_PROCESSED_REQUEST_IDS.has(requestId)) {
      console.log('[OmafitCart] Requisição duplicada ignorada:', requestId);
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: 'Requisição duplicada',
        debug: { reason: 'idempotency' }
      });
      return;
    }
    if (Date.now() - OMAFIT_LAST_REQUEST_ID_CLEANUP > OMAFIT_REQUEST_ID_MAX_AGE_MS) {
      OMAFIT_PROCESSED_REQUEST_IDS.clear();
      OMAFIT_LAST_REQUEST_ID_CLEANUP = Date.now();
    }
    OMAFIT_PROCESSED_REQUEST_IDS.add(requestId);

    var metadata = payload.metadata || {};
    var shouldOpenDrawer = !!(payload.open_cart_drawer || metadata.open_cart_drawer);

    const bundleRaw = payload.cart_variant_bundle;
    if (Array.isArray(bundleRaw) && bundleRaw.length > 0) {
      var bulkLines = bundleRaw
        .map(function (row) {
          var vid = Number(row.variant_id !== undefined ? row.variant_id : row.id);
          var qty = row.quantity === undefined ? 1 : Math.max(1, parseInt(row.quantity, 10) || 1);
          return { id: vid, quantity: qty };
        })
        .filter(function (row) {
          return Number.isFinite(row.id) && row.id >= 1;
        });

      var uniqBulk = [];
      var seenBulk = new Set();
      bulkLines.forEach(function (row) {
        if (seenBulk.has(row.id)) return;
        seenBulk.add(row.id);
        uniqBulk.push(row);
      });

      if (!uniqBulk.length) {
        postResultToIframe(source, origin, {
          requestId: requestId,
          success: false,
          message: 'Pacote de variantes inválido',
          debug: { reason: 'bundle_resolve_empty' }
        });
        return;
      }

      var bulkAddResult = await addBulkVariantsToCart(uniqBulk);

      if (bulkAddResult.success) {
        var updatedBulkCart = await refreshThemeCartAfterAdd(bulkAddResult.cart);
        openCartDrawerIfRequested(shouldOpenDrawer);
        postResultToIframe(source, origin, {
          requestId: requestId,
          success: true,
          message: 'Adicionado ao carrinho',
          cart: updatedBulkCart || bulkAddResult.cart,
          variantIds: bulkAddResult.variantIds || uniqBulk.map(function (x) { return x.id; })
        });
      } else {
        postResultToIframe(source, origin, {
          requestId: requestId,
          success: false,
          message: bulkAddResult.message || 'Erro ao adicionar pacote ao carrinho',
          debug: bulkAddResult.body ? { body: bulkAddResult.body } : bulkAddResult.debug
        });
      }
      return;
    }

    const selection = payload.selection || {};
    const quantity = payload.quantity === undefined ? 1 : Math.max(0, parseInt(payload.quantity, 10) || 1);
    const shopDomain = payload.shop_domain;

    console.log('[OmafitCart] Add-to-cart solicitado:', requestId, payload.product);

    var productData = await fetchProductWithVariants();
    if (!productData) {
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: 'Produto não encontrado na página atual',
        debug: { reason: 'product_fetch' }
      });
      return;
    }

    var payloadProductId = String(payload.product.id || '').replace(/^.*\/(\d+)$/, '$1');
    var currentProductId = String(productData.id || '').replace(/^.*\/(\d+)$/, '$1');
    if (payloadProductId && currentProductId && payloadProductId !== currentProductId) {
      console.warn('[OmafitCart] product.id do payload não corresponde ao produto da página:', payloadProductId, 'vs', currentProductId);
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: 'Produto da solicitação não corresponde à página atual',
        debug: { reason: 'product_mismatch' }
      });
      return;
    }

    var resolved = resolveVariantFromSelection({
      productData: productData,
      selection: selection,
      language:
        normalizeLanguageTag(metadata.language) ||
        normalizeLanguageTag(OMAFIT_CONFIG.adminLocale) ||
        normalizeLanguageTag(detectStoreLanguage()) ||
        ''
    });
    if (resolved.error || !resolved.variant) {
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: resolved.error || 'Variante não encontrada',
        debug: { reason: 'variant_resolution' }
      });
      return;
    }

    var variantId = resolved.variant.id;
    console.log('[OmafitCart] variantId final:', variantId);
    // Não enviar metadados internos como line item properties do Shopify,
    // para evitar exibição no carrinho/checkout.
    var properties = {};
    var cartLanguage =
      normalizeLanguageTag(metadata.language) ||
      normalizeLanguageTag(OMAFIT_CONFIG.adminLocale) ||
      normalizeLanguageTag(detectStoreLanguage()) ||
      '';

    if (resolved.variant.available === false) {
      var unavailableMessage =
        cartLanguage === 'es'
          ? 'La variante seleccionada está agotada.'
          : cartLanguage === 'en'
            ? 'The selected variant is sold out.'
            : 'A variante selecionada está esgotada.';
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: unavailableMessage,
        variantId: variantId,
        variant_status: 'sold_out',
        inventory_status: 'unavailable',
        debug: {
          reason: 'variant_unavailable',
          variantTitle: resolved.variant.title || ''
        }
      });
      return;
    }

    var addResult = await addToCart({ variantId: variantId, quantity: quantity || 1, properties: properties });

    if (addResult.success) {
      var updatedCart = await refreshThemeCartAfterAdd(addResult.cart);
      openCartDrawerIfRequested(shouldOpenDrawer);
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: true,
        message: 'Adicionado ao carrinho',
        cart: updatedCart || addResult.cart,
        variantId: variantId
      });
    } else {
      postResultToIframe(source, origin, {
        requestId: requestId,
        success: false,
        message: addResult.message || 'Erro ao adicionar ao carrinho',
        variantId: variantId,
        debug: addResult.debug || (addResult.body ? { body: addResult.body } : undefined)
      });
    }
  });

  function bindOmafitCta(el) {
    if (!el || el.getAttribute('data-omafit-bound') === '1') return;
    el.setAttribute('data-omafit-bound', '1');
    el.addEventListener('pointerenter', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    el.addEventListener('mouseenter', function () {
      omafitTryOnPreconnect();
    });
    el.addEventListener('touchstart', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    el.addEventListener('pointerdown', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    el.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      window.__OMAFIT_OPEN_WHEN_READY = false;
      if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) return;
      if (typeof window.openOmafitModal === 'function') window.openOmafitModal();
    });
  }

  function readLiquidStorefrontConfig() {
    var node = document.getElementById('omafit-storefront-config');
    if (!node || !node.textContent || !String(node.textContent).trim()) return null;
    var raw;
    try {
      raw = JSON.parse(node.textContent);
    } catch (e) {
      return null;
    }
    if (!raw || typeof raw !== 'object') return null;
    var rootElement = document.getElementById('omafit-widget-root');
    var shopNameFromRoot = rootElement && rootElement.dataset ? rootElement.dataset.shopName || '' : '';
    var primary = raw.primaryColor || '#810707';
    var excluded = Array.isArray(raw.excludedCollections) ? raw.excludedCollections : [];
    var handles =
      rootElement && rootElement.dataset && rootElement.dataset.collectionHandles
        ? rootElement.dataset.collectionHandles.split(',').map(function (item) { return item.trim(); }).filter(Boolean)
        : [];
    var current = rootElement && rootElement.dataset ? rootElement.dataset.collectionHandle || '' : '';
    var excludedHit =
      handles.some(function (handle) { return excluded.indexOf(handle) !== -1; }) ||
      (!!current && excluded.indexOf(current) !== -1);
    var embed =
      String(raw.embedPosition || '').toLowerCase() === 'above_buy_buttons'
        ? 'above_buy_buttons'
        : 'below_buy_buttons';
    var cta = String(raw.ctaType || '').toLowerCase() === 'button' ? 'button' : 'link';
    var radius = Number(raw.ctaButtonBorderRadius);
    return {
      publicId: raw.publicId || 'wgt_pub_default',
      linkText: raw.linkText || 'Experimentar virtualmente',
      storeName: shopNameFromRoot || raw.storeName || '',
      storeLogo: raw.storeLogo || '',
      fontFamily: 'inherit',
      colors: {
        primary: primary,
        background: '#ffffff',
        text: primary,
        overlay: primary + 'CC'
      },
      adminLocale: raw.adminLocale || '',
      shopDomain: (rootElement && rootElement.dataset && rootElement.dataset.shopDomain) || raw.shopDomain || '',
      widgetEnabled: raw.widgetEnabled !== false && raw.isActive !== false && !excludedHit,
      isActive: raw.isActive !== false,
      excludedCollections: excluded,
      embedPosition: embed,
      ctaType: cta,
      ctaButtonBorderRadius: Number.isFinite(radius) ? radius : null,
      fontMode: String(raw.fontMode || raw.font_mode || '').trim().toLowerCase() === 'omafit' ? 'omafit' : 'store',
      font_mode: String(raw.fontMode || raw.font_mode || '').trim().toLowerCase() === 'omafit' ? 'omafit' : 'store',
      tryonLayout: raw.tryonLayout === 'hero' || raw.tryonLayout === 'sidebar' ? raw.tryonLayout : 'default',
      tryonLayoutBackgroundImage: raw.tryonLayoutBackgroundImage || '',
      tryon_layout_background_image: raw.tryonLayoutBackgroundImage || '',
      billingPlan: raw.billingPlan || null,
      stylistModeEnabled: !!raw.stylistModeEnabled,
      fromLiquid: true
    };
  }

  function jsonForInlineScript(value) {
    return JSON.stringify(value == null ? '' : value).replace(/</g, '\\u003c');
  }

  function buildOmafitStorefrontSrcdoc(widgetUrl, widgetPath, fontStack, bootstrapConfig) {
    var root = document.getElementById('omafit-widget-root');
    var jsUrl = (root && root.getAttribute('data-storefront-js')) || '';
    var cssUrl = (root && root.getAttribute('data-storefront-css')) || '';
    var arUrl = (root && root.getAttribute('data-ar-module')) || '';
    if (!jsUrl) throw new Error('Omafit: bundle da vitrine ausente');
    var search = String(widgetUrl || '');
    if (search && search.charAt(0) !== '?') {
      var qIndex = search.indexOf('?');
      search = qIndex >= 0 ? search.slice(qIndex) : '';
    }
    return (
      '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
      '<meta http-equiv="Permissions-Policy" content="camera=*, microphone=*, fullscreen=*">' +
      (function () {
        var rawFont = fontStack ? String(fontStack).trim().replace(/[<>]/g, '') : '';
        if (!rawFont || rawFont === 'inherit') {
          return '<style>html,body,#root{width:100%;height:100%;margin:0;padding:0}body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif}</style>';
        }
        if (rawFont.indexOf(',') === -1) {
          var googleName = rawFont.replace(/ /g, '+');
          var escaped = rawFont.replace(/'/g, "\\'");
          return (
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=' +
            googleName +
            ':wght@300;400;500;600;700&display=swap">' +
            '<style>html,body,#root{width:100%;height:100%;margin:0;padding:0}html,body,#root,#root *{font-family:\'' +
            escaped +
            '\',sans-serif !important}</style>'
          );
        }
        return (
          '<style>html,body,#root{width:100%;height:100%;margin:0;padding:0}html,body,#root,#root *{font-family:' +
          rawFont +
          ' !important}</style>'
        );
      })() +
      (cssUrl ? '<link rel="stylesheet" href="' + String(cssUrl).replace(/"/g, '') + '">' : '') +
      '</head><body><div id="root"></div><script>' +
      'window.__OMAFIT_SEARCH__=' + jsonForInlineScript(search) + ';' +
      'window.__OMAFIT_PATH__=' + jsonForInlineScript(widgetPath || '/widget') + ';' +
      'window.__OMAFIT_BOOTSTRAP__=' + jsonForInlineScript(bootstrapConfig || null) + ';' +
      'window.__OMAFIT_AR_MODULE_URL__=' + jsonForInlineScript(arUrl) + ';' +
      'window.__OMAFIT_WIDGET_API_BASE__=' + jsonForInlineScript('/apps/omafit') + ';' +
      '</script><script type="module" src="' + String(jsUrl).replace(/"/g, '') + '"></script></body></html>'
    );
  }

  // Criar o link do widget
  function createOmafitLink() {
    const link = document.createElement('a');
    link.href = 'javascript:void(0);';
    link.className = 'omafit-try-on-link';
    link.textContent = OMAFIT_CONFIG?.linkText || 'Experimentar virtualmente';

    // Estilos do link usando a cor primária
    const primaryColor = OMAFIT_CONFIG?.colors?.primary || OMAFIT_CONFIG?.colors?.text || '#810707';
    link.style.fontFamily = OMAFIT_CONFIG?.fontFamily || 'inherit';
    link.style.fontSize = 'inherit';
    link.style.fontWeight = 'inherit';
    link.style.lineHeight = 'inherit';
    link.style.color = primaryColor;
    link.style.textDecoration = 'underline';
    link.style.textDecorationColor = primaryColor;
    link.style.textUnderlineOffset = '3px';
    link.style.cursor = 'pointer';
    link.style.transition = 'all 0.2s ease';
    link.style.display = 'inline-block';

    link.addEventListener('mouseenter', function () {
      this.style.opacity = '0.7';
      this.style.textDecorationThickness = '2px';
      omafitTryOnPreconnect();
    });
    link.addEventListener('pointerenter', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    link.addEventListener('touchstart', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    link.addEventListener('pointerdown', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    link.addEventListener('mouseleave', function () {
      this.style.opacity = '1';
      this.style.textDecorationThickness = '1px';
    });

    link.addEventListener('click', function (e) {
      e.preventDefault();
      if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) return;
      if (typeof window.openOmafitModal === 'function') {
        window.openOmafitModal();
      }
    });

    return link;
  }

  var OMAFIT_COLLECTION_TYPE_P = null;

  function prefetchOmafitCollectionType(shopDomain, collectionHandle, productHandle) {
    if (OMAFIT_COLLECTION_TYPE_P) return OMAFIT_COLLECTION_TYPE_P;
    var root = document.getElementById('omafit-widget-root');
    var shop = shopDomain || (root && root.getAttribute('data-shop-domain')) || '';
    var coll = collectionHandle || (root && root.getAttribute('data-collection-handle')) || '';
    var product = productHandle || (root && root.getAttribute('data-product-handle')) || '';
    if (!product) {
      product = (window.location.pathname.split('/products/')[1] || '').split('/')[0] || '';
    }
    OMAFIT_COLLECTION_TYPE_P = fetchCollectionType(shop, coll, product);
    return OMAFIT_COLLECTION_TYPE_P;
  }

  function omafitSiblingAsset(fileName) {
    var root = document.getElementById('omafit-widget-root');
    var jsUrl = root && root.getAttribute('data-storefront-js');
    if (!jsUrl) return '';
    return String(jsUrl).replace(/omafit-storefront\.js(\?|$)/, fileName + '$1');
  }

  function omafitTryOnPreconnect() {
    var root = document.getElementById('omafit-widget-root');
    if (!root || root.getAttribute('data-omafit-assets-preloaded') === '1') return;
    var jsUrl = root.getAttribute('data-storefront-js');
    var cssUrl = root.getAttribute('data-storefront-css');
    if (!jsUrl) return;
    root.setAttribute('data-omafit-assets-preloaded', '1');
    var assets = [
      { href: jsUrl, rel: 'modulepreload' },
      { href: omafitSiblingAsset('omafit-storefront-WidgetPage.js'), rel: 'modulepreload' },
      { href: omafitSiblingAsset('omafit-storefront-useTryonMobileFullscreenChrome.js'), rel: 'modulepreload' },
      { href: omafitSiblingAsset('omafit-storefront-ShoeARWidgetPage.js'), rel: 'modulepreload' }
    ];
    if (cssUrl) {
      assets.push({ href: cssUrl, rel: 'preload', as: 'style' });
    }
    assets.forEach(function (asset) {
      if (!asset.href) return;
      var link = document.createElement('link');
      link.rel = asset.rel;
      link.href = asset.href;
      if (asset.as) link.as = asset.as;
      link.setAttribute('data-omafit-preload', 'storefront');
      document.head.appendChild(link);
    });
    prefetchOmafitCollectionType();
  }

  /** Botão pill com texto (logo só dentro do widget). */
  function createOmafitButton() {
    const primaryColor = OMAFIT_CONFIG?.colors?.primary || OMAFIT_CONFIG?.colors?.text || '#810707';
    const label = OMAFIT_CONFIG?.linkText || 'Experimentar virtualmente';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'omafit-try-on-cta omafit-try-on-cta-button';
    btn.setAttribute('aria-label', label);
    btn.style.fontFamily = OMAFIT_CONFIG?.fontFamily || 'inherit';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.gap = '10px';
    btn.style.padding = '12px 22px';
    var cfgBorderRadius = Number(OMAFIT_CONFIG && OMAFIT_CONFIG.ctaButtonBorderRadius);
    btn.style.borderRadius =
      Number.isFinite(cfgBorderRadius) && cfgBorderRadius >= 0
        ? String(cfgBorderRadius) + 'px'
        : '9999px';
    btn.style.border = '2px solid ' + primaryColor;
    btn.style.background = '#ffffff';
    btn.style.color = primaryColor;
    btn.style.cursor = 'pointer';
    btn.style.fontSize = '15px';
    btn.style.fontWeight = '600';
    btn.style.lineHeight = '1.25';
    btn.style.boxShadow = '0 1px 3px rgba(0,0,0,0.08)';
    btn.style.transition = 'opacity 0.2s ease, transform 0.15s ease';
    btn.style.maxWidth = '100%';

    const span = document.createElement('span');
    span.textContent = label;
    span.style.textAlign = 'center';
    btn.appendChild(span);

    btn.addEventListener('mouseenter', function () {
      btn.style.opacity = '0.9';
      btn.style.transform = 'translateY(-1px)';
      omafitTryOnPreconnect();
    });
    btn.addEventListener('pointerenter', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    btn.addEventListener('touchstart', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    btn.addEventListener('pointerdown', function () {
      omafitTryOnPreconnect();
    }, { passive: true });
    btn.addEventListener('mouseleave', function () {
      btn.style.opacity = '1';
      btn.style.transform = 'none';
    });
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) return;
      if (typeof window.openOmafitModal === 'function') {
        window.openOmafitModal();
      }
    });

    return btn;
  }

  function createOmafitCta() {
    const mode = String(OMAFIT_CONFIG?.ctaType || OMAFIT_CONFIG?.cta_type || '').trim().toLowerCase();
    if (mode === 'button') return createOmafitButton();
    return createOmafitLink();
  }

  // Inserir CTA do widget (link ou botão) na página de produto
  function insertOmafitLinkUnderAddToCart() {
    if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) {
      removeClothingOmafitUi();
      console.log('Omafit: widget de roupa omitido (AR óculos sem GLB).');
      return;
    }
    if (!OMAFIT_CONFIG) {
      console.error('Omafit: configuração não carregada, não é possível inserir link');
      // Usar configuração padrão
      OMAFIT_CONFIG = {
        linkText: 'Experimentar virtualmente',
        colors: { primary: '#810707', text: '#810707' },
        fontFamily: 'inherit',
        shopDomain: '',
        embedPosition: 'below_buy_buttons',
        ctaType: 'link'
      };
    }
    syncAdminBrandingToWidgetRoot(OMAFIT_CONFIG);

    var existingWidget = document.querySelector('.omafit-widget');
    var reusePrerendered = false;
    if (existingWidget) {
      existingWidget.querySelectorAll('.omafit-try-on-link, .omafit-try-on-cta').forEach(function (el) {
        bindOmafitCta(el);
      });
      var alreadyPlaced = existingWidget.getAttribute('data-omafit-placed') === '1';
      var prerendered = existingWidget.getAttribute('data-omafit-prerendered') === '1';
      if (alreadyPlaced || !prerendered) {
        console.log('✅ Widget Omafit já existe na página');
        return;
      }
      reusePrerendered = true;
      existingWidget.style.opacity = '1';
      existingWidget.style.height = '';
      existingWidget.style.overflow = '';
    }

    const embedPos =
      String(OMAFIT_CONFIG.embedPosition || OMAFIT_CONFIG.embed_position || '')
        .trim()
        .toLowerCase() === 'above_buy_buttons'
        ? 'above_buy_buttons'
        : 'below_buy_buttons';

    // Tentar alguns seletores comuns de botão de carrinho
    const addToCartSelectors = [
      'button[name="add"]',
      'button[type="submit"][name="add"]',
      '.product-form__submit',
      'form[action*="/cart/add"] button[type="submit"]',
      'form[action*="/cart/add"] input[type="submit"]',
      '[name="add"]',
      'button[data-add-to-cart]',
      '.btn--add-to-cart',
      '.product-form__cart-submit',
      'button.product-form__cart-submit'
    ];

    // Seletores comuns do botão/contêiner "Compre já" (dynamic checkout)
    const buyNowSelectors = [
      '.shopify-payment-button',
      '.shopify-payment-button__button',
      'shopify-buy-it-now-button',
      '[data-shopify="payment-button"]'
    ];

    function findFirstVisible(selectors, root) {
      const scope = root || document;
      for (const sel of selectors) {
        const el = scope.querySelector(sel);
        if (el && el.offsetParent !== null) return { element: el, selector: sel };
      }
      return null;
    }

    let addToCartButton = null;
    for (const sel of addToCartSelectors) {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetParent !== null) { // Verificar se está visível
        addToCartButton = btn;
        console.log('✅ Botão encontrado com seletor:', sel);
        break;
      }
    }

    var container;
    if (reusePrerendered) {
      container = existingWidget;
    } else {
      container = document.createElement('div');
      container.className = 'omafit-widget';
      container.style.textAlign = 'center';
      if (embedPos === 'above_buy_buttons') {
        container.style.marginTop = '0';
        container.style.marginBottom = '16px';
      } else {
        container.style.marginTop = '16px';
        container.style.marginBottom = '24px';
      }
      container.appendChild(createOmafitCta());
    }
    container.setAttribute('data-omafit-placed', '1');

    // O bundle do provador só baixa no clique (ou no hover do botão).
    // Não pré-carregar na PDP: são ~800 KB que atrasariam a página.

    function insertContainerFallback() {
      const root = document.getElementById('omafit-widget-root');
      if (root) {
        root.appendChild(container);
        console.log('✅ Widget inserido no root element');
      } else {
        document.body.appendChild(container);
        console.log('✅ Widget inserido no body (fallback)');
      }
    }

    if (addToCartButton) {
      if (embedPos === 'above_buy_buttons') {
        if (addToCartButton.parentNode) {
          addToCartButton.parentNode.insertBefore(container, addToCartButton);
          console.log('✅ Widget inserido acima dos botões de compra');
        } else {
          insertContainerFallback();
        }
      } else {
        let anchorElement = null;

        const closestForm = addToCartButton.closest('form');
        const closestProductBlock =
          addToCartButton.closest('.product-form') ||
          addToCartButton.closest('.product') ||
          addToCartButton.closest('[class*="product"]');

        const searchRoots = [
          closestForm?.parentElement || null,
          closestForm || null,
          closestProductBlock || null,
          document
        ].filter(Boolean);

        for (const root of searchRoots) {
          const foundBuyNow = findFirstVisible(buyNowSelectors, root);
          if (foundBuyNow?.element) {
            anchorElement = foundBuyNow.element;
            console.log('✅ Botão/contêiner "Compre já" encontrado com seletor:', foundBuyNow.selector);
            break;
          }
        }

        if (!anchorElement) {
          anchorElement = addToCartButton;
        }

        if (anchorElement.parentNode) {
          anchorElement.parentNode.insertBefore(container, anchorElement.nextSibling);
          console.log('✅ Widget inserido abaixo dos botões de compra');
        } else {
          insertContainerFallback();
        }
      }
    } else {
      console.warn('⚠️ Omafit: botão "Adicionar ao carrinho" não encontrado. Tentando inserir no formulário de produto...');

      const productForm = document.querySelector('form[action*="/cart/add"], .product-form, form.product-form');
      if (productForm) {
        if (embedPos === 'above_buy_buttons' && productForm.firstChild) {
          productForm.insertBefore(container, productForm.firstChild);
        } else {
          productForm.appendChild(container);
        }
        console.log('✅ Widget inserido no formulário de produto');
        return;
      }

      const productSection = document.querySelector('.product, .product-single, [class*="product"]');
      if (productSection) {
        if (embedPos === 'above_buy_buttons' && productSection.firstChild) {
          productSection.insertBefore(container, productSection.firstChild);
        } else {
          productSection.appendChild(container);
        }
        console.log('✅ Widget inserido na seção de produto');
        return;
      }

      document.body.appendChild(container);
      console.log('✅ Widget inserido no body (último recurso)');
    }

    ensureOmafitModalStyles();
  }

  // Inicializar assim que a página e configuração estiverem prontas
  function openQueuedOmafitModal() {
    if (!window.__OMAFIT_OPEN_WHEN_READY) return;
    window.__OMAFIT_OPEN_WHEN_READY = false;
    if (typeof window.openOmafitModal === 'function') window.openOmafitModal();
  }

  async function initOmafit() {
    try {
      if (isOmafitArEyewearPage() && !getOmafitArGlbUrlFromDom()) {
        removeClothingOmafitUi();
        console.log('Omafit: provador AR óculos (sem GLB) — widget de roupa não é carregado.');
        return;
      }
      if (!document.getElementById('omafit-storefront-config')) {
        loadOmafitConfigOnce();
      }
      ensureDefaultOmafitConfig();
      ensureOmafitModalStyles();
      bindVisibleOmafitCtas();
      openQueuedOmafitModal();

      var liquidConfig = readLiquidStorefrontConfig();
      if (liquidConfig) {
        OMAFIT_CONFIG_FROM_LIQUID = true;
        OMAFIT_CONFIG = liquidConfig;
        OMAFIT_CONFIG.storeName = ensureStoreName(OMAFIT_CONFIG);
        syncAdminBrandingToWidgetRoot(OMAFIT_CONFIG);
        if (liquidConfig.widgetEnabled === false) {
          removeInjectedOmafitCtaOnly();
          return;
        }
        insertOmafitLinkUnderAddToCart();
        openQueuedOmafitModal();
        return;
      }
      console.log('🚀 Inicializando Omafit...');

      if (!document.querySelector('.omafit-widget')) {
        insertOmafitLinkUnderAddToCart();
      }
      bindVisibleOmafitCtas();
      console.log('✅ Omafit inicializado com sucesso');
      openQueuedOmafitModal();

      loadOmafitConfigOnce().then(function (cfg) {
        if (!cfg || OMAFIT_CONFIG_FROM_LIQUID) return;
        OMAFIT_CONFIG = cfg;
        OMAFIT_CONFIG.storeName = ensureStoreName(OMAFIT_CONFIG);
        syncAdminBrandingToWidgetRoot(OMAFIT_CONFIG);
        console.log('✅ Configuração carregada:', OMAFIT_CONFIG);
        var isEnabled = OMAFIT_CONFIG.widgetEnabled !== false && OMAFIT_CONFIG.isActive !== false;
        if (!isEnabled) {
          removeInjectedOmafitCtaOnly();
          return;
        }
        var omafitLiveLink = document.querySelector('.omafit-try-on-link');
        var omafitLiveColor = (OMAFIT_CONFIG.colors && OMAFIT_CONFIG.colors.primary) || '#810707';
        var omafitLiveLabel = OMAFIT_CONFIG.linkText || 'Experimentar virtualmente';
        if (omafitLiveLink) {
          omafitLiveLink.textContent = omafitLiveLabel;
          omafitLiveLink.style.color = omafitLiveColor;
          omafitLiveLink.style.textDecorationColor = omafitLiveColor;
        }
        var omafitLiveBtn = document.querySelector('.omafit-try-on-cta-button');
        if (omafitLiveBtn) {
          omafitLiveBtn.style.color = omafitLiveColor;
          omafitLiveBtn.style.borderColor = omafitLiveColor;
          var omafitLiveSpan = omafitLiveBtn.querySelector('span');
          if (omafitLiveSpan) omafitLiveSpan.textContent = omafitLiveLabel;
        }
      }).catch(function (err) {
        console.error('❌ Omafit: erro ao inicializar widget', err);
      });
    } catch (e) {
      console.error('❌ Omafit: erro ao inicializar widget', e);
      // Tentar inserir mesmo com erro, usando configuração padrão
      try {
        if (!OMAFIT_CONFIG) {
          OMAFIT_CONFIG = {
            publicId: 'wgt_pub_default',
            linkText: 'Experimentar virtualmente',
            colors: { primary: '#810707', text: '#810707' },
            fontFamily: 'inherit',
            shopDomain: '',
            widgetEnabled: true,
            isActive: true,
            embedPosition: 'below_buy_buttons',
            ctaType: 'link'
          };
        }
        // Verificar se está habilitado mesmo no fallback
        if (OMAFIT_CONFIG.widgetEnabled !== false && OMAFIT_CONFIG.isActive !== false) {
          insertOmafitLinkUnderAddToCart();
          scheduleOmafitWidgetWarmup();
        }
        syncAdminBrandingToWidgetRoot(OMAFIT_CONFIG);
      } catch (err) {
        console.error('❌ Erro crítico ao inserir widget:', err);
      }
    }
  }

  // Inicializar widget (deferido para não bloquear carregamento da página)
  function startInit() {
    function warmOpen() {
      omafitTryOnPreconnect();
    }
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(warmOpen, { timeout: 400 });
    } else {
      setTimeout(warmOpen, 0);
    }
    function doInit() {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initOmafit);
      } else {
        initOmafit();
      }
    }
    doInit();
  }

  startInit();
  
  // Também tentar após um delay (para temas que carregam conteúdo dinamicamente)
  setTimeout(function() {
    if (isOmafitArEyewearPage()) return;
    if (!document.querySelector('.omafit-widget')) {
      console.log('🔄 Tentando inicializar novamente (retry)...');
      initOmafit();
    }
  }, 1000);

  // Observar mudanças no DOM (para SPAs)
  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(function(mutations) {
      if (isOmafitArEyewearPage()) return;
      if (!document.querySelector('.omafit-widget')) {
        const hasProductForm = document.querySelector('form[action*="/cart/add"], button[name="add"]');
        if (hasProductForm) {
          console.log('🔄 Novo conteúdo detectado, tentando inserir widget...');
          initOmafit();
        }
      }
    });
    
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }
})();