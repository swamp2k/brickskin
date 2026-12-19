import type { FrameRecord } from '../types';
import { computeEffectiveGain, drawTransformedSource } from './compositor';

export interface BrewCleanPlateOptions {
  /** Max evenly-spaced frames to sample across the clip (default 21) */
  maxSamples?: number;
  fit?: 'contain' | 'cover';
  deflickerStrength?: number;
  onProgress?: (completed: number, total: number) => void;
}

/**
 * Picks up to `maxSamples` evenly spaced frame indices across `[0, totalFrames - 1]`.
 */
export function selectSampleIndices(totalFrames: number, maxSamples = 21): number[] {
  if (totalFrames <= 0) return [];
  const cap = Math.max(1, Math.round(maxSamples));
  if (totalFrames <= cap) {
    return Array.from({ length: totalFrames }, (_, i) => i);
  }
  const indices: number[] = [];
  for (let i = 0; i < cap; i++) {
    const idx = Math.round((i * (totalFrames - 1)) / (cap - 1));
    if (indices.length === 0 || indices[indices.length - 1] !== idx) {
      indices.push(idx);
    }
  }
  return indices;
}

/**
 * Computes per-channel (R, G, B) temporal median across sampled RGBA buffers.
 * Moving minifigs, hands, and rigs that occupy a pixel in fewer than half the
 * sampled frames disappear automatically, leaving the static background plate.
 */
export function computeMedianPixels(
  frameBuffers: Uint8ClampedArray[],
  pixelCount: number,
): Uint8ClampedArray {
  const n = frameBuffers.length;
  const out = new Uint8ClampedArray(pixelCount * 4);
  if (n === 0 || pixelCount <= 0) return out;

  if (n === 1) {
    out.set(frameBuffers[0].subarray(0, pixelCount * 4));
    return out;
  }

  const scratch = new Uint8Array(n);
  const mid = n >> 1;
  const isEven = (n & 1) === 0;

  for (let p = 0; p < pixelCount; p++) {
    const base = p * 4;
    for (let ch = 0; ch < 3; ch++) {
      const idx = base + ch;
      // Copy & insertion-sort into tiny scratch buffer (zero allocations, fast for n <= 25)
      for (let f = 0; f < n; f++) {
        const val = frameBuffers[f][idx];
        let j = f - 1;
        while (j >= 0 && scratch[j] > val) {
          scratch[j + 1] = scratch[j];
          j--;
        }
        scratch[j + 1] = val;
      }
      out[idx] = isEven ? (scratch[mid - 1] + scratch[mid]) >> 1 : scratch[mid];
    }
    out[base + 3] = 255;
  }

  return out;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode clean plate image'));
      },
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Renders a single frame (with its alignment transform and deflicker gain)
 * at working canvas resolution to use as the project's Clean Plate.
 */
export async function renderFrameAsCleanPlate(
  frame: FrameRecord,
  width: number,
  height: number,
  fit: 'contain' | 'cover' = 'contain',
  deflickerStrength = 1,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const bmp = await createImageBitmap(frame.blob);
  try {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    drawTransformedSource(
      ctx,
      bmp,
      frame.width,
      frame.height,
      width,
      height,
      frame.transform,
      fit,
      computeEffectiveGain(frame.exposureGain, deflickerStrength),
    );
  } finally {
    bmp.close();
  }

  return canvasToJpegBlob(canvas, 0.92);
}

/**
 * Samples up to ~21 evenly spaced frames at working resolution, applies their
 * stabilization/alignment transforms, and computes a per-pixel median clean plate.
 */
export async function brewMedianCleanPlate(
  frames: FrameRecord[],
  width: number,
  height: number,
  options: BrewCleanPlateOptions = {},
): Promise<Blob> {
  if (frames.length === 0) {
    throw new Error('Add frames before auto-brewing a clean plate.');
  }

  const {
    maxSamples = 21,
    fit = 'contain',
    deflickerStrength = 1,
    onProgress,
  } = options;

  const indices = selectSampleIndices(frames.length, maxSamples);
  if (indices.length === 1) {
    onProgress?.(1, 1);
    return renderFrameAsCleanPlate(frames[indices[0]], width, height, fit, deflickerStrength);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const buffers: Uint8ClampedArray[] = [];
  for (let i = 0; i < indices.length; i++) {
    const frame = frames[indices[i]];
    const bmp = await createImageBitmap(frame.blob);
    try {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      drawTransformedSource(
        ctx,
        bmp,
        frame.width,
        frame.height,
        width,
        height,
        frame.transform,
        fit,
        computeEffectiveGain(frame.exposureGain, deflickerStrength),
      );
      const imageData = ctx.getImageData(0, 0, width, height);
      buffers.push(imageData.data);
    } finally {
      bmp.close();
    }
    onProgress?.(i + 1, indices.length);
    // Yield to browser event loop between frame decodes
    if (i % 3 === 2) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const medianRgba = computeMedianPixels(buffers, width * height);
  const outData = new ImageData(new Uint8ClampedArray(medianRgba.buffer as ArrayBuffer), width, height);
  ctx.putImageData(outData, 0, 0);

  return canvasToJpegBlob(canvas, 0.92);
}
