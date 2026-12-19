import type { FrameRecord } from '../types';
import { computeEffectiveGain, drawTransformedSource } from './compositor';

export const DEFAULT_SAM_URL = 'https://brickskingpu.jeppesen.cc';

const STORAGE_TOKEN_KEY = 'brickskin_sam_token';
const STORAGE_URL_KEY = 'brickskin_sam_url';

export interface SamPoint {
  /** Normalized X coordinate (0..1) */
  x: number;
  /** Normalized Y coordinate (0..1) */
  y: number;
  /** 1 = Keep object, 0 = Exclude */
  label: 1 | 0;
}

export interface SamHealth {
  online: boolean;
  ready: boolean;
  loading?: boolean;
  gpu?: string;
  model?: string;
  authRequired?: boolean;
}

export interface SamConfig {
  token: string;
  serverUrl: string;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '') || DEFAULT_SAM_URL;
}

export function loadSamConfig(): SamConfig {
  try {
    const token = localStorage.getItem(STORAGE_TOKEN_KEY) ?? '';
    const serverUrl = normalizeServerUrl(
      localStorage.getItem(STORAGE_URL_KEY) ?? DEFAULT_SAM_URL,
    );
    return { token, serverUrl };
  } catch {
    return { token: '', serverUrl: DEFAULT_SAM_URL };
  }
}

export function saveSamConfig(config: Partial<SamConfig>): SamConfig {
  const current = loadSamConfig();
  const next: SamConfig = {
    token: config.token !== undefined ? config.token.trim() : current.token,
    serverUrl:
      config.serverUrl !== undefined
        ? normalizeServerUrl(config.serverUrl)
        : current.serverUrl,
  };
  try {
    if (next.token) localStorage.setItem(STORAGE_TOKEN_KEY, next.token);
    else localStorage.removeItem(STORAGE_TOKEN_KEY);

    if (next.serverUrl && next.serverUrl !== DEFAULT_SAM_URL) {
      localStorage.setItem(STORAGE_URL_KEY, next.serverUrl);
    } else {
      localStorage.removeItem(STORAGE_URL_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
  return next;
}

export async function checkSamHealth(serverUrl: string): Promise<SamHealth> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${normalizeServerUrl(serverUrl)}/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      return { online: false, ready: false };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      ready?: boolean;
      loading?: boolean;
      gpu?: string;
      model?: string;
      authRequired?: boolean;
    };
    return {
      online: Boolean(data.ok),
      ready: Boolean(data.ready),
      loading: Boolean(data.loading),
      gpu: data.gpu,
      model: data.model,
      authRequired: data.authRequired,
    };
  } catch {
    return { online: false, ready: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function verifySamToken(
  serverUrl: string,
  token: string,
): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${normalizeServerUrl(serverUrl)}/auth/verify`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token.trim()}` } : {},
      signal: controller.signal,
    });
    if (res.status === 401) {
      return { ok: false, error: 'Invalid access token' };
    }
    if (!res.ok) {
      return { ok: false, error: `Server error (${res.status})` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Cannot reach tracking server' };
  } finally {
    window.clearTimeout(timer);
  }
}

async function renderFrameToJpegBlob(
  frame: FrameRecord,
  width: number,
  height: number,
  fit: 'contain' | 'cover',
  deflickerStrength: number,
  maxEdge = 960,
): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const outW = Math.max(2, Math.round((width * scale) / 2) * 2);
  const outH = Math.max(2, Math.round((height * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create 2D context');

  const bmp = await createImageBitmap(frame.blob);
  try {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, outW, outH);
    drawTransformedSource(
      ctx,
      bmp,
      frame.width,
      frame.height,
      outW,
      outH,
      frame.transform,
      fit,
      computeEffectiveGain(frame.exposureGain, deflickerStrength),
    );
  } finally {
    bmp.close();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode frame JPEG'));
      },
      'image/jpeg',
      0.86,
    );
  });
}

function base64ToPngBlob(b64: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

export async function requestSamPreview(
  serverUrl: string,
  token: string,
  frame: FrameRecord,
  canvasW: number,
  canvasH: number,
  fit: 'contain' | 'cover',
  deflickerStrength: number,
  points: SamPoint[],
): Promise<Blob> {
  const jpeg = await renderFrameToJpegBlob(
    frame,
    canvasW,
    canvasH,
    fit,
    deflickerStrength,
    1024,
  );
  const form = new FormData();
  form.append('image', jpeg, 'frame.jpg');
  form.append('points', JSON.stringify(points));

  const res = await fetch(`${normalizeServerUrl(serverUrl)}/preview`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (res.status === 401) {
    throw new Error('Unauthorized — check your tracking login token');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Preview failed (${res.status})`);
  }
  return res.blob();
}

export async function requestSamTrack(
  serverUrl: string,
  token: string,
  frames: FrameRecord[],
  startIndex: number,
  canvasW: number,
  canvasH: number,
  fit: 'contain' | 'cover',
  deflickerStrength: number,
  points: SamPoint[],
  onProgress?: (status: string) => void,
): Promise<Blob[]> {
  const form = new FormData();
  for (let i = 0; i < frames.length; i++) {
    onProgress?.(`Preparing frame ${i + 1}/${frames.length}…`);
    const jpeg = await renderFrameToJpegBlob(
      frames[i],
      canvasW,
      canvasH,
      fit,
      deflickerStrength,
      960,
    );
    form.append('frames', jpeg, `${String(i).padStart(5, '0')}.jpg`);
  }
  form.append('startIndex', String(startIndex));
  form.append('points', JSON.stringify(points));

  onProgress?.(`Tracking ${frames.length} frames on GPU…`);
  const res = await fetch(`${normalizeServerUrl(serverUrl)}/track`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  if (res.status === 401) {
    throw new Error('Unauthorized — check your tracking login token');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Tracking failed (${res.status})`);
  }

  const data = (await res.json()) as { masks: string[] };
  if (!Array.isArray(data.masks)) {
    throw new Error('Invalid tracking response');
  }
  return data.masks.map(base64ToPngBlob);
}
