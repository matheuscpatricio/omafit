import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../../extensions/omafit-theme/assets/omafit-widget.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const start = source.indexOf('  function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  let i = source.indexOf('{', start);
  for (; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return source.slice(start, i + 1);
}

function makeNode(text, children = []) {
  return {
    textContent: text,
    children,
    classList: { removed: [], remove(c) { this.removed.push(c); } },
    removeAttribute() {},
    setAttribute() {},
    parentElement: null,
    querySelector() { return children.length ? children[0] : null; },
    appendChild(child) { children.push(child); },
  };
}

describe('Shopify theme bridge: cart counter', () => {
  it('writes the cart item count into common header selectors', () => {
    const bubbleSpan = makeNode('0');
    const dataCount = makeNode('0');
    const created = [];
    const document = {
      querySelectorAll(selector) {
        if (selector === '.cart-count-bubble span[aria-hidden="true"]') return [bubbleSpan];
        if (selector === '[data-cart-count]') return [dataCount];
        return [];
      },
      querySelector(selector) {
        if (selector === '.cart-count-bubble') return bubbleSpan;
        return null;
      },
      createElement(tag) { const n = makeNode(''); created.push([tag, n]); return n; },
    };
    const context = { document, console: { log() {}, warn() {} } };
    vm.createContext(context);
    vm.runInContext(extractFunction('updateThemeCartCountBadges') + '\nthis.fn = updateThemeCartCountBadges;', context);
    expect(context.fn({ item_count: 1 })).toBe(2);
    expect(bubbleSpan.textContent).toBe('1');
    expect(dataCount.textContent).toBe('1');
  });

  it('creates the Dawn bubble when the cart was empty and does nothing without cart data', () => {
    const host = makeNode('', []);
    const document = {
      querySelectorAll() { return []; },
      querySelector(selector) { return selector === '#cart-icon-bubble' ? host : null; },
      createElement() { return makeNode(''); },
    };
    const context = { document, console: { log() {}, warn() {} } };
    vm.createContext(context);
    vm.runInContext(extractFunction('updateThemeCartCountBadges') + '\nthis.fn = updateThemeCartCountBadges;', context);
    expect(context.fn(null)).toBe(0);
    expect(context.fn({ item_count: 2 })).toBe(1);
    expect(host.children).toHaveLength(1);
    expect(host.children[0].children[0].textContent).toBe('2');
  });

  it('does not fall back to the page variant when a confirmed size is unavailable', () => {
    expect(source).toContain("selection.size_confirmed === true");
    expect(source).toContain('Tamanho indisponível. Escolha outro tamanho.');
  });
});

function extractAsyncFunction(name: string) {
  const start = source.indexOf('  async function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  let i = source.indexOf('{', start);
  for (; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return source.slice(start, i + 1);
}

/** DOM mínimo: sections com innerHTML e busca por id. */
function fakeDom(sectionIds: string[], cartDrawer: unknown) {
  const sections: Record<string, { id: string; innerHTML: string }> = {};
  for (const id of sectionIds) sections['shopify-section-' + id] = { id: 'shopify-section-' + id, innerHTML: 'old:' + id };
  class FakeDOMParser {
    parseFromString(html: string) {
      const m = html.match(/^<div id="([^"]+)">([\s\S]*)<\/div>$/);
      return {
        getElementById: (id: string) => (m && m[1] === id ? { innerHTML: m[2] } : null),
        body: { innerHTML: html },
      };
    }
  }
  const document = {
    getElementById: (id: string) => sections[id] || null,
    querySelectorAll: (sel: string) => (sel === '[id^="shopify-section-"]' ? Object.values(sections) : []),
    querySelector: (sel: string) => (sel === 'cart-drawer' ? cartDrawer : null),
  };
  return { document, sections, FakeDOMParser };
}

describe('Shopify theme bridge: cart refresh after add', () => {
  const names = ['cartSectionRoot', 'discoverCartSectionIds', 'sectionInnerHtml', 'replaceSectionInDom', 'renderThemeCartSections', 'renderThemeCartFromResponse', 'hasHorizonCart', 'setCartClass', 'updateHorizonCartSection', 'dispatchHorizonCartUpdate', 'updateHorizonCartBubble'];
  const asyncNames = ['fetchCartSections', 'refreshThemeCartSections', 'fetchUpdatedCart', 'refreshThemeCartAfterAdd'];
  const code = names.map(extractFunction).join('\n') + '\n' + asyncNames.map(extractAsyncFunction).join('\n');

  function setup(opts: { sectionIds: string[]; drawer?: any; routesRoot?: string; cartCount?: number; failSections?: boolean }) {
    const rendered: unknown[] = [];
    const drawer = opts.drawer === undefined ? { renderContents(p: unknown) { rendered.push(p); } } : opts.drawer;
    const dom = fakeDom(opts.sectionIds, drawer);
    const fetched: string[] = [];
    const badges: unknown[] = [];
    const fetch = async (url: string) => {
      fetched.push(url);
      if (url.includes('cart.js')) return { ok: true, json: async () => ({ item_count: opts.cartCount ?? 1 }) };
      if (opts.failSections) throw new Error('network');
      const ids = decodeURIComponent(url.split('sections=')[1].split('&')[0]).split(',');
      const body: Record<string, string> = {};
      // Como a Shopify: section que não existe na página volta null.
      for (const id of ids) body[id] = opts.sectionIds.includes(id) ? `<div id="shopify-section-${id}">new:${id}</div>` : (null as unknown as string);
      return { ok: true, json: async () => body };
    };
    const context: any = {
      document: dom.document,
      DOMParser: dom.FakeDOMParser,
      fetch,
      window: { Shopify: opts.routesRoot ? { routes: { root: opts.routesRoot } } : undefined },
      console: { log() {}, warn() {} },
      OMAFIT_CART_SECTION_IDS: ['cart-drawer', 'cart-icon-bubble', 'cart-live-region-text', 'main-cart-items', 'main-cart-footer'],
      waitMs: async () => {},
      updateThemeCartCountBadges: (c: unknown) => { badges.push(c); return 1; },
      notifyThemeCartUpdate: () => {},
      dispatchCartUpdatedEvents: () => {},
    };
    vm.createContext(context);
    vm.runInContext(code, context);
    return { context, sections: dom.sections, fetched, rendered, badges };
  }

  it('refreshes grouped section ids found in the DOM (sections--N__cart-*) and the header bubble', async () => {
    const t = setup({ sectionIds: ['sections--22__cart-icon-bubble', 'sections--22__cart-drawer', 'header'], cartCount: 2 });
    await t.context.refreshThemeCartAfterAdd({ sections: {} });
    expect(t.sections['shopify-section-sections--22__cart-icon-bubble'].innerHTML).toBe('new:sections--22__cart-icon-bubble');
    expect(t.sections['shopify-section-sections--22__cart-drawer'].innerHTML).toBe('new:sections--22__cart-drawer');
    expect(t.sections['shopify-section-header'].innerHTML).toBe('old:header');
    expect(t.badges).toEqual([{ item_count: 2 }]);
    // cart-drawer do tema recebe as sections com os nomes padrão do Dawn
    const last = t.rendered[t.rendered.length - 1] as { sections: Record<string, string> };
    expect(last.sections['cart-drawer']).toContain('sections--22__cart-drawer');
    expect(last.sections['cart-icon-bubble']).toContain('sections--22__cart-icon-bubble');
  });

  it('still refreshes sections when the theme already rendered from the add response (Dawn)', async () => {
    const t = setup({ sectionIds: ['cart-drawer', 'cart-icon-bubble'] });
    await t.context.refreshThemeCartAfterAdd({ items: [], sections: { 'cart-drawer': '<div id="shopify-section-cart-drawer">stale</div>' } });
    expect(t.sections['shopify-section-cart-drawer'].innerHTML).toBe('new:cart-drawer');
    expect(t.sections['shopify-section-cart-icon-bubble'].innerHTML).toBe('new:cart-icon-bubble');
    expect((t.rendered[0] as any).sections['cart-drawer']).toContain('stale');
  });

  it('uses the locale root for cart.js and sections, in chunks of at most 5', async () => {
    const t = setup({ sectionIds: ['sections--1__cart-drawer', 'sections--1__cart-icon-bubble'], routesRoot: '/en' });
    await t.context.refreshThemeCartAfterAdd(null);
    expect(t.fetched.some((u) => u.startsWith('/en/cart.js'))).toBe(true);
    const sectionCalls = t.fetched.filter((u) => u.includes('sections='));
    expect(sectionCalls.length).toBe(2);
    for (const u of sectionCalls) {
      expect(u.startsWith('/en/?sections=')).toBe(true);
      expect(decodeURIComponent(u.split('sections=')[1].split('&')[0]).split(',').length).toBeLessThanOrEqual(5);
    }
  });

  it('never throws when section rendering fails or the drawer renderContents throws', async () => {
    const t = setup({ sectionIds: ['cart-drawer'], failSections: true, drawer: { renderContents() { throw new Error('boom'); } } });
    await expect(t.context.refreshThemeCartAfterAdd({ sections: { 'cart-drawer': 'x' } })).resolves.toEqual({ item_count: 1 });
    expect(t.badges).toEqual([{ item_count: 1 }]);
  });
});
