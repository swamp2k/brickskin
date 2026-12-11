import { describe, expect, it } from 'vitest';
import { computeDeflickerGains, computeTrimmedMeanLuma } from './deflicker';

describe('deflicker math', () => {
  it('ignores extreme dark and bright outliers in trimmed mean luma', () => {
    // 10 pixels: 1 pure black, 8 mid-gray (100), 1 pure white
    const rgba = new Uint8ClampedArray(10 * 4);
    const vals = [0, 100, 100, 100, 100, 100, 100, 100, 100, 255];
    vals.forEach((v, i) => {
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    });

    const trimmed = computeTrimmedMeanLuma(rgba, 0.1);
    expect(trimmed).toBeCloseTo(100, 1);
  });

  it('boosts a dark flickering frame and dampens a bright spike', () => {
    const lumas = [120, 120, 90, 120, 120, 150, 120, 120];
    const gains = computeDeflickerGains(lumas, 2, 0.75, 1.3);
    // Dark dip at index 2 should get boosted (> 1.15)
    expect(gains[2]).toBeGreaterThan(1.15);
    // Bright spike at index 5 should get reduced (< 0.9)
    expect(gains[5]).toBeLessThan(0.9);
    // Steady frame at index 0 stays near 1
    expect(gains[0]).toBeGreaterThan(0.9);
    expect(gains[0]).toBeLessThan(1.05);
  });
});
