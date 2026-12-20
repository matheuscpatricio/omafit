import { describe, expect, it } from 'vitest';
import { measureFootLength, recommendShoeFromLength, type ImagePixels } from './referenceScale';

function blank(width: number, height: number, gray: number): ImagePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = gray;
    data[i + 1] = gray;
    data[i + 2] = gray;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function fillRect(image: ImagePixels, x0: number, y0: number, x1: number, y1: number, gray: number) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * image.width + x) * 4;
      image.data[i] = gray;
      image.data[i + 1] = gray;
      image.data[i + 2] = gray;
    }
  }
}

describe('measureFootLength', () => {
  it('measures a foot on an A4 sheet and refuses a photo with no reference', () => {
    const image = blank(210, 360, 80);
    fillRect(image, 20, 20, 188, 258, 230);
    fillRect(image, 78, 36, 122, 220, 40);
    const measured = measureFootLength(image);
    expect(measured).toMatchObject({ ok: true });
    if (measured.ok) {
      expect(measured.reference).toBe('a4');
      expect(measured.lengthCm).toBeGreaterThan(20);
      expect(measured.lengthCm).toBeLessThan(30);
    }

    const bare = blank(210, 360, 80);
    fillRect(bare, 70, 40, 130, 210, 40);
    expect(measureFootLength(bare).ok).toBe(false);
  });

  it('measures the same A4 photo after it is scaled up', () => {
    const small = blank(210, 360, 80);
    fillRect(small, 20, 20, 188, 258, 230);
    fillRect(small, 78, 36, 122, 220, 40);
    const large = blank(840, 1440, 80);
    fillRect(large, 80, 80, 752, 1032, 230);
    fillRect(large, 312, 144, 488, 880, 40);
    const fromSmall = measureFootLength(small);
    const fromLarge = measureFootLength(large);
    expect(fromSmall.ok).toBe(true);
    expect(fromLarge.ok).toBe(true);
    if (fromSmall.ok && fromLarge.ok) {
      expect(Math.abs(fromLarge.lengthCm - fromSmall.lengthCm)).toBeLessThan(1.5);
    }
  });

  it('does not pick a size when the chart does not cover the length', () => {
    const result = recommendShoeFromLength(32, 0.4, [
      { size: '35', lengthCm: 22 },
      { size: '36', lengthCm: 23 },
    ], 'pt');
    expect(result.mode).toBe('none');
    expect(result.text).toMatch(/Nenhum número/);
    expect(result.label).toBeNull();
  });

  it('states one size only when the length sits clearly inside it', () => {
    const chart = [
      { size: '37', lengthCm: 23.5 },
      { size: '38', lengthCm: 24.5 },
      { size: '39', lengthCm: 25.5 },
    ];
    const clear = recommendShoeFromLength(24.5, 0.25, chart, 'pt');
    expect(clear.mode).toBe('single');
    expect(clear.label).toBe('38');
    const edge = recommendShoeFromLength(25, 0.35, chart, 'pt');
    expect(edge.mode).not.toBe('single');
    expect(edge.text).toMatch(/Entre/);
  });
});
