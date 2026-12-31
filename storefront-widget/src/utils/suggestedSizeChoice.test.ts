import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const widgetSource = readFileSync(new URL('../components/TryOnWidget.tsx', import.meta.url), 'utf8');
const bridgeSource = readFileSync(new URL('../../../extensions/omafit-theme/assets/omafit-widget.js', import.meta.url), 'utf8');

function suggestedHandler(): string {
  const start = widgetSource.indexOf('const handleSuggestedProductAddToCart = async');
  const end = widgetSource.indexOf('const callGPTAssistant', start);
  return widgetSource.slice(start, end);
}

describe('stylist suggested-product cards follow the size choice rule', () => {
  it('uses decideCartSize and asks for a size instead of the first available variant', () => {
    const handler = suggestedHandler();
    expect(handler).toContain('decideCartSize({');
    expect(handler).toContain("sizeDecision.action === 'choose'");
    expect(handler).toContain('suggestedHandle: h');
    expect(handler).not.toContain('firstAvailable');
    expect(handler).toContain("sizeDecision.source === 'no_size_option'");
  });

  it('routes the size picker choice back to the suggested product', () => {
    expect(widgetSource).toContain('pendingSizeChoice.suggestedHandle');
    expect(widgetSource).toContain('choice.label,');
  });
});

describe('Shopify bridge size messages are localized', () => {
  it('has pt, es and en messages and falls back to pt', () => {
    expect(bridgeSource).toContain("unavailable: 'Talla no disponible. Elige otra talla.'");
    expect(bridgeSource).toContain("unavailable: 'Size unavailable. Please choose another size.'");
    expect(bridgeSource).toContain('OMAFIT_SIZE_MESSAGES[lang] || OMAFIT_SIZE_MESSAGES.pt');
    expect(bridgeSource).not.toContain("error: 'Tamanho indisponível. Escolha outro tamanho.'");
    expect(bridgeSource).not.toContain("error: 'Escolha um tamanho antes de adicionar ao carrinho.'");
    expect(bridgeSource).toContain('language:\n        normalizeLanguageTag(metadata.language)');
  });
});
