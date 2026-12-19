import { describe, expect, it } from 'vitest';
import {
  computeChromaKeyMaskPixels,
  computeDifferenceMaskPixels,
  rgbToHex,
} from './autoMask';

describe('autoMask — chroma key & clean plate difference cutout', () => {
  it('keys shadowed and lit green backdrop while preserving red minifig in both Remove and Keep modes', () => {
    // 3x1 strip: [lit green, shadowed green, red minifig]
    const rgba = new Uint8ClampedArray([
      45, 190, 60, 255,   // lit green backdrop
      20, 120, 32, 255,   // shadowed green backdrop
      220, 40, 35, 255,   // red Lego minifig
    ]);

    const removeMask = computeChromaKeyMaskPixels(
      rgba,
      3,
      1,
      [{ r: 40, g: 175, b: 55 }],
      36,
      false,
    );
    // In Remove mode, green pixels are masked (alpha > 200), red minifig is untouched (alpha = 0)
    expect(removeMask[3]).toBeGreaterThan(200);
    expect(removeMask[7]).toBeGreaterThan(150);
    expect(removeMask[11]).toBe(0);

    const keepMask = computeChromaKeyMaskPixels(
      rgba,
      3,
      1,
      [{ r: 40, g: 175, b: 55 }],
      36,
      true,
    );
    // In Keep (invert) mode, red minifig is kept (alpha = 255), green pixels are removed (alpha < 100)
    expect(keepMask[3]).toBeLessThan(60);
    expect(keepMask[7]).toBeLessThan(110);
    expect(keepMask[11]).toBe(255);
  });

  it('isolates foreground object against a clean plate in both Remove and Keep modes', () => {
    // 2x1 strip: pixel 0 matches clean plate, pixel 1 has a yellow minifig head
    const plate = new Uint8ClampedArray([
      110, 115, 120, 255,
      110, 115, 120, 255,
    ]);
    const frame = new Uint8ClampedArray([
      112, 114, 119, 255, // tiny sensor noise
      245, 200, 30, 255,  // yellow minifig
    ]);

    const removeMask = computeDifferenceMaskPixels(frame, plate, 2, 1, 55, false);
    // Background pixel marked for removal (255), yellow minifig preserved (0)
    expect(removeMask[3]).toBe(255);
    expect(removeMask[7]).toBe(0);

    const keepMask = computeDifferenceMaskPixels(frame, plate, 2, 1, 55, true);
    // Background pixel transparent (0), yellow minifig kept (255)
    expect(keepMask[3]).toBe(0);
    expect(keepMask[7]).toBe(255);
  });

  it('formats RGB colors to hex cleanly', () => {
    expect(rgbToHex({ r: 0, g: 255, b: 16 })).toBe('#00ff10');
  });
});
