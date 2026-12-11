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
