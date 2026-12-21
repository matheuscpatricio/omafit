import { useMediaQuery } from './useMediaQuery';

/**
 * Chrome de viewport inteira no mobile (<= 768px) e nos layouts sidebar/hero.
 * Alinhado ao breakpoint `@media (max-width: 768px)` do modal nas lojas (Shopify e Nuvemshop).
 */
export function useTryonMobileFullscreenChrome(sidebarOrHeroChrome: boolean): boolean {
  const isMobile = useMediaQuery('(max-width: 768px)');
  return sidebarOrHeroChrome || isMobile;
}
