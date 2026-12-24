/**
 * Manequins otimizados em WebP 360x540 (2:3, Supabase Storage público com cache forte).
 * Ordem: mais magro → mais amplo.
 * Fonte única para URLs + pré-carga (evita drift com SizeCalculator).
 */
export const MANNEQUIN_STORAGE_ORIGIN = 'https://lhkgnirolvbmomeduoaj.supabase.co';

export const DEFAULT_MANNEQUIN_GENDER = 'female' as const;

export const MANNEQUIN_URLS_MALE = [
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequim-mas-levemente-magro.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimmasatletico.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimmasgordinho.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimmasforte.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimmasgordo.webp',
] as const;

export const MANNEQUIN_URLS_FEMALE = [
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimfemmagra.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimfemombrolargo.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimfemquadrillargo.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimfemcinturalarga.webp',
  'https://lhkgnirolvbmomeduoaj.supabase.co/storage/v1/object/public/Manequins/manequimfembustolargo.webp',
] as const;

const ALL_URLS: readonly string[] = [...MANNEQUIN_URLS_MALE, ...MANNEQUIN_URLS_FEMALE];

let preconnectInjected = false;
const preloadedUrls = new Set<string>();

export function resetMannequinPreloadStateForTests(): void {
  preconnectInjected = false;
  preloadedUrls.clear();
}

export function resolveInitialMannequinGender(
  scope?: 'male' | 'female' | 'both' | null,
): 'male' | 'female' {
  return scope === 'male' ? 'male' : DEFAULT_MANNEQUIN_GENDER;
}

export function ensureMannequinPreconnect(): void {
  if (typeof document === 'undefined' || preconnectInjected) return;
  preconnectInjected = true;
  const origin = MANNEQUIN_STORAGE_ORIGIN;
  const specs: Array<{ rel: string; crossOrigin?: string }> = [
    { rel: 'dns-prefetch' },
    { rel: 'preconnect', crossOrigin: 'anonymous' },
  ];
  for (const { rel, crossOrigin } of specs) {
    const id = `omafit-mannequin-${rel}`;
    if (document.getElementById(id)) continue;
    const link = document.createElement('link');
    link.id = id;
    link.rel = rel;
    link.href = origin;
    if (crossOrigin) link.crossOrigin = crossOrigin;
    document.head.appendChild(link);
  }
}

/** Dispara fetch dos bytes; reutiliza cache HTTP do browser entre visitas. */
export function preloadMannequinUrls(urls: readonly string[]): void {
  if (typeof window === 'undefined') return;
  for (const url of urls) {
    if (preloadedUrls.has(url)) continue;
    preloadedUrls.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    const d = img.decode?.();
    if (d) void d.catch(() => {});
  }
}

export function preloadMannequinsForGender(gender: 'male' | 'female'): void {
  ensureMannequinPreconnect();
  preloadMannequinUrls(gender === 'male' ? MANNEQUIN_URLS_MALE : MANNEQUIN_URLS_FEMALE);
}

export function preloadAllMannequinSilhouettes(): void {
  ensureMannequinPreconnect();
  preloadMannequinUrls(ALL_URLS);
}
