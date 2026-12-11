import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  AudioLines,
  UploadCloud,
  FileAudio,
  X,
  Sparkles,
  Zap,
  Play,
  Pause,
  Square,
  SkipBack,
  SkipForward,
  Repeat,
  Volume2,
  VolumeX,
  Download,
  FolderOpen,
  CheckCircle2,
  RefreshCw,
  Mic,
  Piano,
  Guitar,
  Drum,
  Disc3,
  Music,
  RotateCcw,
  Cpu,
  AlertCircle,
  SlidersHorizontal,
  Layers,
  Library,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { StemEngineStatus, StemModelMode, StemSeparationResult, StemTrackInfo } from '../../types';
import { ChordStudioPanel } from '../ChordStudioPanel';

interface StemMixerTabProps {
  outputDir: string;
  onStartSeparation: (filePath: string, model: StemModelMode) => void;
  activeResult: StemSeparationResult | null;
  onClearResult: () => void;
  onOpenLibrary: () => void;
  savedProjectsCount: number;
  isProcessing: boolean;
  currentProgress: number;
  currentMessage: string;
  errorMessage: string | null;
}

interface StemVisualConfig {
  icon: React.ComponentType<{ className?: string }>;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  barColor: string;
  barColorPlayed: string;
  sliderAccent: string;
  meterGradient: string;
}

const STEM_STYLES: Record<string, StemVisualConfig> = {
  vocals: {
    icon: Mic,
    accentBg: 'bg-rose-500/12 dark:bg-rose-500/20',
    accentText: 'text-rose-600 dark:text-rose-400',
    accentBorder: 'border-rose-500/25',
    barColor: 'rgba(244, 63, 94, 0.28)',
    barColorPlayed: '#f43f5e',
    sliderAccent: 'accent-rose-500',
    meterGradient: 'from-rose-400 to-rose-600',
  },
  instrumental: {
    icon: Music,
    accentBg: 'bg-teal-500/12 dark:bg-teal-500/20',
    accentText: 'text-teal-600 dark:text-teal-400',
    accentBorder: 'border-teal-500/25',
    barColor: 'rgba(20, 184, 166, 0.28)',
    barColorPlayed: '#14b8a6',
    sliderAccent: 'accent-teal-500',
    meterGradient: 'from-teal-400 to-teal-600',
  },
  piano: {
    icon: Piano,
    accentBg: 'bg-sky-500/12 dark:bg-sky-500/20',
    accentText: 'text-sky-600 dark:text-sky-400',
    accentBorder: 'border-sky-500/25',
    barColor: 'rgba(14, 165, 233, 0.28)',
    barColorPlayed: '#0ea5e9',
    sliderAccent: 'accent-sky-500',
    meterGradient: 'from-sky-400 to-sky-600',
  },
  guitar: {
    icon: Guitar,
    accentBg: 'bg-amber-500/12 dark:bg-amber-500/20',
    accentText: 'text-amber-600 dark:text-amber-400',
    accentBorder: 'border-amber-500/25',
    barColor: 'rgba(245, 158, 11, 0.28)',
    barColorPlayed: '#f59e0b',
    sliderAccent: 'accent-amber-500',
    meterGradient: 'from-amber-400 to-amber-600',
  },
  bass: {
    icon: Disc3,
    accentBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
    accentText: 'text-emerald-600 dark:text-emerald-400',
    accentBorder: 'border-emerald-500/25',
    barColor: 'rgba(16, 185, 129, 0.28)',
    barColorPlayed: '#10b981',
    sliderAccent: 'accent-emerald-500',
    meterGradient: 'from-emerald-400 to-emerald-600',
  },
  drums: {
    icon: Drum,
    accentBg: 'bg-violet-500/12 dark:bg-violet-500/20',
    accentText: 'text-violet-600 dark:text-violet-400',
    accentBorder: 'border-violet-500/25',
    barColor: 'rgba(139, 92, 246, 0.28)',
    barColorPlayed: '#8b5cf6',
    sliderAccent: 'accent-violet-500',
    meterGradient: 'from-violet-400 to-violet-600',
  },
  other: {
    icon: Music,
    accentBg: 'bg-indigo-500/12 dark:bg-indigo-500/20',
    accentText: 'text-indigo-600 dark:text-indigo-400',
    accentBorder: 'border-indigo-500/25',
    barColor: 'rgba(99, 102, 241, 0.28)',
    barColorPlayed: '#6366f1',
    sliderAccent: 'accent-indigo-500',
    meterGradient: 'from-indigo-400 to-indigo-600',
  },
};

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeEffectiveGain(
  stemId: string,
  volumes: Record<string, number>,
  muted: Record<string, boolean>,
  soloed: Record<string, boolean>
): number {
  const anySolo = Object.values(soloed).some(Boolean);
  if (anySolo) {
    if (!soloed[stemId] || muted[stemId]) return 0;
  } else {
    if (muted[stemId]) return 0;
  }
  return volumes[stemId] ?? 1.0;
}

export const StemMixerTab: React.FC<StemMixerTabProps> = ({
  outputDir,
  onStartSeparation,
  activeResult,
  onClearResult,
  onOpenLibrary,
  savedProjectsCount,
  isProcessing,
  currentProgress,
  currentMessage,
  errorMessage,
}) => {
  // Engine environment status (GPU/CPU)
  const [stemEngine, setStemEngine] = useState<StemEngineStatus | null>(null);

  // Step 1: Input selection
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [modelMode, setModelMode] = useState<StemModelMode>('htdemucs_6s');

  // Step 2: Multi-track mixer state
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false);
  const [audioLoadError, setAudioLoadError] = useState<string | null>(null);
  const [isAudioReady, setIsAudioReady] = useState<boolean>(false);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(false);
  const [masterVolume, setMasterVolume] = useState<number>(1.0);
  const [isMasterMuted, setIsMasterMuted] = useState<boolean>(false);

  // Per-stem mixer state
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [soloed, setSoloed] = useState<Record<string, boolean>>({});
  const [meters, setMeters] = useState<Record<string, number>>({});

  // Step 3: Export state
  const [exportFormat, setExportFormat] = useState<'mp3' | 'wav'>('mp3');
  const [exportBitrate, setExportBitrate] = useState<string>('320');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportSuccessPath, setExportSuccessPath] = useState<string | null>(null);
  const [exportSuccessMsg, setExportSuccessMsg] = useState<string>('');
  const [exportError, setExportError] = useState<string | null>(null);

  // Web Audio API refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const buffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const sourcesRef = useRef<Map<string, AudioBufferSourceNode>>(new Map());
  const gainNodesRef = useRef<Map<string, GainNode>>(new Map());
  const analyserNodesRef = useRef<Map<string, AnalyserNode>>(new Map());
  const analyserBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(256)));

  // Playback timing refs
  const isPlayingRef = useRef<boolean>(false);
  const isLoopingRef = useRef<boolean>(false);
  const durationRef = useRef<number>(0);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  // Latest mixer state refs for immediate access during playback start
  const volumesRef = useRef<Record<string, number>>({});
  const mutedRef = useRef<Record<string, boolean>>({});
  const soloedRef = useRef<Record<string, boolean>>({});
  const masterVolRef = useRef<number>(1.0);
  const masterMutedRef = useRef<boolean>(false);
  // Silent audio keeper so Windows Media Keys (keyboard/headset Play-Pause) bind via Media Session API
  const smtcAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    isLoopingRef.current = isLooping;
  }, [isLooping]);

  useEffect(() => {
    volumesRef.current = volumes;
    mutedRef.current = muted;
    soloedRef.current = soloed;
    masterVolRef.current = masterVolume;
    masterMutedRef.current = isMasterMuted;
  }, [volumes, muted, soloed, masterVolume, isMasterMuted]);

  // Check GPU / Python stem environment once on mount
  useEffect(() => {
    invoke<StemEngineStatus>('check_stem_engine')
      .then((res) => setStemEngine(res))
      .catch(() => {});
  }, []);

  // Stop all active AudioBufferSourceNodes
  const stopAllSources = useCallback(() => {
    sourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    });
    sourcesRef.current.clear();

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  // Ensure AudioContext and master bus exist
  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.08;

      masterGain.connect(limiter);
      limiter.connect(ctx.destination);

      audioCtxRef.current = ctx;
      masterGainRef.current = masterGain;
    }
    return audioCtxRef.current;
  }, []);

  // Apply current gain values smoothly to all active GainNodes
  const syncAllGains = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;

    if (masterGainRef.current) {
      const mGain = masterMutedRef.current ? 0 : masterVolRef.current;
      masterGainRef.current.gain.setTargetAtTime(mGain, now, 0.015);
    }

    gainNodesRef.current.forEach((gainNode, stemId) => {
      const eff = computeEffectiveGain(
        stemId,
        volumesRef.current,
        mutedRef.current,
        soloedRef.current
      );
      gainNode.gain.setTargetAtTime(eff, now, 0.015);
    });
  }, []);

  // Sync gains whenever mixer controls change
  useEffect(() => {
    syncAllGains();
  }, [volumes, muted, soloed, masterVolume, isMasterMuted, syncAllGains]);

  // Decode all separated stems whenever activeResult changes
  useEffect(() => {
    let cancelled = false;

    const loadStems = async () => {
      stopAllSources();
      isPlayingRef.current = false;
      setIsPlaying(false);
      setCurrentTime(0);
      currentTimeRef.current = 0;
      setExportSuccessPath(null);
      setExportError(null);
      setAudioLoadError(null);

      // Clear old buffers & per-stem nodes
      buffersRef.current.clear();
      gainNodesRef.current.forEach((n) => {
        try {
          n.disconnect();
        } catch {}
      });
      analyserNodesRef.current.forEach((n) => {
        try {
          n.disconnect();
        } catch {}
      });
      gainNodesRef.current.clear();
      analyserNodesRef.current.clear();

      if (!activeResult || !activeResult.stems.length) {
        setIsAudioReady(false);
        setDuration(0);
        durationRef.current = 0;
        return;
      }

      // Initialize per-stem mixer state cleanly
      const initVols: Record<string, number> = {};
      const initMuted: Record<string, boolean> = {};
      const initSoloed: Record<string, boolean> = {};
      const initMeters: Record<string, number> = {};
      activeResult.stems.forEach((s) => {
        initVols[s.id] = 1.0;
        initMuted[s.id] = false;
        initSoloed[s.id] = false;
        initMeters[s.id] = 0;
      });
      setVolumes(initVols);
      setMuted(initMuted);
      setSoloed(initSoloed);
      setMeters(initMeters);
      volumesRef.current = initVols;
      mutedRef.current = initMuted;
      soloedRef.current = initSoloed;

      setIsLoadingAudio(true);
      setIsAudioReady(false);

      try {
        const ctx = ensureAudioContext();
        const masterGain = masterGainRef.current!;

        let maxDur = activeResult.duration || 0;

        await Promise.all(
          activeResult.stems.map(async (stem) => {
            const raw = await invoke<ArrayBuffer | Uint8Array | number[]>('read_audio_binary', {
              path: stem.file_path,
            });
            if (cancelled) return;

            let arrayBuf: ArrayBuffer;
            if (raw instanceof ArrayBuffer) {
              arrayBuf = raw;
            } else if (raw instanceof Uint8Array) {
              arrayBuf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
            } else {
              arrayBuf = new Uint8Array(raw).buffer;
            }

            const decoded = await ctx.decodeAudioData(arrayBuf);
            if (cancelled) return;

            buffersRef.current.set(stem.id, decoded);
            if (decoded.duration > maxDur) {
              maxDur = decoded.duration;
            }

            // Create persistent GainNode + AnalyserNode per stem
            const gNode = ctx.createGain();
            gNode.gain.value = 1.0;

            const aNode = ctx.createAnalyser();
            aNode.fftSize = 256;
            aNode.smoothingTimeConstant = 0.72;

            gNode.connect(aNode);
            aNode.connect(masterGain);

            gainNodesRef.current.set(stem.id, gNode);
            analyserNodesRef.current.set(stem.id, aNode);
          })
        );

        if (!cancelled) {
          durationRef.current = maxDur;
          setDuration(maxDur);
          setIsAudioReady(true);
          setIsLoadingAudio(false);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to decode stem audio:', err);
          setAudioLoadError('Gagal memuat audio track ke mixer: ' + String(err));
          setIsLoadingAudio(false);
        }
      }
    };

    loadStems();

    return () => {
      cancelled = true;
      stopAllSources();
    };
  }, [activeResult, ensureAudioContext, stopAllSources]);

  // Cleanup AudioContext on full unmount
  useEffect(() => {
    return () => {
      stopAllSources();
      if (smtcAudioRef.current) {
        smtcAudioRef.current.pause();
        smtcAudioRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopAllSources]);

  // Keep silent <audio> synced with Web Audio playback so OS Media Keys (Play/Pause on keyboard & headset) work reliably
  useEffect(() => {
    if (!isAudioReady) return;
    if (!smtcAudioRef.current) {
      // Minimal valid 0.25s silent 8kHz mono PCM WAV data URL
      const silentWav =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      const el = new Audio(silentWav);
      el.loop = true;
      el.volume = 0.001;
      smtcAudioRef.current = el;
    }
    const el = smtcAudioRef.current;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    }
  }, [isPlaying, isAudioReady]);

  // Sample-accurate multi-track playback start
  const startPlaybackAt = useCallback(
    async (offsetSec: number) => {
      const ctx = ensureAudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      stopAllSources();

      const totalDur = durationRef.current;
      if (totalDur <= 0 || buffersRef.current.size === 0) return;

      const safeOffset = Math.max(0, Math.min(offsetSec, Math.max(0, totalDur - 0.02)));
      const scheduledStart = ctx.currentTime + 0.025; // 25ms lookahead for exact sample sync

      syncAllGains();

      buffersRef.current.forEach((buffer, stemId) => {
        const gainNode = gainNodesRef.current.get(stemId);
        if (!gainNode) return;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(gainNode);
        src.start(scheduledStart, safeOffset);
        sourcesRef.current.set(stemId, src);
      });

      playStartCtxTimeRef.current = scheduledStart;
      playStartOffsetRef.current = safeOffset;
      currentTimeRef.current = safeOffset;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setCurrentTime(safeOffset);

      // Animation frame loop for live playhead + per-track VU meters
      const tick = () => {
        if (!isPlayingRef.current || !audioCtxRef.current) return;

        const elapsed = Math.max(0, audioCtxRef.current.currentTime - playStartCtxTimeRef.current);
        const pos = playStartOffsetRef.current + elapsed;

        if (pos >= durationRef.current) {
          if (isLoopingRef.current) {
            startPlaybackAt(0);
            return;
          } else {
            stopAllSources();
            isPlayingRef.current = false;
            setIsPlaying(false);
            currentTimeRef.current = 0;
            setCurrentTime(0);
            const zeroMeters: Record<string, number> = {};
            analyserNodesRef.current.forEach((_, k) => {
              zeroMeters[k] = 0;
            });
            setMeters(zeroMeters);
            return;
          }
        }

        currentTimeRef.current = pos;
        setCurrentTime(pos);

        // Compute live RMS VU level for every stem
        const buf = analyserBufRef.current;
        const nextMeters: Record<string, number> = {};
        analyserNodesRef.current.forEach((analyser, stemId) => {
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            const norm = (buf[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          nextMeters[stemId] = Math.min(1, rms * 2.8);
        });
        setMeters(nextMeters);

        rafIdRef.current = requestAnimationFrame(tick);
      };

      rafIdRef.current = requestAnimationFrame(tick);
    },
    [ensureAudioContext, stopAllSources, syncAllGains]
  );

  const pausePlayback = useCallback(() => {
    if (!isPlayingRef.current) return;
    if (audioCtxRef.current) {
      const elapsed = Math.max(0, audioCtxRef.current.currentTime - playStartCtxTimeRef.current);
      const pos = Math.min(durationRef.current, playStartOffsetRef.current + elapsed);
      currentTimeRef.current = pos;
      setCurrentTime(pos);
    }
    stopAllSources();
    isPlayingRef.current = false;
    setIsPlaying(false);
    const zeroMeters: Record<string, number> = {};
    analyserNodesRef.current.forEach((_, k) => {
      zeroMeters[k] = 0;
    });
    setMeters(zeroMeters);
  }, [stopAllSources]);

  const stopPlayback = useCallback(() => {
    stopAllSources();
    isPlayingRef.current = false;
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    const zeroMeters: Record<string, number> = {};
    analyserNodesRef.current.forEach((_, k) => {
      zeroMeters[k] = 0;
    });
    setMeters(zeroMeters);
  }, [stopAllSources]);

  const togglePlayPause = useCallback(() => {
    if (!isAudioReady) return;
    if (isPlayingRef.current) {
      pausePlayback();
    } else {
      startPlaybackAt(currentTimeRef.current);
    }
  }, [isAudioReady, pausePlayback, startPlaybackAt]);

  const seekTo = useCallback(
    (targetSec: number) => {
      if (!isAudioReady) return;
      const clamped = Math.max(0, Math.min(durationRef.current, targetSec));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlayingRef.current) {
        startPlaybackAt(clamped);
      }
    },
    [isAudioReady, startPlaybackAt]
  );

  // Smooth DAW drag-scrubbing callbacks (pauses audio while dragging, resumes cleanly on release)
  const scrubWasPlayingRef = useRef<boolean>(false);

  const handleTimelineScrubStart = useCallback(() => {
    if (!isAudioReady) return;
    scrubWasPlayingRef.current = isPlayingRef.current;
    if (isPlayingRef.current) {
      pausePlayback();
    }
  }, [isAudioReady, pausePlayback]);

  const handleTimelineScrubMove = useCallback(
    (targetSec: number) => {
      if (!isAudioReady) return;
      const clamped = Math.max(0, Math.min(durationRef.current, targetSec));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
    },
    [isAudioReady]
  );

  const handleTimelineScrubEnd = useCallback(
    (targetSec: number) => {
      if (!isAudioReady) return;
      const clamped = Math.max(0, Math.min(durationRef.current, targetSec));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      if (scrubWasPlayingRef.current) {
        scrubWasPlayingRef.current = false;
        startPlaybackAt(clamped);
      }
    },
    [isAudioReady, startPlaybackAt]
  );

  // Global Keyboard Shortcuts: Space / K / MediaPlayPause (Play-Pause), ArrowLeft/Right (±5s), Home/0 (Start)
  useEffect(() => {
    if (!isAudioReady) return;
    const isTextInput = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
      if (el instanceof HTMLInputElement) {
        return !['range', 'button', 'checkbox', 'radio'].includes(el.type);
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextInput(e.target)) return;

      if ((e.code === 'Space' || e.key === 'MediaPlayPause' || (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey)) && !e.repeat) {
        e.preventDefault();
        // Blur focused button/range so Space never accidentally clicks Mute/Solo
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        togglePlayPause();
      } else if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Allow native range arrow adjustment only if a volume slider is actively focused;
        // otherwise always jump backward 5s (Shift = 10s)
        if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
          e.target.blur();
        }
        e.preventDefault();
        const step = e.shiftKey ? 10 : 5;
        seekTo(currentTimeRef.current - step);
      } else if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
          e.target.blur();
        }
        e.preventDefault();
        const step = e.shiftKey ? 10 : 5;
        seekTo(currentTimeRef.current + step);
      } else if ((e.key === 'Home' || (e.key === '0' && !e.ctrlKey && !e.metaKey && !e.altKey)) && !e.repeat) {
        e.preventDefault();
        seekTo(0);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isAudioReady, togglePlayPause, seekTo]);

  // Hardware Media Keys & OS Media Session API (Keyboard Play/Pause & Headset controls)
  useEffect(() => {
    if (!isAudioReady || !activeResult || !('mediaSession' in navigator)) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeResult.title,
        artist: 'MultiMedia Studio • Multi-Track Mixer',
      });

      navigator.mediaSession.setActionHandler('play', () => {
        if (!isPlayingRef.current) startPlaybackAt(currentTimeRef.current);
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (isPlayingRef.current) pausePlayback();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        stopPlayback();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        seekTo(currentTimeRef.current - (details.seekOffset || 5));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        seekTo(currentTimeRef.current + (details.seekOffset || 5));
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        seekTo(currentTimeRef.current - 5);
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        seekTo(currentTimeRef.current + 5);
      });
    } catch {
      // Ignore unsupported actions
    }

    return () => {
      try {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('stop', null);
        navigator.mediaSession.setActionHandler('seekbackward', null);
        navigator.mediaSession.setActionHandler('seekforward', null);
        navigator.mediaSession.setActionHandler('previoustrack', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
      } catch {}
    };
  }, [isAudioReady, activeResult, startPlaybackAt, pausePlayback, stopPlayback, seekTo]);

  // File selector
  const handleSelectAudioFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: 'Pilih File Audio (MP3 / WAV / FLAC / M4A)',
        filters: [
          {
            name: 'Audio & Video Files',
            extensions: ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac', 'wma', 'mp4', 'mkv', 'mov'],
          },
        ],
      });
      if (selected && typeof selected === 'string') {
        setSelectedFile(selected);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Mixer control helpers
  const toggleMute = (id: string) => {
    setMuted((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleSolo = (id: string) => {
    setSoloed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setStemVolume = (id: string, val: number) => {
    setVolumes((prev) => ({ ...prev, [id]: val }));
    // If user drags volume up on a muted track, unmute it automatically for natural UX
    if (val > 0 && muted[id]) {
      setMuted((prev) => ({ ...prev, [id]: false }));
    }
  };

  // Quick Mixer Presets
  const applyPreset = (preset: 'all' | 'karaoke' | 'acapella' | 'no-piano' | 'no-guitar') => {
    if (!activeResult) return;
    const nextVols: Record<string, number> = {};
    const nextMuted: Record<string, boolean> = {};
    const nextSoloed: Record<string, boolean> = {};

    activeResult.stems.forEach((s) => {
      nextVols[s.id] = 1.0;
      nextMuted[s.id] = false;
      nextSoloed[s.id] = false;
    });

    if (preset === 'karaoke') {
      nextMuted['vocals'] = true;
    } else if (preset === 'acapella') {
      nextSoloed['vocals'] = true;
    } else if (preset === 'no-piano') {
      nextMuted['piano'] = true;
    } else if (preset === 'no-guitar') {
      nextMuted['guitar'] = true;
    }

    setVolumes(nextVols);
    setMuted(nextMuted);
    setSoloed(nextSoloed);
  };

  // Export Custom Mix (Direct to outputDir or Save As dialog)
  const handleExportCustomMix = async (useSaveAsDialog: boolean) => {
    if (!activeResult) return;
    setExportError(null);
    setExportSuccessPath(null);

    const ext = exportFormat;
    const anySolo = Object.values(soloed).some(Boolean);
    const suffix =
      !anySolo && muted['vocals'] && activeResult.stems.filter((s) => !muted[s.id]).length === activeResult.stems.length - 1
        ? 'karaoke'
        : anySolo && soloed['vocals'] && Object.values(soloed).filter(Boolean).length === 1
        ? 'vokal'
        : 'custom_mix';
    const defaultName = `${activeResult.title}_${suffix}.${ext}`;

    let targetPath = '';
    if (useSaveAsDialog) {
      const picked = await save({
        defaultPath: defaultName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (!picked) return;
      targetPath = picked;
    } else {
      const baseDir = outputDir || 'C:\\Downloads\\MultiMedia';
      const sep = baseDir.endsWith('\\') || baseDir.endsWith('/') ? '' : '\\';
      targetPath = `${baseDir}${sep}${defaultName}`;
    }

    const mixInputs = activeResult.stems.map((s) => ({
      file_path: s.file_path,
      gain: computeEffectiveGain(s.id, volumes, muted, soloed),
    }));

    setIsExporting(true);
    try {
      const saved = await invoke<string>('export_stem_mix', {
        stems: mixInputs,
        masterVolume: isMasterMuted ? 0 : masterVolume,
        outputPath: targetPath,
        format: exportFormat,
        bitrate: exportBitrate,
      });
      setExportSuccessPath(saved);
      setExportSuccessMsg('Custom Mix berhasil diekspor sesuai pengaturan mixer!');
    } catch (err) {
      setExportError(String(err));
    } finally {
      setIsExporting(false);
    }
  };

  // Export Single Instrument Track
  const handleExportSingleStem = async (stem: StemTrackInfo) => {
    if (!activeResult) return;
    setExportError(null);
    setExportSuccessPath(null);

    const ext = exportFormat;
    const defaultName = `${activeResult.title}_${stem.id}.${ext}`;
    const picked = await save({
      defaultPath: defaultName,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!picked) return;

    setIsExporting(true);
    try {
      const saved = await invoke<string>('export_single_stem', {
        sourcePath: stem.file_path,
        outputPath: picked,
        format: exportFormat,
        bitrate: exportBitrate,
      });
      setExportSuccessPath(saved);
      setExportSuccessMsg(`Track ${stem.label} berhasil disimpan!`);
    } catch (err) {
      setExportError(String(err));
    } finally {
      setIsExporting(false);
    }
  };

  // Export All Separated Tracks into a dedicated subfolder
  const handleExportAllStems = async () => {
    if (!activeResult) return;
    setExportError(null);
    setExportSuccessPath(null);

    setIsExporting(true);
    try {
      const folderPath = await invoke<string>('export_all_stems', {
        stems: activeResult.stems.map((s) => ({
          id: s.id,
          label: s.label,
          file_path: s.file_path,
        })),
        outputDir: outputDir || 'C:\\Downloads\\MultiMedia',
        folderName: activeResult.title,
        format: exportFormat,
        bitrate: exportBitrate,
      });
      setExportSuccessPath(folderPath);
      setExportSuccessMsg(`Semua ${activeResult.stems.length} track instrumen berhasil disimpan terpisah!`);
    } catch (err) {
      setExportError(String(err));
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenFolder = async (path: string) => {
    try {
      await invoke('open_output_folder', { path });
    } catch (err) {
      console.error(err);
    }
  };

  const anySoloActive = Object.values(soloed).some(Boolean);
  const hasPiano = activeResult?.stems.some((s) => s.id === 'piano') ?? false;
  const hasGuitar = activeResult?.stems.some((s) => s.id === 'guitar') ?? false;
  const playheadPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fadeIn pb-12">
      {/* Header Banner */}
      <div className="bg-white/80 dark:bg-[#1E1E1E]/80 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] p-5 md:p-6 rounded-3xl shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-violet-500/10 dark:bg-violet-500/20 text-violet-500 border border-violet-500/20 flex items-center justify-center shrink-0">
              <AudioLines className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 text-xs font-semibold border border-violet-200/60 dark:border-violet-800/40">
                  <Sparkles className="w-3.5 h-3.5" /> AI Stem Separator & Mixer
                </span>
                {stemEngine?.gpu_available && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold border border-emerald-200/60 dark:border-emerald-800/40">
                    <Zap className="w-3 h-3 fill-emerald-500" /> GPU: {stemEngine.gpu_name || 'CUDA Aktif'}
                  </span>
                )}
              </div>
              <h1 className="text-xl md:text-2xl font-semibold text-slate-800 dark:text-slate-100 tracking-tight">
                Pemisah Instrumen & Multi-Track Mixer
              </h1>
              <p className="text-xs md:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                Pecah lagu MP3/WAV menjadi Vokal, Piano, Gitar, Bass, Drum & Other, deteksi Chord + Key + BPM otomatis, lalu atur mixer secara real-time.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onOpenLibrary}
              className="px-3.5 py-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 hover:bg-indigo-500/15 text-xs font-semibold text-indigo-600 dark:text-indigo-400 transition flex items-center gap-1.5 cursor-pointer"
            >
              <Library className="w-3.5 h-3.5" />
              <span>Koleksi Project</span>
              {savedProjectsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-md bg-indigo-500 text-white text-[10px] font-bold">
                  {savedProjectsCount}
                </span>
              )}
            </button>

            {activeResult && !isProcessing && (
              <button
                onClick={() => {
                  stopPlayback();
                  onClearResult();
                  setSelectedFile(null);
                }}
                className="px-3.5 py-2 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-xs font-medium text-slate-600 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Proses Lagu Baru
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Environment warning if missing packages */}
      {stemEngine && !stemEngine.ready && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-700 dark:text-amber-300 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Dependensi AI Pemisah Instrumen belum lengkap</p>
            <p className="mt-0.5 opacity-90">
              Paket yang belum ditemukan: <span className="font-mono font-bold">{stemEngine.missing_packages.join(', ')}</span>.
              Pastikan <code className="font-mono">torch</code>, <code className="font-mono">demucs</code>, dan <code className="font-mono">soundfile</code> sudah terpasang di Python.
            </p>
          </div>
        </div>
      )}

      {/* Error Alerts */}
      {(errorMessage || audioLoadError || exportError) && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage || audioLoadError || exportError}</span>
          </div>
          {(audioLoadError || exportError) && (
            <button
              onClick={() => {
                setAudioLoadError(null);
                setExportError(null);
              }}
              className="text-xs font-semibold hover:underline cursor-pointer shrink-0"
            >
              Tutup
            </button>
          )}
        </div>
      )}

      {/* Processing Progress Card */}
      {isProcessing && (
        <div className="bg-white/90 dark:bg-[#1E1E1E]/90 backdrop-blur-xl border border-violet-500/25 p-6 rounded-3xl shadow-sm space-y-4 animate-fadeIn">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
                <RefreshCw className="w-5 h-5 animate-spin" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  AI Sedang Memisahkan Instrumen Lagu...
                </h3>
                <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                  {currentMessage || 'Memproses audio dengan model Demucs AI...'}
                </p>
              </div>
            </div>
            <span className="text-lg font-mono font-bold text-violet-600 dark:text-violet-400">
              {currentProgress}%
            </span>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-neutral-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 transition-all duration-300"
              style={{ width: `${Math.max(4, currentProgress)}%` }}
            />
          </div>

          <p className="text-[11px] text-slate-400 dark:text-neutral-500">
            Catatan: Pada pemakaian pertama, model AI (~85 MB) akan diunduh otomatis sekali saja. Selanjutnya proses berjalan sepenuhnya offline.
          </p>
        </div>
      )}

      {/* STEP 1: Upload Audio & Choose Separation Mode */}
      {!activeResult && !isProcessing && (
        <div className="space-y-5 animate-fadeIn">
          {/* File Picker */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-violet-500 text-white text-[11px] font-bold flex items-center justify-center">
                  1
                </span>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-neutral-300">
                  Pilih File Audio / Lagu
                </h2>
              </div>
              {selectedFile && (
                <button
                  onClick={() => setSelectedFile(null)}
                  className="text-xs text-violet-500 hover:underline cursor-pointer"
                >
                  Ganti File Lain
                </button>
              )}
            </div>

            {!selectedFile ? (
              <div
                onClick={handleSelectAudioFile}
                className="border-2 border-dashed border-slate-300 dark:border-neutral-700 hover:border-violet-500 dark:hover:border-violet-400 bg-white/60 dark:bg-neutral-800/40 p-9 rounded-3xl text-center cursor-pointer transition space-y-2.5 group"
              >
                <div className="w-14 h-14 rounded-2xl bg-violet-50 dark:bg-violet-950/40 text-violet-500 group-hover:scale-110 transition mx-auto flex items-center justify-center">
                  <UploadCloud className="w-7 h-7" />
                </div>
                <p className="text-sm font-semibold text-slate-700 dark:text-neutral-200">
                  Klik untuk Memilih File Lagu atau Musik
                </p>
                <p className="text-xs text-slate-400 dark:text-neutral-500">
                  Mendukung format MP3, WAV, FLAC, M4A, OGG, AAC (atau video MP4 untuk ekstrak instrumen)
                </p>
              </div>
            ) : (
              <div className="bg-white/80 dark:bg-[#1E1E1E]/80 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] p-4 rounded-2xl flex items-center justify-between shadow-2xs">
                <div className="flex items-center gap-3 truncate mr-2">
                  <div className="w-12 h-12 rounded-xl bg-violet-50 dark:bg-violet-950/40 text-violet-500 flex items-center justify-center shrink-0">
                    <FileAudio className="w-6 h-6" />
                  </div>
                  <div className="truncate">
                    <span
                      className="text-xs font-semibold text-slate-800 dark:text-neutral-100 block truncate"
                      title={selectedFile}
                    >
                      {selectedFile.split('\\').pop() || selectedFile}
                    </span>
                    <span className="text-[11px] text-slate-400 block truncate font-mono">
                      {selectedFile}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedFile(null)}
                  className="text-slate-400 hover:text-rose-500 transition p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Mode Selection */}
          {selectedFile && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-violet-500 text-white text-[11px] font-bold flex items-center justify-center">
                  2
                </span>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-neutral-300">
                  Pilih Mode Pemisahan Instrumen
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div
                  onClick={() => setModelMode('htdemucs_6s')}
                  className={`p-4 rounded-2xl border cursor-pointer transition flex items-start gap-3 ${
                    modelMode === 'htdemucs_6s'
                      ? 'bg-violet-50/70 dark:bg-violet-950/40 border-violet-500 dark:border-violet-500 shadow-xs'
                      : 'bg-white/80 dark:bg-neutral-800/70 border-black/[0.06] dark:border-white/[0.08] hover:border-violet-300'
                  }`}
                >
                  <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                    <Layers className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        6 Instrumen Lengkap
                      </span>
                      <span className="text-[9px] bg-violet-500 text-white px-1.5 py-0.2 rounded-md font-semibold">
                        Ngulik Band
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Pecah <strong>Vokal, Piano, Gitar, Bass, Drum & Other</strong> + deteksi chord lengkap.
                    </p>
                  </div>
                </div>

                <div
                  onClick={() => setModelMode('htdemucs')}
                  className={`p-4 rounded-2xl border cursor-pointer transition flex items-start gap-3 ${
                    modelMode === 'htdemucs'
                      ? 'bg-sky-50/70 dark:bg-sky-950/40 border-sky-500 dark:border-sky-500 shadow-xs'
                      : 'bg-white/80 dark:bg-neutral-800/70 border-black/[0.06] dark:border-white/[0.08] hover:border-sky-300'
                  }`}
                >
                  <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Zap className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        4 Instrumen Band
                      </span>
                      <span className="text-[9px] bg-sky-500 text-white px-1.5 py-0.2 rounded-md font-semibold">
                        Cepat
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Pecah <strong>Vokal, Drum, Bass & Instrumen Lainnya</strong> dengan cepat dan rapi.
                    </p>
                  </div>
                </div>

                <div
                  onClick={() => setModelMode('htdemucs_2s')}
                  className={`p-4 rounded-2xl border cursor-pointer transition flex items-start gap-3 ${
                    modelMode === 'htdemucs_2s'
                      ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-500 dark:border-rose-500 shadow-xs'
                      : 'bg-white/80 dark:bg-neutral-800/70 border-black/[0.06] dark:border-white/[0.08] hover:border-rose-300'
                  }`}
                >
                  <div className="w-9 h-9 rounded-xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <Mic className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        Vokal & Musik (2 Track)
                      </span>
                      <span className="text-[9px] bg-rose-500 text-white px-1.5 py-0.2 rounded-md font-semibold">
                        Karaoke
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Hanya <strong>Vokal</strong> & <strong>Musik (Instrumental)</strong>. Ringan, hemat ruang, cocok buat karaoke pribadi + chord!
                    </p>
                  </div>
                </div>
              </div>

              {/* Execute Button */}
              <div className="bg-white/80 dark:bg-[#1E1E1E]/80 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] p-5 rounded-3xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
                <div className="space-y-0.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-neutral-200 block">
                    Siap memecah instrumen ke Multi-Track Mixer
                  </span>
                  <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5" />
                    {stemEngine?.gpu_available
                      ? `Menggunakan akselerasi GPU (${stemEngine.gpu_name}) — proses super cepat`
                      : 'Menggunakan CPU lokal — kecepatan menyesuaikan durasi lagu'}
                  </span>
                </div>

                <button
                  onClick={() => onStartSeparation(selectedFile, modelMode)}
                  disabled={isProcessing || (stemEngine !== null && !stemEngine.ready)}
                  className="px-7 py-2.5 bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs rounded-xl shadow-xs hover:shadow transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5 fill-white" />
                  <span>Mulai Pisahkan Instrumen (AI)</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: MULTI-TRACK MIXER & PLAYER STUDIO */}
      {activeResult && !isProcessing && (
        <div className="space-y-4 animate-fadeIn">
          {/* Song Title & Transport Bar */}
          <div className="bg-white/90 dark:bg-[#1E1E1E]/90 backdrop-blur-2xl border border-black/[0.06] dark:border-white/[0.08] p-4 md:p-5 rounded-3xl shadow-sm space-y-4">
            {/* Song info + Device badge */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm md:text-base font-bold text-slate-800 dark:text-slate-100 truncate">
                    {activeResult.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-neutral-400">
                    <span>{activeResult.stems.length} Track Instrumen</span>
                    <span>•</span>
                    <span>Durasi {formatTime(duration || activeResult.duration)}</span>
                    <span>•</span>
                    <span className="text-violet-600 dark:text-violet-400 font-medium">
                      {activeResult.device_used}
                    </span>
                    <span>•</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      Tersimpan di Koleksi
                    </span>
                  </div>
                </div>
              </div>

              {/* Quick Mix Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => applyPreset('all')}
                  className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-black/[0.04] dark:bg-white/[0.06] hover:bg-violet-500/15 hover:text-violet-600 dark:hover:text-violet-300 text-slate-600 dark:text-neutral-300 transition flex items-center gap-1 cursor-pointer"
                  title="Reset semua volume ke 100% dan aktifkan semua track"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Mix
                </button>
                <button
                  onClick={() => applyPreset('karaoke')}
                  className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 transition cursor-pointer"
                >
                  Karaoke (Tanpa Vokal)
                </button>
                <button
                  onClick={() => applyPreset('acapella')}
                  className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-pink-500/10 hover:bg-pink-500/20 text-pink-600 dark:text-pink-400 transition cursor-pointer"
                >
                  Vokal Saja
                </button>
                {hasPiano && (
                  <button
                    onClick={() => applyPreset('no-piano')}
                    className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 transition cursor-pointer"
                  >
                    Tanpa Piano
                  </button>
                )}
                {hasGuitar && (
                  <button
                    onClick={() => applyPreset('no-guitar')}
                    className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 transition cursor-pointer"
                  >
                    Tanpa Gitar
                  </button>
                )}
              </div>
            </div>

            {/* Master Transport Controls & Timeline */}
            <div className="flex flex-col md:flex-row items-center gap-4 pt-3 border-t border-black/[0.05] dark:border-white/[0.06]">
              {/* Play / Pause / Stop / Skip ±5s / Loop */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => seekTo(currentTime - 5)}
                  disabled={!isAudioReady}
                  title="Mundur 5 detik (Panah Kiri ←)"
                  className="px-2.5 py-2 rounded-xl text-slate-600 dark:text-neutral-300 bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] disabled:opacity-40 transition cursor-pointer flex items-center gap-1"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                  <span className="text-[11px] font-mono font-bold">-5s</span>
                </button>

                <button
                  onClick={togglePlayPause}
                  disabled={!isAudioReady}
                  title="Putar / Jeda (Spasi / Tombol Media)"
                  className="w-11 h-11 rounded-2xl bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white shadow-sm hover:shadow transition flex items-center justify-center cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 fill-white" />
                  ) : (
                    <Play className="w-5 h-5 fill-white ml-0.5" />
                  )}
                </button>

                <button
                  onClick={() => seekTo(currentTime + 5)}
                  disabled={!isAudioReady}
                  title="Maju 5 detik (Panah Kanan →)"
                  className="px-2.5 py-2 rounded-xl text-slate-600 dark:text-neutral-300 bg-black/[0.03] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] disabled:opacity-40 transition cursor-pointer flex items-center gap-1"
                >
                  <span className="text-[11px] font-mono font-bold">+5s</span>
                  <SkipForward className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={stopPlayback}
                  disabled={!isAudioReady}
                  title="Berhenti & Kembali ke Awal (Home / 0)"
                  className="p-2 rounded-xl text-slate-600 dark:text-neutral-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setIsLooping((l) => !l)}
                  disabled={!isAudioReady}
                  title="Ulangi Lagu (Loop)"
                  className={`p-2 rounded-xl transition cursor-pointer ${
                    isLooping
                      ? 'bg-violet-500/15 text-violet-600 dark:text-violet-400'
                      : 'text-slate-500 dark:text-neutral-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Repeat className="w-4 h-4" />
                </button>
              </div>

              {/* Master Seekbar */}
              <div className="flex-1 w-full flex items-center gap-3">
                <span className="text-xs font-mono font-semibold text-slate-700 dark:text-neutral-200 w-11 text-right shrink-0">
                  {formatTime(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.05}
                  value={currentTime}
                  disabled={!isAudioReady}
                  onChange={(e) => seekTo(parseFloat(e.target.value))}
                  className="flex-1 accent-violet-600 cursor-pointer h-1.5"
                />
                <span className="text-xs font-mono text-slate-400 dark:text-neutral-500 w-11 shrink-0">
                  {formatTime(duration)}
                </span>
              </div>

              {/* Master Volume */}
              <div className="flex items-center gap-2 bg-black/[0.03] dark:bg-white/[0.04] px-3 py-1.5 rounded-2xl border border-black/[0.05] dark:border-white/[0.06] shrink-0">
                <button
                  onClick={() => setIsMasterMuted((m) => !m)}
                  title={isMasterMuted ? 'Bunyikan Master' : 'Bisukan Master'}
                  className="text-slate-600 dark:text-neutral-300 hover:text-violet-500 transition cursor-pointer"
                >
                  {isMasterMuted || masterVolume === 0 ? (
                    <VolumeX className="w-4 h-4 text-rose-500" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-neutral-400">
                  Master
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={isMasterMuted ? 0 : masterVolume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setMasterVolume(v);
                    if (v > 0 && isMasterMuted) setIsMasterMuted(false);
                  }}
                  onDoubleClick={() => {
                    setMasterVolume(1.0);
                    setIsMasterMuted(false);
                  }}
                  title="Volume Master (Klik ganda untuk reset ke 100%)"
                  className="w-20 accent-violet-600 cursor-pointer"
                />
                <span className="text-[11px] font-mono font-bold text-slate-700 dark:text-neutral-200 w-9 text-right">
                  {Math.round((isMasterMuted ? 0 : masterVolume) * 100)}%
                </span>
              </div>
            </div>
          </div>

          {/* Loading audio buffers notice */}
          {isLoadingAudio && (
            <div className="p-6 rounded-3xl bg-white/80 dark:bg-[#1E1E1E]/80 border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center gap-3 text-xs text-slate-600 dark:text-neutral-300">
              <RefreshCw className="w-4 h-4 animate-spin text-violet-500" />
              <span>Memuat semua track instrumen ke mesin Multi-Track Player...</span>
            </div>
          )}

          {/* AI Chord, Key, BPM, Transpose/Capo & Piano/Guitar Diagram Panel */}
          {activeResult.chord_analysis && (
            <ChordStudioPanel
              songTitle={activeResult.title}
              analysis={activeResult.chord_analysis}
              duration={duration || activeResult.duration}
              currentTime={currentTime}
              isPlaying={isPlaying}
              onSeek={seekTo}
              onScrubStart={handleTimelineScrubStart}
              onScrubMove={handleTimelineScrubMove}
              onScrubEnd={handleTimelineScrubEnd}
            />
          )}

          {/* Multi-Track Mixer Channel Strips */}
          <div className="space-y-2.5">
            {activeResult.stems.map((stem) => {
              const style = STEM_STYLES[stem.id] || STEM_STYLES.other;
              const Icon = style.icon;
              const vol = volumes[stem.id] ?? 1.0;
              const isTrackMuted = !!muted[stem.id];
              const isTrackSoloed = !!soloed[stem.id];
              const effectiveGain = computeEffectiveGain(stem.id, volumes, muted, soloed);
              const isSilent = effectiveGain <= 0.001;
              const meterVal = meters[stem.id] ?? 0;

              return (
                <div
                  key={stem.id}
                  className={`bg-white/85 dark:bg-[#1E1E1E]/85 backdrop-blur-xl border rounded-2xl p-3.5 transition-all ${
                    isTrackSoloed
                      ? 'border-amber-400/70 dark:border-amber-500/60 ring-1 ring-amber-400/30 shadow-xs'
                      : isSilent
                      ? 'border-black/[0.05] dark:border-white/[0.05] opacity-65'
                      : 'border-black/[0.06] dark:border-white/[0.08] shadow-2xs'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center gap-3.5">
                    {/* Left Control Cluster: Icon, Name, Mute/Solo, Volume */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 lg:w-[370px] shrink-0">
                      {/* Instrument Badge */}
                      <div className="flex items-center gap-2.5 w-36 shrink-0">
                        <div
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${style.accentBg} ${style.accentText} ${style.accentBorder}`}
                        >
                          <Icon className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block truncate">
                            {stem.label}
                          </span>
                          <span className="text-[10px] text-slate-400 dark:text-neutral-500 block">
                            {isTrackSoloed
                              ? 'Solo Aktif'
                              : isTrackMuted
                              ? 'Dimatikan (Mute)'
                              : anySoloActive
                              ? 'Senyap (Track lain Solo)'
                              : 'Aktif'}
                          </span>
                        </div>
                      </div>

                      {/* Mute & Solo Buttons */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => toggleMute(stem.id)}
                          title={`Mute ${stem.label}`}
                          className={`w-8 h-8 rounded-xl text-xs font-extrabold border transition cursor-pointer flex items-center justify-center ${
                            isTrackMuted
                              ? 'bg-rose-500 text-white border-rose-500 shadow-xs'
                              : 'bg-black/[0.03] dark:bg-white/[0.05] border-black/[0.08] dark:border-white/[0.1] text-slate-600 dark:text-neutral-300 hover:border-rose-400 hover:text-rose-500'
                          }`}
                        >
                          M
                        </button>
                        <button
                          onClick={() => toggleSolo(stem.id)}
                          title={`Solo ${stem.label}`}
                          className={`w-8 h-8 rounded-xl text-xs font-extrabold border transition cursor-pointer flex items-center justify-center ${
                            isTrackSoloed
                              ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                              : 'bg-black/[0.03] dark:bg-white/[0.05] border-black/[0.08] dark:border-white/[0.1] text-slate-600 dark:text-neutral-300 hover:border-amber-400 hover:text-amber-500'
                          }`}
                        >
                          S
                        </button>
                      </div>

                      {/* Volume Slider */}
                      <div className="flex items-center gap-2 flex-1 min-w-[130px]">
                        <input
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.01}
                          value={vol}
                          onChange={(e) => setStemVolume(stem.id, parseFloat(e.target.value))}
                          onDoubleClick={() => setStemVolume(stem.id, 1.0)}
                          title={`Volume ${stem.label} (Klik ganda untuk reset 100%)`}
                          className={`w-full cursor-pointer ${style.sliderAccent}`}
                        />
                        <span className="text-[11px] font-mono font-bold text-slate-600 dark:text-neutral-300 w-9 text-right shrink-0">
                          {Math.round(vol * 100)}%
                        </span>
                      </div>
                    </div>

                    {/* Center: Interactive Per-Track Waveform Timeline */}
                    <div
                      onClick={(e) => {
                        if (!isAudioReady || duration <= 0) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        seekTo(ratio * duration);
                      }}
                      title="Klik di mana saja pada waveform untuk melompat ke posisi lagu"
                      className="relative flex-1 h-12 rounded-xl bg-slate-100/80 dark:bg-[#141416] border border-black/[0.05] dark:border-white/[0.06] px-2 flex items-center gap-[1.5px] overflow-hidden cursor-pointer select-none"
                    >
                      {(stem.peaks && stem.peaks.length > 0 ? stem.peaks : Array(120).fill(0.15)).map(
                        (peak, idx, arr) => {
                          const barPct = (idx / arr.length) * 100;
                          const isPlayed = barPct <= playheadPercent;
                          const heightPct = Math.max(8, Math.min(92, peak * 100));
                          return (
                            <div
                              key={idx}
                              className="flex-1 rounded-full transition-colors duration-75"
                              style={{
                                height: `${heightPct}%`,
                                backgroundColor: isSilent
                                  ? 'rgba(148, 163, 184, 0.28)'
                                  : isPlayed
                                  ? style.barColorPlayed
                                  : style.barColor,
                              }}
                            />
                          );
                        }
                      )}

                      {/* Live Playhead Line */}
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-slate-900 dark:bg-white shadow-sm"
                        style={{ left: `${playheadPercent}%` }}
                      />
                    </div>

                    {/* Right: Live VU Meter & Single-Stem Download */}
                    <div className="flex items-center gap-2.5 shrink-0 justify-end">
                      {/* Vertical Live VU Level Meter */}
                      <div
                        className="w-2.5 h-10 rounded-full bg-slate-200 dark:bg-neutral-800 overflow-hidden flex flex-col justify-end p-[1px]"
                        title="Level Audio Real-Time"
                      >
                        <div
                          className={`w-full rounded-full bg-gradient-to-t ${style.meterGradient} transition-all duration-75`}
                          style={{ height: `${Math.round(meterVal * 100)}%` }}
                        />
                      </div>

                      <button
                        onClick={() => handleExportSingleStem(stem)}
                        disabled={isExporting}
                        title={`Simpan hanya track ${stem.label}`}
                        className="p-2 rounded-xl border border-black/[0.07] dark:border-white/[0.1] text-slate-500 dark:text-neutral-400 hover:text-violet-600 dark:hover:text-violet-400 hover:border-violet-400/50 hover:bg-violet-500/5 transition cursor-pointer disabled:opacity-40"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* STEP 3: Export / Save Studio Bar */}
          <div className="bg-white/90 dark:bg-[#1E1E1E]/90 backdrop-blur-2xl border border-black/[0.06] dark:border-white/[0.08] p-5 rounded-3xl shadow-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              {/* Format selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-700 dark:text-neutral-200 block">
                  Simpan Hasil Mixer atau Semua Instrumen
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.04] dark:border-white/[0.06]">
                    <button
                      onClick={() => setExportFormat('mp3')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        exportFormat === 'mp3'
                          ? 'bg-violet-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-neutral-300'
                      }`}
                    >
                      MP3
                    </button>
                    <button
                      onClick={() => setExportFormat('wav')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        exportFormat === 'wav'
                          ? 'bg-violet-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-neutral-300'
                      }`}
                    >
                      WAV (Lossless)
                    </button>
                  </div>

                  {exportFormat === 'mp3' && (
                    <select
                      value={exportBitrate}
                      onChange={(e) => setExportBitrate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-neutral-800 border border-black/[0.08] dark:border-white/[0.1] text-slate-700 dark:text-neutral-200 cursor-pointer"
                    >
                      <option value="320">320 kbps (Studio)</option>
                      <option value="256">256 kbps (Tinggi)</option>
                      <option value="192">192 kbps (Standar)</option>
                    </select>
                  )}

                  <span className="text-[11px] text-slate-400">
                    Folder:{' '}
                    <span className="font-mono text-slate-600 dark:text-neutral-300">
                      {outputDir || 'C:\\Downloads\\MultiMedia'}
                    </span>
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  onClick={handleExportAllStems}
                  disabled={isExporting}
                  className="px-4 py-2.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-neutral-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-50"
                >
                  Simpan Semua Track ({activeResult.stems.length})
                </button>

                <button
                  onClick={() => handleExportCustomMix(true)}
                  disabled={isExporting}
                  className="px-4 py-2.5 rounded-xl border border-violet-500/30 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-500/10 transition cursor-pointer disabled:opacity-50"
                >
                  Simpan Mix Sebagai...
                </button>

                <button
                  onClick={() => handleExportCustomMix(false)}
                  disabled={isExporting}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm hover:shadow transition flex items-center gap-2 cursor-pointer"
                >
                  {isExporting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Mengekspor...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>Simpan Custom Mix</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Export Success Confirmation */}
            {exportSuccessPath && (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 block">
                      {exportSuccessMsg}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 block truncate max-w-xl">
                      {exportSuccessPath}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => handleOpenFolder(exportSuccessPath)}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-xl transition flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Buka di Folder</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default StemMixerTab;
