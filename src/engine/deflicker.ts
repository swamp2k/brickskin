import type { FrameRecord } from '../types';

/**
 * Computes trimmed-mean luminance (0..255) from RGBA pixel data using a fast O(N) histogram,
 * discarding the darkest and brightest `trimFraction` of pixels so moving highlights/shadows
 * don't bias the exposure reading.
 */
export function computeTrimmedMeanLuma(
  rgba: Uint8ClampedArray,
  trimFraction = 0.1,
): number {
  const hist = new Uint32Array(256);
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) return 128;

  for (let i = 0; i < rgba.length; i += 4) {
    const y = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    hist[y < 0 ? 0 : y > 255 ? 255 : y]++;
  }

  const trimCount = Math.floor(pixelCount * Math.min(0.4, Math.max(0, trimFraction)));
  const startIdx = trimCount;
  const endIdx = pixelCount - trimCount;

  let seen = 0;
  let weightedSum = 0;
  let kept = 0;

  for (let bin = 0; bin < 256; bin++) {
    const count = hist[bin];
    if (count === 0) continue;
    const binStart = seen;
    const binEnd = seen + count;
    seen = binEnd;

    const overlapStart = Math.max(binStart, startIdx);
    const overlapEnd = Math.min(binEnd, endIdx);
    if (overlapEnd > overlapStart) {
      const n = overlapEnd - overlapStart;
      weightedSum += bin * n;
      kept += n;
    }
  }

  return kept > 0 ? weightedSum / kept : 128;
}

/**
 * Smooths per-frame luminance values with a rolling window moving average and
 * returns multiplicative exposure gains clamped to [minGain, maxGain].
 */
export function computeDeflickerGains(
  lumas: number[],
  windowRadius = 3,
  minGain = 0.75,
  maxGain = 1.3,
): number[] {
  const n = lumas.length;
  if (n === 0) return [];
  if (n === 1) return [1];

  const gains: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - windowRadius);
    const hi = Math.min(n - 1, i + windowRadius);
    let sum = 0;
    for (let j = lo; j <= hi; j++) {
      sum += lumas[j];
    }
    const target = sum / (hi - lo + 1);
    const cur = Math.max(4, lumas[i]);
    const rawGain = target / cur;
    const clamped = Math.max(minGain, Math.min(maxGain, rawGain));
    gains[i] = Math.round(clamped * 1000) / 1000;
  }
  return gains;
}

async function measureFrameLuma(blob: Blob): Promise<number> {
  const bmp = await createImageBitmap(blob);
  try {
    const w = 128;
    const h = 72;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not acquire 2D canvas context');
    ctx.drawImage(bmp, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    return computeTrimmedMeanLuma(data, 0.1);
  } finally {
    bmp.close();
  }
}

export interface DeflickerResult {
  updates: Array<{ id: string; exposureGain: number }>;
  maxCorrectionPct: number;
}

export async function analyzeDeflicker(
  frames: FrameRecord[],
  onProgress?: (completed: number, total: number) => void,
): Promise<DeflickerResult> {
  if (frames.length <= 1) {
    return {
      updates: frames.map((f) => ({ id: f.id, exposureGain: 1 })),
      maxCorrectionPct: 0,
    };
  }

  const lumas: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    lumas.push(await measureFrameLuma(frames[i].blob));
    onProgress?.(i + 1, frames.length);
    if (i % 6 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const gains = computeDeflickerGains(lumas, 3, 0.75, 1.3);
  let maxDev = 0;
  for (const g of gains) {
    maxDev = Math.max(maxDev, Math.abs(g - 1));
  }

  return {
    updates: frames.map((f, i) => ({
      id: f.id,
      exposureGain: gains[i],
    })),
    maxCorrectionPct: Math.round(maxDev * 100),
  };
}
