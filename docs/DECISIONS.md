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
