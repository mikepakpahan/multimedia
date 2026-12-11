import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Music,
  Piano,
  Guitar,
  Download,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Gauge,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  FolderOpen,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { ChordAnalysis, ChordSegment } from '../types';

interface ChordStudioPanelProps {
  songTitle: string;
  analysis: ChordAnalysis;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  onSeek: (timeSec: number) => void;
  onScrubStart?: () => void;
  onScrubMove?: (timeSec: number) => void;
  onScrubEnd?: (timeSec: number) => void;
}

const NOTES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const QUALITY_INTERVALS: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
};

function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

function pcToName(pc: number, useFlats: boolean): string {
  const arr = useFlats ? NOTES_FLAT : NOTES_SHARP;
  return arr[mod12(pc)];
}

function formatChordLabel(
  seg: ChordSegment | null,
  semitoneShift: number,
  useFlats: boolean
): { full: string; rootPc: number; quality: string; bassPc: number | null; rootName: string; bassName: string | null } {
  if (!seg || seg.root_pc < 0 || seg.quality === 'N') {
    return { full: '—', rootPc: -1, quality: 'N', bassPc: null, rootName: '—', bassName: null };
  }
  const rPc = mod12(seg.root_pc + semitoneShift);
  const bPc = seg.bass_pc !== null && seg.bass_pc !== undefined ? mod12(seg.bass_pc + semitoneShift) : null;
  const rName = pcToName(rPc, useFlats);
  const bName = bPc !== null && bPc !== rPc ? pcToName(bPc, useFlats) : null;
  const full = `${rName}${seg.quality}${bName ? `/${bName}` : ''}`;
  return { full, rootPc: rPc, quality: seg.quality, bassPc: bName ? bPc : null, rootName: rName, bassName: bName };
}

function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

// ============================================================================
// Guitar Voicing Library (Open Shapes + Accurate E-Shape / A-Shape Barre Fallbacks)
// frets: 6 elements [E2, A2, D3, G3, B3, E4], -1 = muted (X), 0 = open (O)
// ============================================================================
interface GuitarVoicing {
  frets: [number, number, number, number, number, number];
  barre?: number; // fret number of barre if applicable
}

const OPEN_GUITAR_SHAPES: Record<string, GuitarVoicing> = {
  // C
  '0:': { frets: [-1, 3, 2, 0, 1, 0] },
  '0:7': { frets: [-1, 3, 2, 3, 1, 0] },
  '0:maj7': { frets: [-1, 3, 2, 0, 0, 0] },
  '0:sus2': { frets: [-1, 3, 0, 0, 1, 3] },
  '0:sus4': { frets: [-1, 3, 3, 0, 1, 1] },
  // D
  '2:': { frets: [-1, -1, 0, 2, 3, 2] },
  '2:m': { frets: [-1, -1, 0, 2, 3, 1] },
  '2:7': { frets: [-1, -1, 0, 2, 1, 2] },
  '2:maj7': { frets: [-1, -1, 0, 2, 2, 2] },
  '2:m7': { frets: [-1, -1, 0, 2, 1, 1] },
  '2:sus4': { frets: [-1, -1, 0, 2, 3, 3] },
  '2:sus2': { frets: [-1, -1, 0, 2, 3, 0] },
  // E
  '4:': { frets: [0, 2, 2, 1, 0, 0] },
  '4:m': { frets: [0, 2, 2, 0, 0, 0] },
  '4:7': { frets: [0, 2, 0, 1, 0, 0] },
  '4:maj7': { frets: [0, 2, 1, 1, 0, 0] },
  '4:m7': { frets: [0, 2, 0, 0, 0, 0] },
  '4:sus4': { frets: [0, 2, 2, 2, 0, 0] },
  // F
  '5:': { frets: [1, 3, 3, 2, 1, 1], barre: 1 },
  '5:maj7': { frets: [-1, -1, 3, 2, 1, 0] },
  // G
  '7:': { frets: [3, 2, 0, 0, 0, 3] },
  '7:7': { frets: [3, 2, 0, 0, 0, 1] },
  '7:maj7': { frets: [3, 2, 0, 0, 0, 2] },
  '7:sus4': { frets: [3, 3, 0, 0, 1, 3] },
  // A
  '9:': { frets: [-1, 0, 2, 2, 2, 0] },
  '9:m': { frets: [-1, 0, 2, 2, 1, 0] },
  '9:7': { frets: [-1, 0, 2, 0, 2, 0] },
  '9:maj7': { frets: [-1, 0, 2, 1, 2, 0] },
  '9:m7': { frets: [-1, 0, 2, 0, 1, 0] },
  '9:sus4': { frets: [-1, 0, 2, 2, 3, 0] },
  '9:sus2': { frets: [-1, 0, 2, 2, 0, 0] },
  // B
  '11:7': { frets: [-1, 2, 1, 2, 0, 2] },
};

// Movable E-shape (root on 6th string, E=4) and A-shape (root on 5th string, A=9) offsets
const E_SHAPE_OFFSETS: Record<string, [number, number, number, number, number, number]> = {
  '': [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  maj7: [0, -1, 1, 1, 0, -1],
  m7: [0, 2, 0, 0, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
  sus2: [0, 2, 4, 4, 0, 0],
  dim: [0, 1, 2, 0, -1, -1],
  aug: [0, 3, 2, 1, 1, -1],
};

const A_SHAPE_OFFSETS: Record<string, [number, number, number, number, number, number]> = {
  '': [-1, 0, 2, 2, 2, 0],
  m: [-1, 0, 2, 2, 1, 0],
  '7': [-1, 0, 2, 0, 2, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  dim: [-1, 0, 1, 2, 1, -1],
  aug: [-1, 0, 3, 2, 2, 1],
};

function getGuitarVoicing(rootPc: number, quality: string): GuitarVoicing | null {
  if (rootPc < 0 || quality === 'N') return null;
  const openKey = `${mod12(rootPc)}:${quality}`;
  if (OPEN_GUITAR_SHAPES[openKey]) {
    return OPEN_GUITAR_SHAPES[openKey];
  }

  // Pick whichever barre position (E-shape vs A-shape) sits lower on the fretboard
  const eFret = mod12(rootPc - 4); // E is pc 4
  const aFret = mod12(rootPc - 9); // A is pc 9

  const useAShape = aFret > 0 && (eFret === 0 || aFret <= eFret) && aFret <= 7;
  const baseFret = useAShape ? aFret : eFret === 0 ? 12 : eFret;
  const template = (useAShape ? A_SHAPE_OFFSETS[quality] : E_SHAPE_OFFSETS[quality]) || E_SHAPE_OFFSETS[''];

  const frets = template.map((off) => (off < 0 ? -1 : off + baseFret)) as [
    number,
    number,
    number,
    number,
    number,
    number
  ];
  return { frets, barre: baseFret > 0 ? baseFret : undefined };
}

// ============================================================================
// Interactive 2-Octave Piano Chord Diagram (SVG)
// ============================================================================
const PianoChordDiagram: React.FC<{
  rootPc: number;
  quality: string;
  bassPc: number | null;
  useFlats: boolean;
}> = ({ rootPc, quality, bassPc, useFlats }) => {
  const intervals = QUALITY_INTERVALS[quality] || [];
  const chordNotes = useMemo(() => {
    if (rootPc < 0) return new Set<number>();
    // Place chord triad/7th in upper octave (12..23) or starting from rootPc
    const set = new Set<number>();
    const startBase = bassPc !== null && bassPc !== rootPc ? 12 + rootPc : rootPc;
    intervals.forEach((iv) => {
      const note = startBase + iv;
      if (note < 24) set.add(note);
      else set.add(note - 12);
    });
    return set;
  }, [rootPc, quality, bassPc, intervals]);

  const bassKey = bassPc !== null && bassPc !== rootPc ? bassPc : null;
  const rootKey = rootPc >= 0 ? (bassKey !== null ? 12 + rootPc : rootPc) : -1;

  // 2 octaves = 14 white keys (C..B, C..B)
  const whitePcs = [0, 2, 4, 5, 7, 9, 11];
  const blackKeysDef = [
    { pc: 1, xIdx: 0.65 },
    { pc: 3, xIdx: 1.65 },
    { pc: 6, xIdx: 3.65 },
    { pc: 8, xIdx: 4.65 },
    { pc: 10, xIdx: 5.65 },
  ];

  const keyW = 20;
  const keyH = 74;
  const blackW = 13;
  const blackH = 46;
  const totalW = 14 * keyW;

  const noteLabels =
    rootPc >= 0
      ? intervals.map((iv) => pcToName(rootPc + iv, useFlats)).join(' • ')
      : 'Tidak ada chord';

  return (
    <div className="flex flex-col items-center gap-1.5">
      <svg
        viewBox={`0 0 ${totalW} ${keyH}`}
        className="w-full max-w-[280px] h-[74px] rounded-lg overflow-hidden border border-black/15 dark:border-white/15 bg-white shadow-2xs"
      >
        {/* White Keys (2 octaves) */}
        {[0, 1].map((oct) =>
          whitePcs.map((pc, i) => {
            const absNote = oct * 12 + pc;
            const x = (oct * 7 + i) * keyW;
            const isBass = bassKey === absNote;
            const isRoot = rootKey === absNote;
            const isChord = chordNotes.has(absNote);
            let fill = '#ffffff';
            if (isBass) fill = '#10b981';
            else if (isRoot) fill = '#f43f5e';
            else if (isChord) fill = '#8b5cf6';

            return (
              <g key={`w-${absNote}`}>
                <rect
                  x={x}
                  y={0}
                  width={keyW}
                  height={keyH}
                  fill={fill}
                  stroke="#cbd5e1"
                  strokeWidth={1}
                />
                {(isBass || isRoot || isChord) && (
                  <text
                    x={x + keyW / 2}
                    y={keyH - 7}
                    textAnchor="middle"
                    fontSize={8}
                    fontWeight={700}
                    fill="#ffffff"
                  >
                    {pcToName(pc, useFlats)}
                  </text>
                )}
              </g>
            );
          })
        )}

        {/* Black Keys (2 octaves) */}
        {[0, 1].map((oct) =>
          blackKeysDef.map(({ pc, xIdx }) => {
            const absNote = oct * 12 + pc;
            const x = (oct * 7 + xIdx) * keyW;
            const isBass = bassKey === absNote;
            const isRoot = rootKey === absNote;
            const isChord = chordNotes.has(absNote);
            let fill = '#1e293b';
            if (isBass) fill = '#059669';
            else if (isRoot) fill = '#e11d48';
            else if (isChord) fill = '#7c3aed';

            return (
              <rect
                key={`b-${absNote}`}
                x={x}
                y={0}
                width={blackW}
                height={blackH}
                rx={2}
                fill={fill}
                stroke="#0f172a"
                strokeWidth={0.8}
              />
            );
          })
        )}
      </svg>
      <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 dark:text-neutral-400">
        {bassKey !== null && (
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold">
            Bass: {pcToName(bassKey, useFlats)}
          </span>
        )}
        <span>{noteLabels}</span>
      </div>
    </div>
  );
};

// ============================================================================
// Interactive Guitar Fretboard Chord Diagram (SVG)
// ============================================================================
const GuitarChordDiagram: React.FC<{
  rootPc: number;
  quality: string;
}> = ({ rootPc, quality }) => {
  const voicing = useMemo(() => getGuitarVoicing(rootPc, quality), [rootPc, quality]);

  if (!voicing) {
    return (
      <div className="h-[88px] flex items-center justify-center text-[11px] text-slate-400">
        —
      </div>
    );
  }

  const playedFrets = voicing.frets.filter((f) => f > 0);
  const minFret = playedFrets.length > 0 ? Math.min(...playedFrets) : 1;
  const maxFret = playedFrets.length > 0 ? Math.max(...playedFrets) : 4;
  const startFret = maxFret <= 4 ? 1 : minFret;

  const padLeft = 22;
  const padTop = 16;
  const strGap = 15;
  const fretGap = 14;
  const numFrets = 4;
  const width = padLeft + 5 * strGap + 12;
  const height = padTop + numFrets * fretGap + 12;

  return (
    <div className="flex flex-col items-center">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-[116px] h-[88px]">
        {/* Top nut or fret indicator */}
        {startFret === 1 ? (
          <line
            x1={padLeft}
            y1={padTop}
            x2={padLeft + 5 * strGap}
            y2={padTop}
            stroke="currentColor"
            strokeWidth={3}
            className="text-slate-700 dark:text-slate-200"
          />
        ) : (
          <text
            x={padLeft - 5}
            y={padTop + fretGap * 0.72}
            textAnchor="end"
            fontSize={9}
            fontWeight={700}
            className="fill-amber-600 dark:fill-amber-400"
          >
            {startFret}fr
          </text>
        )}

        {/* Horizontal fret wires */}
        {Array.from({ length: numFrets + 1 }).map((_, fIdx) => (
          <line
            key={`f-${fIdx}`}
            x1={padLeft}
            y1={padTop + fIdx * fretGap}
            x2={padLeft + 5 * strGap}
            y2={padTop + fIdx * fretGap}
            stroke="currentColor"
            strokeWidth={1}
            className="text-slate-300 dark:text-neutral-600"
          />
        ))}

        {/* Vertical strings (6 strings: E A D G B e) */}
        {Array.from({ length: 6 }).map((_, sIdx) => (
          <line
            key={`s-${sIdx}`}
            x1={padLeft + sIdx * strGap}
            y1={padTop}
            x2={padLeft + sIdx * strGap}
            y2={padTop + numFrets * fretGap}
            stroke="currentColor"
            strokeWidth={1 + (5 - sIdx) * 0.14}
            className="text-slate-400 dark:text-neutral-500"
          />
        ))}

        {/* Barre indicator */}
        {voicing.barre && voicing.barre >= startFret && voicing.barre < startFret + numFrets && (() => {
          const barreStrings = voicing.frets
            .map((f, idx) => (f === voicing.barre ? idx : -1))
            .filter((idx) => idx >= 0);
          if (barreStrings.length >= 2) {
            const firstS = barreStrings[0];
            const lastS = barreStrings[barreStrings.length - 1];
            const y = padTop + (voicing.barre - startFret + 0.5) * fretGap;
            return (
              <rect
                x={padLeft + firstS * strGap - 4.5}
                y={y - 4.5}
                width={(lastS - firstS) * strGap + 9}
                height={9}
                rx={4.5}
                className="fill-amber-500/85"
              />
            );
          }
          return null;
        })()}

        {/* Open (O), Muted (X), and Finger Dots */}
        {voicing.frets.map((fret, sIdx) => {
          const x = padLeft + sIdx * strGap;
          if (fret < 0) {
            return (
              <text
                key={`m-${sIdx}`}
                x={x}
                y={padTop - 4}
                textAnchor="middle"
                fontSize={9}
                fontWeight={700}
                className="fill-slate-400 dark:fill-neutral-500"
              >
                ×
              </text>
            );
          }
          if (fret === 0) {
            return (
              <circle
                key={`o-${sIdx}`}
                cx={x}
                cy={padTop - 7}
                r={3}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.3}
                className="text-emerald-500"
              />
            );
          }
          const relFret = fret - startFret;
          if (relFret < 0 || relFret >= numFrets) return null;
          const y = padTop + (relFret + 0.5) * fretGap;
          return (
            <circle
              key={`d-${sIdx}`}
              cx={x}
              cy={y}
              r={4.5}
              className="fill-amber-500 dark:fill-amber-400"
            />
          );
        })}
      </svg>
    </div>
  );
};

// ============================================================================
// Main Chord Studio Panel
// ============================================================================
export const ChordStudioPanel: React.FC<ChordStudioPanelProps> = ({
  songTitle,
  analysis,
  duration,
  currentTime,
  isPlaying,
  onSeek,
  onScrubStart,
  onScrubMove,
  onScrubEnd,
}) => {
  const [transpose, setTranspose] = useState<number>(0);
  const [capo, setCapo] = useState<number>(0);
  const [useFlats, setUseFlats] = useState<boolean>(analysis.prefer_flats);
  const [diagramMode, setDiagramMode] = useState<'both' | 'piano' | 'guitar' | 'none'>('both');
  const [savedChordPath, setSavedChordPath] = useState<string | null>(null);
  const [pxPerSec, setPxPerSec] = useState<number>(115); // DAW Timeline zoom (px/second)
  const [viewportWidth, setViewportWidth] = useState<number>(760);
  const [isDraggingTimeline, setIsDraggingTimeline] = useState<boolean>(false);

  const dawViewportRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startTime: number;
    hasDragged: boolean;
    lastTargetTime: number;
  }>({
    active: false,
    startX: 0,
    startTime: 0,
    hasDragged: false,
    lastTargetTime: 0,
  });

  // Measure DAW viewport width responsively & support Shift+Wheel / Horizontal Wheel scrubbing
  useEffect(() => {
    const el = dawViewportRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset notation preference when a new song is analyzed
  useEffect(() => {
    setUseFlats(analysis.prefer_flats);
    setTranspose(0);
    setCapo(0);
    setSavedChordPath(null);
  }, [analysis]);

  // Effective chord display shift: Transpose shifts key up/down, Capo shifts played chord shapes down by capo frets
  const effectiveShift = transpose - capo;

  // Total timeline duration
  const totalDuration = useMemo(() => {
    const lastEnd = analysis.chords.length > 0 ? analysis.chords[analysis.chords.length - 1].end : 0;
    return Math.max(duration || 0, lastEnd, 1);
  }, [duration, analysis.chords]);

  // Build clean beat grid (uses AI-detected beats if available, or BPM fallback for older saved projects)
  const beatGrid = useMemo(() => {
    const bpm = analysis.bpm > 30 ? analysis.bpm : 120;
    const step = 60 / bpm;

    if (analysis.beats && analysis.beats.length >= 4) {
      const list = [...analysis.beats];
      // Extrapolate backward to 0 if first beat > step
      let first = list[0];
      while (first - step > 0.05) {
        first -= step;
        list.unshift(Math.round(first * 1000) / 1000);
      }
      // Extrapolate forward to totalDuration if needed
      let last = list[list.length - 1];
      while (last + step < totalDuration) {
        last += step;
        list.push(Math.round(last * 1000) / 1000);
      }
      return list;
    }

    const fallback: number[] = [];
    for (let t = 0; t <= totalDuration; t += step) {
      fallback.push(Math.round(t * 1000) / 1000);
    }
    return fallback;
  }, [analysis.beats, analysis.bpm, totalDuration]);

  // Current beat index, Bar number, and Beat-in-Bar (1..4) via fast binary search
  const beatState = useMemo(() => {
    if (beatGrid.length === 0) return { beatIdx: 0, bar: 1, beatInBar: 1 };
    let lo = 0;
    let hi = beatGrid.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (beatGrid[mid] <= currentTime + 0.02) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return {
      beatIdx: best,
      bar: Math.floor(best / 4) + 1,
      beatInBar: (best % 4) + 1,
    };
  }, [beatGrid, currentTime]);

  // Find active chord index based on currentTime
  const activeIndex = useMemo(() => {
    const chords = analysis.chords;
    if (!chords.length) return -1;
    for (let i = 0; i < chords.length; i++) {
      if (currentTime >= chords[i].start && currentTime < chords[i].end) {
        return i;
      }
    }
    if (currentTime >= chords[chords.length - 1].start) {
      return chords.length - 1;
    }
    return 0;
  }, [analysis.chords, currentTime]);

  const activeSeg = activeIndex >= 0 ? analysis.chords[activeIndex] : null;
  const activeChord = formatChordLabel(activeSeg, effectiveShift, useFlats);

  // Beats remaining until next chord change
  const beatsUntilNextChord = useMemo(() => {
    if (!activeSeg) return null;
    const remainingSec = Math.max(0, activeSeg.end - currentTime);
    const beatDur = 60 / Math.max(40, analysis.bpm || 120);
    return Math.max(1, Math.ceil(remainingSec / beatDur));
  }, [activeSeg, currentTime, analysis.bpm]);

  // Playhead anchor sits at 26% from left so ~74% of the DAW timeline previews upcoming chords!
  const anchorX = Math.round(viewportWidth * 0.26);
  const trackTotalWidth = Math.max(viewportWidth, Math.ceil((totalDuration + 4) * pxPerSec));
  const translateX = anchorX - currentTime * pxPerSec;

  // Natural 1:1 Grab-and-Drag Panning (like sliding a DAW timeline / tape reel) + Click-to-Jump
  const handleDawPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startTime: currentTime,
      hasDragged: false,
      lastTargetTime: currentTime,
    };
    setIsDraggingTimeline(true);
    onScrubStart?.();
  };

  const handleDawPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;

    const dx = e.clientX - st.startX;
    if (!st.hasDragged && Math.abs(dx) > 4) {
      st.hasDragged = true;
    }

    if (st.hasDragged) {
      // Dragging left (dx < 0) pulls future chords toward the playhead (time moves forward)
      // Dragging right (dx > 0) pulls past chords toward the playhead (time rewinds)
      const nextSec = Math.max(0, Math.min(totalDuration, st.startTime - dx / pxPerSec));
      st.lastTargetTime = nextSec;
      if (onScrubMove) {
        onScrubMove(nextSec);
      } else {
        onSeek(nextSec);
      }
    }
  };

  const finishDawDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const st = dragStateRef.current;
    if (!st.active) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    st.active = false;
    setIsDraggingTimeline(false);

    if (!cancelled && !st.hasDragged) {
      // Quick click without dragging -> jump straight to the clicked chord/beat
      const rect = e.currentTarget.getBoundingClientRect();
      const xInViewport = e.clientX - rect.left;
      const clickedSec = Math.max(
        0,
        Math.min(totalDuration, st.startTime + (xInViewport - anchorX) / pxPerSec)
      );
      if (onScrubEnd) {
        onScrubEnd(clickedSec);
      } else {
        onSeek(clickedSec);
      }
    } else {
      // Finished dragging -> commit exact dragged timestamp and resume if previously playing
      if (onScrubEnd) {
        onScrubEnd(st.lastTargetTime);
      } else {
        onSeek(st.lastTargetTime);
      }
    }
  };

  // Memoize DAW beat lines & chord blocks so 60fps translate3d scrolling does ZERO DOM churn!
  const dawBeatMarkers = useMemo(() => {
    return beatGrid.map((t, idx) => {
      const isDownbeat = idx % 4 === 0;
      const barNum = Math.floor(idx / 4) + 1;
      const beatNum = (idx % 4) + 1;
      const leftPx = t * pxPerSec;
      return (
        <div
          key={`bt-${idx}`}
          style={{ left: `${leftPx}px` }}
          className="pointer-events-none absolute top-0 bottom-0"
        >
          {/* Vertical grid line spanning ruler + chord lane */}
          <div
            className={`absolute top-0 bottom-0 ${
              isDownbeat
                ? 'w-[1.5px] bg-slate-400/45 dark:bg-white/20'
                : 'w-px bg-slate-300/45 dark:bg-white/[0.07]'
            }`}
          />
          {/* Top Ruler label */}
          {isDownbeat ? (
            <div className="absolute top-1 left-1.5 flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-[10px] font-extrabold font-mono text-slate-700 dark:text-slate-200 leading-none">
                {barNum}
              </span>
              {pxPerSec >= 90 && (
                <span className="text-[9px] font-mono text-slate-400 dark:text-neutral-500 leading-none">
                  {formatTimestamp(t)}
                </span>
              )}
            </div>
          ) : (
            pxPerSec >= 75 && (
              <span className="absolute top-1.5 left-1 text-[9px] font-mono text-slate-400/80 dark:text-neutral-500/80 leading-none">
                {beatNum}
              </span>
            )
          )}
        </div>
      );
    });
  }, [beatGrid, pxPerSec]);

  const dawChordBlocks = useMemo(() => {
    return analysis.chords.map((seg, idx) => {
      const isActive = idx === activeIndex;
      const isSilent = seg.root_pc < 0 || seg.quality === 'N';
      const lbl = formatChordLabel(seg, effectiveShift, useFlats);
      const leftPx = seg.start * pxPerSec;
      const widthPx = Math.max(8, (seg.end - seg.start) * pxPerSec - 3);

      let blockTone =
        'bg-white/95 dark:bg-neutral-800/95 border-violet-400/40 dark:border-violet-500/35 text-slate-800 dark:text-slate-100';
      if (isSilent) {
        blockTone =
          'bg-black/[0.03] dark:bg-white/[0.03] border-dashed border-black/10 dark:border-white/10 text-slate-400';
      } else if (isActive) {
        blockTone =
          'bg-gradient-to-r from-violet-600 to-fuchsia-600 border-violet-400 text-white shadow-md ring-2 ring-violet-400/40 z-10';
      } else if (seg.quality === 'm' || seg.quality === 'm7') {
        blockTone =
          'bg-sky-50/90 dark:bg-sky-950/50 border-sky-400/40 dark:border-sky-500/35 text-sky-900 dark:text-sky-100';
      } else if (seg.bass_pc !== null && seg.bass_pc !== undefined) {
        blockTone =
          'bg-emerald-50/90 dark:bg-emerald-950/45 border-emerald-400/45 dark:border-emerald-500/35 text-emerald-900 dark:text-emerald-100';
      }

      return (
        <div
          key={`ch-${seg.start}-${idx}`}
          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
          className={`absolute top-1.5 bottom-1.5 rounded-xl border px-2.5 py-1.5 flex flex-col justify-between overflow-hidden transition-colors duration-100 select-none ${blockTone}`}
        >
          <div className="flex items-baseline gap-1 min-w-0">
            <span
              className={`font-black tracking-tight leading-none truncate ${
                widthPx < 44 ? 'text-xs' : 'text-base md:text-lg'
              }`}
            >
              {lbl.full}
            </span>
          </div>
          {widthPx >= 52 && !isSilent && (
            <span
              className={`text-[9px] font-mono leading-none truncate ${
                isActive ? 'text-violet-100/90' : 'text-slate-400 dark:text-neutral-500'
              }`}
            >
              {formatTimestamp(seg.start)}
            </span>
          )}
        </div>
      );
    });
  }, [analysis.chords, activeIndex, effectiveShift, useFlats, pxPerSec]);

  // Active chord progress bar (0..100%)
  const chordProgressPct = useMemo(() => {
    if (!activeSeg) return 0;
    const len = activeSeg.end - activeSeg.start;
    if (len <= 0) return 0;
    return Math.max(0, Math.min(100, ((currentTime - activeSeg.start) / len) * 100));
  }, [activeSeg, currentTime]);

  // Next 3 upcoming non-silent chords
  const upcomingChords = useMemo(() => {
    if (activeIndex < 0) return [];
    const list: { seg: ChordSegment; label: string }[] = [];
    for (let i = activeIndex + 1; i < analysis.chords.length && list.length < 3; i++) {
      const seg = analysis.chords[i];
      if (seg.root_pc < 0 || seg.quality === 'N') continue;
      list.push({
        seg,
        label: formatChordLabel(seg, effectiveShift, useFlats).full,
      });
    }
    return list;
  }, [analysis.chords, activeIndex, effectiveShift, useFlats]);

  // Displayed Key label (reflects transpose/capo)
  const displayedKey = useMemo(() => {
    const modeLabel = analysis.key_mode === 'minor' ? 'Minor' : 'Major';
    const shiftedRoot = pcToName(analysis.key_root + effectiveShift, useFlats);
    return `${shiftedRoot} ${modeLabel}`;
  }, [analysis.key_root, analysis.key_mode, effectiveShift, useFlats]);

  // Export Chord Sheet (.txt)
  const handleExportChordSheet = async () => {
    const lines: string[] = [];
    lines.push(`==================================================`);
    lines.push(`CHORD SHEET - ${songTitle}`);
    lines.push(`==================================================`);
    lines.push(`Nada Dasar (Asli) : ${analysis.key}`);
    if (transpose !== 0) {
      lines.push(`Transpose         : ${transpose > 0 ? `+${transpose}` : transpose} semitone`);
    }
    if (capo > 0) {
      lines.push(`Capo Gitar        : Fret ${capo} (Bentuk Chord: ${displayedKey})`);
    }
    lines.push(`Tempo             : ${analysis.bpm} BPM`);
    lines.push(`==================================================`);
    lines.push('');

    analysis.chords.forEach((seg) => {
      if (seg.root_pc < 0 || seg.quality === 'N') return;
      const lbl = formatChordLabel(seg, effectiveShift, useFlats).full;
      const tStart = formatTimestamp(seg.start).padStart(5, ' ');
      const tEnd = formatTimestamp(seg.end).padStart(5, ' ');
      lines.push(`[${tStart} - ${tEnd}]  ${lbl}`);
    });

    const content = lines.join('\r\n');
    const picked = await save({
      defaultPath: `${songTitle}_chords.txt`,
      filters: [{ name: 'Text Chord Sheet', extensions: ['txt'] }],
    });
    if (!picked) return;

    try {
      const saved = await invoke<string>('save_chord_sheet', {
        content,
        outputPath: picked,
      });
      setSavedChordPath(saved);
    } catch (err) {
      console.error('Failed to save chord sheet:', err);
    }
  };

  const handleOpenFolder = async (path: string) => {
    try {
      await invoke('open_output_folder', { path });
    } catch (err) {
      console.error(err);
    }
  };

  if (!analysis.chords || analysis.chords.length === 0) {
    return null;
  }

  return (
    <div className="bg-white/90 dark:bg-[#1E1E1E]/90 backdrop-blur-2xl border border-black/[0.06] dark:border-white/[0.08] p-4 md:p-5 rounded-3xl shadow-sm space-y-4">
      {/* Top Header: Key, BPM, Transpose, Capo, Notation & Diagram Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Music className="w-4 h-4" />
            </div>
            <h3 className="text-xs md:text-sm font-bold text-slate-800 dark:text-slate-100">
              AI Chord & Panduan Ngulik
            </h3>
          </div>

          {/* Detected Key Badge */}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20 text-[11px] font-bold">
            <KeyRound className="w-3.5 h-3.5" />
            <span>
              Key: {displayedKey}
              {effectiveShift !== 0 && (
                <span className="font-normal opacity-75 ml-1">(Asli: {analysis.key})</span>
              )}
            </span>
          </span>

          {/* Detected BPM Badge */}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 text-[11px] font-bold">
            <Gauge className="w-3.5 h-3.5" />
            <span>{analysis.bpm} BPM</span>
          </span>
        </div>

        {/* Controls: Transpose, Capo, #/b, Diagram Toggle, Export */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Transpose Control */}
          <div className="flex items-center gap-1 bg-black/[0.03] dark:bg-white/[0.05] px-2 py-1 rounded-xl border border-black/[0.06] dark:border-white/[0.08]">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-neutral-400 mr-0.5">
              Transpose
            </span>
            <button
              onClick={() => setTranspose((t) => Math.max(-6, t - 1))}
              className="p-0.5 rounded-md hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-neutral-300 cursor-pointer"
              title="Turunkan 1 semitone"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono font-bold text-slate-800 dark:text-neutral-100 w-6 text-center">
              {transpose > 0 ? `+${transpose}` : transpose}
            </span>
            <button
              onClick={() => setTranspose((t) => Math.min(6, t + 1))}
              className="p-0.5 rounded-md hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-neutral-300 cursor-pointer"
              title="Naikkan 1 semitone"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Capo Control */}
          <div className="flex items-center gap-1 bg-black/[0.03] dark:bg-white/[0.05] px-2 py-1 rounded-xl border border-black/[0.06] dark:border-white/[0.08]">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-neutral-400 mr-0.5">
              Capo
            </span>
            <select
              value={capo}
              onChange={(e) => setCapo(parseInt(e.target.value, 10))}
              className="text-[11px] font-mono font-bold bg-transparent text-slate-800 dark:text-neutral-100 focus:outline-none cursor-pointer"
              title="Atur posisi Capo gitar untuk menyesuaikan bentuk chord"
            >
              <option value={0} className="dark:bg-neutral-800">Off</option>
              {[1, 2, 3, 4, 5, 6, 7].map((f) => (
                <option key={f} value={f} className="dark:bg-neutral-800">
                  Fret {f}
                </option>
              ))}
            </select>
          </div>

          {/* # / b Toggle */}
          <button
            onClick={() => setUseFlats((f) => !f)}
            title="Ganti notasi kres (#) / mol (b)"
            className="px-2 py-1 rounded-xl text-[11px] font-mono font-bold bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/[0.08] text-slate-700 dark:text-neutral-200 hover:border-violet-400 transition cursor-pointer"
          >
            {useFlats ? 'b (Mol)' : '# (Kres)'}
          </button>

          {(transpose !== 0 || capo !== 0) && (
            <button
              onClick={() => {
                setTranspose(0);
                setCapo(0);
              }}
              title="Kembalikan ke kunci asli"
              className="p-1.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Diagram visibility selector */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.06]">
            <button
              onClick={() => setDiagramMode(diagramMode === 'both' ? 'none' : 'both')}
              title="Tampilkan / Sembunyikan Diagram Piano & Gitar"
              className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                diagramMode === 'both'
                  ? 'bg-violet-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-neutral-300'
              }`}
            >
              {diagramMode === 'none' ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span>Diagram</span>
            </button>
            <button
              onClick={() => setDiagramMode('piano')}
              title="Hanya Diagram Piano"
              className={`p-1 rounded-lg transition cursor-pointer ${
                diagramMode === 'piano'
                  ? 'bg-sky-500 text-white'
                  : 'text-slate-500 dark:text-neutral-400 hover:text-sky-500'
              }`}
            >
              <Piano className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setDiagramMode('guitar')}
              title="Hanya Diagram Gitar"
              className={`p-1 rounded-lg transition cursor-pointer ${
                diagramMode === 'guitar'
                  ? 'bg-amber-500 text-white'
                  : 'text-slate-500 dark:text-neutral-400 hover:text-amber-500'
              }`}
            >
              <Guitar className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Export Chord Sheet (.txt) */}
          <button
            onClick={handleExportChordSheet}
            title="Simpan daftar chord lengkap ke file .txt"
            className="px-2.5 py-1.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-[11px] font-semibold text-slate-700 dark:text-neutral-200 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 hover:border-violet-400/40 transition flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Chord (.txt)</span>
          </button>
        </div>
      </div>

      {/* Main Live Stage: Active Chord + Upcoming Chords + Visual Piano & Guitar Diagrams */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        {/* Live Active Chord & Upcoming Preview */}
        <div
          className={`${
            diagramMode === 'none' ? 'lg:col-span-12' : 'lg:col-span-5'
          } bg-gradient-to-br from-violet-500/10 via-fuchsia-500/5 to-transparent dark:from-violet-500/15 dark:via-fuchsia-500/8 border border-violet-500/20 rounded-2xl p-4 flex items-center justify-between gap-4`}
        >
          {/* Current Active Chord */}
          <div className="min-w-[120px] space-y-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-violet-600 dark:text-violet-400 block">
              Chord Saat Ini
            </span>
            <div className="text-4xl md:text-5xl font-black tracking-tight text-slate-900 dark:text-white leading-none">
              {activeChord.full}
            </div>
            {/* Live chord beat progress bar + countdown */}
            <div className="space-y-1 mt-2">
              <div className="w-32 h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 to-rose-500 transition-all duration-75"
                  style={{ width: `${chordProgressPct}%` }}
                />
              </div>
              {upcomingChords.length > 0 && beatsUntilNextChord !== null && (
                <span className="text-[10px] font-semibold text-slate-500 dark:text-neutral-400 block">
                  Pindah ke <strong className="text-violet-600 dark:text-violet-400">{upcomingChords[0].label}</strong> dalam{' '}
                  <span className="font-mono font-bold text-rose-500">{beatsUntilNextChord}</span> ketukan
                </span>
              )}
            </div>
          </div>

          {/* Next Upcoming Chords */}
          <div className="flex-1 flex flex-col items-end gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-neutral-500">
              Berikutnya
            </span>
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              {upcomingChords.length > 0 ? (
                upcomingChords.map((u, idx) => (
                  <button
                    key={`${u.seg.start}-${idx}`}
                    onClick={() => onSeek(u.seg.start)}
                    title={`Lompat ke ${u.label} (${formatTimestamp(u.seg.start)})`}
                    className={`px-2.5 py-1.5 rounded-xl font-bold border transition cursor-pointer ${
                      idx === 0
                        ? 'text-sm bg-white dark:bg-neutral-800 border-violet-400/50 text-slate-800 dark:text-slate-100 shadow-2xs'
                        : 'text-xs bg-white/60 dark:bg-neutral-800/50 border-black/[0.06] dark:border-white/[0.08] text-slate-500 dark:text-neutral-400'
                    }`}
                  >
                    {u.label}
                  </button>
                ))
              ) : (
                <span className="text-xs text-slate-400">Akhir lagu</span>
              )}
            </div>
          </div>
        </div>

        {/* Visual Piano & Guitar Diagrams */}
        {diagramMode !== 'none' && (
          <div className="lg:col-span-7 bg-slate-50/90 dark:bg-[#161618] border border-black/[0.05] dark:border-white/[0.06] rounded-2xl p-3 flex flex-wrap sm:flex-nowrap items-center justify-around gap-4">
            {(diagramMode === 'both' || diagramMode === 'piano') && (
              <div className="flex flex-col items-center gap-1 flex-1 min-w-[210px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400 flex items-center gap-1">
                  <Piano className="w-3 h-3" /> Tuts Piano
                </span>
                <PianoChordDiagram
                  rootPc={activeChord.rootPc}
                  quality={activeChord.quality}
                  bassPc={activeChord.bassPc}
                  useFlats={useFlats}
                />
              </div>
            )}

            {diagramMode === 'both' && (
              <div className="hidden sm:block w-px h-20 bg-black/[0.06] dark:bg-white/[0.08]" />
            )}

            {(diagramMode === 'both' || diagramMode === 'guitar') && (
              <div className="flex flex-col items-center gap-1 shrink-0 px-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
                  <Guitar className="w-3 h-3" /> Jari Gitar {capo > 0 ? `(Capo ${capo})` : ''}
                </span>
                <GuitarChordDiagram
                  rootPc={activeChord.rootPc}
                  quality={activeChord.quality}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* DAW-Style Beat-Grid Scrolling Chord Timeline (60fps smooth playhead) */}
      <div className="space-y-2">
        {/* DAW Tempo Bar Header: Live 1-2-3-4 Beat LEDs, Bar:Beat counter, and Timeline Zoom */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-3">
            <span className="font-bold text-slate-700 dark:text-neutral-200">
              Timeline Tempo & Chord (DAW)
            </span>

            {/* Live 4-Beat Visual Tempo Pulse (1 • 2 • 3 • 4) */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08]">
              {[1, 2, 3, 4].map((b) => {
                const isLit = beatState.beatInBar === b;
                const isFirst = b === 1;
                return (
                  <div
                    key={b}
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-mono font-extrabold transition-transform duration-75 ${
                      isLit
                        ? isFirst
                          ? 'bg-rose-500 text-white scale-110 shadow-[0_0_8px_rgba(244,63,94,0.75)]'
                          : 'bg-violet-500 text-white scale-110 shadow-[0_0_8px_rgba(139,92,246,0.7)]'
                        : 'bg-black/[0.07] dark:bg-white/[0.08] text-slate-400 dark:text-neutral-500'
                    }`}
                  >
                    {b}
                  </div>
                );
              })}
              <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-neutral-300 ml-1">
                Bar {beatState.bar}
              </span>
            </div>
          </div>

          {/* DAW Timeline Zoom Controls */}
          <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-neutral-400">
            <span className="hidden sm:inline">Tahan & seret kiri/kanan untuk geser • Klik untuk lompat</span>
            <div className="flex items-center gap-0.5 bg-black/[0.04] dark:bg-white/[0.06] p-0.5 rounded-xl border border-black/[0.05] dark:border-white/[0.06]">
              <button
                onClick={() => setPxPerSec((p) => Math.max(60, p - 25))}
                title="Perkecil skala timeline (lihat lebih banyak bar)"
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-neutral-300 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono font-semibold text-slate-600 dark:text-neutral-300">
                {pxPerSec <= 85 ? 'Padat' : pxPerSec >= 145 ? 'Lebar' : 'Normal'}
              </span>
              <button
                onClick={() => setPxPerSec((p) => Math.min(200, p + 25))}
                title="Perbesar skala timeline (lebih detail per ketukan)"
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-neutral-300 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* DAW Viewport Container */}
        <div
          ref={dawViewportRef}
          onPointerDown={handleDawPointerDown}
          onPointerMove={handleDawPointerMove}
          onPointerUp={(e) => finishDawDrag(e, false)}
          onPointerCancel={(e) => finishDawDrag(e, true)}
          className={`relative h-[106px] w-full rounded-2xl overflow-hidden bg-slate-100/95 dark:bg-[#131316] border border-black/[0.08] dark:border-white/[0.1] shadow-inner select-none touch-none ${
            isDraggingTimeline ? 'cursor-grabbing ring-2 ring-violet-500/40' : 'cursor-grab'
          }`}
        >
          {/* Top Beat Ruler Background Strip */}
          <div className="pointer-events-none absolute top-0 left-0 right-0 h-7 bg-slate-200/70 dark:bg-white/[0.04] border-b border-black/[0.07] dark:border-white/[0.08]" />

          {/* GPU-Accelerated Scrolling Beat-Grid + Chord Lane */}
          <div
            style={{
              width: `${trackTotalWidth}px`,
              transform: `translate3d(${translateX}px, 0, 0)`,
              willChange: 'transform',
            }}
            className="absolute top-0 bottom-0 left-0"
          >
            {/* Full-height Beat & Bar Markers */}
            {dawBeatMarkers}

            {/* Proportional Chord Lane below Ruler */}
            <div className="absolute top-7 bottom-0 left-0 right-0">
              {dawChordBlocks}
            </div>
          </div>

          {/* Subtle Left-Side Dim Overlay (already played past region) */}
          <div
            style={{ width: `${anchorX}px` }}
            className="pointer-events-none absolute top-0 bottom-0 left-0 bg-gradient-to-r from-slate-200/55 via-slate-200/30 to-slate-200/15 dark:from-black/50 dark:via-black/30 dark:to-black/15 z-20"
          />

          {/* Fixed DAW Playhead Cursor */}
          <div
            style={{ left: `${anchorX}px` }}
            className="pointer-events-none absolute top-0 bottom-0 z-30"
          >
            {/* Playhead Top Cap Triangle */}
            <div
              className={`-ml-[6px] w-0 h-0 border-l-[6px] border-r-[6px] border-t-[9px] border-l-transparent border-r-transparent ${
                isPlaying ? 'border-t-rose-500' : 'border-t-violet-500'
              }`}
            />
            {/* Playhead Vertical Beam */}
            <div
              className={`-ml-[1px] w-[2px] h-full ${
                isPlaying
                  ? 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)]'
                  : 'bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.65)]'
              }`}
            />
          </div>

          {/* Right Edge Fade Hint */}
          <div className="pointer-events-none absolute top-0 bottom-0 right-0 w-10 bg-gradient-to-l from-slate-100/90 dark:from-[#131316]/90 to-transparent z-20" />
        </div>

        {/* Quick Keyboard & Drag Shortcut Hints */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[10px] text-slate-500 dark:text-neutral-400 pt-0.5">
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.08] font-mono font-bold text-slate-700 dark:text-neutral-200">
              Spasi
            </kbd>
            <span>/</span>
            <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.08] font-mono font-bold text-slate-700 dark:text-neutral-200">
              Media Key
            </kbd>
            <span>Play / Pause</span>
          </span>
          <span className="text-slate-300 dark:text-neutral-600 hidden sm:inline">•</span>
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.08] font-mono font-bold text-slate-700 dark:text-neutral-200">
              ←
            </kbd>
            <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.08] font-mono font-bold text-slate-700 dark:text-neutral-200">
              →
            </kbd>
            <span>Mundur / Maju 5 dtk</span>
          </span>
          <span className="text-slate-300 dark:text-neutral-600 hidden sm:inline">•</span>
          <span className="flex items-center gap-1">
            <kbd className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.08] font-mono font-bold text-slate-700 dark:text-neutral-200">
              Drag Kiri/Kanan
            </kbd>
            <span>Geser Timeline Chord</span>
          </span>
        </div>
      </div>

      {/* Saved Chord Sheet notification */}
      {savedChordPath && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-between gap-3 text-xs animate-fadeIn">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="text-emerald-800 dark:text-emerald-300 font-medium truncate">
              Chord Sheet tersimpan: <span className="font-mono">{savedChordPath}</span>
            </span>
          </div>
          <button
            onClick={() => handleOpenFolder(savedChordPath)}
            className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FolderOpen className="w-3 h-3" /> Buka
          </button>
        </div>
      )}
    </div>
  );
};

export default ChordStudioPanel;
