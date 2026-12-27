import { describe, expect, it } from 'vitest';
import { measureFootLength, recommendShoeFromLength, type ImagePixels } from './referenceScale';

type RGB = [number, number, number];

function blankRGB(width: number, height: number, color: RGB): ImagePixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = color[0];
    data[i + 1] = color[1];
    data[i + 2] = color[2];
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function blank(width: number, height: number, gray: number): ImagePixels {
  return blankRGB(width, height, [gray, gray, gray]);
}

function fillRectRGB(image: ImagePixels, x0: number, y0: number, x1: number, y1: number, color: RGB) {
  const sx = Math.max(0, Math.round(x0));
  const sy = Math.max(0, Math.round(y0));
  const ex = Math.min(image.width - 1, Math.round(x1));
  const ey = Math.min(image.height - 1, Math.round(y1));
  for (let y = sy; y <= ey; y += 1) {
    for (let x = sx; x <= ex; x += 1) {
      const i = (y * image.width + x) * 4;
      image.data[i] = color[0];
      image.data[i + 1] = color[1];
      image.data[i + 2] = color[2];
    }
  }
}

function fillRect(image: ImagePixels, x0: number, y0: number, x1: number, y1: number, gray: number) {
  fillRectRGB(image, x0, y0, x1, y1, [gray, gray, gray]);
}

/**
 * Renderiza uma cena plana em coordenadas reais de milímetros (mm) através de uma câmera
 * pinhole inclinada em `tiltDeg` graus em torno do eixo X (perspectiva real de celular).
 */
function renderPlanarScene(options: {
  width: number;
  height: number;
  floorColor: RGB;
  tiltDeg?: number;
  focalMm?: number;
  cameraHeightMm?: number;
  lightingGradient?: number;
  sampleWorldMm: (xMm: number, yMm: number) => RGB | null;
}): ImagePixels {
  const {
    width,
    height,
    floorColor,
    tiltDeg = 0,
    focalMm = 520,
    cameraHeightMm = 560,
    lightingGradient = 0,
    sampleWorldMm,
  } = options;

  const data = new Uint8ClampedArray(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  const theta = (tiltDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Câmara olha do ponto (0, -cameraHeightMm * sinT, cameraHeightMm * cosT) para a origem (0, 0, 0).
  const camY = -cameraHeightMm * sinT;
  const camZ = cameraHeightMm * cosT;

  for (let py = 0; py < height; py += 1) {
    const grad = lightingGradient * (py / Math.max(1, height - 1) - 0.5);
    for (let px = 0; px < width; px += 1) {
      // Raio no referencial da câmera: (u, v, f)
      const u = px - cx;
      const v = py - cy;
      const rx = u;
      const ry = v * cosT + focalMm * sinT;
      const rz = v * sinT - focalMm * cosT;

      let rgb: RGB = floorColor;
      if (rz < -1e-4) {
        const t = -camZ / rz;
        if (t > 0) {
          const wx = rx * t;
          const wy = camY + ry * t;
          const sampled = sampleWorldMm(wx, wy);
          if (sampled) rgb = sampled;
        }
      }

      const i = (py * width + px) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round(rgb[0] + grad)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] + grad)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(rgb[2] + grad)));
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeA4FootSampler(options: {
  footLengthMm: number;
  footWidthMm?: number;
  paperColor: RGB;
  footColor: RGB;
  shadowColor?: RGB;
  shadowExtraMm?: number;
}) {
  const {
    footLengthMm,
    footWidthMm = 92,
    paperColor,
    footColor,
    shadowColor,
    shadowExtraMm = 0,
  } = options;
  const halfW = 105; // A4 = 210 mm
  const halfH = 148.5; // A4 = 297 mm
  const footHalfW = footWidthMm / 2;
  const footHalfL = footLengthMm / 2;

  return (xMm: number, yMm: number): RGB | null => {
    if (Math.abs(xMm) > halfW || Math.abs(yMm) > halfH) return null;
    // Pé centrado na folha
    if (Math.abs(xMm) <= footHalfW && Math.abs(yMm) <= footHalfL) {
      return footColor;
    }
    // Sombra projetada estendendo além dos dedos e lateral
    if (
      shadowColor &&
      shadowExtraMm > 0 &&
      xMm >= -footHalfW + 10 &&
      xMm <= footHalfW + shadowExtraMm * 0.7 &&
      yMm >= -footHalfL - shadowExtraMm &&
      yMm <= footHalfL + shadowExtraMm * 0.5
    ) {
      return shadowColor;
    }
    return paperColor;
  };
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
    const rejected = measureFootLength(bare);
    expect(rejected).toEqual({ ok: false, reason: 'no_reference' });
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
      expect(Math.abs(fromLarge.lengthCm - fromSmall.lengthCm)).toBeLessThan(0.5);
    }
  });

  it('measures a calibrated 25.0 cm foot on straight A4 within <= 0.5 cm', () => {
    const img = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [75, 70, 65],
      tiltDeg: 0,
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 250,
        paperColor: [235, 235, 235],
        footColor: [188, 142, 114],
      }),
    });
    const res = measureFootLength(img);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.reference).toBe('a4');
      expect(Math.abs(res.lengthCm - 25.0)).toBeLessThanOrEqual(0.5);
    }
  });

  it('rectifies perspective on a ~20 degree tilted A4 photo within <= 0.5 cm', () => {
    const img = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [70, 68, 64],
      tiltDeg: 20,
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 250,
        paperColor: [236, 236, 236],
        footColor: [182, 136, 108],
      }),
    });
    const res = measureFootLength(img);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.reference).toBe('a4');
      expect(Math.abs(res.lengthCm - 25.0)).toBeLessThanOrEqual(0.5);
    }
  });

  it('measures a calibrated 26.0 cm foot beside an ID-1 bank card (straight and ~20 deg tilt) within <= 0.5 cm', () => {
    const sampleCardAndFoot = (xMm: number, yMm: number): RGB | null => {
      // Cartão ID-1 (53.98 × 85.6 mm) à esquerda do pé
      if (xMm >= -130 && xMm <= -130 + 53.98 && yMm >= -42.8 && yMm <= 42.8) {
        return [240, 240, 240];
      }
      // Pé de 260 mm × 96 mm à direita do cartão
      if (xMm >= -25 && xMm <= 71 && yMm >= -130 && yMm <= 130) {
        return [186, 138, 110];
      }
      return null;
    };

    for (const tiltDeg of [0, 20]) {
      const img = renderPlanarScene({
        width: 520,
        height: 600,
        floorColor: [65, 65, 68],
        tiltDeg,
        cameraHeightMm: 620,
        sampleWorldMm: sampleCardAndFoot,
      });
      const res = measureFootLength(img);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.reference).toBe('card');
        expect(Math.abs(res.lengthCm - 26.0)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('handles dim lighting, bright floor, and uneven illumination gradients within <= 0.5 cm', () => {
    // 1. Iluminação escura (papel cinza 128 < antigo limiar 188)
    const dim = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [42, 40, 38],
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 245,
        paperColor: [128, 128, 128],
        footColor: [98, 72, 56],
      }),
    });
    const dimRes = measureFootLength(dim);
    expect(dimRes.ok).toBe(true);
    if (dimRes.ok) {
      expect(Math.abs(dimRes.lengthCm - 24.5)).toBeLessThanOrEqual(0.5);
    }

    // 2. Piso claro + papel muito claro + pele clara (antigo limiar 188 fundia tudo)
    const bright = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [196, 194, 190],
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 245,
        paperColor: [248, 248, 248],
        footColor: [215, 174, 150],
      }),
    });
    const brightRes = measureFootLength(bright);
    expect(brightRes.ok).toBe(true);
    if (brightRes.ok) {
      expect(Math.abs(brightRes.lengthCm - 24.5)).toBeLessThanOrEqual(0.5);
    }

    // 3. Gradiente forte de iluminação (+70 de luz do topo para a base)
    const gradient = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [85, 85, 85],
      lightingGradient: 70,
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 245,
        paperColor: [195, 195, 195],
        footColor: [150, 110, 88],
      }),
    });
    const gradRes = measureFootLength(gradient);
    expect(gradRes.ok).toBe(true);
    if (gradRes.ok) {
      expect(Math.abs(gradRes.lengthCm - 24.5)).toBeLessThanOrEqual(0.5);
    }
  });

  it('excludes cast shadows on the A4 sheet without inflating foot length (<= 0.5 cm error)', () => {
    // Caso colorido: pele com sombra projetada neutra de +3.5 cm além dos dedos
    const colorWithShadow = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [70, 68, 66],
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 235,
        paperColor: [236, 236, 236],
        footColor: [186, 140, 112],
        shadowColor: [148, 148, 148],
        shadowExtraMm: 35,
      }),
    });
    const colorRes = measureFootLength(colorWithShadow);
    expect(colorRes.ok).toBe(true);
    if (colorRes.ok) {
      expect(Math.abs(colorRes.lengthCm - 23.5)).toBeLessThanOrEqual(0.5);
    }

    // Caso escala de cinza: pé escuro (40) + sombra projetada cinza médio (150)
    const grayWithShadow = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [75, 75, 75],
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 235,
        paperColor: [235, 235, 235],
        footColor: [42, 42, 42],
        shadowColor: [150, 150, 150],
        shadowExtraMm: 35,
      }),
    });
    const grayRes = measureFootLength(grayWithShadow);
    expect(grayRes.ok).toBe(true);
    if (grayRes.ok) {
      expect(Math.abs(grayRes.lengthCm - 23.5)).toBeLessThanOrEqual(0.5);
    }
  });

  it('rejects excessive camera tilt cleanly with high_perspective', () => {
    const steep = renderPlanarScene({
      width: 480,
      height: 600,
      floorColor: [70, 70, 70],
      tiltDeg: 52,
      cameraHeightMm: 460,
      focalMm: 380,
      sampleWorldMm: makeA4FootSampler({
        footLengthMm: 250,
        paperColor: [236, 236, 236],
        footColor: [186, 140, 112],
      }),
    });
    const res = measureFootLength(steep);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(['high_perspective', 'no_reference']).toContain(res.reason);
    }
  });

  it('does not pick a size when the chart does not cover the length', () => {
    const result = recommendShoeFromLength(
      32,
      0.4,
      [
        { size: '35', lengthCm: 22 },
        { size: '36', lengthCm: 23 },
      ],
      'pt'
    );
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
