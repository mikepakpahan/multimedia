"""
Stem-Aware AI Chord, Key & BPM Detector for MultiMedia Studio

Leverages Demucs separated stems (piano, guitar, other, bass, drums) to achieve
studio-grade chord recognition without interference from vocals or drum transients.
Supports Major, Minor, 7, Maj7, m7, sus4, sus2, dim, aug, and Slash Chords (e.g. G/B, D/F#).
"""

import os
import json
import argparse
import numpy as np

NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

# Keys that traditionally prefer flat notation
FLAT_MAJOR_KEYS = {1, 3, 5, 8, 10}  # Db, Eb, F, Ab, Bb
FLAT_MINOR_KEYS = {0, 2, 5, 7, 10}  # Cm, Dm, Fm, Gm, Bbm

# Krumhansl-Schmuckler perceptual key profiles
KS_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float32)
KS_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float32)

# Chord quality definitions: (suffix, intervals, parsimony_prior, chord_tone_bonus_intervals)
CHORD_QUALITIES = [
    ("",     [0, 4, 7],      0.045),   # Major triad
    ("m",    [0, 3, 7],      0.040),   # Minor triad
    ("7",    [0, 4, 7, 10],  0.005),   # Dominant 7
    ("maj7", [0, 4, 7, 11],  0.000),   # Major 7
    ("m7",   [0, 3, 7, 10],  0.008),   # Minor 7
    ("sus4", [0, 5, 7],     -0.012),   # Suspended 4
    ("sus2", [0, 2, 7],     -0.016),   # Suspended 2
    ("dim",  [0, 3, 6],     -0.025),   # Diminished
    ("aug",  [0, 4, 8],     -0.032),   # Augmented
]


def _build_chord_templates():
    """
    Build normalized 12-bin harmonic templates for all 12 roots x 9 qualities + No-Chord.
    Templates include mild harmonic weight (root strongest, fifth & third strong)
    plus subtle negative weighting on clashing non-chord tones so 7ths/sus are only
    picked when genuinely present.
    """
    templates = []
    meta = []  # list of (root_pc, quality_suffix, intervals, prior)

    for root in range(12):
        for suffix, intervals, prior in CHORD_QUALITIES:
            vec = np.zeros(12, dtype=np.float32)
            for idx, iv in enumerate(intervals):
                pc = (root + iv) % 12
                if idx == 0:
                    vec[pc] = 1.00  # root
                elif iv in (3, 4):
                    vec[pc] = 0.88  # major/minor third defines quality strongly
                elif iv == 7:
                    vec[pc] = 0.82  # perfect fifth
                else:
                    vec[pc] = 0.78  # 7th / sus2 / sus4 / dim5 / aug5

            # Normalize L2
            norm = np.linalg.norm(vec)
            if norm > 0:
                vec = vec / norm

            templates.append(vec)
            meta.append((root, suffix, intervals, prior))

    # Final state: "N" (No Chord / Silence)
    templates.append(np.zeros(12, dtype=np.float32))
    meta.append((-1, "N", [], 0.0))

    return np.stack(templates, axis=0), meta


def _detect_key(global_chroma: np.ndarray):
    """Detect song musical key (root_pc, mode, label, prefer_flats) using Krumhansl-Schmuckler."""
    g = global_chroma - np.mean(global_chroma)
    g_norm = np.linalg.norm(g)
    if g_norm < 1e-8:
        return 0, "major", "C Major", False

    best_score = -1e9
    best_root = 0
    best_mode = "major"

    for root in range(12):
        for mode, prof in (("major", KS_MAJOR), ("minor", KS_MINOR)):
            shifted = np.roll(prof, root)
            s = shifted - np.mean(shifted)
            score = float(np.dot(g, s) / (g_norm * np.linalg.norm(s) + 1e-8))
            if score > best_score:
                best_score = score
                best_root = root
                best_mode = mode

    prefer_flats = (
        (best_root in FLAT_MAJOR_KEYS) if best_mode == "major" else (best_root in FLAT_MINOR_KEYS)
    )
    names = NOTE_NAMES_FLAT if prefer_flats else NOTE_NAMES_SHARP
    mode_label = "Major" if best_mode == "major" else "Minor"
    return best_root, best_mode, f"{names[best_root]} {mode_label}", prefer_flats


def _get_diatonic_bonus_vector(meta, key_root: int, key_mode: str):
    """Subtle bonus for chords diatonic to the song's detected key."""
    if key_mode == "major":
        scale = {(key_root + iv) % 12 for iv in (0, 2, 4, 5, 7, 9, 11)}
    else:
        # Natural + harmonic minor scale tones (allows V / V7 in minor keys!)
        scale = {(key_root + iv) % 12 for iv in (0, 2, 3, 5, 7, 8, 10, 11)}

    bonuses = np.zeros(len(meta), dtype=np.float32)
    for idx, (root, suffix, intervals, _) in enumerate(meta):
        if root < 0:
            continue
        chord_pcs = {(root + iv) % 12 for iv in intervals}
        if chord_pcs.issubset(scale):
            bonuses[idx] = 0.032
        elif root in scale and ((root + intervals[1]) % 12 in scale):
            bonuses[idx] = 0.010
    return bonuses


def _viterbi_decode(scores: np.ndarray, stay_bonus: float = 0.16):
    """
    Fast vectorized Viterbi decoding in additive score space.
    scores: shape (T, S)
    Returns best state path of length T.
    """
    T, S = scores.shape
    if T == 0:
        return []

    dp = np.zeros((T, S), dtype=np.float32)
    backptr = np.zeros((T, S), dtype=np.int32)
    dp[0] = scores[0]

    for t in range(1, T):
        prev = dp[t - 1]
        best_prev_idx = int(np.argmax(prev))
        best_prev_val = prev[best_prev_idx]

        # Option A: switch from globally best previous state (cost 0)
        switch_val = np.full(S, best_prev_val, dtype=np.float32)
        switch_idx = np.full(S, best_prev_idx, dtype=np.int32)

        # Option B: stay in same state (bonus +stay_bonus)
        stay_val = prev + stay_bonus

        use_stay = stay_val >= switch_val
        best_trans_val = np.where(use_stay, stay_val, switch_val)
        best_trans_idx = np.where(use_stay, np.arange(S, dtype=np.int32), switch_idx)

        dp[t] = scores[t] + best_trans_val
        backptr[t] = best_trans_idx

    path = np.zeros(T, dtype=np.int32)
    path[T - 1] = int(np.argmax(dp[T - 1]))
    for t in range(T - 2, -1, -1):
        path[t] = backptr[t + 1, path[t + 1]]

    return path.tolist()


def _load_mono_22k(path: str, target_sr: int = 22050):
    """Load WAV file via soundfile and fast-resample to 22050Hz mono."""
    import soundfile as sf
    import librosa

    data, sr = sf.read(path, dtype="float32", always_2d=True)
    mono = np.mean(data, axis=1)
    if sr != target_sr:
        mono = librosa.resample(mono, orig_sr=sr, target_sr=target_sr, res_type="soxr_lq")
    return mono.astype(np.float32)


def analyze_chords_from_stems(stems_paths: dict, duration: float = 0.0):
    """
    Analyze chords, key, and BPM from Demucs separated stems.
    stems_paths: dict mapping stem_id ('piano', 'guitar', 'other', 'bass', 'drums', 'vocals') -> wav file_path
    Returns dict:
    {
        "bpm": 120,
        "key": "G Major",
        "key_root": 7,
        "key_mode": "major",
        "prefer_flats": false,
        "chords": [
            { "start": 0.0, "end": 2.0, "chord": "G", "root": "G", "quality": "", "bass": null, "root_pc": 7, "bass_pc": null }
        ]
    }
    """
    import librosa
    from scipy.ndimage import median_filter

    sr = 22050
    hop_length = 2048  # ~92.9 ms per frame

    # 1. Load harmonic stems (piano, guitar, other), bass stem, and drums stem
    harm_weights = [("piano", 1.0), ("guitar", 1.0), ("other", 0.85)]
    harm_arrays = []
    max_len = 0

    for name, w in harm_weights:
        p = stems_paths.get(name)
        if p and os.path.exists(p):
            arr = _load_mono_22k(p, sr)
            harm_arrays.append((arr, w))
            max_len = max(max_len, len(arr))

    y_bass = None
    if stems_paths.get("bass") and os.path.exists(stems_paths["bass"]):
        y_bass = _load_mono_22k(stems_paths["bass"], sr)
        max_len = max(max_len, len(y_bass))

    y_drums = None
    if stems_paths.get("drums") and os.path.exists(stems_paths["drums"]):
        y_drums = _load_mono_22k(stems_paths["drums"], sr)
        max_len = max(max_len, len(y_drums))

    # Fallback if somehow no harmonic stems exist
    if max_len == 0:
        for p in stems_paths.values():
            if p and os.path.exists(p):
                arr = _load_mono_22k(p, sr)
                harm_arrays.append((arr, 1.0))
                max_len = max(max_len, len(arr))
                break

    if max_len == 0:
        return {
            "bpm": 120,
            "key": "C Major",
            "key_root": 0,
            "key_mode": "major",
            "prefer_flats": False,
            "chords": [],
        }

    actual_duration = duration if duration > 0 else float(max_len) / float(sr)

    y_harm = np.zeros(max_len, dtype=np.float32)
    for arr, w in harm_arrays:
        y_harm[: len(arr)] += arr * w

    # Include a light touch of bass into harmonic mix without overpowering slash inversions
    if y_bass is not None:
        y_harm[: len(y_bass)] += y_bass * 0.15
    else:
        y_bass = y_harm

    # 2. Estimate tuning deviation (handles 432Hz / live recordings cleanly)
    try:
        tuning = float(librosa.estimate_tuning(y=y_harm, sr=sr, bins_per_octave=36))
    except Exception:
        tuning = 0.0

    # 3. Beat & BPM tracking using drums + harmonic mix
    y_rhythm = np.zeros(max_len, dtype=np.float32)
    if y_drums is not None:
        y_rhythm[: len(y_drums)] += y_drums * 1.0
    y_rhythm += y_harm * 0.45

    try:
        onset_env = librosa.onset.onset_strength(y=y_rhythm, sr=sr, hop_length=512)
        tempo_est, beat_frames_512 = librosa.beat.beat_track(
            onset_envelope=onset_env, sr=sr, hop_length=512, trim=False
        )
        bpm_val = float(np.atleast_1d(tempo_est)[0])
        beat_times = librosa.frames_to_time(beat_frames_512, sr=sr, hop_length=512)
    except Exception:
        bpm_val = 120.0
        beat_times = np.array([], dtype=np.float32)

    if not np.isfinite(bpm_val) or bpm_val < 30:
        bpm_val = 120.0
    # Bring extreme half/double tempos into natural musician range [62..175]
    while bpm_val < 62.0:
        bpm_val *= 2.0
    while bpm_val > 178.0:
        bpm_val /= 2.0
    bpm_int = int(round(bpm_val))

    # 4. Compute Harmonic CQT Chroma & Dedicated Low-Register Bass CQT Chroma
    chroma_harm = librosa.feature.chroma_cqt(
        y=y_harm,
        sr=sr,
        hop_length=hop_length,
        fmin=librosa.note_to_hz("C2"),
        n_octaves=5,
        bins_per_octave=36,
        tuning=tuning,
        norm=None,
    )

    chroma_bass = librosa.feature.chroma_cqt(
        y=y_bass,
        sr=sr,
        hop_length=hop_length,
        fmin=librosa.note_to_hz("C1"),
        n_octaves=3,
        bins_per_octave=24,
        tuning=tuning,
        norm=None,
    )

    n_frames = min(chroma_harm.shape[1], chroma_bass.shape[1])
    chroma_harm = chroma_harm[:, :n_frames]
    chroma_bass = chroma_bass[:, :n_frames]

    # Smooth along time axis to suppress transient fret/attack noise (~0.45s)
    chroma_harm = median_filter(chroma_harm, size=(1, 5))
    chroma_bass = median_filter(chroma_bass, size=(1, 5))

    # RMS energy per frame for No-Chord / silence detection
    rms_harm = librosa.feature.rms(y=y_harm, frame_length=4096, hop_length=hop_length)[0][:n_frames]
    rms_bass = librosa.feature.rms(y=y_bass, frame_length=4096, hop_length=hop_length)[0][:n_frames]
    rms_total = rms_harm + 0.5 * rms_bass
    rms_peak = float(np.percentile(rms_total, 95)) if len(rms_total) > 0 else 1.0
    silence_thresh = max(1e-4, rms_peak * 0.045)

    # 5. Global Key Detection (Krumhansl-Schmuckler)
    global_chroma = np.mean(chroma_harm, axis=1) + 0.5 * np.mean(chroma_bass, axis=1)
    key_root, key_mode, key_label, prefer_flats = _detect_key(global_chroma)
    note_names = NOTE_NAMES_FLAT if prefer_flats else NOTE_NAMES_SHARP

    # 6. Build Beat-Synchronized Segmentation Grid
    frame_times = librosa.frames_to_time(np.arange(n_frames), sr=sr, hop_length=hop_length)
    seg_boundaries = [0.0]

    if len(beat_times) >= 4:
        valid_beats = [float(t) for t in beat_times if 0.15 < t < actual_duration - 0.15]
        # Subdivide slow beats (>0.82s) in half to catch fast passing chords like G - D/F# - Em
        avg_beat = float(np.median(np.diff(valid_beats))) if len(valid_beats) >= 2 else 0.5
        if avg_beat > 0.82:
            subdivided = []
            prev_t = 0.0
            for bt in valid_beats:
                mid = (prev_t + bt) * 0.5
                if mid - prev_t > 0.25:
                    subdivided.append(mid)
                subdivided.append(bt)
                prev_t = bt
            seg_boundaries.extend(subdivided)
        else:
            seg_boundaries.extend(valid_beats)
    else:
        # Fallback uniform ~0.5s grid
        t = 0.5
        while t < actual_duration - 0.2:
            seg_boundaries.append(t)
            t += 0.5

    seg_boundaries.append(actual_duration)
    # Deduplicate and enforce minimum segment spacing of 0.22s
    clean_bounds = [seg_boundaries[0]]
    for b in seg_boundaries[1:]:
        if b - clean_bounds[-1] >= 0.22:
            clean_bounds.append(b)
    if clean_bounds[-1] < actual_duration:
        clean_bounds[-1] = actual_duration

    n_segs = max(1, len(clean_bounds) - 1)

    # 7. Aggregate Harmonic & Bass Chroma per Beat Segment
    seg_harm = np.zeros((n_segs, 12), dtype=np.float32)
    seg_bass = np.zeros((n_segs, 12), dtype=np.float32)
    seg_rms = np.zeros(n_segs, dtype=np.float32)
    seg_bass_rms = np.zeros(n_segs, dtype=np.float32)

    for i in range(n_segs):
        t0, t1 = clean_bounds[i], clean_bounds[i + 1]
        f0 = int(np.searchsorted(frame_times, t0))
        f1 = int(np.searchsorted(frame_times, t1))
        if f1 <= f0:
            f1 = min(n_frames, f0 + 1)
        f0 = min(f0, n_frames - 1)
        f1 = min(f1, n_frames)

        h_vec = np.mean(chroma_harm[:, f0:f1], axis=1)
        b_vec = np.mean(chroma_bass[:, f0:f1], axis=1)
        seg_rms[i] = float(np.mean(rms_total[f0:f1]))
        seg_bass_rms[i] = float(np.mean(rms_bass[f0:f1]))

        h_norm = np.linalg.norm(h_vec)
        if h_norm > 1e-8:
            seg_harm[i] = h_vec / h_norm

        b_max = float(np.max(b_vec))
        if b_max > 1e-8:
            seg_bass[i] = b_vec / b_max

    # 8. Score all 109 Chord States per Segment + Viterbi HMM Smoothing
    templates, meta = _build_chord_templates()
    diatonic_bonus = _get_diatonic_bonus_vector(meta, key_root, key_mode)
    priors = np.array([m[3] for m in meta], dtype=np.float32)

    # Base cosine similarity: (n_segs, 109)
    scores = seg_harm @ templates.T

    # Add parsimony prior, diatonic key context, bass reinforcement, and missing-tone checks
    for s_idx, (root, suffix, intervals, _) in enumerate(meta):
        if root < 0:
            # No-Chord ("N") score
            continue
        scores[:, s_idx] += priors[s_idx] + diatonic_bonus[s_idx]

        # Bass note support: reward root in bass and 3rd/5th (for slash inversions like D/F#, G/B, C/E)
        bass_root = seg_bass[:, root]
        inv_support = np.zeros(n_segs, dtype=np.float32)
        for iv in intervals[1:]:
            inv_support = np.maximum(inv_support, seg_bass[:, (root + iv) % 12])
        scores[:, s_idx] += 0.12 * bass_root + 0.09 * inv_support

        # Penalize if a core triad tone (root, 3rd/sus, or 5th) is clearly missing in harmonic chroma
        core_energies = np.stack([seg_harm[:, (root + iv) % 12] for iv in intervals[:3]], axis=1)
        min_core = np.min(core_energies, axis=1)
        missing_core = min_core < 0.18
        scores[missing_core, s_idx] -= 0.22

        # For 4-note chords (7, maj7, m7): reward if the 7th is genuinely strong, penalize if weak
        if len(intervals) == 4:
            seventh_pc = (root + intervals[3]) % 12
            seventh_energy = seg_harm[:, seventh_pc]
            weak_7th = seventh_energy < 0.24
            strong_7th = (seventh_energy >= 0.28) & (~missing_core)
            scores[weak_7th, s_idx] -= 0.16
            scores[strong_7th, s_idx] += 0.055

        # For sus2 / sus4: penalize if a strong major or minor 3rd is present
        if suffix in ("sus2", "sus4"):
            third_energy = np.maximum(seg_harm[:, (root + 3) % 12], seg_harm[:, (root + 4) % 12])
            has_third = third_energy > 0.28
            scores[has_third, s_idx] -= 0.12

    # Score "N" state (index -1) high when segment is silent, low when active
    n_idx = len(meta) - 1
    is_silent = seg_rms < silence_thresh
    scores[:, n_idx] = np.where(is_silent, 1.5, -1.0)

    # Viterbi decoding for clean, musical chord changes
    state_path = _viterbi_decode(scores, stay_bonus=0.17)

    # 9. Build Chord Segments + Isolated Bass Slash-Chord Detection
    bass_rms_peak = float(np.percentile(seg_bass_rms, 95)) if len(seg_bass_rms) > 0 else 1.0
    bass_active_thresh = max(1e-4, bass_rms_peak * 0.15)

    raw_events = []
    for i, s_idx in enumerate(state_path):
        root_pc, suffix, intervals, _ = meta[s_idx]
        t0 = clean_bounds[i]
        t1 = clean_bounds[i + 1]

        if root_pc < 0:
            raw_events.append(
                {
                    "start": t0,
                    "end": t1,
                    "root_pc": -1,
                    "quality": "N",
                    "bass_pc": None,
                }
            )
            continue

        # Check isolated bass stem for Slash Chord (e.g., G/B, C/E, D/F#, Am/G)
        bass_pc = None
        if seg_bass_rms[i] >= bass_active_thresh:
            b_vec = seg_bass[i]
            top_bass = int(np.argmax(b_vec))
            # Check if top bass pitch is strongly dominant over the chord root
            if top_bass != root_pc and b_vec[top_bass] >= 0.85 and b_vec[root_pc] < 0.48:
                # Allow musically plausible slash basses: chord tones (3rd, 5th, 7th) or diatonic walk note
                rel_iv = (top_bass - root_pc) % 12
                if rel_iv in (2, 3, 4, 5, 7, 10, 11):
                    bass_pc = top_bass

        raw_events.append(
            {
                "start": t0,
                "end": t1,
                "root_pc": root_pc,
                "quality": suffix,
                "bass_pc": bass_pc,
            }
        )

    # 10. Merge adjacent identical chords
    merged = []
    for ev in raw_events:
        if (
            merged
            and merged[-1]["root_pc"] == ev["root_pc"]
            and merged[-1]["quality"] == ev["quality"]
            and merged[-1]["bass_pc"] == ev["bass_pc"]
        ):
            merged[-1]["end"] = ev["end"]
        else:
            merged.append(dict(ev))

    # Filter tiny isolated micro-glitches (< 0.30s) sandwiched between identical chords
    cleaned = []
    for idx, ev in enumerate(merged):
        dur = ev["end"] - ev["start"]
        if (
            dur < 0.30
            and len(cleaned) > 0
            and idx + 1 < len(merged)
            and cleaned[-1]["root_pc"] == merged[idx + 1]["root_pc"]
            and cleaned[-1]["quality"] == merged[idx + 1]["quality"]
        ):
            cleaned[-1]["end"] = ev["end"]
        else:
            if (
                cleaned
                and cleaned[-1]["root_pc"] == ev["root_pc"]
                and cleaned[-1]["quality"] == ev["quality"]
                and cleaned[-1]["bass_pc"] == ev["bass_pc"]
            ):
                cleaned[-1]["end"] = ev["end"]
            else:
                cleaned.append(ev)

    # Format final chord list
    chords_out = []
    for ev in cleaned:
        root_pc = ev["root_pc"]
        quality = ev["quality"]
        bass_pc = ev["bass_pc"]

        if root_pc < 0 or quality == "N":
            chords_out.append(
                {
                    "start": round(float(ev["start"]), 2),
                    "end": round(float(ev["end"]), 2),
                    "chord": "N",
                    "root": "N",
                    "quality": "N",
                    "bass": None,
                    "root_pc": -1,
                    "bass_pc": None,
                }
            )
        else:
            root_name = note_names[root_pc]
            bass_name = note_names[bass_pc] if bass_pc is not None else None
            chord_str = f"{root_name}{quality}" + (f"/{bass_name}" if bass_name else "")
            chords_out.append(
                {
                    "start": round(float(ev["start"]), 2),
                    "end": round(float(ev["end"]), 2),
                    "chord": chord_str,
                    "root": root_name,
                    "quality": quality,
                    "bass": bass_name,
                    "root_pc": int(root_pc),
                    "bass_pc": int(bass_pc) if bass_pc is not None else None,
                }
            )

    # Prepare clean beat timestamps list for the DAW beat-grid timeline
    if len(beat_times) >= 4:
        beats_out = [round(float(t), 3) for t in beat_times if 0.0 <= t <= actual_duration]
    else:
        beat_step = 60.0 / float(bpm_int)
        beats_out = []
        bt = 0.0
        while bt <= actual_duration:
            beats_out.append(round(bt, 3))
            bt += beat_step

    return {
        "bpm": bpm_int,
        "key": key_label,
        "key_root": int(key_root),
        "key_mode": key_mode,
        "prefer_flats": bool(prefer_flats),
        "beats": beats_out,
        "chords": chords_out,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Analyze chords from Demucs stems directory")
    parser.add_argument("--session-dir", type=str, required=True)
    args = parser.parse_args()

    stems = {}
    for name in ("vocals", "piano", "guitar", "bass", "drums", "other"):
        p = os.path.join(args.session_dir, f"{name}.wav")
        if os.path.exists(p):
            stems[name] = p

    res = analyze_chords_from_stems(stems)
    print(f"CHORD_RESULT:{json.dumps(res, ensure_ascii=False)}", flush=True)
