import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MANNEQUIN_STORAGE_ORIGIN,
  MANNEQUIN_URLS_FEMALE,
  MANNEQUIN_URLS_MALE,
  preloadMannequinsForGender,
  resetMannequinPreloadStateForTests,
  resolveInitialMannequinGender,
} from './mannequinAssets';

describe('mannequinAssets (WebP optimization)', () => {
  const createdSrcs: string[] = [];

  beforeEach(() => {
    createdSrcs.length = 0;
    resetMannequinPreloadStateForTests();
    vi.stubGlobal('window', {});
    vi.stubGlobal(
      'Image',
      class FakeImage {
        decoding = '';
        set src(v: string) {
          createdSrcs.push(v);
        }
        decode() {
          return Promise.resolve();
        }
      },
    );
  });

  it('uses optimized .webp URLs without spaces on the Supabase Storage origin', () => {
    const all = [...MANNEQUIN_URLS_MALE, ...MANNEQUIN_URLS_FEMALE];
    expect(all).toHaveLength(10);
    for (const url of all) {
      expect(url.startsWith(`${MANNEQUIN_STORAGE_ORIGIN}/storage/v1/object/public/Manequins/`)).toBe(true);
      expect(url.endsWith('.webp')).toBe(true);
      expect(url).not.toMatch(/\s|%20/);
    }
  });

  it('resolves initial gender to the scoped gender or female by default', () => {
    expect(resolveInitialMannequinGender('male')).toBe('male');
    expect(resolveInitialMannequinGender('female')).toBe('female');
    expect(resolveInitialMannequinGender('both')).toBe('female');
    expect(resolveInitialMannequinGender(null)).toBe('female');
  });

  it('preloads only the 5 silhouettes of the requested gender first', () => {
    preloadMannequinsForGender('male');
    expect(createdSrcs).toEqual([...MANNEQUIN_URLS_MALE]);

    // Calling again for the same gender does not duplicate fetches
    preloadMannequinsForGender('male');
    expect(createdSrcs).toHaveLength(5);
  });
});
