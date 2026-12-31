import { describe, expect, it } from 'vitest';
import { resolvePriorTryOnBaseUrl, wantsStylistProductSuggestions } from './stylistIntent';
import { prependIdealSizeLeadIfMissing } from '../services/tryonAssistantCopy';
import { formatCatalogPrice } from './stylistContext';

describe('stylist feedback: question vs combination intent', () => {
  it('suppresses product cards on plain size/fit/fabric questions (pt/es/en)', () => {
    const questions = [
      'O G não fica bom?',
      'O M fica folgado na cintura?',
      'Esse tecido esquenta?',
      '¿La L no queda bien?',
      'Does size L fit me?',
      'Is this coat warm?',
    ];
    for (const message of questions) {
      expect(
        wantsStylistProductSuggestions({
          message,
          intencaoUsuario: 'custom_message',
          interactionCount: 1,
        }),
      ).toBe(false);
    }
  });

  it('allows product cards on explicit combination requests (pt/es/en)', () => {
    const requests = [
      'O que combina com esse sobretudo?',
      'Sugira uma calça para usar com ele',
      '¿Qué combina con este abrigo?',
      'What pairs well with this coat?',
      'Show me other options to wear under this coat',
    ];
    for (const message of requests) {
      expect(
        wantsStylistProductSuggestions({
          message,
          intencaoUsuario: 'custom_message',
          interactionCount: 1,
        }),
      ).toBe(true);
    }
  });

  it('allows product cards when tapping style buttons', () => {
    for (const styleIntent of ['more_formal', 'more_casual', 'other_style']) {
      expect(
        wantsStylistProductSuggestions({
          message: 'Mais formal',
          styleIntent,
          intencaoUsuario: 'custom_message',
          interactionCount: 1,
        }),
      ).toBe(true);
    }
  });

  it('suppresses unsolicited cards on opening turn', () => {
    expect(
      wantsStylistProductSuggestions({
        message: 'Combinar outfit com Sobretudo Maroni Preto',
        intencaoUsuario: 'consultor_outfit_inicial',
        interactionCount: 0,
      }),
    ).toBe(false);
  });
});

describe('stylist feedback: chained try-on base image', () => {
  it('uses the previous generated try-on output URL as base person image', () => {
    expect(
      resolvePriorTryOnBaseUrl(
        'https://cdn.example.com/tryon-coat-output.png',
        'https://cdn.example.com/fallback.png',
      ),
    ).toBe('https://cdn.example.com/tryon-coat-output.png');

    expect(
      resolvePriorTryOnBaseUrl(null, 'https://cdn.example.com/tryon-coat-output.png'),
    ).toBe('https://cdn.example.com/tryon-coat-output.png');

    expect(resolvePriorTryOnBaseUrl('', '')).toBeNull();
  });
});

describe('stylist feedback: concise opening size lead & dynamic currency', () => {
  it('does not double-prepend when opening already starts with concise size line', () => {
    const opening =
      'Seu tamanho: P, mais ajustado no peito.\n\nO Sobretudo Maroni Preto tem caimento estruturado e combina bem com suéter fino e calça de alfaiataria.';
    expect(
      prependIdealSizeLeadIfMissing(opening, 'P', 'Sobretudo Maroni Preto', 'pt'),
    ).toBe(opening);
  });

  it('formats suggested product prices using the store currency (never hardcoded USD)', () => {
    const brl = formatCatalogPrice(400, 'BRL', 'pt');
    const usd = formatCatalogPrice(400, 'USD', 'pt');
    expect(brl).toContain('R$');
    expect(usd).toContain('US$');
  });
});
