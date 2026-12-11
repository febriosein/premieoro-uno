# MP4 Studio Pro — Premiere Pro NLE Web Studio (`premieoro-uno`)

<p align="center">
  <strong>Non-Linear Video Editor (NLE) & Smart Media Converter berbasis Web dengan Antarmuka Adobe Premiere Pro (Spectrum Dark), Multi-Track Timeline, 12 Premiere Pro Tools, FFmpeg Multi-Track Compiler, Akselerasi GPU, dan Offline AI Captions (<code>whisper.cpp</code>).</strong>
</p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19.1-61DAFB?logo=react&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" />
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4.1-06B6D4?logo=tailwindcss&logoColor=white" />
  <img alt="Express 5" src="https://img.shields.io/badge/Express-5.1-000000?logo=express&logoColor=white" />
  <img alt="FFmpeg" src="https://img.shields.io/badge/FFmpeg-Static_Bundled-007808?logo=ffmpeg&logoColor=white" />
  <img alt="Whisper.cpp" src="https://img.shields.io/badge/Whisper.cpp-Offline_AI_Captions-7C3AED" />
</p>

---

## Daftar Isi

1. [Gambaran Umum](#gambaran-umum)
2. [Fitur Lengkap](#fitur-lengkap)
3. [15 Adobe Premiere Pro Tools](#15-adobe-premiere-pro-tools)
4. [Daftar Pintasan Keyboard (Shortcuts)](#daftar-pintasan-keyboard-shortcuts)
5. [Arsitektur Sistem](#arsitektur-sistem)
6. [Struktur Direktori](#struktur-direktori)
7. [Teknologi yang Digunakan](#teknologi-yang-digunakan)
8. [Instalasi & Menjalankan Secara Lokal](#instalasi--menjalankan-secara-lokal)
9. [Konfigurasi Offline AI Subtitle (`whisper.cpp`)](#konfigurasi-offline-ai-subtitle-whispercpp)
10. [Variabel Lingkungan (Environment Variables)](#variabel-lingkungan-environment-variables)
11. [Referensi API Backend (REST & SSE)](#referensi-api-backend-rest--sse)
12. [Pengujian Otomatis (Automated Tests)](#pengujian-otomatis-automated-tests)
13. [Pemecahan Masalah (Troubleshooting)](#pemecahan-masalah-troubleshooting)

---

## Gambaran Umum

**MP4 Studio Pro** dirancang untuk menghadirkan pengalaman penyuntingan video bergaya **Adobe Premiere Pro** langsung di dalam browser lokal tanpa perlu mengunggah file ke server cloud pihak ketiga. Semua proses analisis media, transkripsi ucapan AI (`whisper.cpp`), komposisi multi-track, hingga encoding FFmpeg berjalan **100% lokal di mesin Anda**.

Keunggulan utama:
- **Langsung Masuk Workspace Editing (`100vh`)**: Tata letak dockable Spectrum Dark (`#141414` / `#1D1D1D` / `#2680EB`) dengan panel yang ukurannya bisa digeser (*resizable splitters*) dan disimpan otomatis di `localStorage`.
- **WYSIWYG Real-Time Playback**: Pratinjau multi-layer (`V1` + `V2` Picture-in-Picture + `V3` Title + `C1` Captions + Web Audio mixing `A1`/`A2` dengan otomasi volume dB & Stereo VU Meter) disinkronkan dengan hasil akhir **Multi-Track FFmpeg Compiler**.
- **Target Size 2-Pass Ketat**: Menjamin ukuran file akhir tidak melewati batas MB/KB (mis. WhatsApp ≤ 16 MB, Discord ≤ 10 MB, Email ≤ 25 MB) melalui kalkulasi bitrate 2-Pass otomatis dan mekanisme retry korektif.

---

## Fitur Lengkap

### 1. Antarmuka Workspace Adobe Premiere Pro
- **Top Menu Bar**: Menu dropdown interaktif `File`, `Edit`, `Sequence`, dan `Export` beserta indikator deteksi hardware GPU (`NVIDIA NVENC`, `Intel QSV`, `AMD AMF`, atau `CPU libx264`).
- **Workspace Switcher**: Berpindah cepat antara mode `Import`, `Editing`, `Captions`, dan `Export`.
- **Left Dock (`Project`, `Effect Controls`, & `Effects`)**:
  - **Project Bin**: Unggah banyak file sekaligus (video maupun audio-only: `.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`, `.flv`, `.wmv`, `.ts`, `.3gp`, `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.flac`, `.opus`), drag-and-drop langsung ke track Timeline, tombol `+` untuk menyisipkan di posisi Playhead, Batch Convert All, serta riwayat ekspor sesi.
  - **Effect Controls (Two-Pane + Mini Keyframe Timeline)**: Tata letak dua-pane ala Premiere Pro dengan **Hot-Text Scrubber** angka biru (satu drag = satu langkah Undo), tombol **Stopwatch (`⏱`)**, navigasi **`◄ ◆ ►`**, **Mini Keyframe Timeline** (drag keyframe + klik kanan ganti interpolasi *Linear / Ease In / Ease Out / Auto Bezier / Hold* + inline **Value Graph SVG**), Fixed Video Effects (**Motion** + On-Canvas Blue Bounding Box, **Opacity** + 10 Blend Modes + Ellipse/4-Point Masks, **Time Remapping**, **Text Essential Graphics**, **Shape** untuk Rectangle/Ellipse: fill, stroke, roundness, posisi & ukuran, tombol *Center in Frame / Fill Frame / Lower-Third Bar*), Fixed Audio Effects (**Volume**, **Channel Volume L/R**, **Panner Balance**), stack efek yang dapat di-bypass (`fx`), **diurutkan dengan drag** (grip ⋮⋮ — efek dirender dari atas ke bawah), reset, dan duplikat. Klik nama efek lalu tekan **`Delete`** untuk menghapus efek itu saja (klip tetap aman), menu **Add FX yang bisa dicari** (ketik, `↑/↓`, `Enter`), tombol **Collapse / Expand all**, timecode playhead yang bisa diketik di footer, **Paste Attributes (`Ctrl+Alt+V`)**, serta **Save Custom Effect Preset**. **Semua animasi keyframe ikut terekspor** persis seperti di preview: parameter efek (Lumetri Color, Gaussian Blur, Sharpen, Crop, Film Grain, Brightness & Contrast, ProcAmp, Tint, Invert, Lowpass / Highpass), Motion (Position, Scale, Scale Width, Rotation, Anchor Point), Opacity, Volume, Channel Volume L/R, dan Panner.
  - **Effects Browser**: 25 efek stackable — Video: **Lumetri Color**, **Brightness & Contrast**, **ProcAmp** (Brightness/Contrast/Hue/Saturation), **Tint** (duotone/sepia), **Black & White**, **Invert**, **Horizontal / Vertical Flip**, **Gaussian Blur**, **Sharpen**, **Crop**, **Ultra Key / Green Screen**, **Drop Shadow**, **Noise & Film Grain**, **Warp Stabilizer**; Audio: **Parametric EQ**, **Bass**, **Treble**, **Amplify**, **Dynamics Compressor**, **Lowpass / Highpass Filter**, **DeNoise FFT**, **Studio Echo**, **Loudness Normalizer** — ditambah bin **Presets** (Lumetri Looks, EQ Presets, dan preset buatan sendiri) serta 10 transisi: Video **Cross Dissolve**, **Dip to Black / White**, **Wipe**, **Barn Doors**, **Iris Round**, **Slide**; Audio **Constant Power**, **Constant Gain**, **Exponential Fade**.
    - **Pencarian pintar** yang mengenali sinonim dan kata Indonesia (`warna`, `buram`, `hitam putih`, `gema`, `lingkaran`, …), filter cepat *All / ★ / Video FX / Audio FX / Transitions*, **Favorites** (☆) dan **Recently Used** yang tersimpan, serta navigasi keyboard (`↑/↓`, `Enter` menerapkan hasil yang disorot).
    - **Panel info** untuk item terpilih: deskripsi, daftar parameter (◆ = bisa di-keyframe), tombol **Apply to N clips** (diterapkan ke semua klip terpilih yang cocok), dan untuk transisi: posisi *Start / Both / End*, durasi, serta **Set as Default** yang dipakai `Ctrl+D` / `Ctrl+Shift+D`.
    - **Drag-and-drop ke Timeline**: efek yang dijatuhkan pada salah satu klip terpilih diterapkan ke semua klip terpilih; transisi masuk ke tepi tempat dijatuhkan (awal / akhir / keduanya) dengan sorotan ungu sebelum dilepas; klip yang tidak cocok (mis. efek audio ke klip video) ditandai merah dan ditolak.
    - Preview di monitor dan hasil ekspor FFmpeg memakai rumus yang sama (CSS / SVG `feColorMatrix` ↔ `lutrgb` / `colorchannelmixer` / `geq`), sehingga warna dan transisi terlihat sama di preview maupun file hasil.
- **Center (`Program Monitor`)**:
  - Kompositor real-time `V1` + `V2` PiP + `V3` Title + `C1` Captions lengkap dengan **On-Canvas Motion Transform Box & Opacity Mask Overlay**, tombol **Global FX Mute (`fx`)** untuk A/B compare, overlay Crop Box interaktif, Safe Margins, transport `{` Mark In / `}` Mark Out / Step Frame / Play-Pause / Play I–O / Loop, Snapshot PNG, Auto Best Thumbnail JPG, Contact Sheet 3×3, dan tombol **3s Compare**. Tool **Rectangle / Ellipse** menggambar shape langsung di monitor (tahan `Shift` untuk persegi / lingkaran); shape otomatis masuk ke track video kosong teratas.
- **Right Dock (`Presets`, `Captions`, `Export`)**:
  - **Destination Presets**: WhatsApp Chat (≤ 16 MB), WhatsApp Status (60 dtk), Reels/TikTok/Shorts (9:16 Blur), Instagram Feed (4:5 Blur), Discord (≤ 10 MB), Lampiran Email (≤ 25 MB), Telegram HD (1080p ≤ 50 MB), YouTube/Arsip HD (CRF 18), serta Custom User Presets.
  - **Captions (AI Subtitle Offline)**: Transkripsi lokal dengan `whisper.cpp`, unduh model `tiny`/`base`/`small` satu klik, impor/ekspor `.SRT`/`.VTT`/`.ASS`, editor teks & timecode cue interaktif, dan kostumisasi gaya subtitle burn-in.
  - **Export Media (gaya Media Encoder)**: Source Range (`Entire Sequence` / `Sequence In / Out`), nama file kustom, dan panel bertingkat yang bisa dilipat:
    - **Format**: `MP4 H.264`, `HEVC H.265`, `AV1`, `WebM VP9`, `Apple ProRes MOV` (Proxy/LT/422/HQ/4444), `GIF`, `Animated WebP`, `MP3`, `M4A`, `Opus`, `WAV`, dan `FLAC`.
    - **Rate Control**: Target Size (2-Pass ketat), Quality (CRF/CQ), atau Bitrate (`CBR` / `VBR 1-pass` / `VBR 2-pass` + maximum bitrate) dengan rekomendasi bitrate per resolusi & codec. GPU NVENC/QSV/AMF bekerja di semua mode.
    - **Encoder**: Encoding speed (Fastest → Best), H.264 profile & level, content tune (film/animation/grain/screen), 8/10-bit (HEVC/AV1), keyframe interval, dan frame rate yang default-nya mengikuti sumber.
    - **Audio**: 64–320 kbps, 44.1/48 kHz, stereo/mono, serta normalisasi loudness dengan target LUFS (−14 streaming, −16 podcast, −23 EBU R128, −24 ATSC).
    - **Captions & Chapters**: burn-in, track subtitle embedded (`mov_text`/WebVTT), atau file `.srt` terpisah; Sequence Markers ditulis sebagai chapter.
    - **Metadata & Extras**: hapus metadata sumber (GPS, model kamera, tanggal rekam), tag title/artist/comment/copyright, thumbnail JPG, Resolution Advisor (BPP), dan Auto Split + arsip ZIP.
  - **Export Queue**: Setiap ekspor punya rekaman & folder sendiri sehingga hasil tidak saling menimpa. Antre beberapa format sekaligus, pantau progress live (pass, speed, ETA) di tab **Queue** dan status bar, lalu Cancel / Retry / Re-export / Download. Modal hasil menampilkan pratinjau, statistik ukuran, dan daftar file. Timeline tetap bisa disunting selama render berjalan.

### 2. Multi-Track Timeline NLE
- **6 Track Default + Track Dinamis**: `C1` (Captions), `V3` (Title/Graphics), `V2` (PiP/Overlay), `V1` (Main Video), `A1` (Main Audio), `A2` (BGM/SFX), plus tombol `+V` dan `+A` untuk menambah track baru.
- **Kontrol Header Track**: Track Targeting (badge biru), Lock Track, Sync Lock (`SL`), Visibility (`Eye`) untuk video/caption, `M` (Mute) & `S` (Solo) untuk audio, dan resize tinggi track dengan drag tepi bawah.
- **Menu Klik Kanan Track**: Rename (atau double-click nama track), Select All Clips on Track, Target, Lock, Sync Lock, Mute / Hide Output, Add Video / Audio Track, dan Delete Track (bisa di-Undo).
- **Fitur Timeline Profesional**:
  - **Edit ala Premiere**: drag = *Overwrite*, `Ctrl+Drag` = *Insert* (klip lain terdorong), `Alt+Drag` = duplikat; **Lift `;` / Extract `'`** rentang In–Out; **Ripple Trim `Q` / `W`** ke Playhead; **Add Edit `Ctrl+K`** (klip terpilih / track yang ditarget) & **`Ctrl+Shift+K`** (semua track); lompat edit point `↑ / ↓`; nudge klip `Alt+← / →`.
  - **Timecode Playhead yang bisa diketik**: klik timecode lalu ketik `1:23.5`, `00:00:05:12`, `512` (5 dtk 12 frame), atau relatif `+25` / `-1.5`.
  - **Timeline Display Settings (ikon kunci pas)**: tampil/sembunyikan thumbnail, waveform, keyframe, dan badge efek; Expand / Minimize / Reset tinggi semua track. Nama transisi tampil di blok transisi pada klip.
  - **Magnetic Snap (`S`)** dengan garis indikator vertikal putih ke Playhead, tepi klip lain, Marker, Work Area In/Out, dan Scene Change.
  - **Linked Selection** untuk memindahkan/memotong pasangan Video + Audio secara bersamaan (bisa di-Unlink/Link via klik kanan).
  - **Sequence Markers (`M`)**: Pin marker berwarna (Hijau/Kuning/Merah/Biru) di Time Ruler dengan modal edit nama & catatan.
  - **Work Area In/Out (`I` / `O` / `Alt+X`)**: Area seleksi biru di Time Ruler yang dapat di-drag dan dipakai untuk Play I–O maupun Export In/Out.
  - **Smart Silence & Dead-Air Remover**: Deteksi otomatis bagian hening (`silencedetect`), layar hitam (`blackdetect`), dan frame beku (`freezedetect`), lalu memotongnya langsung pada `V1` + `A1`.
  - **Premiere Dual-Handle Zoom Scrollbar**: Scrollbar horizontal di bawah Timeline untuk pan sekaligus zoom mulus (6 px/s hingga 240 px/s) + Stereo Audio VU Meter (`L`/`R`) real-time di kanan.
  - **Right-Click Context Menu**: Klik kanan klip (`Cut`, `Copy`, `Paste`, `Duplicate`, `Clear/Lift`, `Ripple Delete`, `Link/Unlink`, `Speed/Duration...`, `Enable/Disable`, `Cross Dissolve`, `Dip to Black`, `Constant Power`, 7 warna Label Premiere) atau klik kanan celah kosong (`Ripple Delete Gap`).
  - **60-Step Undo / Redo** penuh (`Ctrl+Z` / `Ctrl+Y`) — satu drag atau scrub dihitung satu langkah.

---

## 15 Adobe Premiere Pro Tools

Toolbar dikelompokkan seperti Premiere Pro: tool dalam satu grup (*Track Select Forward / Backward*, *Ripple / Rolling / Rate Stretch*, *Slip / Slide*, *Pen / Rectangle / Ellipse*, *Hand / Zoom*) dibuka lewat **flyout** — tahan klik, klik kanan, atau klik segitiga kecil di pojok tombol. Arahkan kursor ke tombol untuk tooltip lengkap; footer Timeline selalu menampilkan petunjuk tool yang aktif.

| Shortcut | Nama Tool | Fungsi & Cara Penggunaan |
| :---: | :--- | :--- |
| **`V`** | **Selection Tool** | Pilih klip (`Shift+Click` multi-select), drag kotak (*marquee select*), pindah klip horizontal/antar-track, dan trim standar di tepi klip. |
| **`A`** / **`Shift+A`** | **Track Select Forward / Backward** | Klik klip untuk memilih & menggeser seluruh klip ke arah kanan (`A`) atau kiri (`Shift+A`). Tahan `Shift` saat klik untuk membatasi pada satu track saja. |
| **`B`** | **Ripple Edit Tool** | Sorot tepi klip (warna kuning) lalu drag untuk memangkas klip sekaligus menutup/mendorong celah klip di belakangnya pada track yang Sync Lock aktif. |
| **`N`** | **Rolling Edit Tool** | Sorot batas potong di antara dua klip yang bersentuhan (warna merah) lalu drag untuk menggeser titik potong tanpa mengubah total durasi Sequence. |
| **`R`** | **Rate Stretch Tool** | Tarik tepi klip (warna cyan) untuk memanjangkan atau memendekkan durasi klip dengan mengubah kecepatan pemutaran (`25%–400%`). |
| **`C`** | **Razor Tool** | Klik pada klip untuk memotongnya di posisi kursor. Tahan **`Shift`** untuk memotong menembus semua track yang tidak terkunci secara bersamaan. |
| **`Y`** | **Slip Tool** | Drag badan klip untuk menggeser jendela `sourceIn` dan `sourceOut` di dalam file sumber tanpa memindahkan posisi klip di Timeline. |
| **`U`** | **Slide Tool** | Drag klip tengah untuk menggesernya ke kiri/kanan sambil otomatis menyesuaikan tepi klip sebelum dan sesudahnya. |
| **`P`** | **Pen Tool** | Menampilkan kurva rubber-band SVG & titik berlian keyframe pada klip (**Opacity 0–100%** untuk video/teks, **Volume -48..+12 dB** untuk audio). Klik garis untuk menambah keyframe, drag berlian untuk mengubah nilai, **`Alt+Click`** berlian untuk menghapus. |
| **`H`** | **Hand Tool** | Klik dan geser di area Timeline untuk melakukan pan horizontal maupun vertikal. |
| **`Z`** | **Zoom Tool** | Klik untuk zoom-in pada posisi kursor, **`Alt+Click`** untuk zoom-out, atau drag kotak untuk memperbesar rentang waktu tertentu. |
| **`Shift+P`** | **Rectangle / Ellipse Tool** | Drag di Program Monitor (atau klik track video di Timeline) untuk membuat shape graphic. Atur fill, stroke, roundness, posisi & ukuran di Effect Controls → **Shape**. Ikut diekspor (FFmpeg `geq`) lengkap dengan Motion, Opacity, efek, dan transisi. |
| **`T`** | **Type Tool** | Klik di area Timeline atau Program Monitor untuk menyisipkan klip **Title Graphic** baru di track **`V3`** dan langsung membukanya di Effect Controls. |

---

## Daftar Pintasan Keyboard (Shortcuts)

| Kategori | Pintasan | Aksi |
| :--- | :--- | :--- |
| **Playback** | `Space` | Play / Pause |
| | `↑` / `↓` (`Shift`: semua track) | Lompat ke edit point sebelumnya / berikutnya |
| | `Home` / `End` | Ke awal / akhir Sequence |
| | `J` / `K` / `L` | Mundur cepat / Stop & Reset Speed / Shuttle maju (`1× → 4×`) |
| | `←` / `→` (`Shift` + panah) | Maju/mundur 1 frame (`Shift`: 1 detik) |
| **Editing** | `Ctrl + K` / `Ctrl + Shift + K` | Add Edit pada klip terpilih (atau track yang ditarget) / pada semua track |
| | `Q` / `W` | Ripple Trim edit sebelumnya / berikutnya ke Playhead |
| | `;` / `'` | Lift / Extract rentang In–Out |
| | `Alt + ←` / `Alt + →` | Nudge klip 1 frame (`Alt+Shift`: 5 frame) |
| | `Ctrl + L` / `Ctrl + R` | Link / Unlink · Speed / Duration |
| | `Del` / `Backspace` | Clear / Lift Delete (menghapus klip tanpa menggeser klip belakang) |
| | `Shift + Del` | Ripple Delete (menghapus klip & otomatis menutup celah) |
| | `Ctrl + C` / `Ctrl + X` / `Ctrl + V` | Copy / Cut / Paste klip di Playhead (atau Paste file video/audio dari clipboard) |
| | `Ctrl + Alt + V` | Buka dialog **Paste Attributes** (salin Motion, Opacity, FX & Keyframes antar klip) |
| | `Ctrl + D` | Terapkan transisi default ke klip terpilih (video → klip video/title, audio → klip audio). Default diatur di Effects → **Set as Default** |
| | `Ctrl + Shift + D` | Terapkan transisi audio default saja |
| | `Del` (di Effect Controls) | Hapus efek yang dipilih — bukan klipnya |
| | `Shift + E` | Enable / Disable klip terpilih |
| **Timeline** | `S` | Toggle Magnetic Snap |
| | `D` / `X` | Pilih klip di Playhead / Mark Clip (In–Out mengelilingi klip) |
| | `Shift + P` | Ganti Pen → Rectangle → Ellipse |
| | `M` | Tambahkan Sequence Marker di posisi Playhead |
| | `I` / `O` / `Alt + X` | Set Work Area In / Set Work Area Out / Hapus In & Out |
| | `\` / `+` / `-` | Zoom to Fit Sequence / Zoom In / Zoom Out (`Ctrl/Alt + Scroll`) |
| **Sistem** | `Ctrl + Z` / `Ctrl + Y` | Undo / Redo (hingga 60 langkah) |
| | `Ctrl + I` | Buka dialog Import Media |
| | `Ctrl + M` | Export Sequence / tambahkan ke Export Queue |
| | `?` | Buka daftar lengkap pintasan keyboard di aplikasi |

---

## Arsitektur Sistem

```mermaid
flowchart LR
  subgraph Client["Client (React 19 + TypeScript + Vite 7 + Tailwind CSS v4)"]
    UI["Premiere UI Shell\n(TopBar · Project Bin · Effect Controls · Presets · Captions · Export)"]
    TL["PremiereTimeline + 12 Tools\n(C1 · V3 · V2 · V1 · A1 · A2)"]
    STORE["useSequenceStore\n(Pure NLE Ops · 60-step Undo/Redo · Clipboard)"]
    PLAY["useSequencePlayback\n(rAF Clock · V1/V2 Video · V3 Title · Web Audio A1/A2 Mix + VU Meter)"]
    UI <--> STORE
    TL <--> STORE
    STORE --> PLAY
  end

  subgraph Server["Server (Node.js + Express 5 + TypeScript)"]
    API["REST & SSE Routes\n(/api/videos/* · /api/jobs/* · /api/sequence/*)"]
    JM["JobManager & FIFO Queue\n(Auto Cleanup · Batch ZIP · SSE Progress)"]
    COMP["sequenceCompiler.ts\n(Multi-Input FFmpeg -filter_complex Builder)"]
    FF["ffmpegService + analyzerService\n(ffmpeg-static · ffprobe-static · NVENC/QSV/AMF)"]
    WH["whisperService.ts\n(Offline whisper-cli + GGML Models)"]
    API --> JM
    JM --> COMP
    COMP --> FF
    JM --> WH
  end

  Client -- "HTTP Upload / Sequence JSON" --> API
  API -- "SSE Live Progress & Range-Streamed Preview" --> Client
```

### Cara Kerja Multi-Track FFmpeg Compiler (`sequenceCompiler.ts`)
Saat pengguna menekan **Export**, snapshot state Sequence beserta pengaturan ekspor dikirim ke `POST /api/exports` (Export Queue, diproses FIFO oleh `exportManager.ts`) lalu dikompilasi menjadi satu graf `-filter_complex` deterministik:
1. **Kanvas Video Dasar**: Membuat kanvas hitam (`color=c=black:s=WxH:d=dur:r=fps,format=rgba`) sesuai resolusi target & jendela `Entire Sequence` atau `Work Area In/Out`.
2. **Komposisi Track Video (Bawah ke Atas)**: Setiap klip aktif pada `V1` (crop/reframe/blur background) dan `V2` (Picture-in-Picture scale/posX/posY/rotate/flip) dipotong (`trim` + `setpts`), diberi opacity atau ekspresi keyframe Pen Tool (`geq`), efek (`lutrgb` / `colorchannelmixer` / `hflip` / `vflip` / blur / key, …), transisi (`fade alpha`, dip hitam/putih, mask `geq` untuk Wipe / Iris / Barn Doors, ekspresi `overlay` untuk Slide), lalu digabung ke kanvas dengan `overlay=enable='between(t,...)'`.
3. **Shape, Title & Captions**: Shape Rectangle/Ellipse dibuat sebagai layer RGBA (`geq` dengan anti-aliasing) yang melewati jalur Motion/Opacity/efek yang sama; klip teks `V3` dirender menggunakan `drawtext` sesuai rentang waktu masing-masing, disusul burn-in subtitle `C1` (`.ass` ter-remap ke jendela Sequence).
4. **Mixing Audio Multi-Track**: Semua klip aktif pada `A1`/`A2`/`A3+` (mematuhi aturan Mute & Solo track) diproses melalui `atrim`, `atempo`, ekspresi piecewise-linear dB dari Pen Tool (`volume='pow(10,(...)/20)':eval=frame`), efek audio (`equalizer`, `bass`, `treble`, `volume`, `acompressor`, …), `afade` dengan kurva sesuai transisi (`qsin` Constant Power / `exp` Exponential / `tri` Constant Gain), `adelay`, lalu dicampur dengan `amix=duration=first:normalize=0`, diikuti filter master `afftdn` (denoise) & `loudnorm` (EBU R128).
5. **Animasi Keyframe di Ekspor** (`keyframeAnimation.ts`): kurva keyframe (*Linear, Ease In, Ease Out, Auto Bezier, Hold*) dihitung dengan rumus yang sama dengan preview (port dari `keyframeEngine.ts`, diuji paritasnya), lalu diterjemahkan sesuai kemampuan tiap filter FFmpeg:
   - ekspresi waktu `sendcmd` / `asendcmd` `[expr]` untuk `colortemperature`, `colorbalance`, `gblur`, `colorchannelmixer`, `drawbox` (Crop transparan), dan `lowpass` / `highpass`;
   - `eq=…:eval=frame` untuk exposure / contrast / saturation Lumetri;
   - perintah per-frame untuk `lutrgb` (Brightness & Contrast, ProcAmp, Invert, Tint);
   - `blend` untuk Sharpen & Film Grain; `scale=…:eval=frame` + ekspresi `overlay` untuk Scale & Anchor Point;
   - `aeval` untuk Channel Volume L/R & Panner.

   Ekspor In/Out yang dimulai di tengah animasi melanjutkan kurva dari posisinya saat itu. Graf yang sangat panjang otomatis dikirim lewat `-filter_complex_script`, karena Windows membatasi command line 32.767 karakter.
6. **Encoding Akurat** (`exportEncoder.ts`): 2-Pass Target Size ketat (dengan auto-retry jika melebihi batas byte), CRF/CQ, Bitrate CBR/VBR 1-pass/VBR 2-pass (CPU / NVIDIA NVENC / Intel QSV / AMD AMF), ProRes `prores_ks`, AV1 `libaom-av1`, 2-Stage Palette GIF, Animated WebP, audio-only (termasuk WAV/FLAC lossless), track subtitle & chapter `ffmetadata`, tag metadata, thumbnail, dan Auto Split + ZIP.

---

## Struktur Direktori

```text
mp4converter/
├── package.json                       # Skrip monorepo: dev, build, start, test
├── .gitignore
├── README.md
├── client/                            # Frontend React 19 + Vite 7 + Tailwind CSS v4
│   ├── src/
│   │   ├── App.tsx                    # Orkestrator workspace Premiere Pro & keyboard shortcuts
│   │   ├── index.css                  # Token desain Spectrum Dark & custom splitter/slider
│   │   ├── types/
│   │   │   ├── sequence.ts            # Skema Multi-Track Sequence, 15 Tools, Shape, Keyframes, Markers
│   │   │   └── video.ts               # Metadata video/audio, EDL, Whisper, Preset, Job SSE
│   │   ├── state/
│   │   │   ├── sequenceStore.ts       # Pure NLE operations & React hook (60-step Undo/Redo)
│   │   │   └── editorStore.ts         # Helper komputasi segmen silence removal
│   │   ├── hooks/
│   │   │   ├── useSequencePlayback.ts # Mesin playback real-time multi-layer + Web Audio VU meter
│   │   │   ├── usePanelLayout.ts      # Splitter drag-to-resize & persistensi localStorage
│   │   │   ├── useExportQueue.ts      # Langganan SSE Export Queue & notifikasi selesai
│   │   │   └── useAudioMeter.ts       # Tipe & helper stereo audio level
│   │   ├── lib/
│   │   │   ├── api.ts                 # Klien REST & SSE untuk video, Whisper AI, dan Sequence
│   │   │   ├── bitratePreview.ts      # Kalkulasi estimasi bitrate & Resolution Advisor real-time
│   │   │   ├── customPresets.ts       # Penyimpanan preset pengguna (localStorage)
│   │   │   ├── exportSettings.ts      # Default pengaturan ekspor lanjutan, info format & encoder
│   │   │   ├── formatters.ts          # Formatter timecode, ukuran byte, dan ETA
│   │   │   ├── effectsCatalog.ts      # Katalog efek & transisi, Lumetri Looks, EQ presets
│   │   │   ├── effectsBrowser.ts      # Favorit, Recently Used, transisi default, tipe drag & drop
│   │   │   ├── transitionMath.ts      # Progress transisi, clip-path Wipe/Iris, kurva fade audio
│   │   │   ├── colorMatrix.ts         # Matriks warna Tint (SVG feColorMatrix ↔ FFmpeg)
│   │   │   ├── premiereTools.ts       # Info & grup 15 tool (flyout toolbar)
│   │   │   ├── premiereShortcuts.ts   # Daftar pintasan keyboard (dialog `?`)
│   │   │   ├── timecodeInput.ts       # Parser timecode ketikan (1:23.5, 00:00:05:12, 512, +25)
│   │   │   └── notifications.ts       # Notifikasi desktop & progress judul tab browser
│   │   └── components/
│   │       ├── premiere/
│   │       │   ├── PremiereTopBar.tsx       # Menu Bar, Workspace Switcher, GPU badge
│   │       │   ├── PremiereToolsPanel.tsx   # Toolbar 15 tool dengan grup & flyout
│   │       │   ├── EffectsBrowserPanel.tsx  # Panel Effects: cari, favorit, recent, info, transisi default
│   │       │   ├── AddEffectMenu.tsx        # Menu "Add FX" yang bisa dicari di Effect Controls
│   │       │   ├── ShapeGraphics.tsx        # Render & gambar Rectangle/Ellipse di Program Monitor
│   │       │   ├── TimecodeField.tsx        # Timecode playhead yang bisa diketik
│   │       │   ├── TimelineDisplayMenu.tsx  # Menu tampilan Timeline (thumbnail, waveform, tinggi track)
│   │       │   ├── TrackContextMenu.tsx     # Menu klik kanan header track
│   │       │   ├── KeyboardShortcutsModal.tsx # Dialog daftar pintasan (`?`)
│   │       │   ├── PremiereTimeline.tsx     # Multi-Track Timeline + Pen SVG + Zoom Scrollbar
│   │       │   ├── ProgramMonitor.tsx       # Monitor kompositor V1+V2+V3+C1 & Transport
│   │       │   ├── EffectControlsPanel.tsx  # Kontrol per-klip (PiP/Title/Audio) & Sequence
│   │       │   ├── ProjectBinPanel.tsx      # Media bin draggable (video & audio) + Batch
│   │       │   ├── ClipContextMenu.tsx      # Menu klik kanan klip & gap kosong
│   │       │   ├── SpeedDurationModal.tsx   # Dialog numeric Clip Speed/Duration
│   │       │   ├── MarkerModal.tsx          # Dialog edit Sequence Marker
│   │       │   └── PremiereStatusBar.tsx    # Status bar bawah & progress render live
│   │       ├── ExportPanel.tsx              # Panel ekspor lanjutan (format, rate control, audio, captions, metadata)
│   │       ├── ExportQueuePanel.tsx         # Tab Queue: progress, cancel, retry, unduh
│   │       ├── ExportResultModal.tsx        # Modal hasil Export Queue: pratinjau, statistik, file
│   │       ├── DestinationWizard.tsx        # Preset platform & custom presets
│   │       ├── SubtitleAiPanel.tsx          # Panel AI Captions (whisper.cpp) & editor cue
│   │       ├── CompareSlider.tsx            # Modal perbandingan 3 detik Before/After
│   │       ├── CropOverlay.tsx              # Kotak crop interaktif di Program Monitor
│   │       ├── JobProgressAndResult.tsx     # Modal hasil ekspor & pratinjau unduhan
│   │       └── DropZone.tsx                 # Halaman Import media (drag & drop / riwayat)
│   └── tests/
│       ├── sequenceStore.test.ts            # Unit test matematika tools Premiere Pro
│       ├── effectControls.test.ts           # Interpolasi keyframe, stack efek, Paste Attributes
│       ├── timelineEditing.test.ts          # Edit ala Premiere, timecode, Undo per drag, shape
│       └── effectsPreview.test.ts           # Matematika preview transisi/warna & helper panel Effects
└── server/                            # Backend Node.js + Express 5 + FFmpeg + Whisper
    └── src/
        ├── index.ts                   # Bootstrap Express, deteksi GPU, static client prod
        ├── types.ts                   # Kontrak tipe backend & SequenceExportPayload
        ├── config/
        │   └── platformPresets.ts     # Daftar preset batas ukuran/rasio platform populer
        ├── routes/
        │   ├── videoRoutes.ts         # Endpoint REST upload, analisis, Whisper, & Sequence
        │   └── exportRoutes.ts        # Endpoint Export Queue (REST + SSE + unduh file)
        ├── services/
        │   ├── sequenceCompiler.ts    # Compiler multi-track FFmpeg (V1/V2/V3 + A1/A2 + C1, efek, transisi, shape)
        │   ├── keyframeAnimation.ts   # Evaluator keyframe (paritas preview), ekspresi FFmpeg & sendcmd per frame
        │   ├── ffmpegService.ts       # Eksekutor FFmpeg (Sequence, EDL, 3s Compare, Proxy)
        │   ├── probeService.ts        # Pembaca metadata video & audio-only via ffprobe
        │   ├── analyzerService.ts     # Filmstrip, waveform, scene, silence, black, auto-crop
        │   ├── bitrateCalculator.ts   # Perhitungan bitrate 2-Pass ketat & saran resolusi
        │   ├── filterGraphBuilder.ts  # Builder filter graf EDL & utilitas escaping Windows
        │   ├── splitPlanner.ts        # Perencana Auto Split durasi/ukuran + snap ke scene
        │   ├── encoderDetect.ts       # Deteksi encoder GPU (NVENC/QSV/AMF/VideoToolbox)
        │   ├── whisperService.ts      # Integrasi offline whisper.cpp & pengunduh model GGML
        │   ├── subtitleUtils.ts       # Parser/serializer SRT/VTT/ASS & remapping timecode
        │   ├── jobManager.ts          # Manajemen siklus job, SSE progress, & pembersihan tmp
        │   ├── jobQueue.ts            # Antrean FIFO dengan batas konkurensi
        │   ├── exportManager.ts       # Export Queue: rekaman, folder per ekspor, cancel/retry, TTL
        │   ├── exportEncoder.ts       # Argumen encoder video/audio, container, chapter & metadata
        │   └── zipUtils.ts            # Pembuat arsip ZIP untuk batch & multi-part split
        ├── utils/
        │   ├── fileCleanup.ts         # Penghapusan file/folder sementara yang aman (retry di Windows)
        │   └── mediaStream.ts         # Streaming file dengan HTTP Range & content-type
        └── __tests__/                 # Suite unit & integrasi FFmpeg/Whisper asli
```

---

## Teknologi yang Digunakan

| Lapisan | Teknologi | Versi |
| :--- | :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, Lucide Icons | React 19.1 · TS 5.7 · Vite 7 · Tailwind 4.1 |
| **Web Audio** | Native Web Audio API (`AudioContext`, `GainNode`, `AnalyserNode`) | Standar Browser |
| **Backend** | Node.js, Express, TypeScript, Multer, Archiver | Node 22+ · Express 5.1 · Multer 2 · Archiver 8 |
| **Media Engine** | `ffmpeg-static` & `ffprobe-static` (terbundel otomatis via npm) | FFmpeg 6.x Essentials |
| **Offline AI** | `whisper.cpp` (`whisper-cli`) + model GGML (`tiny` / `base` / `small`) | Opsional Lokal |
| **Testing** | Node.js built-in `node:test` + `tsx` | 125 automated tests |

---

## Instalasi & Menjalankan Secara Lokal

### Prasyarat
- **Node.js v20 atau lebih baru** (disarankan v22/v24 LTS) dan **npm v10+**.
- FFmpeg & FFprobe **tidak perlu diinstal manual** karena sudah terbundel lewat paket `ffmpeg-static` dan `ffprobe-static`.

### 1. Clone Repositori & Instal Dependensi

```bash
git clone https://github.com/febriosein/premieoro-uno.git
cd premieoro-uno

npm install
npm --prefix server install
npm --prefix client install
```

### 2. Jalankan Mode Pengembangan (`dev`)

```bash
npm run dev
```

Perintah ini menjalankan kedua layanan secara bersamaan via `concurrently`:
- **Frontend (Premiere Pro UI)**: `http://localhost:5173`
- **Backend API & FFmpeg Server**: `http://localhost:3001` (proxy otomatis `/api/*` dari Vite)

### 3. Build & Jalankan Mode Produksi

```bash
npm run build
npm start
```

Saat dijalankan dengan `npm start`, Express di `http://localhost:3001` otomatis menyajikan build produksi dari `client/dist/` sekaligus endpoint API.

---

## Konfigurasi Offline AI Subtitle (`whisper.cpp`)

Karena ukuran binary platform-spesifik dan file model AI (> 100 MB) dikecualikan di `.gitignore`, fitur **Auto-Transcribe AI** membutuhkan dua komponen lokal:

1. **Binary `whisper-cli`**
   - Unduh rilis resmi [whisper.cpp Releases](https://github.com/ggml-org/whisper.cpp/releases) sesuai OS Anda (mis. `whisper-bin-x64.zip` untuk Windows).
   - Ekstrak isi folder `Release/` (termasuk `whisper-cli.exe` dan file `.dll` pendampingnya) ke:
     - **Windows:** `server/bin/whisper/Release/whisper-cli.exe`
     - **Linux / macOS:** `server/bin/whisper/whisper-cli`
2. **Model GGML (`tiny` / `base` / `small`)**
   - Jalankan aplikasi, buka tab **Captions** di panel kanan, lalu klik tombol **Download Model** langsung dari antarmuka (file akan otomatis disimpan di `server/models/whisper/`):
     - `ggml-tiny.bin` (~75 MB) — Sangat cepat untuk draft
     - `ggml-base.bin` (~148 MB) — Direkomendasikan untuk Bahasa Indonesia & Inggris
     - `ggml-small.bin` (~488 MB) — Akurasi tinggi untuk audio ramai

> Tanpa `whisper.cpp`, semua fitur editor video, multi-track timeline, 12 tools, import subtitle `.SRT`/`.VTT`/`.ASS`, dan ekspor FFmpeg tetap berjalan **100% normal**.

---

## Variabel Lingkungan (Environment Variables)

| Variabel | Default | Deskripsi |
| :--- | :---: | :--- |
| `PORT` | `3001` | Port HTTP tempat Express API server mendengarkan koneksi. |
| `MAX_UPLOAD_MB` | `2048` | Batas maksimal ukuran file media per unggahan (dalam Megabyte, default 2 GB). |
| `MAX_CONCURRENT_JOBS` | `1` | Jumlah render (Export Queue & batch) yang boleh berjalan bersamaan; sisanya menunggu di antrean. |

Contoh penggunaan di PowerShell:
```powershell
$env:PORT=4000; $env:MAX_UPLOAD_MB=4096; npm start
```

---

## Referensi API Backend (REST & SSE)

Seluruh endpoint tersedia di bawah prefix `/api`:

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Pemeriksaan kesehatan server (`{ ok: true }`). |
| `GET` | `/api/system/capabilities` | Daftar platform preset, status GPU encoder terdeteksi, dan status model Whisper AI. |
| `GET` | `/api/jobs` | Daftar ringkasan job dalam sesi aktif. |
| `POST` | `/api/videos/upload` | Unggah 1 file video/audio (`multipart/form-data`, field `video`) & kembalikan metadata `ffprobe`. |
| `POST` | `/api/videos/upload-batch` | Unggah hingga 20 file media sekaligus (field `videos`). |
| `GET` | `/api/videos/:jobId/preview` | Streaming pratinjau media dengan dukungan HTTP `Range` (otomatis membuat proxy H.264 jika format tidak didukung browser). |
| `POST` | `/api/jobs/:jobId/analyze` | Analisis paralel: filmstrip, waveform, deteksi scene, silence, black/freeze frame, dan auto-crop black bars. |
| `POST` | `/api/jobs/:jobId/silences` | Deteksi ulang jeda hening dengan parameter `noiseDb` & `minDurationSec`. |
| `GET` | `/api/jobs/:jobId/filmstrip` | Mengambil gambar sprite filmstrip untuk klip Timeline. |
| `GET` | `/api/jobs/:jobId/waveform` | Mengambil gambar waveform audio untuk track Timeline. |
| `GET` | `/api/exports` | Daftar ekspor di Export Queue (rendering, antre, selesai, gagal, dibatalkan). |
| `GET` | `/api/exports/stream` | Stream **SSE** Export Queue: `snapshot` awal, lalu `update` & `removed` (progress, pass, speed, ETA, file hasil). |
| `POST` | `/api/exports` | Menambahkan render **Multi-Track Sequence** ke Export Queue (snapshot sequence + `settings.output.advanced`). |
| `POST` | `/api/exports/:exportId/cancel` | Membatalkan ekspor yang sedang render atau mengeluarkannya dari antrean (file parsial ikut dihapus). |
| `POST` | `/api/exports/:exportId/retry` | Mengantre ulang ekspor dengan snapshot & pengaturan yang sama (ekspor baru). |
| `DELETE` | `/api/exports/:exportId` | Menghapus ekspor beserta seluruh file-nya. |
| `POST` | `/api/exports/clear` | Menghapus semua ekspor yang selesai, gagal, atau dibatalkan. |
| `GET` | `/api/exports/:exportId/files/:fileId` | Mengunduh file hasil (`main`, `part-NN`, `zip`, `captions`, `thumbnail`); `?inline=1` untuk pratinjau dengan dukungan HTTP `Range`. |
| `POST` | `/api/sequence/convert` | Alias kompatibilitas: meneruskan ekspor Multi-Track Sequence ke Export Queue dan mengembalikan `exportId`. |
| `POST` | `/api/sequence/sample-preview` | Merender pasangan video sampel 3 detik (Original vs Encoded) dari Multi-Track Sequence untuk slider Before/After. |
| `POST` | `/api/jobs/:jobId/convert` | Ekspor mode single-clip EDL (kompatibilitas v1/v2). |
| `POST` | `/api/jobs/batch-convert` | Menjadwalkan konversi batch untuk banyak klip sekaligus. |
| `GET` | `/api/jobs/batch-download?ids=...` | Mengunduh kumpulan hasil ekspor batch sebagai file ZIP. |
| `GET` | `/api/jobs/:jobId/events` | Stream **Server-Sent Events (SSE)** progress render real-time (pass, persen, speed, ETA, hasil akhir). |
| `GET` | `/api/jobs/:jobId/download` | Mengunduh file hasil ekspor (`?part=N` untuk bagian split, `?zip=1` untuk arsip ZIP). |
| `POST` | `/api/jobs/:jobId/snapshot` | Mengekspor frame saat ini (`frame`), thumbnail terbaik (`best_thumbnail`), atau `contact_sheet` 3×3. |
| `POST` | `/api/jobs/:jobId/transcribe` | Memulai transkripsi AI offline via `whisper.cpp` (progress dikirim lewat `/api/jobs/:jobId/transcribe-events`). |
| `POST` | `/api/whisper/models/:modelId/download` | Mengunduh model GGML Whisper (`tiny`, `base`, `small`) secara lokal. |
| `POST` / `PUT` / `DELETE` | `/api/jobs/:jobId/subtitle` & `/cues` | Unggah, simpan hasil suntingan cue, atau hapus subtitle. |
| `POST` | `/api/jobs/:jobId/cancel` | Membatalkan proses render FFmpeg atau menghapus job dari antrean. |
| `DELETE` | `/api/jobs/:jobId` | Menghapus job & membersihkan direktori sementara pada disk (`409` bila media masih dipakai ekspor yang antre/berjalan). |

---

## Pengujian Otomatis (Automated Tests)

Proyek ini dilengkapi **125 tes otomatis** (unit + integrasi FFmpeg & Whisper AI asli) yang dapat dijalankan dengan satu perintah:

```bash
npm test
```

Ringkasan suite pengujian:
1. `server/src/__tests__/bitrateCalculator.test.ts` — Pembulatan dimensi genap, kalkulasi 2-Pass Target Size, proteksi upscale.
2. `server/src/__tests__/effectControlsCompiler.test.ts` — Unit test & integrasi FFmpeg nyata untuk animated Motion keyframes (`ease_in_out`), Continuous Rotation, Lumetri Color, Ellipse Mask, Gaussian Blur, Ultra Key Green Screen + Despill, Blend Mode (`screen`), Panner, 3-Band EQ, Compressor, Studio Echo, & Volume keyframes.
3. `server/src/__tests__/ffmpegConversion.test.ts` — Konversi MP4 end-to-end dengan target ukuran ketat & mode CRF.
4. `server/src/__tests__/filterGraphBuilder.test.ts` — Escaping path Windows, chaining `atempo`, reframe 9:16 blur, dan Resolution Advisor.
5. `server/src/__tests__/sequenceCompiler.test.ts` — Unit test & integrasi FFmpeg Multi-Track (`V1` + `V2` PiP + Pen Tool Opacity/Volume Keyframes + `V3` Title + `A1`/`A2` MP3 BGM + Cross Dissolve dalam batas 800 KB + 3s sample).
6. `server/src/__tests__/splitPlanner.test.ts` — Pemecahan otomatis berdasarkan durasi/ukuran & snap ke scene marker.
7. `server/src/__tests__/v2Features.test.ts` — Deteksi silence/filmstrip/waveform/auto-crop, ekspor 9:16 blur + loudnorm, GIF 2-stage palette, WebP, MP3, snapshot, dan ZIP.
8. `server/src/__tests__/exportEncoder.test.ts` — Unit test argumen encoder (x264/x265/NVENC/QSV/ProRes/AV1/VP9), rate control CBR/VBR, audio, chapter, metadata, nama file, dan planner bitrate.
9. `server/src/__tests__/exportManager.test.ts` — Integrasi Export Queue dengan FFmpeg asli: H.264 VBR + subtitle embedded + chapter + tag + thumbnail, ProRes LT In/Out, HEVC 10-bit 2-pass, AV1, WAV/FLAC, split + ZIP, antrean, serta cancel saat antre maupun saat render.
10. `server/src/__tests__/whisperSubtitle.test.ts` — Round-trip parser SRT, remapping cue, dan transkripsi offline nyata via `whisper.cpp` + burn-in `.ass`.
11. `server/src/__tests__/premiereEffects.test.ts` — Efek baru (Brightness & Contrast, ProcAmp, Black & White, Invert, Tint, Flip, Amplify, Bass, Treble) dibandingkan piksel demi piksel dengan rumus preview CSS, mask transisi Wipe / Iris / Barn Doors, dan kurva fade audio.
12. `server/src/__tests__/shapeGraphics.test.ts` — Render Rectangle / Ellipse (fill, stroke, roundness, opacity) dan komposit shape lewat graf ekspor nyata.
13. `server/src/__tests__/keyframeExport.test.ts` — Paritas evaluator keyframe server ↔ preview (semua interpolasi, termasuk jam yang dimulai di tengah klip), tiap efek ber-keyframe dibandingkan piksel demi piksel dengan nilai statisnya di beberapa titik waktu, Motion Scale / Anchor Point, ekspor In/Out yang dimulai di tengah animasi (Motion & efek), cutoff Lowpass & Channel Volume / Balance (level per kanal), serta ekspor 12 detik lewat `-filter_complex_script`.
14. `client/tests/sequenceStore.test.ts` — Verifikasi invarian matematis seluruh 12 tools Premiere Pro (`Move`, `Link/Unlink`, `Razor`, `Track Select`, `Ripple`, `Rolling`, `Rate Stretch`, `Slip`, `Slide`, `Pen Keyframes`, `Type Title`, `Transitions`, `Lift/Ripple Delete`).
15. `client/tests/effectControls.test.ts` — Verifikasi interpolasi keyframe (*Linear, Ease In, Ease Out, Auto Bezier, Hold*), Stopwatch auto-keyframing, manajemen stack efek, dan Paste Attributes dengan time scaling.
16. `client/tests/timelineEditing.test.ts` — Overwrite / Insert / Duplicate, Lift / Extract, Ripple Trim, Add Edit, nudge, edit point, parser timecode, Undo per drag, dan penempatan shape.
17. `client/tests/effectsPreview.test.ts` — Matematika preview transisi & kurva fade, matriks Tint, helper panel Effects (recent, favorit, transisi default, tepi drop), preset Lumetri / EQ, dan urutan efek.

---

## Pemecahan Masalah (Troubleshooting)

- **Port `3001` atau `5173` sudah dipakai**: Hentikan proses lama yang memakai port tersebut atau ubah variabel `PORT` pada backend.
- **Preview video `.MKV` / `.AVI` / `HEVC` tidak langsung muncul di browser**: Sistem secara otomatis membuat proxy H.264 ringan di latar belakang melalui `/api/videos/:jobId/preview`; tunggu beberapa detik hingga proxy selesai dibuat.
- **Audio tidak keluar saat preview**: Browser modern memerlukan satu kali interaksi pengguna (klik Play / tekan `Space`) untuk membuka `AudioContext`. Pastikan juga track audio terkait (`A1`/`A2`) tidak dalam keadaan **Mute (`M`)** dan tidak ada track lain yang terkunci **Solo (`S`)**.
- **GPU NVENC/QSV tidak terdeteksi**: Aplikasi otomatis fallback ke encoder CPU `libx264` yang stabil tanpa error; pastikan driver GPU terbaru terpasang bila ingin memakai encoding hardware.
- **File sementara menumpuk**: Server otomatis membersihkan `server/tmp/jobs` dan `server/tmp/exports` saat startup, menjalankan pembersihan periodik untuk job tidak aktif, dan menyimpan hasil Export Queue selama 2 jam.
- **Export gagal dengan pesan "media is no longer on the server"**: Job media & Export Queue disimpan di memori server, sehingga hilang bila backend di-restart. Impor ulang media ke Project Bin lalu ekspor lagi.
- **Hasil ProRes / HEVC tidak bisa dipratinjau di modal hasil**: Browser tidak memiliki decoder ProRes (dan HEVC hanya di sebagian sistem). File tetap valid; unduh dan buka di pemutar desktop atau NLE.

---

<p align="center">
  Dibuat untuk alur kerja penyuntingan dan kompresi media lokal yang cepat, presisi, dan familier bagi pengguna Adobe Premiere Pro.
</p>
