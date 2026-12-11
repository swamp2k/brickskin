import type { FrameRecord, FrameTransform } from '../types';

const FFT_SIZE = 256;

function fft1d(re: Float32Array, im: Float32Array, inverse: boolean): void {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function fft2d(re: Float32Array, im: Float32Array, size: number, inverse: boolean): void {
  const rowRe = new Float32Array(size);
  const rowIm = new Float32Array(size);

  // Transform rows
  for (let y = 0; y < size; y++) {
    const offset = y * size;
    rowRe.set(re.subarray(offset, offset + size));
    rowIm.set(im.subarray(offset, offset + size));
    fft1d(rowRe, rowIm, inverse);
    re.set(rowRe, offset);
    im.set(rowIm, offset);
  }

  // Transform columns
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      rowRe[y] = re[y * size + x];
      rowIm[y] = im[y * size + x];
    }
    fft1d(rowRe, rowIm, inverse);
    for (let y = 0; y < size; y++) {
      re[y * size + x] = rowRe[y];
      im[y * size + x] = rowIm[y];
    }
  }
}

function makeHannWindow(size: number): Float32Array {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return w;
}

const hannCache = new Map<number, Float32Array>();
function getHannWindow(size: number): Float32Array {
  let w = hannCache.get(size);
  if (!w) {
    w = makeHannWindow(size);
    hannCache.set(size, w);
  }
  return w;
}

export interface PhaseShiftResult {
  /** Correction shift in grid pixels to align `cur` onto `ref` */
  dx: number;
  dy: number;
  /** Peak correlation strength (higher = more confident alignment) */
  confidence: number;
}

/**
 * Estimates the 2D translation correction (dx, dy) needed to align `curGray` onto `refGray`.
 * Both buffers must be `size * size` grayscale Float32Arrays where `size` is a power of 2.
 */
export function estimateShiftPhaseCorrelation(
  refGray: Float32Array,
  curGray: Float32Array,
  size: number,
): PhaseShiftResult {
  const n = size * size;
  const hann = getHannWindow(size);

  const refRe = new Float32Array(n);
  const refIm = new Float32Array(n);
  const curRe = new Float32Array(n);
  const curIm = new Float32Array(n);

  // Mean-center + Hann window
  let refSum = 0;
  let curSum = 0;
  for (let i = 0; i < n; i++) {
    refSum += refGray[i];
    curSum += curGray[i];
  }
  const refMean = refSum / n;
  const curMean = curSum / n;

  for (let y = 0; y < size; y++) {
    const wy = hann[y];
    const rowOffset = y * size;
    for (let x = 0; x < size; x++) {
      const w = wy * hann[x];
      const idx = rowOffset + x;
      refRe[idx] = (refGray[idx] - refMean) * w;
      curRe[idx] = (curGray[idx] - curMean) * w;
    }
  }

  fft2d(refRe, refIm, size, false);
  fft2d(curRe, curIm, size, false);

  // Normalized cross-power spectrum: Fa * conj(Fb) / |Fa * conj(Fb)|
  const crossRe = new Float32Array(n);
  const crossIm = new Float32Array(n);
  const eps = 1e-6;

  for (let i = 0; i < n; i++) {
    const ar = refRe[i];
    const ai = refIm[i];
    const br = curRe[i];
    const bi = -curIm[i]; // conjugate
    const pr = ar * br - ai * bi;
    const pi = ar * bi + ai * br;
    const mag = Math.hypot(pr, pi) + eps;
    crossRe[i] = pr / mag;
    crossIm[i] = pi / mag;
  }

  fft2d(crossRe, crossIm, size, true);

  // Locate peak in correlation surface
  let peakIdx = 0;
  let peakVal = -Infinity;
  for (let i = 0; i < n; i++) {
    if (crossRe[i] > peakVal) {
      peakVal = crossRe[i];
      peakIdx = i;
    }
  }

  const px = peakIdx % size;
  const py = Math.floor(peakIdx / size);

  // Parabolic sub-pixel refinement
  const xm = crossRe[py * size + ((px - 1 + size) % size)];
  const xp = crossRe[py * size + ((px + 1) % size)];
  const ym = crossRe[((py - 1 + size) % size) * size + px];
  const yp = crossRe[((py + 1) % size) * size + px];

  const denomX = 2 * (xm - 2 * peakVal + xp);
  const denomY = 2 * (ym - 2 * peakVal + yp);
  const subX = Math.abs(denomX) > 1e-7 ? Math.max(-0.5, Math.min(0.5, (xm - xp) / denomX)) : 0;
  const subY = Math.abs(denomY) > 1e-7 ? Math.max(-0.5, Math.min(0.5, (ym - yp) / denomY)) : 0;

  let dx = px + subX;
  let dy = py + subY;
  if (dx > size / 2) dx -= size;
  if (dy > size / 2) dy -= size;

  return { dx, dy, confidence: peakVal };
}

async function extractGraySquare(blob: Blob, size: number): Promise<Float32Array> {
  const bmp = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not acquire 2D canvas context');
    ctx.drawImage(bmp, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const gray = new Float32Array(size * size);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    return gray;
  } finally {
    bmp.close();
  }
}

export interface StabilizeResult {
  updates: Array<{ id: string; transform: FrameTransform }>;
  maxShiftPx: number;
  appliedZoom: number;
}

/**
 * Computes non-destructive per-frame (dx, dy, scale) transforms to remove tripod jitter.
 * Preserves existing rotation; clamps wild jumps (>48px) so intentional camera cuts are skipped.
 */
export async function analyzeStabilization(
  frames: FrameRecord[],
  options?: {
    autoZoom?: boolean;
    maxJumpPx?: number;
    onProgress?: (completed: number, total: number) => void;
  },
): Promise<StabilizeResult> {
  const autoZoom = options?.autoZoom ?? true;
  const maxJumpPx = options?.maxJumpPx ?? 48;

  if (frames.length <= 1) {
    return {
      updates: frames.map((f) => ({ id: f.id, transform: { ...f.transform } })),
      maxShiftPx: 0,
      appliedZoom: 1,
    };
  }

  // Reference dimensions (transform.dx/dy are stored in 1080-wide reference space)
  const aspect = frames[0].height / Math.max(1, frames[0].width);
  const scaleXToRef = 1080 / FFT_SIZE;
  const scaleYToRef = (1080 * aspect) / FFT_SIZE;

  const rawDx: number[] = [0];
  const rawDy: number[] = [0];

  let prevGray = await extractGraySquare(frames[0].blob, FFT_SIZE);
  options?.onProgress?.(1, frames.length);

  for (let i = 1; i < frames.length; i++) {
    const curGray = await extractGraySquare(frames[i].blob, FFT_SIZE);
    const shift = estimateShiftPhaseCorrelation(prevGray, curGray, FFT_SIZE);

    const stepDx = shift.dx * scaleXToRef;
    const stepDy = shift.dy * scaleYToRef;

    // Ignore wild jumps (likely scene cuts) or very low confidence
    if (
      Math.hypot(stepDx, stepDy) <= maxJumpPx &&
      shift.confidence > 0.04
    ) {
      rawDx.push(rawDx[i - 1] + stepDx);
      rawDy.push(rawDy[i - 1] + stepDy);
    } else {
      // Reset anchor on scene cut
      rawDx.push(0);
      rawDy.push(0);
    }

    prevGray = curGray;
    options?.onProgress?.(i + 1, frames.length);
    if (i % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Center offsets around median/mean so we don't drift off one side
  const meanDx = rawDx.reduce((a, b) => a + b, 0) / rawDx.length;
  const meanDy = rawDy.reduce((a, b) => a + b, 0) / rawDy.length;

  let maxAbsDx = 0;
  let maxAbsDy = 0;
  const centeredDx = rawDx.map((v) => {
    const c = Math.max(-maxJumpPx, Math.min(maxJumpPx, Math.round((v - meanDx) * 10) / 10));
    maxAbsDx = Math.max(maxAbsDx, Math.abs(c));
    return c;
  });
  const centeredDy = rawDy.map((v) => {
    const c = Math.max(-maxJumpPx, Math.min(maxJumpPx, Math.round((v - meanDy) * 10) / 10));
    maxAbsDy = Math.max(maxAbsDy, Math.abs(c));
    return c;
  });

  // Compute minimal zoom to hide border edges (capped at 1.12x)
  const borderRatioX = (maxAbsDx * 2) / 1080;
  const borderRatioY = (maxAbsDy * 2) / Math.max(1, 1080 * aspect);
  const appliedZoom = autoZoom
    ? Math.min(1.12, Math.round((1 + Math.max(borderRatioX, borderRatioY)) * 100) / 100)
    : 1;

  const updates = frames.map((f, i) => ({
    id: f.id,
    transform: {
      ...f.transform,
      dx: centeredDx[i],
      dy: centeredDy[i],
      scale: appliedZoom,
    },
  }));

  return {
    updates,
    maxShiftPx: Math.round(Math.max(maxAbsDx, maxAbsDy) * 10) / 10,
    appliedZoom,
  };
}
