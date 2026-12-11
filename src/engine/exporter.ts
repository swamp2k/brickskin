import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { AspectRatioOption, FrameRecord, OnionConfig } from '../types';
import { FrameBitmapCache } from './bitmapCache';
import {
  composeFrameToCanvas,
  computeCanvasSize,
  expandTimeline,
} from './compositor';

export interface ExportOptions {
  frames: FrameRecord[];
  fps: number;
  maxEdge: number;
  aspectRatio: AspectRatioOption;
  onion: OnionConfig;
  bakeOnion: boolean;
  onProgress?: (completed: number, total: number, status: string) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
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

async function exportWithWebCodecs(
  options: ExportOptions,
  width: number,
  height: number,
  encoderConfig: VideoEncoderConfig,
): Promise<ExportResult> {
  const { frames, fps, onion, bakeOnion, onProgress, signal } = options;
  const slots = expandTimeline(frames);
  const total = slots.length;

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

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    encoder.close();
    throw new Error('Could not create export 2D canvas context');
  }

  const cache = new FrameBitmapCache(12);
  const effectiveOnion: OnionConfig = bakeOnion
    ? { ...onion, enabled: true, nextCount: 0 }
    : { ...onion, enabled: false };

  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyFrameInterval = Math.max(1, Math.round(fps * 2));

  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      if (encoderError) throw encoderError;

      const slot = slots[i];
      // Load current frame + needed ghost frames
      const prevNeeded = effectiveOnion.enabled ? Math.min(5, effectiveOnion.prevCount) : 0;
      const startIdx = Math.max(0, slot.frameIndex - prevNeeded);
      for (let idx = startIdx; idx <= slot.frameIndex; idx++) {
        await cache.load(frames[idx]);
      }

      composeFrameToCanvas(ctx, width, height, {
        frames,
        activeIndex: slot.frameIndex,
        getBitmap: (f) => cache.getSync(f.id),
        onion: effectiveOnion,
        forExport: true,
        fit: options.aspectRatio === 'auto' ? 'contain' : 'cover',
      });

      const timestampUs = Math.round((i / fps) * 1_000_000);
      const vf = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      // Backpressure guard so mobile encoders don't queue too many frames in RAM
      while (encoder.encodeQueueSize > 6) {
        await new Promise((r) => setTimeout(r, 8));
      }

      encoder.encode(vf, { keyFrame: i % keyFrameInterval === 0 });
      vf.close();

      onProgress?.(i + 1, total, `Encoding frame ${i + 1} / ${total}`);
      if (i % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress?.(total, total, 'Finalizing MP4…');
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
      totalFrames: total,
      durationSec: total / fps,
      encoderUsed: 'webcodecs-mp4',
    };
  } finally {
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
): Promise<ExportResult> {
  const { frames, fps, onion, bakeOnion, onProgress, signal } = options;
  const slots = expandTimeline(frames);
  const total = slots.length;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create export 2D canvas context');

  const mimeCandidates = [
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType =
    mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ??
    'video/webm';

  const stream = canvas.captureStream(fps);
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
  const effectiveOnion: OnionConfig = bakeOnion
    ? { ...onion, enabled: true, nextCount: 0 }
    : { ...onion, enabled: false };

  recorder.start();
  const frameIntervalMs = 1000 / fps;

  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) {
        recorder.stop();
        throw new DOMException('Export cancelled', 'AbortError');
      }
      const slot = slots[i];
      const prevNeeded = effectiveOnion.enabled ? Math.min(5, effectiveOnion.prevCount) : 0;
      const startIdx = Math.max(0, slot.frameIndex - prevNeeded);
      for (let idx = startIdx; idx <= slot.frameIndex; idx++) {
        await cache.load(frames[idx]);
      }

      composeFrameToCanvas(ctx, width, height, {
        frames,
        activeIndex: slot.frameIndex,
        getBitmap: (f) => cache.getSync(f.id),
        onion: effectiveOnion,
        forExport: true,
        fit: options.aspectRatio === 'auto' ? 'contain' : 'cover',
      });

      onProgress?.(i + 1, total, `Recording frame ${i + 1} / ${total}`);
      await new Promise((r) => setTimeout(r, frameIntervalMs));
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
      totalFrames: total,
      durationSec: total / fps,
      encoderUsed: 'mediarecorder-fallback',
    };
  } finally {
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

  // Target crisp H.264 bitrate scaled by pixel count
  const pixels = width * height;
  const bitrate = pixels > 1_500_000 ? 8_000_000 : pixels > 800_000 ? 5_000_000 : 3_000_000;

  const h264Config = await pickSupportedH264Config(width, height, options.fps, bitrate);
  if (h264Config) {
    return exportWithWebCodecs(options, width, height, h264Config);
  }
  return exportWithMediaRecorder(options, width, height);
}
