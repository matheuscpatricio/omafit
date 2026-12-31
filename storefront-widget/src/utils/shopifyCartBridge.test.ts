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
