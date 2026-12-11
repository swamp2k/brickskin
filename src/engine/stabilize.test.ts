import { describe, expect, it } from 'vitest';
import { estimateShiftPhaseCorrelation } from './stabilize';

function makePattern(size: number, shiftX: number, shiftY: number): Float32Array {
  const img = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = x - shiftX;
      const sy = y - shiftY;
      // Rich non-periodic brick-like features near the center
      let val = 20;
      if (sx >= 16 && sx < 32 && sy >= 18 && sy < 34) val += 140;
      if (sx >= 34 && sx < 48 && sy >= 24 && sy < 44) val += 90;
      if (sx >= 22 && sx < 28 && sy >= 38 && sy < 46) val += 180;
      img[y * size + x] = val;
    }
  }
  return img;
}

describe('estimateShiftPhaseCorrelation', () => {
  it('recovers the exact sub-pixel correction shift for a bumped frame', () => {
    const size = 64;
    const ref = makePattern(size, 0, 0);
    // Simulate camera bumped +5px right and -3px up
    const bumped = makePattern(size, 5, -3);

    const res = estimateShiftPhaseCorrelation(ref, bumped, size);
    // To align bumped back onto ref, correction must be approx (-5, +3)
    expect(res.dx).toBeCloseTo(-5, 0);
    expect(res.dy).toBeCloseTo(3, 0);
    expect(res.confidence).toBeGreaterThan(0.1);
  });

  it('returns near-zero shift for identical frames', () => {
    const size = 64;
    const ref = makePattern(size, 0, 0);
    const res = estimateShiftPhaseCorrelation(ref, ref, size);
    expect(Math.abs(res.dx)).toBeLessThan(0.1);
    expect(Math.abs(res.dy)).toBeLessThan(0.1);
  });
});
