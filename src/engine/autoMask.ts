import { DEFAULT_TRANSFORM, type FrameRecord } from '../types';
import { computeEffectiveGain, drawTransformedSource } from './compositor';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface YCbCr {
  y: number;
  cb: number;
  cr: number;
}

export function rgbToYCbCr(r: number, g: number, b: number): YCbCr {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return { y, cb, cr };
}

export function rgbToHex(c: RgbColor): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;
}

/**
 * Fast 3x3 despeckle on a single-channel alpha array: suppresses isolated
 * 1-pixel camera noise dots without blurring sharp Lego silhouettes.
 */
function despeckleAlpha(alpha: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (width < 3 || height < 3) return alpha;
  const out = new Uint8ClampedArray(alpha);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const center = alpha[idx];
      // Count how many 4-neighbors strongly agree with the opposite side
      const n1 = alpha[idx - 1];
      const n2 = alpha[idx + 1];
      const n3 = alpha[idx - width];
      const n4 = alpha[idx + width];
      if (center > 180 && n1 < 60 && n2 < 60 && n3 < 60 && n4 < 60) {
        out[idx] = 0;
      } else if (center < 60 && n1 > 180 && n2 > 180 && n3 > 180 && n4 > 180) {
        out[idx] = 255;
      }
    }
  }
  return out;
}

function alphaToMaskRgba(alpha: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i];
    if (a > 0) {
      const base = i * 4;
      out[base] = 255;
      out[base + 1] = 255;
      out[base + 2] = 255;
      out[base + 3] = a;
    }
  }
  return out;
}

/**
 * Computes a chroma-key mask in YCbCr space against 1..N target background colors.
 * - When `invert` is false (Remove mode): matching background pixels get alpha 255.
 * - When `invert` is true (Keep mode): foreground (non-matching) pixels get alpha 255.
 */
export function computeChromaKeyMaskPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  targetColors: RgbColor[],
  tolerance = 36,
  invert = false,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const alpha = new Uint8ClampedArray(pixelCount);
  if (targetColors.length === 0 || pixelCount <= 0) {
    return new Uint8ClampedArray(pixelCount * 4);
  }

  const targets = targetColors.map((c) => rgbToYCbCr(c.r, c.g, c.b));
  const threshold = Math.max(4, tolerance * 1.15);
  const soft = Math.max(4, threshold * 0.18);
  const lo = Math.max(0, threshold - soft);
  const hi = threshold + soft;
  const invSpan = hi > lo ? 1 / (hi - lo) : 1;

  for (let p = 0; p < pixelCount; p++) {
    const base = p * 4;
    const r = rgba[base];
    const g = rgba[base + 1];
    const b = rgba[base + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

    let minDist = Infinity;
    for (let t = 0; t < targets.length; t++) {
      const tgt = targets[t];
      const dCb = cb - tgt.cb;
      const dCr = cr - tgt.cr;
      const dY = (y - tgt.y) * 0.28;
      const d = Math.sqrt(dCb * dCb + dCr * dCr + dY * dY);
      if (d < minDist) minDist = d;
    }

    let bgAlpha: number;
    if (minDist <= lo) {
      bgAlpha = 255;
    } else if (minDist >= hi) {
      bgAlpha = 0;
    } else {
      bgAlpha = Math.round((1 - (minDist - lo) * invSpan) * 255);
    }

    alpha[p] = invert ? 255 - bgAlpha : bgAlpha;
  }

  return alphaToMaskRgba(despeckleAlpha(alpha, width, height));
}

/**
 * Computes a Clean Plate difference cutout mask: pixels differing from the empty-set
 * clean plate are treated as foreground (minifigs), while matching pixels are background.
 * - When `invert` is false (Remove mode): background pixels get alpha 255.
 * - When `invert` is true (Keep mode): foreground pixels get alpha 255.
 */
export function computeDifferenceMaskPixels(
  frameRgba: Uint8ClampedArray,
  plateRgba: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity = 55,
  invert = false,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const alpha = new Uint8ClampedArray(pixelCount);
  if (pixelCount <= 0) return new Uint8ClampedArray(0);

  // Higher sensitivity -> smaller diff required to be kept as foreground
  const clampedSens = Math.max(5, Math.min(95, sensitivity));
  const threshold = Math.max(8, 95 - clampedSens * 0.85);
  const soft = Math.max(4, threshold * 0.22);
  const lo = Math.max(0, threshold - soft);
  const hi = threshold + soft;
  const invSpan = hi > lo ? 1 / (hi - lo) : 1;

  for (let p = 0; p < pixelCount; p++) {
    const base = p * 4;
    const fr = frameRgba[base];
    const fg = frameRgba[base + 1];
    const fb = frameRgba[base + 2];

    const pr = plateRgba[base];
    const pg = plateRgba[base + 1];
    const pb = plateRgba[base + 2];

    const fY = 0.299 * fr + 0.587 * fg + 0.114 * fb;
    const fCb = -0.168736 * fr - 0.331264 * fg + 0.5 * fb;
    const fCr = 0.5 * fr - 0.418688 * fg - 0.081312 * fb;

    const pY = 0.299 * pr + 0.587 * pg + 0.114 * pb;
    const pCb = -0.168736 * pr - 0.331264 * pg + 0.5 * pb;
    const pCr = 0.5 * pr - 0.418688 * pg - 0.081312 * pb;

    const dY = Math.abs(fY - pY);
    const dChroma = Math.hypot(fCb - pCb, fCr - pCr);
    const diff = dChroma * 1.35 + dY * 0.65;

    let fgAlpha: number;
    if (diff <= lo) {
      fgAlpha = 0;
    } else if (diff >= hi) {
      fgAlpha = 255;
    } else {
      fgAlpha = Math.round((diff - lo) * invSpan * 255);
    }

    alpha[p] = invert ? fgAlpha : 255 - fgAlpha;
  }

  return alphaToMaskRgba(despeckleAlpha(alpha, width, height));
}

function maskRgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Could not acquire 2D canvas context'));
  const imgData = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), width, height);
  ctx.putImageData(imgData, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode auto-mask PNG'));
    }, 'image/png');
  });
}

async function renderFrameRgba(
  frame: FrameRecord,
  width: number,
  height: number,
  fit: 'contain' | 'cover',
  deflickerStrength: number,
): Promise<Uint8ClampedArray> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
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
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    bmp.close();
  }
}

export async function renderCleanPlateRgba(
  plateBlob: Blob,
  width: number,
  height: number,
  fit: 'contain' | 'cover',
): Promise<Uint8ClampedArray> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const bmp = await createImageBitmap(plateBlob);
  try {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    drawTransformedSource(
      ctx,
      bmp,
      bmp.width,
      bmp.height,
      width,
      height,
      DEFAULT_TRANSFORM,
      fit,
      1,
    );
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    bmp.close();
  }
}

export interface ChromaKeyGenerateOptions {
  targetColors: RgbColor[];
  tolerance: number;
  invert: boolean;
  fit: 'contain' | 'cover';
  deflickerStrength: number;
}

export async function generateChromaKeyMaskBlob(
  frame: FrameRecord,
  width: number,
  height: number,
  options: ChromaKeyGenerateOptions,
): Promise<Blob> {
  const rgba = await renderFrameRgba(
    frame,
    width,
    height,
    options.fit,
    options.deflickerStrength,
  );
  const maskRgba = computeChromaKeyMaskPixels(
    rgba,
    width,
    height,
    options.targetColors,
    options.tolerance,
    options.invert,
  );
  return maskRgbaToPngBlob(maskRgba, width, height);
}

export interface DifferenceKeyGenerateOptions {
  plateRgba: Uint8ClampedArray;
  sensitivity: number;
  invert: boolean;
  fit: 'contain' | 'cover';
  deflickerStrength: number;
}

export async function generateDifferenceMaskBlob(
  frame: FrameRecord,
  width: number,
  height: number,
  options: DifferenceKeyGenerateOptions,
): Promise<Blob> {
  const rgba = await renderFrameRgba(
    frame,
    width,
    height,
    options.fit,
    options.deflickerStrength,
  );
  const maskRgba = computeDifferenceMaskPixels(
    rgba,
    options.plateRgba,
    width,
    height,
    options.sensitivity,
    options.invert,
  );
  return maskRgbaToPngBlob(maskRgba, width, height);
}

/**
 * Samples the average RGB color of a small region around (x, y) on a rendered frame.
 */
export async function sampleFrameColorAt(
  frame: FrameRecord,
  width: number,
  height: number,
  x: number,
  y: number,
  fit: 'contain' | 'cover',
  deflickerStrength: number,
  radius = 3,
): Promise<RgbColor> {
  const rgba = await renderFrameRgba(frame, width, height, fit, deflickerStrength);
  const cx = Math.max(0, Math.min(width - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(height - 1, Math.round(y)));
  const x0 = Math.max(0, cx - radius);
  const x1 = Math.min(width - 1, cx + radius);
  const y0 = Math.max(0, cy - radius);
  const y1 = Math.min(height - 1, cy + radius);

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const idx = (py * width + px) * 4;
      rSum += rgba[idx];
      gSum += rgba[idx + 1];
      bSum += rgba[idx + 2];
      count++;
    }
  }
  return {
    r: Math.round(rSum / Math.max(1, count)),
    g: Math.round(gSum / Math.max(1, count)),
    b: Math.round(bSum / Math.max(1, count)),
  };
}
