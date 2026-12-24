export type WidgetFontMode = 'store' | 'omafit';

/** Fonte padrão moderna da Omafit quando o lojista escolhe font_mode = 'omafit'. */
export const OMAFIT_DEFAULT_FONT_FAMILY = 'Plus Jakarta Sans';

export function normalizeWidgetFontMode(value: unknown): WidgetFontMode {
  return String(value || '').trim().toLowerCase() === 'omafit' ? 'omafit' : 'store';
}

export function resolveWidgetFontFamily(fontMode: unknown, storeFontFamily?: string | null): string {
  if (normalizeWidgetFontMode(fontMode) === 'omafit') {
    return OMAFIT_DEFAULT_FONT_FAMILY;
  }
  return String(storeFontFamily || '').trim() || 'inherit';
}

/** CSS de fonte para o iframe do provador (stack da loja ou Google Fonts para nome único). */
export function buildWidgetFontStyleBlock(fontFamily: string): string {
  const raw = String(fontFamily || '').trim();
  if (!raw || raw === 'inherit') {
    return `* { font-family: inherit !important; }`;
  }
  if (raw.includes(',')) {
    return `* { font-family: ${raw} !important; }`;
  }
  const escaped = raw.replace(/'/g, "\\'");
  const googleName = raw.replace(/ /g, '+');
  return `
    @import url('https://fonts.googleapis.com/css2?family=${googleName}:wght@300;400;500;600;700&display=swap');
    * { font-family: '${escaped}', sans-serif !important; }
  `;
}
