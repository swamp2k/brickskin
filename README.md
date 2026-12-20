# BrickSkin — Stop-Motion Lego Studio (PWA)

BrickSkin is a free, offline-first Progressive Web App for making Lego stop-motion animations on iPhone, iPad, Android, or desktop — no paywalls, no accounts, and all your photos stay locally in your browser.

It combines a distraction-free **Floating Studio Pill** editor, live camera capture with variable onion-skinning, automatic tripod stabilization and deflickering, per-frame rig masking (Chroma Green `#00FF00` & Clean Plate), short video clip ingest, and an optional self-hosted **SAM2.1 GPU Object Tracking** sidecar (`ghcr.io/swamp2k/brickskin-sam:latest`) for one-tap AI cutouts across your entire timeline.

Live demo: **https://brickskin.pages.dev**

---

## Features

- **Batch Photo & Video Clip Ingest**:
  - Pick dozens or hundreds of photos from your camera roll (sorted naturally: `IMG_2` before `IMG_10`), or import short video clips (`MP4`, `MOV`, `WebM`) sampled automatically at your project FPS.
  - Frames are stored as crisp 1080p working copies + 240px thumbnails in local IndexedDB so mobile browsers don't run out of memory.
- **Per-Frame Rig Masking (Chroma Green & Clean Plate)**:
  - Paint directly on the stage with touch or mouse (`Erase` / `Restore`, adjustable brush size, **Carry forward** to next frame).
  - **Chroma Green (`#00FF00`)** punches masked regions out live and bakes them into exported MP4s for clean overlay keying in CapCut, Premiere, or DaVinci Resolve.
  - **Clean Plate** reveals your empty-set background through painted masks — set any frame as a clean plate, shoot one directly from the live camera, or **Auto-brew** a per-pixel temporal median plate across your shots so moving minifigs and hands vanish automatically.
- **Optional Self-Hosted AI Object Tracking (SAM2.1 Tiny on GPU)**:
  - Public app stays 100% open; sign in with your own Bearer token in the slide-in drawer to unlock **Track object**.
  - Tap `+ Keep` (and optional `− Exclude`) pins on your minifig, verify a **1-frame preview** (~2s), then **Approve & track all** to mask the entire timeline. Results write directly into BrickSkin's normal `maskBlob`, so your manual brush can still touch up any frame.
  - Live green/red status dot in the top bar indicates whether your GPU container is online.
- **Variable Onion-Skinning (Everywhere)**:
  - **Studio Editor**: Overlay 1–5 previous frames with adjustable opacity, decay curve, and blend modes (`Normal`, `Screen`, `Diff`, `Multiply`).
  - **Live Camera Capture**: Rear/front camera viewfinder with live onion-skin overlay, rule-of-thirds grid, Spacebar/Bluetooth shutter remote trigger, and dedicated **Plate** capture button.
  - **Baked Video Trails**: Optionally bake onion-skin ghosting trails directly into the exported MP4.
- **Frame Alignment, Auto-Stabilize & Auto-Deflicker**:
  - Drag directly on the stage or use the `1px` / `5px` D-pad (plus rotation & zoom, with "Apply to following").
  - **Auto-Stabilize** (2D FFT phase correlation) cancels tripod jitter; **Auto-Deflicker** smooths shot-to-shot auto-exposure pulses.
- **2x Motion Smoothing & Local H.264 MP4 Export**:
  - Export at `Off (1x)`, `2x Blend`, or `2x Optical Flow` (Web Worker + WebGL2 bidirectional midpoint warping).
  - Uses hardware-accelerated WebCodecs (`VideoEncoder` H.264) + `mp4-muxer` (with `MediaRecorder` fallback) and native mobile Share Sheet support.
- **Global Project Undo**:
  - Single top-bar **Undo** button (and `Ctrl/Cmd+Z`) reverts any edit across the project — brush strokes, AI tracks, clean plates, alignment, stabilization, frame reorders/deletes, and project settings.

---

## How It Fits Together

- `src/db/storage.ts` — IndexedDB persistence via Dexie (projects, frames, masks, clean plates, atomic state restore for Global Undo).
- `src/engine/imageIngest.ts` — Natural sorting, 1080p resize + 240px thumbnails, short video clip frame extraction, and live camera capture.
- `src/engine/compositor.ts` — Shared canvas renderer (transforms + deflicker + Chroma Green / Clean Plate rig masks + variable onion-skinning) used by Studio preview and MP4 export.
- `src/engine/cleanPlate.ts` — Single-frame clean plate renderer and per-pixel temporal median Auto-brew generator.
- `src/engine/stabilize.ts`, `deflicker.ts`, `opticalFlow.ts`, `flowWarp.ts` — Client-side stabilization, deflicker, and 2x optical-flow interpolation.
- `src/engine/exporter.ts` — Frame-accurate client-side H.264 MP4 encoder (`WebCodecs` + `mp4-muxer`, `MediaRecorder` fallback).
- `src/engine/samClient.ts` — Client for the optional self-hosted SAM2.1 GPU tracking container (`/health`, `/auth/verify`, `/preview`, `/track`).
- `server/sam2/` — FastAPI + Meta SAM2.1 Tiny Docker service published automatically to `ghcr.io/swamp2k/brickskin-sam:latest`.

---

## Installation & Self-Hosting

### 1. Run the Web App Locally

Requires Node.js 20+.

```bash
git clone https://github.com/swamp2k/brickskin.git
cd brickskin
npm install
npm run dev
```

Run tests and production build:

```bash
npm run test
npm run build
```

`npm run build` outputs a 100% static PWA bundle in `dist/` that can be deployed directly to **Cloudflare Pages**, **Netlify**, **Vercel**, **GitHub Pages**, or any static HTTPS host.

> **Mobile Camera Note**: iOS Safari and Android Chrome require **HTTPS** (or `localhost`) to allow live camera access (`getUserMedia`). Once installed to your Home Screen over HTTPS, photo/video import, masking, alignment, and MP4 export all work offline.

---

### 2. Optional: Self-Host the SAM2.1 GPU Object Tracker (Docker / Unraid)

If you want AI **Track object** support, run the companion GPU container on any Linux host or Unraid server with an NVIDIA GPU (even a 4 GB VRAM Pascal card like a **Quadro P1000** works smoothly thanks to SAM2.1 Tiny + CPU state offloading).

The prebuilt image is public on GitHub Container Registry and automatically updates via GitHub Actions:

```
ghcr.io/swamp2k/brickskin-sam:latest
```

#### Quick Start (`docker run`)

Generate an access token and start the container:

```bash
mkdir -p /path/to/appdata/brickskin-sam
TOKEN=$(openssl rand -hex 20)
echo "Save this BrickSkin login token: $TOKEN"

docker run -d \
  --name brickskin-sam \
  --restart unless-stopped \
  --runtime=nvidia \
  -e NVIDIA_VISIBLE_DEVICES=all \
  -e NVIDIA_DRIVER_CAPABILITIES=compute,utility \
  -e BRICKSKIN_API_TOKEN="$TOKEN" \
  -p 8795:8795 \
  -v /path/to/appdata/brickskin-sam:/data/checkpoints \
  ghcr.io/swamp2k/brickskin-sam:latest
```

> On standard Docker Engine with NVIDIA Container Toolkit, `--gpus all` can be used in place of `--runtime=nvidia`. On Unraid, `--runtime=nvidia` with `NVIDIA_VISIBLE_DEVICES=all` matches the Unraid Nvidia Driver plugin.

#### Verify the Container

On first startup, the container downloads `sam2.1_hiera_tiny.pt` (~155 MB) into `/data/checkpoints` (cached across container updates). Check readiness:

```bash
curl http://localhost:8795/health
```

Expected response once loaded (~10s):

```json
{
  "ok": true,
  "ready": true,
  "loading": false,
  "error": null,
  "gpu": "Quadro P1000",
  "device": "cuda",
  "model": "sam2.1_hiera_tiny",
  "authRequired": true
}
```

#### Expose Over HTTPS & Connect BrickSkin

1. Expose port `8795` over HTTPS using a **Cloudflare Tunnel** or reverse proxy (Nginx / Caddy / Traefik) — e.g. `https://sam.yourdomain.com` → `http://<server-ip>:8795`.
2. Open BrickSkin, tap the top-left slide-in menu button (or status dot), and enter your `BRICKSKIN_API_TOKEN` under **Object tracking**.
3. Once signed in, enter your HTTPS server URL, tap **Save**, and the top-bar status dot will turn **green** — unlocking **Track object** in the Floating Studio Pill.

#### Environment Variables (`server/sam2`)

| Variable | Default | Description |
| --- | --- | --- |
| `BRICKSKIN_API_TOKEN` | *(empty)* | Bearer token required for `/auth/verify`, `/preview`, and `/track`. Leave empty only on private LANs. |
| `ALLOWED_ORIGINS` | `*` | Comma-separated CORS origins (e.g. `https://brickskin.pages.dev`). |
| `CHECKPOINT_DIR` | `/data/checkpoints` | Directory where `sam2.1_hiera_tiny.pt` is cached. |
| `PORT` | `8795` | HTTP listen port inside the container. |
