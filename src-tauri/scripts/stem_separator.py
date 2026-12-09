"""
AI Audio Stem Separator Engine for MultiMedia Studio
Powered by Meta Demucs (htdemucs_6s & htdemucs) with GPU (CUDA) acceleration
and automatic CPU fallback.

Separates MP3/WAV/FLAC/M4A audio into synchronized stems:
- 6-stem (htdemucs_6s): vocals, drums, bass, guitar, piano, other
- 4-stem (htdemucs): vocals, drums, bass, other
"""

import sys
import os
import json
import time
import argparse
import tempfile
import subprocess
import numpy as np

# Ensure UTF-8 output on Windows console
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


STEM_LABELS_ID = {
    "vocals": "Vokal",
    "instrumental": "Musik (Instrumental)",
    "piano": "Piano",
    "guitar": "Gitar",
    "bass": "Bass",
    "drums": "Drum",
    "other": "Lainnya (Other)",
}

STEM_ORDER = ["vocals", "instrumental", "piano", "guitar", "bass", "drums", "other"]


def emit_progress(pct: float, msg: str):
    clamped = max(0.0, min(100.0, float(pct)))
    print(f"PROGRESS:{clamped:.1f}:{msg}", flush=True)


def check_environment():
    info = {
        "ready": False,
        "gpu_available": False,
        "gpu_name": None,
        "missing_packages": [],
    }
    for pkg in ("torch", "demucs", "soundfile"):
        try:
            __import__(pkg)
        except ImportError:
            info["missing_packages"].append(pkg)

    if not info["missing_packages"]:
        info["ready"] = True
        try:
            import torch
            if torch.cuda.is_available():
                info["gpu_available"] = True
                info["gpu_name"] = torch.cuda.get_device_name(0)
        except Exception:
            pass

    print(f"ENV_INFO:{json.dumps(info, ensure_ascii=False)}", flush=True)


def decode_to_wav(input_path: str, wav_path: str, sample_rate: int, ffmpeg_path: str):
    ffmpeg_bin = ffmpeg_path if (ffmpeg_path and os.path.exists(ffmpeg_path)) else "ffmpeg"
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        input_path,
        "-vn",
        "-ac",
        "2",
        "-ar",
        str(sample_rate),
        "-c:a",
        "pcm_f32le",
        wav_path,
    ]
    creationflags = 0x08000000 if sys.platform == "win32" else 0
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=creationflags,
    )
    if res.returncode != 0 or not os.path.exists(wav_path):
        err_txt = res.stderr.decode("utf-8", errors="replace").strip().splitlines()
        last_err = err_txt[-1] if err_txt else "FFmpeg gagal mendekode audio."
        raise RuntimeError(f"Gagal membaca file audio: {last_err}")


def compute_waveform_peaks(audio_channels_first: np.ndarray, num_bars: int = 180):
    """Compute normalized peak amplitudes [0..1] for fast UI waveform rendering."""
    # Mix stereo to mono for display
    if audio_channels_first.ndim == 2:
        mono = np.mean(np.abs(audio_channels_first), axis=0)
    else:
        mono = np.abs(audio_channels_first)

    total = len(mono)
    if total == 0:
        return [0.0] * num_bars

    chunk_size = max(1, total // num_bars)
    usable = chunk_size * num_bars
    if usable <= total:
        reshaped = mono[:usable].reshape(num_bars, chunk_size)
        peaks = np.max(reshaped, axis=1)
    else:
        peaks = np.array([float(np.max(mono[i : i + chunk_size])) for i in range(0, total, chunk_size)])

    max_val = float(np.max(peaks)) if len(peaks) > 0 else 0.0
    if max_val > 1e-6:
        # Mild scaling so quieter stems remain visible, while preserving relative dynamics
        peaks = np.clip(peaks / max(max_val, 0.25), 0.0, 1.0)
    else:
        peaks = np.zeros_like(peaks)

    return [round(float(v), 3) for v in peaks[:num_bars]]


def run_separation_with_progress(model, wav_tensor, device: str, segment_override=None):
    import torch
    import demucs.apply as demucs_apply

    # Hook tqdm inside demucs.apply to emit smooth real-time progress (25% -> 86%)
    orig_tqdm = demucs_apply.tqdm.tqdm

    class ProgressTqdm:
        def __init__(self, iterable=None, total=None, *args, **kwargs):
            self.iterable = iterable
            if total is None and iterable is not None:
                try:
                    total = len(iterable)
                except Exception:
                    total = 100
            self.total = float(total or 100)
            self.n = 0.0
            self.last_emit = 0.0

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_val, exc_tb):
            return False

        def update(self, n=1):
            self.n += float(n)
            now = time.time()
            if now - self.last_emit >= 0.25 or self.n >= self.total:
                self.last_emit = now
                ratio = min(1.0, self.n / max(1.0, self.total))
                pct = 25.0 + ratio * 61.0
                emit_progress(pct, f"Memisahkan instrumen dengan AI ({int(ratio * 100)}%)...")

        def __iter__(self):
            if self.iterable is None:
                return
            for item in self.iterable:
                yield item
                self.update(1)

        def close(self):
            pass

    demucs_apply.tqdm.tqdm = ProgressTqdm
    try:
        kwargs = {
            "device": device,
            "shifts": 1,
            "split": True,
            "overlap": 0.25,
            "progress": True,
        }
        if segment_override is not None:
            kwargs["segment"] = segment_override

        with torch.no_grad():
            sources = demucs_apply.apply_model(model, wav_tensor, **kwargs)
        return sources
    finally:
        demucs_apply.tqdm.tqdm = orig_tqdm


def separate_audio(args):
    input_path = os.path.abspath(args.input)
    if not os.path.exists(input_path):
        raise FileNotFoundError(f"File audio tidak ditemukan: {input_path}")

    os.makedirs(args.output_dir, exist_ok=True)
    title = os.path.splitext(os.path.basename(input_path))[0]

    emit_progress(5, "Menyiapkan mesin AI Pemisah Instrumen...")

    import torch
    import soundfile as sf
    from demucs.pretrained import get_model

    # Determine compute device
    use_cuda = False
    device_label = "CPU"
    if args.device in ("auto", "cuda") and torch.cuda.is_available():
        use_cuda = True
        device = "cuda"
        try:
            gpu_name = torch.cuda.get_device_name(0)
            device_label = f"GPU ({gpu_name})"
        except Exception:
            device_label = "GPU (CUDA)"
    else:
        device = "cpu"
        device_label = "CPU"

    two_stems_mode = args.model == "htdemucs_2s"
    demucs_model_name = "htdemucs" if two_stems_mode else args.model
    mode_desc = "Vokal & Musik (2-Stem)" if two_stems_mode else args.model

    emit_progress(10, f"Memuat model AI {mode_desc} di {device_label}...")
    model = get_model(demucs_model_name)
    model.eval()
    sample_rate = getattr(model, "samplerate", 44100)

    emit_progress(16, "Mendekode file audio ke format studio (44.1kHz Stereo)...")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        decoded_wav = tf.name

    try:
        decode_to_wav(input_path, decoded_wav, sample_rate, args.ffmpeg or "")
        audio_np, sr = sf.read(decoded_wav, dtype="float32", always_2d=True)
    finally:
        if os.path.exists(decoded_wav):
            try:
                os.remove(decoded_wav)
            except Exception:
                pass

    # audio_np shape: (samples, channels) -> transpose to (channels, samples)
    audio_cf = audio_np.T
    if audio_cf.shape[0] == 1:
        audio_cf = np.repeat(audio_cf, 2, axis=0)
    elif audio_cf.shape[0] > 2:
        audio_cf = audio_cf[:2, :]

    duration = float(audio_cf.shape[1]) / float(sr)
    emit_progress(22, f"Audio siap ({duration:.1f} detik). Memulai pemisahan di {device_label}...")

    wav_tensor = torch.from_numpy(audio_cf).unsqueeze(0)  # (1, 2, samples)

    # Normalize audio before model (standard Demucs pipeline)
    ref = wav_tensor.mean(dim=1)
    ref_mean = ref.mean()
    ref_std = ref.std()
    wav_norm = (wav_tensor - ref_mean) / (ref_std + 1e-8)

    sources = None
    if use_cuda:
        try:
            model.to("cuda")
            sources = run_separation_with_progress(model, wav_norm, device="cuda")
        except RuntimeError as e:
            if "out of memory" in str(e).lower():
                emit_progress(24, "Memori GPU penuh, mencoba ulang dengan segmen lebih hemat...")
                torch.cuda.empty_cache()
                try:
                    sources = run_separation_with_progress(model, wav_norm, device="cuda", segment_override=5)
                except RuntimeError:
                    emit_progress(24, "Beralih ke mode CPU agar pemrosesan tetap stabil...")
                    torch.cuda.empty_cache()
                    model.to("cpu")
                    device = "cpu"
                    device_label = "CPU (Fallback)"
                    sources = run_separation_with_progress(model, wav_norm, device="cpu")
            else:
                raise
    else:
        model.to("cpu")
        sources = run_separation_with_progress(model, wav_norm, device="cpu")

    # Restore original scale
    sources = sources * (ref_std + 1e-8) + ref_mean
    sources_np = sources[0].detach().cpu().numpy()  # (num_stems, 2, samples)

    emit_progress(88, "Menyimpan track instrumen dan membangun waveform...")

    stem_names = list(model.sources)
    stems_map = {}
    temp_chord_files = []
    chord_stem_paths = {}

    if two_stems_mode and "vocals" in stem_names:
        vocals_idx = stem_names.index("vocals")
        vocals_audio = np.clip(sources_np[vocals_idx], -1.0, 1.0)
        inst_sum = np.zeros_like(vocals_audio)
        for idx, s_name in enumerate(stem_names):
            if idx != vocals_idx:
                inst_sum += sources_np[idx]
                # Write temporary stem for high-accuracy bass/harmonic chord detection
                if s_name in ("bass", "other", "drums"):
                    tf_path = os.path.join(args.output_dir, f"_tmp_chord_{s_name}.wav")
                    sf.write(tf_path, np.clip(sources_np[idx], -1.0, 1.0).T, sr, subtype="PCM_16")
                    chord_stem_paths[s_name] = tf_path
                    temp_chord_files.append(tf_path)
        inst_audio = np.clip(inst_sum, -1.0, 1.0)

        for step_i, (s_id, s_audio) in enumerate([("vocals", vocals_audio), ("instrumental", inst_audio)]):
            out_wav_path = os.path.join(args.output_dir, f"{s_id}.wav")
            sf.write(out_wav_path, s_audio.T, sr, subtype="PCM_16")
            peaks = compute_waveform_peaks(s_audio, num_bars=180)
            stems_map[s_id] = {
                "id": s_id,
                "name": s_id,
                "label": STEM_LABELS_ID.get(s_id, s_id.capitalize()),
                "file_path": os.path.abspath(out_wav_path),
                "peaks": peaks,
            }
            pct = 86.0 + ((step_i + 1) / 2.0) * 8.0
            emit_progress(pct, f"Menyimpan track {STEM_LABELS_ID.get(s_id, s_id)}...")
    else:
        for idx, stem_name in enumerate(stem_names):
            stem_audio = np.clip(sources_np[idx], -1.0, 1.0)
            out_wav_path = os.path.join(args.output_dir, f"{stem_name}.wav")
            sf.write(out_wav_path, stem_audio.T, sr, subtype="PCM_16")
            peaks = compute_waveform_peaks(stem_audio, num_bars=180)
            stems_map[stem_name] = {
                "id": stem_name,
                "name": stem_name,
                "label": STEM_LABELS_ID.get(stem_name, stem_name.capitalize()),
                "file_path": os.path.abspath(out_wav_path),
                "peaks": peaks,
            }
            chord_stem_paths[stem_name] = os.path.abspath(out_wav_path)
            pct = 86.0 + ((idx + 1) / len(stem_names)) * 8.0
            emit_progress(pct, f"Menyimpan track {STEM_LABELS_ID.get(stem_name, stem_name)}...")

    # Order stems nicely for the mixer UI
    ordered_stems = []
    for key in STEM_ORDER:
        if key in stems_map:
            ordered_stems.append(stems_map.pop(key))
    for remaining in stems_map.values():
        ordered_stems.append(remaining)

    # AI Chord, Key & BPM Detection using separated harmonic + bass stems
    chord_analysis = None
    try:
        emit_progress(95, "Mendeteksi Chord, Nada Dasar (Key), dan Tempo (BPM) dengan AI...")
        script_dir = os.path.dirname(os.path.abspath(__file__))
        if script_dir not in sys.path:
            sys.path.insert(0, script_dir)
        from chord_detector import analyze_chords_from_stems

        chord_analysis = analyze_chords_from_stems(chord_stem_paths, duration=duration)
    except Exception as chord_err:
        print(f"WARN: Chord detection skipped: {chord_err}", file=sys.stderr, flush=True)
    finally:
        for tf_path in temp_chord_files:
            try:
                if os.path.exists(tf_path):
                    os.remove(tf_path)
            except Exception:
                pass

    result = {
        "task_id": args.task_id or "",
        "title": title,
        "input_path": input_path,
        "session_dir": os.path.abspath(args.output_dir),
        "model": args.model,
        "device_used": device_label,
        "duration": round(duration, 2),
        "sample_rate": int(sr),
        "stems": ordered_stems,
        "chord_analysis": chord_analysis,
    }

    emit_progress(100, "Pemisahan instrumen selesai!")
    print(f"JSON_RESULT:{json.dumps(result, ensure_ascii=False)}", flush=True)


def main():
    parser = argparse.ArgumentParser(description="AI Audio Stem Separator")
    parser.add_argument("--check", action="store_true", help="Check Python & GPU environment")
    parser.add_argument("--input", type=str, help="Input audio file path")
    parser.add_argument("--output-dir", type=str, help="Directory to write separated stems")
    parser.add_argument("--model", type=str, default="htdemucs_6s", help="Demucs model name (htdemucs_6s or htdemucs)")
    parser.add_argument("--device", type=str, default="auto", choices=["auto", "cuda", "cpu"])
    parser.add_argument("--ffmpeg", type=str, default="", help="Optional path to ffmpeg executable")
    parser.add_argument("--task-id", type=str, default="", help="Task ID")

    args = parser.parse_args()

    if args.check:
        check_environment()
        return

    if not args.input or not args.output_dir:
        parser.error("--input and --output-dir are required unless --check is specified.")

    try:
        separate_audio(args)
    except Exception as e:
        print(f"ERROR:{e}", file=sys.stderr, flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
