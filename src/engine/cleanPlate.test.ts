import { describe, expect, it } from 'vitest';
import { computeMedianPixels, selectSampleIndices } from './cleanPlate';

describe('cleanPlate median brewing', () => {
  it('selects evenly spaced sample indices up to maxSamples', () => {
    expect(selectSampleIndices(0, 21)).toEqual([]);
    expect(selectSampleIndices(5, 21)).toEqual([0, 1, 2, 3, 4]);
    const sampled = selectSampleIndices(100, 11);
    expect(sampled).toHaveLength(11);
    expect(sampled[0]).toBe(0);
    expect(sampled[sampled.length - 1]).toBe(99);
  });

  it('removes transient moving foreground outliers via per-channel median', () => {
    // 5 frames of 2 pixels:
    // Pixel 0: static background (100, 120, 140), except frame 2 has a red rig (250, 10, 10)
    // Pixel 1: static background (40, 80, 60), except frame 0 & 4 have a white hand (255, 255, 255)
    const makeBuf = (p0: [number, number, number], p1: [number, number, number]) =>
      new Uint8ClampedArray([p0[0], p0[1], p0[2], 255, p1[0], p1[1], p1[2], 255]);

    const frames = [
      makeBuf([100, 120, 140], [255, 255, 255]),
      makeBuf([102, 118, 141], [40, 80, 60]),
      makeBuf([250, 10, 10], [42, 78, 62]),
      makeBuf([98, 122, 139], [39, 81, 59]),
      makeBuf([100, 120, 140], [255, 255, 255]),
    ];

    const median = computeMedianPixels(frames, 2);
    // Pixel 0 median should match background (~100, 120, 140), ignoring (250, 10, 10)
    expect(median[0]).toBe(100);
    expect(median[1]).toBe(120);
    expect(median[2]).toBe(140);
    expect(median[3]).toBe(255);

    // Pixel 1 median should match background (42, 81, 62), ignoring two (255, 255, 255) outliers
    expect(median[4]).toBe(42);
    expect(median[5]).toBe(81);
    expect(median[6]).toBe(62);
    expect(median[7]).toBe(255);
  });
});
