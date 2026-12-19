import {
  DEFAULT_TRANSFORM,
  type AspectRatioOption,
  type FrameRecord,
  type FrameTransform,
  type MaskFillMode,
  type OnionConfig,
} from '../types';

export interface TimelineSlot {
  frameIndex: number;
  frameId: string;
  repeatIndex: number;
  hold: number;
}

export function makeEvenDimension(value: number): number {
  const n = Math.max(2, Math.round(value));
  return n % 2 === 0 ? n : n - 1;
}

export function computeCanvasSize(
  frames: Pick<FrameRecord, 'width' | 'height'>[],
  aspectRatio: AspectRatioOption,
  maxEdge = 1920,
): { width: number; height: number } {
  const first = frames[0];
  let ratio = first ? first.width / first.height : 16 / 9;

  if (aspectRatio === '16:9') ratio = 16 / 9;
  else if (aspectRatio === '9:16') ratio = 9 / 16;
  else if (aspectRatio === '4:3') ratio = 4 / 3;
  else if (aspectRatio === '1:1') ratio = 1;

  if (ratio >= 1) {
    const width = makeEvenDimension(Math.min(maxEdge, first && aspectRatio === 'auto' ? first.width : maxEdge));
    const height = makeEvenDimension(width / ratio);
    return { width, height };
  } else {
    const height = makeEvenDimension(Math.min(maxEdge, first && aspectRatio === 'auto' ? first.height : maxEdge));
    const width = makeEvenDimension(height * ratio);
    return { width, height };
  }
}

export function computeGhostOpacity(
  baseOpacity: number,
  step: number,
  totalCount: number,
  falloff: OnionConfig['falloff'],
): number {
  if (totalCount <= 0 || step <= 0 || baseOpacity <= 0) return 0;
  const clampedBase = Math.min(1, Math.max(0, baseOpacity));
  if (falloff === 'exponential') {
    return clampedBase * Math.pow(0.58, step - 1);
  }
  const factor = (totalCount - step + 1) / totalCount;
  return clampedBase * factor;
}

export function expandTimeline(
  frames: Pick<FrameRecord, 'id' | 'hold'>[],
): TimelineSlot[] {
  const slots: TimelineSlot[] = [];
  for (let i = 0; i < frames.length; i++) {
    const hold = Math.max(1, Math.min(12, Math.round(frames[i].hold || 1)));
    for (let r = 0; r < hold; r++) {
      slots.push({
        frameIndex: i,
        frameId: frames[i].id,
        repeatIndex: r,
        hold,
      });
    }
  }
  return slots;
}

export function computeTotalDurationSec(
  frames: Pick<FrameRecord, 'id' | 'hold'>[],
  fps: number,
): number {
  if (fps <= 0 || frames.length === 0) return 0;
  const totalSlots = frames.reduce(
    (sum, f) => sum + Math.max(1, Math.min(12, Math.round(f.hold || 1))),
    0,
  );
  return totalSlots / fps;
}

export function computeEffectiveGain(
  exposureGain: number | undefined,
  deflickerStrength = 1,
): number {
  const raw = exposureGain ?? 1;
  const strength = Math.min(1, Math.max(0, deflickerStrength));
  return 1 + (raw - 1) * strength;
}

export function drawTransformedSource(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  transform: FrameTransform,
  fit: 'contain' | 'cover' = 'cover',
  brightnessGain = 1,
): void {
  const scaleX = canvasW / srcW;
  const scaleY = canvasH / srcH;
  const baseScale = fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);

  const drawW = srcW * baseScale;
  const drawH = srcH * baseScale;

  // Transform offsets are stored relative to a 1080p-ish canvas; scale proportionally
  const offsetScale = canvasW / 1080;

  ctx.save();
  if (Math.abs(brightnessGain - 1) > 0.005 && 'filter' in ctx) {
    ctx.filter = `brightness(${brightnessGain.toFixed(4)})`;
  }
  ctx.translate(
    canvasW / 2 + transform.dx * offsetScale,
    canvasH / 2 + transform.dy * offsetScale,
  );
  if (transform.rotation !== 0) {
    ctx.rotate((transform.rotation * Math.PI) / 180);
  }
  if (transform.scale !== 1) {
    ctx.scale(transform.scale, transform.scale);
  }
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

export const CHROMA_GREEN_HEX = '#00FF00';

let maskScratchCanvas: HTMLCanvasElement | null = null;

function getMaskScratchContext(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!maskScratchCanvas) {
    maskScratchCanvas = document.createElement('canvas');
  }
  if (maskScratchCanvas.width !== width || maskScratchCanvas.height !== height) {
    maskScratchCanvas.width = width;
    maskScratchCanvas.height = height;
  }
  const ctx = maskScratchCanvas.getContext('2d');
  if (!ctx) return null;
  return { canvas: maskScratchCanvas, ctx };
}

function getSourceDimensions(source: CanvasImageSource): { width: number; height: number } | null {
  if ('naturalWidth' in source && typeof source.naturalWidth === 'number' && source.naturalWidth > 0) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  if ('width' in source && typeof source.width === 'number' && source.width > 0 && 'height' in source && typeof source.height === 'number' && source.height > 0) {
    return { width: source.width, height: source.height };
  }
  return null;
}

export function applyMaskPatch(
  targetCtx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  maskSource: CanvasImageSource | null,
  maskFillMode: MaskFillMode,
  cleanPlateBitmap: CanvasImageSource | null | undefined,
  fit: 'contain' | 'cover' = 'cover',
  maskInvert = false,
): void {
  if (!maskSource && !maskInvert) return;
  if (maskFillMode === 'clean-plate' && !cleanPlateBitmap) {
    return;
  }
  const scratch = getMaskScratchContext(canvasW, canvasH);
  if (!scratch) return;

  const { canvas: scratchCanvas, ctx: sctx } = scratch;
  sctx.save();
  sctx.globalAlpha = 1;
  if ('filter' in sctx) sctx.filter = 'none';
  sctx.globalCompositeOperation = 'source-over';
  sctx.clearRect(0, 0, canvasW, canvasH);

  const drawFill = () => {
    if (maskFillMode === 'clean-plate' && cleanPlateBitmap) {
      const dims = getSourceDimensions(cleanPlateBitmap);
      if (dims) {
        drawTransformedSource(
          sctx,
          cleanPlateBitmap,
          dims.width,
          dims.height,
          canvasW,
          canvasH,
          DEFAULT_TRANSFORM,
          fit,
          1,
        );
      } else {
        sctx.drawImage(cleanPlateBitmap, 0, 0, canvasW, canvasH);
      }
    } else {
      sctx.fillStyle = CHROMA_GREEN_HEX;
      sctx.fillRect(0, 0, canvasW, canvasH);
    }
  };

  if (maskInvert) {
    // Keep mode: fill entire background, then punch out the kept mask area
    drawFill();
    if (maskSource) {
      sctx.globalCompositeOperation = 'destination-out';
      sctx.drawImage(maskSource, 0, 0, canvasW, canvasH);
    }
  } else if (maskSource) {
    // Remove mode: draw mask, then keep fill only inside the mask
    sctx.drawImage(maskSource, 0, 0, canvasW, canvasH);
    sctx.globalCompositeOperation = 'source-in';
    drawFill();
  }
  sctx.restore();

  targetCtx.save();
  targetCtx.globalAlpha = 1;
  targetCtx.globalCompositeOperation = 'source-over';
  if ('filter' in targetCtx) targetCtx.filter = 'none';
  targetCtx.drawImage(scratchCanvas, 0, 0);
  targetCtx.restore();
}

export interface ComposeFrameOptions {
  frames: FrameRecord[];
  activeIndex: number;
  getBitmap: (frame: FrameRecord) => ImageBitmap | HTMLImageElement | null;
  /** Optional alpha mask provider (live canvas during brush stroke or cached ImageBitmap) */
  getMask?: (frame: FrameRecord) => CanvasImageSource | null;
  /** How masked areas are filled ('chroma-green' | 'clean-plate') */
  maskFillMode?: MaskFillMode;
  /** When true, mask marks areas to KEEP instead of areas to REMOVE */
  maskInvert?: boolean;
  /** Optional decoded clean plate image when maskFillMode === 'clean-plate' */
  cleanPlateBitmap?: CanvasImageSource | null;
  onion: OnionConfig;
  /** True when rendering for exported video (ignores nextCount) */
  forExport?: boolean;
  fit?: 'contain' | 'cover';
  /** Deflicker strength multiplier (0..1) */
  deflickerStrength?: number;
}

export function composeFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  options: ComposeFrameOptions,
): void {
  const {
    frames,
    activeIndex,
    getBitmap,
    getMask,
    maskFillMode = 'chroma-green',
    maskInvert = false,
    cleanPlateBitmap = null,
    onion,
    forExport = false,
    fit = 'cover',
    deflickerStrength = 1,
  } = options;

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if ('filter' in ctx) ctx.filter = 'none';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const currentFrame = frames[activeIndex];
  if (!currentFrame) {
    ctx.restore();
    return;
  }

  const currentImg = getBitmap(currentFrame);
  if (currentImg) {
    drawTransformedSource(
      ctx,
      currentImg,
      currentFrame.width,
      currentFrame.height,
      canvasW,
      canvasH,
      currentFrame.transform,
      fit,
      computeEffectiveGain(currentFrame.exposureGain, deflickerStrength),
    );
  }

  const currentMask = getMask?.(currentFrame) ?? null;
  if (currentMask || maskInvert) {
    applyMaskPatch(
      ctx,
      canvasW,
      canvasH,
      currentMask,
      maskFillMode,
      cleanPlateBitmap,
      fit,
      maskInvert,
    );
  }

  if (onion.enabled && onion.opacity > 0) {
    // Draw previous ghost frames from oldest to newest
    const prevCount = Math.min(5, Math.max(0, onion.prevCount));
    for (let step = prevCount; step >= 1; step--) {
      const ghostIdx = activeIndex - step;
      if (ghostIdx < 0) continue;
      const ghostFrame = frames[ghostIdx];
      const ghostImg = getBitmap(ghostFrame);
      if (!ghostImg) continue;

      const alpha = computeGhostOpacity(onion.opacity, step, prevCount, onion.falloff);
      if (alpha <= 0.005) continue;

      ctx.save();
      ctx.globalCompositeOperation = onion.blendMode;
      ctx.globalAlpha = onion.blendMode === 'difference' ? Math.min(1, alpha * 1.6) : alpha;
      drawTransformedSource(
        ctx,
        ghostImg,
        ghostFrame.width,
        ghostFrame.height,
        canvasW,
        canvasH,
        ghostFrame.transform,
        fit,
        computeEffectiveGain(ghostFrame.exposureGain, deflickerStrength),
      );
      ctx.restore();
    }

    // Optional next-frame ghost in editor mode only
    if (!forExport && onion.nextCount > 0 && activeIndex + 1 < frames.length) {
      const nextFrame = frames[activeIndex + 1];
      const nextImg = getBitmap(nextFrame);
      if (nextImg) {
        ctx.save();
        ctx.globalCompositeOperation = onion.blendMode === 'difference' ? 'source-over' : onion.blendMode;
        ctx.globalAlpha = onion.opacity * 0.45;
        drawTransformedSource(
          ctx,
          nextImg,
          nextFrame.width,
          nextFrame.height,
          canvasW,
          canvasH,
          nextFrame.transform,
          fit,
          computeEffectiveGain(nextFrame.exposureGain, deflickerStrength),
        );
        ctx.restore();
      }
    }
  }

  ctx.restore();
}
