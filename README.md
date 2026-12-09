<div align="center">
  <img src="public/logo.png" alt="MultiMedia Studio Logo" width="120" />
  <h1>MultiMedia Studio</h1>
  <p>
    <strong>Aplikasi Desktop All-in-One untuk Pemisah Instrumen AI & Chord, Downloader YouTube, Transkrip AI, Hapus Background, Konversi Media, dan PDF Suite.</strong>
  </p>

  <p>
    <a href="https://github.com/mikepakpahan/multimedia/releases/latest/download/MultiMedia.Studio_0.1.0_x64-setup.exe">
      <img src="https://img.shields.io/badge/Download_Installer-Windows_x64_(.exe)-6D28D9?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows Installer (.exe)" />
    </a>
    <a href="https://github.com/mikepakpahan/multimedia/releases/latest">
      <img src="https://img.shields.io/badge/GitHub-Releases_Terbaru-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub Releases" />
    </a>
  </p>
</div>

---

## 📥 Download & Instalasi (Windows 10/11 x64)

| Paket Installer | Format | Link Download |
| :--- | :---: | :--- |
| **MultiMedia Studio Setup (Rekomendasi)** | `.exe` (NSIS) | [**Download MultiMedia Studio_0.1.0_x64-setup.exe**](https://github.com/mikepakpahan/multimedia/releases/latest/download/MultiMedia.Studio_0.1.0_x64-setup.exe) |
| **MultiMedia Studio MSI Package** | `.msi` | [**Download MultiMedia Studio_0.1.0_x64_en-US.msi**](https://github.com/mikepakpahan/multimedia/releases/latest/download/MultiMedia.Studio_0.1.0_x64_en-US.msi) |
| **Semua Versi / Release Notes** | GitHub Releases | [**Lihat Halaman Releases**](https://github.com/mikepakpahan/multimedia/releases/latest) |

> **Catatan:** FFmpeg dan `yt-dlp` sudah terbundel di dalam installer. Untuk fitur AI lokal (*Stem Separator, Chord Detection, Transkrip AI, dan Hapus Background AI*), pastikan **Python 3.10+** terpasang pada komputer Anda (mendukung akselerasi GPU **NVIDIA CUDA** maupun CPU).

---

## ✨ Fitur Utama

### 🎵 AI Musik & Chord (Ngulik Lagu & Karaoke)
* **AI Pemisah Instrumen (Demucs GPU/CPU)** dengan 3 mode:
  * **6 Instrumen Lengkap (`6-Stem`)**: Vokal, Piano, Gitar, Bass, Drum, dan Other.
  * **4 Instrumen Band (`4-Stem`)**: Vokal, Drum, Bass, dan Lainnya.
  * **Vokal & Musik (`2-Stem Karaoke`)**: Hanya Vokal & Instrumental (ringan & hemat ruang).
* **Multi-Track Mixer & Player Sinkron (Web Audio API)**: Atur volume (0–150%), **Mute (M)**, **Solo (S)**, preset cepat (*Karaoke, Vokal Saja, Tanpa Piano/Gitar*), Waveform interaktif, dan live VU Meter.
* **AI Deteksi Chord, Nada Dasar (Key), & Tempo (BPM)**:
  * **Timeline Tempo & Chord Berjalan ala DAW (60fps)** dengan penggaris Bar/Ketukan, lampu ketukan `1 • 2 • 3 • 4`, hitung mundur perpindahan chord, zoom, dan *drag-to-scrub*.
  * Mendukung Major, Minor, 7, Maj7, m7, sus2/sus4, dim, aug, serta **Slash Chords (`D/F#`, `G/B`, `C/E`)**.
  * **Transpose (`-6` s/d `+6`)**, **Capo Gitar (`Fret 1–7`)**, notasi `#` / `b`, **Diagram Visual Tuts Piano & Jari Gitar**, serta ekspor **Chord Sheet (`.txt`)**.
* **Koleksi Project Lagu**: Setiap lagu yang selesai dipisahkan otomatis tersimpan lokal agar dapat dibuka kembali secara instan tanpa perlu memproses ulang di GPU.
* **Ekspor Fleksibel**: Simpan **Custom Mix**, **1 Track Tertentu**, atau **Semua Track Terpisah** ke **MP3 (192–320 kbps)** / **WAV Lossless**.

### 🎬 Media Tools
* **YouTube & Musik Downloader**: Unduh video MP4 atau audio murni (MP3/WAV) langsung dari link YouTube.
* **Transkrip Video & YouTube AI (`faster-whisper`)**: Ubah rekaman video/audio atau link YouTube menjadi teks rapi dan subtitle (`.txt`, `.srt`, `.vtt`, `.json`).
* **Video & Audio Converter**: Kompres video untuk WhatsApp, konversi format video/audio, dan ekstrak audio dari video.

### 🖼️ Dokumen & Foto
* **Hapus Background AI & Chroma Key Logo**:
  * Pemotongan subjek otomatis dengan AI + editor kuas **Hapus/Pulihkan** interaktif (*Zoom `Ctrl+Scroll`*, *Brush Size `Shift+Scroll`*).
  * **Chroma Key & Pipet Warna Instan (0ms)** untuk menghapus background putih/polos pada logo & stempel.
  * Ganti warna latar **Pas Foto (Merah/Biru/Putih/Hitam)** atau ekspor **PNG Transparan**.
* **Kompres Gambar Batch**: Kecilkan ukuran banyak foto sekaligus (JPG, PNG, WebP).
* **PDF Suite**: Ubah PDF ke Word (`.docx`), kompres PDF, dan gabungkan beberapa PDF.

---

## ⚙️ Persiapan Lingkungan AI Lokal (Opsional)

Untuk mengaktifkan seluruh fitur berbasis Python AI secara optimal (dengan akselerasi GPU NVIDIA CUDA):

```powershell
# 1. PyTorch dengan dukungan GPU NVIDIA CUDA (atau hilangkan --index-url untuk versi CPU)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124

# 2. Library AI Musik, Chord, Transkrip, Hapus Background & PDF
pip install demucs soundfile librosa faster-whisper rembg pdf2docx pypdf
```

---

## 🛠️ Pengembangan (Developer)

Dibangun menggunakan **Tauri v2**, **React 19**, **TypeScript**, **Tailwind CSS v4**, dan **Rust**.

```powershell
# Install dependensi frontend
npm install

# Jalankan mode development
npm run tauri dev

# Build installer produksi Windows (.exe & .msi)
npm run tauri build
```
