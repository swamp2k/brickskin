import { describe, expect, it } from 'vitest';
import {
  computeCanvasSize,
  computeGhostOpacity,
  computeTotalDurationSec,
  expandTimeline,
  makeEvenDimension,
} from './compositor';

describe('compositor math', () => {
  it('always produces even dimensions for H.264 encoding', () => {
    expect(makeEvenDimension(1081)).toBe(1080);
    expect(makeEvenDimension(1920)).toBe(1920);
    expect(makeEvenDimension(1)).toBe(2);

    const portrait = computeCanvasSize([{ width: 1081, height: 1921 }], 'auto', 1920);
    expect(portrait.width % 2).toBe(0);
    expect(portrait.height % 2).toBe(0);

    for (const ratio of ['16:9', '9:16', '4:3', '1:1'] as const) {
      const size = computeCanvasSize([{ width: 1200, height: 900 }], ratio, 1280);
      expect(size.width % 2).toBe(0);
      expect(size.height % 2).toBe(0);
    }
  });

  it('decays ghost opacity properly for linear and exponential falloff', () => {
    const exp1 = computeGhostOpacity(0.5, 1, 3, 'exponential');
    const exp2 = computeGhostOpacity(0.5, 2, 3, 'exponential');
    const exp3 = computeGhostOpacity(0.5, 3, 3, 'exponential');
    expect(exp1).toBeCloseTo(0.5);
    expect(exp2).toBeLessThan(exp1);
    expect(exp3).toBeLessThan(exp2);

    expect(computeGhostOpacity(0.6, 1, 3, 'linear')).toBeCloseTo(0.6);
    expect(computeGhostOpacity(0.6, 2, 3, 'linear')).toBeCloseTo(0.4);
    expect(computeGhostOpacity(0.6, 3, 3, 'linear')).toBeCloseTo(0.2);
  });

  it('expands per-frame hold counts and calculates duration accurately', () => {
    const frames = [
      { id: 'a', hold: 1 },
      { id: 'b', hold: 3 },
      { id: 'c', hold: 2 },
    ];
    const slots = expandTimeline(frames);
    expect(slots).toHaveLength(6);
    expect(slots.map((s) => s.frameId)).toEqual(['a', 'b', 'b', 'b', 'c', 'c']);
    expect(computeTotalDurationSec(frames, 12)).toBeCloseTo(0.5);
  });
});
