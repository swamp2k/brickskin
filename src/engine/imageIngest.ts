export interface IngestedFrame {
  blob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  sourceName?: string;
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function sortFilesNaturally(files: File[]): File[] {
  return [...files].sort((a, b) => {
    const cmp = naturalCollator.compare(a.name, b.name);
    if (cmp !== 0) return cmp;
    return a.lastModified - b.lastModified;
  });
}

function makeEven(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  maxDimension: number,
): { width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxDimension) {
    return { width: makeEven(srcW), height: makeEven(srcH) };
  }
  const ratio = maxDimension / longest;
  return {
    width: makeEven(srcW * ratio),
    height: makeEven(srcH * ratio),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode canvas to JPEG blob'));
      },
      'image/jpeg',
      quality,
    );
  });
}

async function decodeToSource(
  input: Blob,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(input);
    return {
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      close: () => bmp.close(),
    };
  }

  const url = URL.createObjectURL(input);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function renderScaled(
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
  quality: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvasToBlob(canvas, quality);
}

export async function ingestImageFile(
  file: File | Blob,
  maxDimension = 1920,
  sourceName?: string,
): Promise<IngestedFrame> {
  const decoded = await decodeToSource(file);
  try {
    const mainDim = computeTargetDimensions(decoded.width, decoded.height, maxDimension);
    const thumbDim = computeTargetDimensions(decoded.width, decoded.height, 240);

    const [blob, thumbBlob] = await Promise.all([
      renderScaled(decoded.source, mainDim.width, mainDim.height, 0.9),
      renderScaled(decoded.source, thumbDim.width, thumbDim.height, 0.72),
    ]);

    return {
      blob,
      thumbBlob,
      width: mainDim.width,
      height: mainDim.height,
      sourceName: sourceName ?? (file instanceof File ? file.name : undefined),
    };
  } finally {
    decoded.close();
  }
}

export async function captureVideoFrame(
  video: HTMLVideoElement,
  maxDimension = 1920,
): Promise<IngestedFrame> {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  if (!srcW || !srcH) {
    throw new Error('Camera stream is not ready yet');
  }

  const mainDim = computeTargetDimensions(srcW, srcH, maxDimension);
  const thumbDim = computeTargetDimensions(srcW, srcH, 240);

  const [blob, thumbBlob] = await Promise.all([
    renderScaled(video, mainDim.width, mainDim.height, 0.92),
    renderScaled(video, thumbDim.width, thumbDim.height, 0.72),
  ]);

  return {
    blob,
    thumbBlob,
    width: mainDim.width,
    height: mainDim.height,
    sourceName: `CAM_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`,
  };
}

const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm)$/i;

export function isVideoFile(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(file.name);
}

/**
 * Computes frame sample timestamps (in seconds) across a video clip at `targetFps`,
 * capped at `maxFrames` to prevent exhausting mobile memory on long clips.
 */
export function computeVideoSampleTimestamps(
  durationSec: number,
  targetFps = 12,
  maxFrames = 300,
): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  const fps = Math.max(1, Math.min(60, targetFps));
  const step = 1 / fps;
  const rawCount = Math.max(1, Math.floor(durationSec * fps));
  const count = Math.min(maxFrames, rawCount);
  const safeMaxTime = Math.max(0, durationSec - 0.002);

  const timestamps: number[] = [];
  for (let i = 0; i < count; i++) {
    // Sample near the center of each frame slot to avoid boundary jitter
    const t = Math.min(safeMaxTime, i * step + Math.min(step * 0.25, 0.01));
    timestamps.push(Number(t.toFixed(4)));
  }
  return timestamps;
}

export interface IngestVideoOptions {
  /** Sampling FPS (defaults to project FPS, e.g. 12) */
  fps?: number;
  /** Max edge in pixels for working frames (default 1920) */
  maxDimension?: number;
  /** Safety cap on extracted frames (default 300) */
  maxFrames?: number;
  onProgress?: (extracted: number, total: number) => void;
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  event: string,
  timeoutMs = 6000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      video.removeEventListener(event, onSuccess);
      video.removeEventListener('error', onError);
      window.clearTimeout(timer);
    };
    const onSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Failed to decode video file'));
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, timeoutMs);

    video.addEventListener(event, onSuccess, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

/**
 * Decodes a short video clip (MP4/MOV/WebM) client-side at the project's target FPS
 * using an offscreen `<video>` + `<canvas>` seek loop and returns standard IngestedFrames.
 */
export async function ingestVideoFile(
  file: File,
  options: IngestVideoOptions = {},
): Promise<IngestedFrame[]> {
  const { fps = 12, maxDimension = 1920, maxFrames = 300, onProgress } = options;

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    if (video.readyState < 1) {
      await waitForVideoEvent(video, 'loadedmetadata', 10000);
    }
    if (video.readyState < 2) {
      await waitForVideoEvent(video, 'loadeddata', 10000);
    }

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    const duration = video.duration;
    if (!srcW || !srcH || !Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Could not read video metadata for ${file.name}`);
    }

    const timestamps = computeVideoSampleTimestamps(duration, fps, maxFrames);
    if (timestamps.length === 0) return [];

    const mainDim = computeTargetDimensions(srcW, srcH, maxDimension);
    const thumbDim = computeTargetDimensions(srcW, srcH, 240);

    const mainCanvas = document.createElement('canvas');
    mainCanvas.width = mainDim.width;
    mainCanvas.height = mainDim.height;
    const mainCtx = mainCanvas.getContext('2d');

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbDim.width;
    thumbCanvas.height = thumbDim.height;
    const thumbCtx = thumbCanvas.getContext('2d');

    if (!mainCtx || !thumbCtx) {
      throw new Error('Could not acquire 2D canvas context for video ingest');
    }

    mainCtx.imageSmoothingEnabled = true;
    mainCtx.imageSmoothingQuality = 'high';
    thumbCtx.imageSmoothingEnabled = true;
    thumbCtx.imageSmoothingQuality = 'high';

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const results: IngestedFrame[] = [];

    for (let i = 0; i < timestamps.length; i++) {
      const targetTime = timestamps[i];
      if (Math.abs(video.currentTime - targetTime) > 0.001) {
        const seekPromise = waitForVideoEvent(video, 'seeked', 4000);
        video.currentTime = targetTime;
        await seekPromise;
      }

      mainCtx.drawImage(video, 0, 0, mainDim.width, mainDim.height);
      thumbCtx.drawImage(video, 0, 0, thumbDim.width, thumbDim.height);

      const [blob, thumbBlob] = await Promise.all([
        canvasToBlob(mainCanvas, 0.9),
        canvasToBlob(thumbCanvas, 0.72),
      ]);

      results.push({
        blob,
        thumbBlob,
        width: mainDim.width,
        height: mainDim.height,
        sourceName: `${baseName}_${String(i + 1).padStart(4, '0')}.jpg`,
      });

      onProgress?.(i + 1, timestamps.length);
      if (i % 4 === 3) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    return results;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
