# BrickSkin — Stop-Motion Lego Studio (PWA)

BrickSkin is a free, offline-first Progressive Web App for making Lego stop-motion animations on iPhone, iPad, Android, or desktop — no paywalls, no accounts, and no server uploads.

## What It Does
- **Batch Photo Ingest**: Pick dozens or hundreds of photos from your camera roll. Photos are sorted naturally (`IMG_2` before `IMG_10`) and resized to a crisp 1080p working copy in local IndexedDB so mobile browsers don't run out of memory.
- **Variable Onion-Skinning (Everywhere)**:
  - **Studio Editor**: Overlay 1–5 previous frames with adjustable opacity, decay curve, and blend modes (`Normal`, `Screen`, `Diff` for spotting tripod bumps, `Multiply`).
  - **Live Camera Capture**: Shoot directly with your phone's rear camera with a live onion-skin overlay, rule-of-thirds grid, Spacebar/Bluetooth shutter remote support, and one-tap Undo.
  - **Baked Video Trails**: Optionally bake the onion-skin ghosting trails directly into the exported MP4 video.
- **Frame Alignment & Auto-Stabilize**: Drag directly on the photo or use the `1px` / `5px` D-pad (plus rotation & zoom), or tap **Auto-Stabilize** (2D FFT phase correlation) to automatically cancel tripod jitter with subtle auto-crop zoom.
- **Auto-Deflicker**: Smooths out auto-exposure lighting pulses between shots using trimmed-mean rolling luminance matching with a live Strength slider (`0–100%`).
- **2x Motion Smoothing**: Choose `Off (1x)`, `2x Blend`, or `2x Optical Flow` (Web Worker + WebGL2 bidirectional midpoint warping with scene-cut protection) to double your output FPS (e.g., 12 → 24 fps) right in the browser.
- **Timing & Filmstrip**: Reorder, duplicate, delete, set per-frame **Hold (`1x–12x`)**, and tune **FPS (`1–30`)** + aspect ratio (`auto`, `16:9`, `9:16`, `4:3`, `1:1`).
- **Local MP4 Export**: Uses hardware-accelerated WebCodecs (`VideoEncoder` H.264) + `mp4-muxer` (with a `MediaRecorder` fallback), plus the native mobile Share Sheet so you can save straight to Apple Photos / Google Photos.

## How It Fits Together
- `src/db/storage.ts` — IndexedDB persistence via Dexie (projects + frame blobs + thumbnails).
- `src/engine/imageIngest.ts` — Natural sorting, 1080p downscaling, thumbnail generation, and camera frame capture.
- `src/engine/compositor.ts` — Shared canvas renderer used by Studio preview, alignment, and video export.
- `src/engine/exporter.ts` — Client-side H.264 MP4 encoder (`WebCodecs` + `mp4-muxer`) with `MediaRecorder` fallback.
- `src/components/` — Mobile-first views (`EditorView`, `CaptureView`, `ExportView`, `Filmstrip`, `ProjectDrawer`).

## Running Locally
```bash
npm install
npm run dev
```

## Building & Deploying
```bash
npm run build
```
This produces a 100% static bundle in `dist/` that you can host on Cloudflare Pages, GitHub Pages, or behind HTTPS on your Unraid reverse proxy.

> **Mobile Camera Note**: iOS Safari and Android Chrome require **HTTPS** (or `localhost`) to allow live camera access (`getUserMedia`). Photo import, onion-skinning, alignment, and MP4 export work offline once installed to your Home Screen.
