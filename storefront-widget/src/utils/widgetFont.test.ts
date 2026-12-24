import { describe, expect, it } from 'vitest';
import {
  OMAFIT_DEFAULT_FONT_FAMILY,
  buildWidgetFontStyleBlock,
  normalizeWidgetFontMode,
  resolveWidgetFontFamily,
} from './widgetFont';

describe('widgetFont', () => {
  it('normalizes font_mode with safe default to store', () => {
    expect(normalizeWidgetFontMode('omafit')).toBe('omafit');
    expect(normalizeWidgetFontMode(' OMAFIT ')).toBe('omafit');
    expect(normalizeWidgetFontMode('store')).toBe('store');
    expect(normalizeWidgetFontMode('')).toBe('store');
    expect(normalizeWidgetFontMode(undefined)).toBe('store');
    expect(normalizeWidgetFontMode('custom')).toBe('store');
  });

  it('uses Plus Jakarta Sans in omafit mode and ignores store font detection', () => {
    expect(resolveWidgetFontFamily('omafit', '"Playfair Display", Georgia, serif')).toBe(
      OMAFIT_DEFAULT_FONT_FAMILY,
    );
    expect(resolveWidgetFontFamily('omafit', '')).toBe('Plus Jakarta Sans');
  });

  it('preserves store font in store mode and falls back to inherit', () => {
    expect(resolveWidgetFontFamily('store', '"Montserrat", sans-serif')).toBe(
      '"Montserrat", sans-serif',
    );
    expect(resolveWidgetFontFamily('store', '')).toBe('inherit');
    expect(resolveWidgetFontFamily(undefined, 'Helvetica, Arial, sans-serif')).toBe(
      'Helvetica, Arial, sans-serif',
    );
  });

  it('builds Google Fonts import for Plus Jakarta Sans and keeps store stacks intact', () => {
    const omafitCss = buildWidgetFontStyleBlock(OMAFIT_DEFAULT_FONT_FAMILY);
    expect(omafitCss).toContain(
      "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700&display=swap",
    );
    expect(omafitCss).toContain("font-family: 'Plus Jakarta Sans', sans-serif !important;");

    const storeCss = buildWidgetFontStyleBlock('"Inter", Arial, sans-serif');
    expect(storeCss).toBe('* { font-family: "Inter", Arial, sans-serif !important; }');
    expect(buildWidgetFontStyleBlock('inherit')).toBe('* { font-family: inherit !important; }');
  });
});
