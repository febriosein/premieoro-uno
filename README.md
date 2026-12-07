# MP4 Studio Pro (Premiere Pro NLE Web Workspace)

Aplikasi web video editor & converter bergaya **Adobe Premiere Pro** (Spectrum Dark) dengan **Multi-Track Timeline**, **12 Premiere Pro Tools**, **Target Size 2-Pass FFmpeg**, **Hardware GPU Encoding**, dan **Offline AI Subtitles (`whisper.cpp`)**.

## Fitur Utama

- **Adobe Premiere Pro NLE Workspace**: Top Menu Bar (`File`, `Edit`, `Sequence`, `Export`), Workspace Switcher (`Import`, `Editing`, `Captions`, `Export`), Resizable Docks (`Project`, `Effect Controls`, `Program Monitor`, `Presets`, `Captions`, `Export`), dan Stereo Audio VU Meter.
- **12 Premiere Pro Tools**:
  - `V` Selection · `A` / `Shift+A` Track Select Forward/Backward · `B` Ripple Edit · `N` Rolling Edit · `R` Rate Stretch · `C` Razor (`Shift` semua track) · `Y` Slip · `U` Slide · `P` Pen Tool (Volume dB & Opacity % keyframes) · `H` Hand · `Z` Zoom · `T` Type Tool (`V3` Title Graphics).
- **Multi-Track Timeline (`C1`, `V3`, `V2`, `V1`, `A1`, `A2` + Dynamic `+V`/`+A`)**:
  - Drag-and-drop media video & audio-only (`.mp3`, `.wav`, `.m4a`, `.flac`, dll.) dari Project Bin, Magnetic Snap (`S`), Sequence Markers (`M`), Work Area In/Out (`I` / `O` / `Alt+X`), Linked Selection, Right-Click Context Menu, Smart Silence Remover, dan Dual-Handle Zoom Scrollbar.
- **Multi-Track FFmpeg Compiler**:
  - Komposisi `V1` + `V2` Picture-in-Picture + `V3` Titles + `A1`/`A2` Web Audio/FFmpeg mixing + Pen Tool keyframes + Transitions (`Cross Dissolve`, `Dip to Black/White`, `Constant Power`) + `C1` `.ass` Captions.
  - Export **MP4 (H.264)**, **HEVC (H.265)**, **WebM (VP9)**, **GIF**, **Animated WebP**, **MP3**, **M4A**, **Opus**, Target Size 2-Pass ketat, Auto Split + ZIP, 3-Second Before/After Compare Preview, dan akselerasi GPU (**NVENC / QSV / AMF**).
- **Offline AI Captions (`whisper.cpp`)**: transkripsi ucapan lokal dengan editor cue interaktif dan burn-in subtitle.

## Cara Menjalankan

```bash
npm install
npm --prefix server install
npm --prefix client install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend API (Express + FFmpeg): `http://localhost:3001`

### Build & Tes Otomatis

```bash
npm run build
npm test
```

> **Catatan Whisper AI Offline:** Letakkan binary `whisper.cpp` di `server/bin/whisper/Release/` (atau PATH sistem) dan unduh model `tiny`/`base`/`small` langsung dari tab **Captions** di dalam aplikasi.
