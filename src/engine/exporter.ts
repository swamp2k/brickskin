import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type {
  AspectRatioOption,
  FrameRecord,
  MaskFillMode,
  OnionConfig,
  SmoothingMode,
} from '../types';
import { FrameBitmapCache } from './bitmapCache';
import {
  composeFrameToCanvas,
  computeCanvasSize,
  expandTimeline,
} from './compositor';
import { blendFramesCanvas, FlowInterpolator } from './flowWarp';

export interface ExportOptions {
  frames: FrameRecord[];
  fps: number;
  maxEdge: number;
  aspectRatio: AspectRatioOption;
  onion: OnionConfig;
  bakeOnion: boolean;
  smoothingMode?: SmoothingMode;
  deflickerStrength?: number;
  maskFillMode?: MaskFillMode;
  maskInvert?: boolean;
  cleanPlateBlob?: Blob;
  onProgress?: (completed: number, total: number, status: string) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
  outputFps: number;
  totalFrames: number;
  durationSec: number;
  encoderUsed: 'webcodecs-mp4' | 'mediarecorder-fallback';
}

const H264_CODECS = [
  'avc1.640028', // High Profile L4.0
  'avc1.4d0028', // Main Profile L4.0
  'avc1.42001f', // Baseline L3.1
  'avc1.42E01E', // Constrained Baseline
];

async function pickSupportedH264Config(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  for (const codec of H264_CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      // Try next codec
    }
  }
  return null;
}

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create export 2D canvas context');
  return { canvas, ctx };
}

async function renderSlotToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frames: FrameRecord[],
  frameIndex: number,
  cache: FrameBitmapCache,
  effectiveOnion: OnionConfig,
  aspectRatio: AspectRatioOption,
  deflickerStrength: number,
  maskFillMode: MaskFillMode,
  maskInvert: boolean,
  cleanPlateBitmap: ImageBitmap | null,
): Promise<void> {
  const prevNeeded = effectiveOnion.enabled ? Math.min(5, effectiveOnion.prevCount) : 0;
  const startIdx = Math.max(0, frameIndex - prevNeeded);
  for (let idx = startIdx; idx <= frameIndex; idx++) {
    await cache.load(frames[idx]);
  }
  await cache.loadMask(frames[frameIndex]);
  composeFrameToCanvas(ctx, width, height, {
    frames,
    activeIndex: frameIndex,
    getBitmap: (f) => cache.getSync(f.id),
    getMask: (f) => cache.getMaskSync(f.id, f.maskBlob),
    maskFillMode,
    maskInvert,
    cleanPlateBitmap,
    onion: effectiveOnion,
    forExport: true,
    fit: aspectRatio === 'auto' ? 'contain' : 'cover',
    deflickerStrength,
  });
}

async function exportWithWebCodecs(
  options: ExportOptions,
  width: number,
  height: number,
  outputFps: number,
  encoderConfig: VideoEncoderConfig,
): Promise<ExportResult> {
  const {
    frames,
    onion,
    bakeOnion,
    smoothingMode = 'off',
    deflickerStrength = 1,
    maskFillMode = 'chroma-green',
    maskInvert = false,
    cleanPlateBlob,
    onProgress,
    signal,
  } = options;
  const slots = expandTimeline(frames);
  const is2x = smoothingMode !== 'off';
  const totalOut = is2x ? slots.length * 2 : slots.length;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(encoderConfig);

  const bufA = makeCanvas(width, height);
  const bufB = makeCanvas(width, height);
  const outBuf = makeCanvas(width, height);
  const cache = new FrameBitmapCache(12);
  const interpolator = smoothingMode === 'flow-2x' ? new FlowInterpolator() : null;
  const cleanPlateBitmap = cleanPlateBlob ? await createImageBitmap(cleanPlateBlob) : null;

  const effectiveOnion: OnionConfig = bakeOnion
    ? { ...onion, enabled: true, nextCount: 0 }
    : { ...onion, enabled: false };

  const frameDurationUs = Math.round(1_000_000 / outputFps);
  const keyFrameInterval = Math.max(1, Math.round(outputFps * 2));

  let emitted = 0;
  const emitCanvas = async (srcCanvas: HTMLCanvasElement, label: string) => {
    if (signal?.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }
    if (encoderError) throw encoderError;

    const timestampUs = Math.round((emitted / outputFps) * 1_000_000);
    const vf = new VideoFrame(srcCanvas, {
      timestamp: timestampUs,
      duration: frameDurationUs,
    });

    while (encoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 8));
    }

    encoder.encode(vf, { keyFrame: emitted % keyFrameInterval === 0 });
    vf.close();
    emitted++;
    onProgress?.(emitted, totalOut, label);
    if (emitted % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  try {
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      await renderSlotToCanvas(
        bufA.ctx,
        width,
        height,
        frames,
        slot.frameIndex,
        cache,
        effectiveOnion,
        options.aspectRatio,
        deflickerStrength,
        maskFillMode,
        maskInvert,
        cleanPlateBitmap,
      );

      await emitCanvas(bufA.canvas, `Encoding frame ${emitted + 1} / ${totalOut}`);

      if (is2x) {
        const nextSlot = slots[i + 1];
        if (!nextSlot || nextSlot.frameIndex === slot.frameIndex) {
          // Last frame or held duplicate — repeat cleanly without warping
          await emitCanvas(bufA.canvas, `Encoding frame ${emitted + 1} / ${totalOut}`);
        } else {
          await renderSlotToCanvas(
            bufB.ctx,
            width,
            height,
            frames,
            nextSlot.frameIndex,
            cache,
            effectiveOnion,
            options.aspectRatio,
            deflickerStrength,
            maskFillMode,
            maskInvert,
            cleanPlateBitmap,
          );
          if (interpolator) {
            await interpolator.synthesizeMidpoint(bufA.canvas, bufB.canvas, outBuf.ctx, 0.5);
          } else {
            blendFramesCanvas(outBuf.ctx, bufA.canvas, bufB.canvas, 0.5);
          }
          await emitCanvas(
            outBuf.canvas,
            smoothingMode === 'flow-2x'
              ? `Interpolating ${emitted + 1} / ${totalOut}`
              : `Blending ${emitted + 1} / ${totalOut}`,
          );
        }
      }
    }

    onProgress?.(totalOut, totalOut, 'Finalizing MP4…');
    await encoder.flush();
    if (encoderError) throw encoderError;

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });

    return {
      blob,
      mimeType: 'video/mp4',
      extension: 'mp4',
      width,
      height,
      outputFps,
      totalFrames: emitted,
      durationSec: emitted / outputFps,
      encoderUsed: 'webcodecs-mp4',
    };
  } finally {
    cleanPlateBitmap?.close();
    interpolator?.dispose();
    cache.clear();
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }
}

async function exportWithMediaRecorder(
  options: ExportOptions,
  width: number,
  height: number,
  outputFps: number,
): Promise<ExportResult> {
  const {
    frames,
    onion,
    bakeOnion,
    smoothingMode = 'off',
    deflickerStrength = 1,
    maskFillMode = 'chroma-green',
    maskInvert = false,
    cleanPlateBlob,
    onProgress,
    signal,
  } = options;
  const slots = expandTimeline(frames);
  const is2x = smoothingMode !== 'off';
  const totalOut = is2x ? slots.length * 2 : slots.length;

  const bufA = makeCanvas(width, height);
  const bufB = makeCanvas(width, height);
  const outBuf = makeCanvas(width, height);

  const mimeCandidates = [
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType =
    mimeCandidates.find(
      (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    ) ?? 'video/webm';

  const stream = outBuf.canvas.captureStream(outputFps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error('MediaRecorder encoding failed'));
  });

  const cache = new FrameBitmapCache(12);
  const interpolator = smoothingMode === 'flow-2x' ? new FlowInterpolator() : null;
  const cleanPlateBitmap = cleanPlateBlob ? await createImageBitmap(cleanPlateBlob) : null;
  const effectiveOnion: OnionConfig = bakeOnion
    ? { ...onion, enabled: true, nextCount: 0 }
    : { ...onion, enabled: false };

  recorder.start();
  const frameIntervalMs = 1000 / outputFps;
  let emitted = 0;

  try {
    for (let i = 0; i < slots.length; i++) {
      if (signal?.aborted) {
        recorder.stop();
        throw new DOMException('Export cancelled', 'AbortError');
      }
      const slot = slots[i];
      await renderSlotToCanvas(
        bufA.ctx,
        width,
        height,
        frames,
        slot.frameIndex,
        cache,
        effectiveOnion,
        options.aspectRatio,
        deflickerStrength,
        maskFillMode,
        maskInvert,
        cleanPlateBitmap,
      );
      outBuf.ctx.drawImage(bufA.canvas, 0, 0);
      emitted++;
      onProgress?.(emitted, totalOut, `Recording frame ${emitted} / ${totalOut}`);
      await new Promise((r) => setTimeout(r, frameIntervalMs));

      if (is2x) {
        const nextSlot = slots[i + 1];
        if (!nextSlot || nextSlot.frameIndex === slot.frameIndex) {
          outBuf.ctx.drawImage(bufA.canvas, 0, 0);
        } else {
          await renderSlotToCanvas(
            bufB.ctx,
            width,
            height,
            frames,
            nextSlot.frameIndex,
            cache,
            effectiveOnion,
            options.aspectRatio,
            deflickerStrength,
            maskFillMode,
            maskInvert,
            cleanPlateBitmap,
          );
          if (interpolator) {
            await interpolator.synthesizeMidpoint(bufA.canvas, bufB.canvas, outBuf.ctx, 0.5);
          } else {
            blendFramesCanvas(outBuf.ctx, bufA.canvas, bufB.canvas, 0.5);
          }
        }
        emitted++;
        onProgress?.(emitted, totalOut, `Recording frame ${emitted} / ${totalOut}`);
        await new Promise((r) => setTimeout(r, frameIntervalMs));
      }
    }

    recorder.stop();
    await stopped;

    const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(chunks, { type: mimeType });

    return {
      blob,
      mimeType,
      extension,
      width,
      height,
      outputFps,
      totalFrames: emitted,
      durationSec: emitted / outputFps,
      encoderUsed: 'mediarecorder-fallback',
    };
  } finally {
    cleanPlateBitmap?.close();
    interpolator?.dispose();
    cache.clear();
    stream.getTracks().forEach((t) => t.stop());
  }
}

export async function exportStopMotionVideo(options: ExportOptions): Promise<ExportResult> {
  if (options.frames.length === 0) {
    throw new Error('Add at least one photo before exporting.');
  }

  const { width, height } = computeCanvasSize(
    options.frames,
    options.aspectRatio,
    options.maxEdge,
  );

  const outputFps =
    options.smoothingMode && options.smoothingMode !== 'off'
      ? Math.min(60, options.fps * 2)
      : options.fps;

  const pixels = width * height;
  const bitrate = pixels > 1_500_000 ? 8_000_000 : pixels > 800_000 ? 5_000_000 : 3_000_000;

  const h264Config = await pickSupportedH264Config(width, height, outputFps, bitrate);
  if (h264Config) {
    return exportWithWebCodecs(options, width, height, outputFps, h264Config);
  }
  return exportWithMediaRecorder(options, width, height, outputFps);
}
