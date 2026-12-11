# Architecture & Design Decisions

## 2026-12-11 — Mobile-First PWA with Unified Canvas Compositor
- **Context**: Needed a free, no-paywall stop-motion app for iPhone/iPad and Android that supports batch photo ingest, variable onion-skinning (for alignment, live capture, and baked into exported video), and MP4 export.
- **Why**:
  - **PWA over Native**: Zero App Store/signing friction, instant install to Home Screen on iOS & Android, 100% offline via Service Worker + IndexedDB.
  - **1080p Ingest Downscaling + LRU `ImageBitmap` Cache**: Raw 12MP phone photos quickly crash mobile Safari tabs if decoded simultaneously. Downscaling on import to max 1920px long edge + 240px thumbnails keeps storage and RAM predictable.
  - **Unified Canvas Compositor (`src/engine/compositor.ts`)**: Sharing one renderer between Studio preview and Export guarantees WYSIWYG output when baking onion-skin trails and applying per-frame alignment transforms.
  - **WebCodecs + `mp4-muxer` (with `MediaRecorder` fallback)**: Tiny bundle compared to `ffmpeg.wasm` (~25MB), hardware-accelerated, frame-accurate timestamps for exact stop-motion FPS, and works on iOS Safari 16.4+ and Android Chrome.
- **Trade-offs / Gotchas**:
  - Live camera (`getUserMedia`) requires HTTPS on mobile browsers.
  - iOS Safari does not expose manual focus/exposure lock in web apps; steady lighting + the per-frame Align/Nudge tool with "Apply to following" mitigates bumps.
  - `mp4-muxer` is marked deprecated in favor of `mediabunny`; it remains lightweight, zero-dependency, and stable for H.264 MP4 muxing, and can be swapped to `mediabunny` later if needed.

## 2026-12-11 — Client-Side Motion Smoothing (Stabilize → Deflicker → 2x Optical Flow)
- **Context**: Stop-motion Lego shoots at 12–15 fps often feel jerky due to tripod micro-shake, auto-exposure flicker, and frame gaps.
- **Why**:
  - **2D FFT Phase Correlation (`src/engine/stabilize.ts`)**: Runs on 256×256 Hann-windowed grayscale in pure TS (<5ms/frame) and writes directly to non-destructive `FrameRecord.transform.dx/dy` so users can still inspect or tweak with the D-pad.
  - **Trimmed-Mean Rolling Deflicker (`src/engine/deflicker.ts`)**: Discarding top/bottom 10% pixels prevents a bright/dark Lego piece entering the frame from skewing exposure; rolling 7-frame window preserves intentional fades while killing shot-to-shot flicker.
  - **Web Worker Bidirectional Optical Flow + WebGL2 Midpoint Warp (`src/engine/opticalFlow.ts`, `flowWarp.ts`)**: Zero external WASM bloat, keeps mobile UI responsive during export, skips `hold` duplicates and hard scene cuts (SAD threshold) so rigid bricks don't smear.
- **Trade-offs / Gotchas**:
  - Block-based optical flow works great for sliding/rolling Lego and walks, though very large limb jumps can still show mild warping compared to a GPU-hosted RIFE neural model.
