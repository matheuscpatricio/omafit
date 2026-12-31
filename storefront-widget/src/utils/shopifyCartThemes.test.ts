import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../../extensions/omafit-theme/assets/omafit-widget.js', import.meta.url), 'utf8');

function extract(name: string): string {
  let start = source.indexOf('  function ' + name + '(');
  if (start < 0) start = source.indexOf('  async function ' + name + '(');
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

// DOM mínimo para fixtures HTML, sem dependência adicional.
class El {
  tagName: string;
  attrs: Record<string, string> = {};
  childNodes: Array<El | string> = [];
  parentElement: El | null = null;
  [key: string]: any;

  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get id() { return this.attrs.id || ''; }
  get children(): El[] { return this.childNodes.filter((n): n is El => n instanceof El); }
  get classList() {
    const el = this;
    const list = () => (el.attrs.class || '').split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => list().includes(c),
      add: (c: string) => { if (!list().includes(c)) el.attrs.class = [...list(), c].join(' '); },
      remove: (c: string) => { el.attrs.class = list().filter((x) => x !== c).join(' '); },
    };
  }
  get textContent(): string { return this.childNodes.map((n) => typeof n === 'string' ? n : n.textContent).join(''); }
  set textContent(v: string) { this.childNodes = [String(v)]; }
  get innerHTML(): string { return this.childNodes.map((n) => typeof n === 'string' ? n : n.outerHTML).join(''); }
  set innerHTML(v: string) { this.childNodes = []; parseInto(this, v); }
  get outerHTML(): string {
    const attrs = Object.entries(this.attrs).map(([k, v]) => ' ' + k + '="' + v + '"').join('');
    const tag = this.tagName.toLowerCase();
    return '<' + tag + attrs + '>' + this.innerHTML + '</' + tag + '>';
  }
  getAttribute(name: string) { return name in this.attrs ? this.attrs[name] : null; }
  setAttribute(name: string, value: string) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  appendChild(child: El) { child.parentElement = this; this.childNodes.push(child); return child; }

  matches(compound: string): boolean {
    const parts = compound.match(/^[a-z][\w-]*|#[\w-]+|\.[\w-]+|\[[^\]]+\]/gi) || [];
    if (!parts.length) return false;
    return parts.every((p) => {
      if (p[0] === '#') return this.id === p.slice(1);
      if (p[0] === '.') return this.classList.contains(p.slice(1));
      if (p[0] === '[') {
        const inner = p.slice(1, -1);
        const idx = inner.indexOf('=');
        if (idx < 0) return this.getAttribute(inner) !== null;
        const prefix = inner[idx - 1] === '^';
        const name = inner.slice(0, prefix ? idx - 1 : idx);
        const value = inner.slice(idx + 1).replace(/"/g, '');
        const actual = this.getAttribute(name);
        if (actual === null) return false;
        return prefix ? actual.startsWith(value) : actual === value;
      }
      return this.tagName.toLowerCase() === p.toLowerCase();
    });
  }

  matchesSelector(selector: string): boolean {
    return selector.split(',').some((group) => {
      const tokens = group.trim().split(/\s+/);
      const check = (el: El | null, idx: number): boolean => {
        if (!el || !el.matches(tokens[idx])) return false;
        if (idx === 0) return true;
        if (tokens[idx - 1] === '>') return check(el.parentElement, idx - 2);
        for (let a = el.parentElement; a; a = a.parentElement) if (check(a, idx - 1)) return true;
        return false;
      };
      return check(this, tokens.length - 1);
    });
  }
  querySelectorAll(selector: string): El[] {
    const out: El[] = [];
    const walk = (n: El) => {
      for (const c of n.children) {
        if (c.matchesSelector(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): El | null { return this.querySelectorAll(selector)[0] || null; }
  closest(selector: string): El | null {
    for (let n: El | null = this; n; n = n.parentElement) if (n.matchesSelector(selector)) return n;
    return null;
  }
}

function parseInto(root: El, html: string) {
  let current = root;
  const re = /<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[\w:-]+(?:\s*=\s*"[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  for (const m of html.matchAll(re)) {
    if (m[1]) {
      if (current !== root && current.tagName.toLowerCase() === m[1].toLowerCase()) current = current.parentElement || root;
    } else if (m[2]) {
      const el = new El(m[2]);
      for (const a of (m[3] || '').matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) el.attrs[a[1]] = a[2] ?? '';
      current.appendChild(el);
      current = el;
    } else if (m[4]) {
      current.childNodes.push(m[4]);
    }
  }
}

function findId(root: El, id: string): El | null {
  for (const c of root.children) {
    if (c.id === id) return c;
    const found = findId(c, id);
    if (found) return found;
  }
  return null;
}

const HEADER = 'sections--21154948776186__header_section';

function horizonHtml(count: number): string {
  const empty = count === 0;
  return '<div id="shopify-section-' + HEADER + '"><header><nav id="main-menu">Menu MARONI</nav>' +
    '<cart-drawer-component class="cart-drawer"><button class="header-actions__action">' +
    '<cart-icon class="header-actions__cart-icon' + (empty ? '' : ' header-actions__cart-icon--has-cart') + '">' +
    '<div class="cart-bubble' + (empty ? ' visually-hidden' : '') + '" ref="cartBubble">' +
    '<span id="cart-bubble-text" class="cart-bubble__text" role="status">' +
    '<span class="visually-hidden">Total items in cart: ' + count + '</span>' +
    '<span class="cart-bubble__text-count' + (empty ? ' hidden' : '') + '" ref="cartBubbleCount">' + count + '</span>' +
    '</span></div></cart-icon></button>' +
    '<dialog class="cart-drawer__dialog dialog-modal' + (empty ? ' cart-drawer--empty' : '') + '">' +
    '<cart-items-component data-drawer data-section-id="' + HEADER + '">' +
    (empty ? 'Your cart is empty' : '<p class="cart-line">Camisa Maroni Preta - M</p>') +
    '</cart-items-component></dialog></cart-drawer-component></header></div>';
}

function dawnHtml(count: number): string {
  const bubble = count ? '<div class="cart-count-bubble"><span aria-hidden="true">' + count + '</span></div>' : '';
  return '<div id="shopify-section-header"><header><nav id="main-menu">Menu</nav>' +
    '<a id="cart-icon-bubble" class="header__icon--cart">' + bubble + '</a></header></div>' +
    '<div id="shopify-section-cart-drawer"><cart-drawer id="CartDrawer">' +
    (count ? '<p class="cart-line">Camisa Maroni Preta - M</p>' : 'Your cart is empty') +
    '</cart-drawer></div>';
}

function setup(theme: 'horizon' | 'dawn', opts: { failSections?: boolean; failCart?: boolean } = {}) {
  const root = new El('body');
  root.innerHTML = theme === 'horizon' ? horizonHtml(0) : dawnHtml(0);
  const events: any[] = [];
  const fetched: string[] = [];
  const listeners: Record<string, Array<(e: any) => void>> = {};
  const document: any = {
    getElementById: (id: string) => findId(root, id),
    querySelector: (s: string) => root.querySelector(s),
    querySelectorAll: (s: string) => root.querySelectorAll(s),
    createElement: (tag: string) => new El(tag),
    dispatchEvent: (e: any) => {
      events.push({ event: e, target: 'document' });
      for (const l of listeners[e.type] || []) l(e);
      return true;
    },
  };
  class DOMParser {
    parseFromString(html: string) {
      const body = new El('body');
      body.innerHTML = html;
      return { body, getElementById: (id: string) => findId(body, id) };
    }
  }
  const fresh = new El('body');
  fresh.innerHTML = theme === 'horizon' ? horizonHtml(1) : dawnHtml(1);
  const fetch = async (url: string) => {
    fetched.push(url);
    if (url.includes('/cart.js')) {
      if (opts.failCart) throw new Error('cart failed');
      return { ok: true, json: async () => ({ item_count: 1, items: [{ title: 'Camisa Maroni Preta' }] }) };
    }
    if (opts.failSections) throw new Error('sections failed');
    const ids = decodeURIComponent(url.split('sections=')[1].split('&')[0]).split(',');
    const body: Record<string, string | null> = {};
    for (const id of ids) {
      const el = findId(fresh, 'shopify-section-' + id);
      body[id] = el ? el.outerHTML : null;
    }
    if (theme === 'dawn' && 'cart-icon-bubble' in body) {
      body['cart-icon-bubble'] = '<div class="cart-count-bubble"><span aria-hidden="true">1</span></div>';
    }
    return { ok: true, json: async () => body };
  };
  const context: any = {
    document, DOMParser, fetch, CustomEvent,
    window: { dispatchEvent: (e: any) => { events.push({ event: e, target: 'window' }); return true; } },
    console: { log() {}, warn() {} },
    OMAFIT_CART_SECTION_IDS: ['cart-drawer', 'cart-icon-bubble', 'cart-live-region-text', 'main-cart-items', 'main-cart-footer'],
    waitMs: async () => {},
  };
  const names = [
    'cartSectionRoot', 'discoverCartSectionIds', 'hasHorizonCart', 'setCartClass', 'updateHorizonCartSection',
    'sectionInnerHtml', 'replaceSectionInDom', 'fetchCartSections', 'renderThemeCartSections',
    'renderThemeCartFromResponse', 'refreshThemeCartSections', 'dispatchHorizonCartUpdate',
    'updateHorizonCartBubble', 'refreshThemeCartAfterAdd', 'fetchUpdatedCart', 'notifyThemeCartUpdate',
    'updateThemeCartCountBadges', 'dispatchCartUpdatedEvents',
  ];
  vm.createContext(context);
  vm.runInContext(names.map(extract).join('\n'), context);
  return { root, document, context, events, fetched, listeners };
}

describe('cart refresh fixtures: Horizon and Dawn', () => {
  it('Horizon: sends cart:update with the fresh cart and the header section, and updates bubble and drawer', async () => {
    const t = setup('horizon');
    const header = t.document.getElementById('shopify-section-' + HEADER);
    const menu = t.document.getElementById('main-menu');
    const drawer = t.root.querySelector('cart-drawer-component')!;
    expect(t.root.querySelector('.cart-drawer__dialog')!.classList.contains('cart-drawer--empty')).toBe(true);

    await t.context.refreshThemeCartAfterAdd({ sections: {} });

    const updates = t.events.filter((e) => e.event.type === 'cart:update');
    expect(updates).toHaveLength(1);
    expect(updates[0].target).toBe('document');
    const e = updates[0].event;
    expect(e.bubbles).toBe(true);
    expect(e.detail.resource.item_count).toBe(1);
    expect(e.detail.sourceId).toBe('omafit-widget');
    expect(e.detail.data.source).toBe('omafit-widget');
    expect(e.detail.data.itemCount).toBe(1);
    expect(Object.keys(e.detail.data.sections)).toEqual([HEADER]);
    expect(e.detail.data.sections[HEADER]).toContain('Camisa Maroni Preta - M');

    expect(t.root.querySelector('.cart-bubble')!.classList.contains('visually-hidden')).toBe(false);
    expect(t.root.querySelector('.cart-bubble__text-count')!.textContent).toBe('1');
    expect(t.root.querySelector('.cart-bubble__text-count')!.classList.contains('hidden')).toBe(false);
    expect(t.root.querySelector('.cart-bubble__text > .visually-hidden')!.textContent).toBe('Total items in cart: 1');
    expect(t.root.querySelector('.cart-drawer__dialog')!.classList.contains('cart-drawer--empty')).toBe(false);
    expect(t.root.querySelector('.cart-drawer__dialog')!.textContent).toContain('Camisa Maroni Preta - M');

    expect(t.document.getElementById('shopify-section-' + HEADER)).toBe(header);
    expect(t.document.getElementById('main-menu')).toBe(menu);
    expect(t.root.querySelector('cart-drawer-component')).toBe(drawer);

    const ids: string[] = Array.from(t.context.discoverCartSectionIds());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id === HEADER)).toHaveLength(1);
    for (const url of t.fetched.filter((u) => u.includes('sections='))) {
      expect(decodeURIComponent(url.split('sections=')[1].split('&')[0]).split(',').length).toBeLessThanOrEqual(5);
    }
  });

  it('Horizon fallback: updates the bubble when sections fail and leaves the empty drawer unchanged', async () => {
    const t = setup('horizon', { failSections: true });
    await expect(t.context.refreshThemeCartAfterAdd(null)).resolves.toMatchObject({ item_count: 1 });
    expect(t.root.querySelector('.cart-bubble__text-count')!.textContent).toBe('1');
    expect(t.root.querySelector('.cart-bubble')!.classList.contains('visually-hidden')).toBe(false);
    expect(t.root.querySelector('.cart-bubble__text-count')!.classList.contains('hidden')).toBe(false);
    expect(t.root.querySelector('.cart-bubble__text > .visually-hidden')!.textContent).toContain('Total items in cart: 1');
    expect(t.root.querySelector('.cart-drawer__dialog')!.classList.contains('cart-drawer--empty')).toBe(true);

    const update = t.events.find((e) => e.event.type === 'cart:update')!.event;
    expect(update.detail.data.sections).toEqual({});

    t.context.updateHorizonCartBubble({ item_count: 0 });
    expect(t.root.querySelector('.cart-bubble')!.classList.contains('visually-hidden')).toBe(true);
    expect(t.root.querySelector('.cart-bubble__text-count')!.classList.contains('hidden')).toBe(true);
  });

  it('Horizon: does not report an empty cart when /cart.js fails', async () => {
    const t = setup('horizon', { failCart: true, failSections: true });
    await expect(t.context.refreshThemeCartAfterAdd(null)).resolves.toBeNull();
    expect(t.events.filter((e) => e.event.type === 'cart:update')).toHaveLength(0);
  });

  it('Dawn: refreshes cart-drawer and cart-icon-bubble and calls renderContents, without Horizon events', async () => {
    const t = setup('dawn');
    const rendered: any[] = [];
    // Elementos recriados continuam herdando o comportamento do componente do tema.
    Object.defineProperty(El.prototype, 'renderContents', {
      configurable: true,
      writable: true,
      value: function (this: El, payload: any) {
        if (this.tagName === 'CART-DRAWER') rendered.push(payload);
      },
    });
    const menu = t.document.getElementById('main-menu');

    await t.context.refreshThemeCartAfterAdd({ sections: {} });

    expect(t.events.filter((e) => e.event.type === 'cart:update')).toHaveLength(0);
    expect(t.root.querySelector('cart-drawer')!.textContent).toContain('Camisa Maroni Preta - M');
    expect(t.document.getElementById('cart-icon-bubble').querySelector('.cart-count-bubble').textContent).toBe('1');
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered[rendered.length - 1].sections['cart-drawer']).toContain('Camisa Maroni Preta - M');
    expect(t.document.getElementById('main-menu')).toBe(menu);
    delete (El.prototype as any).renderContents;
  });

  it('does not throw when a Horizon listener throws', async () => {
    const t = setup('horizon');
    t.listeners['cart:update'] = [() => { throw new Error('theme error'); }];
    await expect(t.context.refreshThemeCartAfterAdd(null)).resolves.toMatchObject({ item_count: 1 });
    expect(t.root.querySelector('.cart-bubble__text-count')!.textContent).toBe('1');
  });
});
