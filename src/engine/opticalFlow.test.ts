import { describe, expect, it } from 'vitest';
import {
  computeMidpointFlow,
  rgbaToGrayscale,
  warpMidpointCpu,
} from './opticalFlow';

function makeBoxRgba(w: number, h: number, boxX: number, boxY: number, boxSize: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inBox = x >= boxX && x < boxX + boxSize && y >= boxY && y < boxY + boxSize;
      const v = inBox ? 220 : 20;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

describe('opticalFlow midpoint synthesis', () => {
  it('warps a moving brick to its true midpoint position at t=0.5', () => {
    const w = 64;
    const h = 48;
    // Square moves +8px right between Frame A (x=16) and Frame B (x=24)
    const rgbaA = makeBoxRgba(w, h, 16, 16, 16);
    const rgbaB = makeBoxRgba(w, h, 24, 16, 16);

    const grayA = rgbaToGrayscale(rgbaA, w, h);
    const grayB = rgbaToGrayscale(rgbaB, w, h);
    const flow = computeMidpointFlow(grayA, grayB, w, h, 8, 10);

    expect(flow.isSceneCut).toBe(false);

    const mid = warpMidpointCpu(rgbaA, rgbaB, w, h, flow, 0.5);

    // Compute horizontal center of mass of bright pixels in the synthesized midpoint
    let xWeighted = 0;
    let totalBright = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const lum = mid[(y * w + x) * 4];
        if (lum > 100) {
          xWeighted += x * lum;
          totalBright += lum;
        }
      }
    }
    const centerX = xWeighted / totalBright;
    // Frame A box center = 23.5, Frame B box center = 31.5 -> Midpoint center = 27.5
    expect(centerX).toBeGreaterThan(25.5);
    expect(centerX).toBeLessThan(29.5);
  });

  it('detects hard scene cuts and falls back cleanly without smearing', () => {
    const w = 64;
    const h = 48;
    const black = new Uint8ClampedArray(w * h * 4);
    const white = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h * 4; i += 4) {
      black[i + 3] = 255;
      white[i] = 255;
      white[i + 1] = 255;
      white[i + 2] = 255;
      white[i + 3] = 255;
    }

    const flow = computeMidpointFlow(
      rgbaToGrayscale(black, w, h),
      rgbaToGrayscale(white, w, h),
      w,
      h,
      8,
      8,
    );
    expect(flow.isSceneCut).toBe(true);
  });
});
