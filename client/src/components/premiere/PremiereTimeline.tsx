import {
  Bookmark,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Magnet,
  Maximize2,
  Plus,
  Scissors,
  Unlock,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AudioMeterLevels } from '../../hooks/useAudioMeter';
import {
  EFFECT_DRAG_MIME,
  transitionDefaultDuration,
  transitionEdgeAtDrop,
  transitionName,
} from '../../lib/effectsBrowser';
import { createBuiltInPresetInstance, getEffectCatalogEntry } from '../../lib/effectsCatalog';
import { formatTimecode } from '../../lib/formatters';
import { isAudioTransition } from '../../lib/transitionMath';
import { PREMIERE_TOOL_INFO } from '../../lib/premiereTools';
import { computeKeptSegmentsExcluding } from '../../state/editorStore';
import {
  getClipDuration,
  getClipEnd,
  getSequenceDuration,
  opAddAppliedEffect,
  opAddShapeClip,
  opAddTitleClip,
  opApplyTransition,
  opDeleteClips,
  opDeleteKeyframe,
  opDuplicateClips,
  opInsertClips,
  opMoveClips,
  opOverwriteClips,
  opRateStretch,
  opRazorSplit,
  opRippleDeleteGap,
  opRippleTrim,
  opRollingEdit,
  opSelectTrackDirection,
  opSetAllTrackHeights,
  opSlideClip,
  opSlipClip,
  opStandardTrim,
  opToggleLinkClips,
  opUpsertKeyframe,
} from '../../state/sequenceStore';
import {
  CLIP_LABEL_COLORS,
  type AppliedEffectInstance,
  type AppliedEffectType,
  type ClipLabelColor,
  type PremiereToolId,
  type SequenceMarker,
  type SequenceState,
  type TimelineClip,
  type TrackState,
  type TransitionType,
} from '../../types/sequence';
import type {
  SubtitleCue,
  TimeInterval,
  VideoAnalysis,
  VideoMetadata,
} from '../../types/video';
import {
  ClipContextMenu,
  type TimelineContextTarget,
} from './ClipContextMenu';
import { MarkerModal } from './MarkerModal';
import { PremiereToolsPanel } from './PremiereToolsPanel';
import { SpeedDurationModal } from './SpeedDurationModal';
import { TimecodeField } from './TimecodeField';
import { TrackContextMenu } from './TrackContextMenu';
import {
  TimelineDisplayMenu,
  loadTimelineDisplaySettings,
  saveTimelineDisplaySettings,
  type TimelineDisplaySettings,
} from './TimelineDisplayMenu';

/** Built-in tracks other features rely on (title tool → V3, base layer → V1 …); they can't be deleted. */
const BUILT_IN_TRACK_IDS = new Set(['C1', 'V1', 'V2', 'V3', 'A1', 'A2']);

const MIN_PPS = 6;
const MAX_PPS = 240;
const TRACK_HEADER_WIDTH = 148;
const RULER_HEIGHT = 24;

interface PremiereTimelineProps {
  sequence: SequenceState;
  mediaMap: Record<string, VideoMetadata>;
  analysesByJob: Record<string, VideoAnalysis>;
  activePrimaryJobId: string | null;
  isAnalyzing: boolean;
  subtitleCues: SubtitleCue[];
  currentTime: number;
  selectedClipIds: string[];
  activeTool: PremiereToolId;
  showSilenceDrawer: boolean;
  audioLevels: AudioMeterLevels;
  hasClipboard: boolean;
  hasCopiedAttributes?: boolean;
  isFocused: boolean;
  disabled?: boolean;
  zoomFitSignal?: number;
  zoomDeltaSignal?: { seq: number; factor: number };
  /** Ctrl+R from the app: open Speed/Duration for this clip. */
  speedDurationSignal?: { seq: number; clipId: string } | null;
  /** Short hint from an app-level command (e.g. Lift without In/Out), shown as a timeline toast. */
  noticeSignal?: { seq: number; text: string } | null;
  onFocus: () => void;
  onSeek: (seconds: number) => void;
  onSelectClips: (ids: string[]) => void;
  onSelectTool: (tool: PremiereToolId) => void;
  onCommitSequence: (updater: (prev: SequenceState) => SequenceState) => void;
  onReplaceSilent: (updater: (prev: SequenceState) => SequenceState) => void;
  onCopyClips: (ids: string[]) => void;
  onPasteAtPlayhead: () => void;
  onOpenPasteAttributes?: () => void;
  onAddMarkerAtPlayhead: () => void;
  onDropBinMedia: (jobId: string, trackId: string, time: number, mode: 'overwrite' | 'insert') => void;
  onToggleSilenceDrawer: () => void;
  onRedetectSilences: (noiseDb: number, minDurationSec: number) => Promise<void>;
  onSelectCaptionCue: (cue: SubtitleCue) => void;
  onFilesDropped: (files: File[]) => void;
}

type DragSession =
  | { kind: 'playhead' }
  | { kind: 'work_in' | 'work_out'; baseSeq: SequenceState }
  | {
      kind: 'move';
      baseSeq: SequenceState;
      clipIds: string[];
      anchorClipId: string;
      anchorOriginTrackId: string;
      startClientX: number;
      startClientY: number;
      anchorStartTime: number;
      anchorDuration: number;
      /** Drop behaviour, Premiere-style: plain drag = overwrite, Ctrl = insert, Alt = duplicate. */
      mode: 'overwrite' | 'insert' | 'duplicate';
      /** original id → copy id for Alt+drag duplicates (stable for the whole drag). */
      dupIdMap: Map<string, string>;
      moved: boolean;
      /** Last previewed sequence — the drop commits exactly what the user saw. */
      preview: SequenceState | null;
    }
  | {
      kind: 'track_shift';
      baseSeq: SequenceState;
      clipIds: string[];
      startClientX: number;
      minOriginStart: number;
    }
  | {
      kind: 'trim';
      mode: 'standard' | 'ripple' | 'rate';
      edge: 'in' | 'out';
      baseSeq: SequenceState;
      clipId: string;
      startClientX: number;
      originEdgeTime: number;
    }
  | {
      kind: 'rolling';
      baseSeq: SequenceState;
      leftClipId: string;
      rightClipId: string;
      startClientX: number;
      originCutTime: number;
    }
  | {
      kind: 'slip';
      baseSeq: SequenceState;
      clipId: string;
      startClientX: number;
    }
  | {
      kind: 'slide';
      baseSeq: SequenceState;
      clipId: string;
      startClientX: number;
    }
  | {
      kind: 'keyframe';
      baseSeq: SequenceState;
      clipId: string;
      property: 'volume' | 'opacity';
      kfIndex: number;
      clipLeftPx: number;
      clipTopPx: number;
      clipHeightPx: number;
    }
  | {
      kind: 'hand_pan';
      startClientX: number;
      startClientY: number;
      startScrollLeft: number;
      startScrollTop: number;
    }
  | {
      kind: 'marquee' | 'zoom_box';
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      additive: boolean;
    }
  | {
      kind: 'track_resize';
      trackId: string;
      startClientY: number;
      startHeight: number;
    }
  | {
      kind: 'scrollbar_pan' | 'scrollbar_left' | 'scrollbar_right';
      startClientX: number;
      barWidth: number;
      startScrollLeft: number;
      startPps: number;
      viewportWidth: number;
    };

const MARKER_HEX: Record<SequenceMarker['color'], string> = {
  green: '#22c55e',
  amber: '#f59e0b',
  red: '#ef4444',
  blue: '#3b82f6',
};


function dbToNormY(db: number): number {
  // +12 dB at top (0.08), -48 dB at bottom (0.94)
  const ratio = (db - -48) / (12 - -48);
  return 1 - Math.max(0, Math.min(1, ratio));
}

function normYToDb(normY: number): number {
  const ratio = 1 - Math.max(0, Math.min(1, normY));
  return Number((-48 + ratio * 60).toFixed(1));
}

function opacityToNormY(opacity: number): number {
  return 1 - Math.max(0, Math.min(100, opacity)) / 100;
}

function normYToOpacity(normY: number): number {
  return Math.round((1 - Math.max(0, Math.min(1, normY))) * 100);
}

export function PremiereTimeline({
  sequence,
  mediaMap,
  analysesByJob,
  activePrimaryJobId,
  isAnalyzing,
  subtitleCues,
  currentTime,
  selectedClipIds,
  activeTool,
  showSilenceDrawer,
  audioLevels,
  hasClipboard,
  hasCopiedAttributes = false,
  isFocused,
  disabled = false,
  zoomFitSignal = 0,
  zoomDeltaSignal,
  speedDurationSignal,
  noticeSignal,
  onFocus,
  onSeek,
  onSelectClips,
  onSelectTool,
  onCommitSequence,
  onReplaceSilent,
  onCopyClips,
  onPasteAtPlayhead,
  onOpenPasteAttributes,
  onAddMarkerAtPlayhead,
  onDropBinMedia,
  onToggleSilenceDrawer,
  onRedetectSilences,
  onSelectCaptionCue,
  onFilesDropped,
}: PremiereTimelineProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const headersScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollbarTrackRef = useRef<HTMLDivElement | null>(null);

  const [pps, setPps] = useState(42);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [snapGuideTime, setSnapGuideTime] = useState<number | null>(null);
  const [hud, setHud] = useState<{ x: number; y: number; text: string } | null>(null);
  const [razorHover, setRazorHover] = useState<{
    time: number;
    trackId: string | null;
    allTracks: boolean;
  } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    kind: 'marquee' | 'zoom_box';
  } | null>(null);
  const [binDropGhost, setBinDropGhost] = useState<{
    jobId: string;
    trackId: string;
    time: number;
    duration: number;
    label: string;
  } | null>(null);

  // Context menu & modals
  const [contextTarget, setContextTarget] = useState<TimelineContextTarget | null>(null);
  const [speedModalClipId, setSpeedModalClipId] = useState<string | null>(null);
  const [editingMarker, setEditingMarker] = useState<SequenceMarker | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Timeline Display Settings (wrench menu), remembered between sessions
  const [display, setDisplayState] = useState<TimelineDisplaySettings>(loadTimelineDisplaySettings);
  const setDisplay = useCallback((next: TimelineDisplaySettings) => {
    setDisplayState(next);
    saveTimelineDisplaySettings(next);
  }, []);

  // Track header right-click menu & inline rename
  const [trackMenu, setTrackMenu] = useState<{ trackId: string; x: number; y: number } | null>(null);
  // Live feedback while an effect / transition from the Effects panel is dragged over a clip
  const [fxDropHint, setFxDropHint] = useState<{
    clipId: string;
    /** Transition edge that a drop here would get (null for effects). */
    edge: 'in' | 'out' | 'both' | null;
    category: 'video' | 'audio' | null;
    /** Dropping on one of several selected clips applies to all of them. */
    multi: boolean;
    invalid: boolean;
  } | null>(null);
  useEffect(() => {
    const clear = () => setFxDropHint(null);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);

  // Smart silence remover controls
  const [noiseDb, setNoiseDb] = useState(-35);
  const [minSilenceSec, setMinSilenceSec] = useState(0.6);
  const [paddingSec, setPaddingSec] = useState(0.15);
  const [includeBlacks, setIncludeBlacks] = useState(true);
  const [includeFreezes, setIncludeFreezes] = useState(false);
  const [detectingSilence, setDetectingSilence] = useState(false);

  const dragRef = useRef<DragSession | null>(null);
  const latestSeqRef = useRef<SequenceState>(sequence);
  latestSeqRef.current = sequence;

  const autoFittedOnceRef = useRef(false);

  const primaryMeta = activePrimaryJobId ? mediaMap[activePrimaryJobId] ?? null : null;
  const primaryAnalysis = activePrimaryJobId ? analysesByJob[activePrimaryJobId] ?? null : null;

  const sequenceDuration = useMemo(() => getSequenceDuration(sequence), [sequence]);
  const canvasDuration = Math.max(
    18,
    sequenceDuration + Math.max(10, sequenceDuration * 0.25)
  );
  const timelineWidthPx = Math.max(viewportWidth, Math.ceil(canvasDuration * pps));
  const useHours = sequenceDuration >= 3600;
  const sequenceFps = sequence.settings.effects.fps ?? primaryMeta?.fps ?? 30;

  // Measure timeline viewport width
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => setViewportWidth(Math.max(320, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const zoomToFit = useCallback(() => {
    const dur = Math.max(5, getSequenceDuration(latestSeqRef.current));
    const usableW = Math.max(300, viewportWidth - 40);
    const nextPps = Math.max(MIN_PPS, Math.min(MAX_PPS, (usableW * 0.88) / dur));
    setPps(Number(nextPps.toFixed(2)));
    if (viewportRef.current) {
      viewportRef.current.scrollLeft = 0;
      setScrollLeft(0);
    }
  }, [viewportWidth]);

  // Auto-fit when first clip is added
  useEffect(() => {
    if (sequence.clips.length > 0 && !autoFittedOnceRef.current) {
      autoFittedOnceRef.current = true;
      zoomToFit();
    } else if (sequence.clips.length === 0) {
      autoFittedOnceRef.current = false;
    }
  }, [sequence.clips.length, zoomToFit]);

  // External shortcut signals: \ (zoom to fit) and +/- (zoom in/out)
  useEffect(() => {
    if (zoomFitSignal > 0) zoomToFit();
  }, [zoomFitSignal, zoomToFit]);

  useEffect(() => {
    if (!zoomDeltaSignal || zoomDeltaSignal.seq === 0) return;
    setPps((prev) =>
      Number(Math.max(MIN_PPS, Math.min(MAX_PPS, prev * zoomDeltaSignal.factor)).toFixed(2))
    );
  }, [zoomDeltaSignal]);

  const showToast = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  useEffect(() => {
    if (speedDurationSignal) setSpeedModalClipId(speedDurationSignal.clipId);
  }, [speedDurationSignal]);

  useEffect(() => {
    if (noticeSignal) showToast(noticeSignal.text);
  }, [noticeSignal, showToast]);

  // Compute track vertical offsets relative to lanes container (below sticky ruler)
  const trackLayout = useMemo(() => {
    let y = 0;
    const rows: Array<{ track: TrackState; top: number; height: number; bottom: number }> = [];
    const firstAudioIdx = sequence.tracks.findIndex((t) => t.kind === 'audio');
    sequence.tracks.forEach((track, idx) => {
      if (idx === firstAudioIdx && idx > 0) {
        y += 4; // Premiere Video / Audio divider gap
      }
      rows.push({ track, top: y, height: track.height, bottom: y + track.height });
      y += track.height + 1;
    });
    return { rows, totalHeight: y, firstAudioIdx };
  }, [sequence.tracks]);

  // Helper: convert clientX to timeline seconds inside viewport
  const clientXToTime = useCallback(
    (clientX: number): number => {
      const vp = viewportRef.current;
      if (!vp) return 0;
      const rect = vp.getBoundingClientRect();
      const xInCanvas = clientX - rect.left + vp.scrollLeft;
      return Number(Math.max(0, xInCanvas / pps).toFixed(3));
    },
    [pps]
  );

  // Helper: find track under clientY
  const trackAtClientY = useCallback(
    (clientY: number): TrackState | null => {
      const vp = viewportRef.current;
      if (!vp) return null;
      const rect = vp.getBoundingClientRect();
      const yInLanes = clientY - rect.top + vp.scrollTop - RULER_HEIGHT;
      for (const row of trackLayout.rows) {
        if (yInLanes >= row.top && yInLanes <= row.bottom) return row.track;
      }
      return null;
    },
    [trackLayout.rows]
  );

  // Magnetic snap engine
  const snapTime = useCallback(
    (
      rawTime: number,
      excludeClipIds?: Set<string>,
      seqOverride?: SequenceState
    ): { time: number; snapped: boolean } => {
      const seq = seqOverride ?? latestSeqRef.current;
      if (!seq.snapEnabled) return { time: Math.max(0, Number(rawTime.toFixed(3))), snapped: false };

      const threshold = 10 / pps;
      const targets: number[] = [0, currentTime];
      if (seq.workAreaIn !== null) targets.push(seq.workAreaIn);
      if (seq.workAreaOut !== null) targets.push(seq.workAreaOut);
      for (const m of seq.markers) targets.push(m.time);
      if (primaryAnalysis?.scenes) {
        for (const sc of primaryAnalysis.scenes) targets.push(sc);
      }
      for (const c of seq.clips) {
        if (excludeClipIds?.has(c.id)) continue;
        targets.push(c.timelineStart, getClipEnd(c));
      }

      let best = rawTime;
      let minDist = threshold;
      let snapped = false;
      for (const t of targets) {
        const d = Math.abs(t - rawTime);
        if (d < minDist) {
          minDist = d;
          best = t;
          snapped = true;
        }
      }
      return { time: Math.max(0, Number(best.toFixed(3))), snapped };
    },
    [currentTime, pps, primaryAnalysis?.scenes]
  );

  // Find adjacent clip touching left or right edge for Rolling Edit (N)
  const findRollingPartner = useCallback(
    (clip: TimelineClip, edge: 'in' | 'out'): TimelineClip | null => {
      const clipEnd = getClipEnd(clip);
      return (
        sequence.clips.find((other) => {
          if (other.id === clip.id || other.trackId !== clip.trackId) return false;
          if (edge === 'in') return Math.abs(getClipEnd(other) - clip.timelineStart) <= 0.08;
          return Math.abs(other.timelineStart - clipEnd) <= 0.08;
        }) ?? null
      );
    },
    [sequence.clips]
  );

  // Global pointer drag lifecycle (handles every Premiere Pro tool cleanly!)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;

      if (d.kind === 'playhead') {
        const raw = clientXToTime(e.clientX);
        const s = e.shiftKey ? snapTime(raw) : { time: raw, snapped: false };
        setSnapGuideTime(s.snapped ? s.time : null);
        onSeek(s.time);
        return;
      }

      if (d.kind === 'work_in' || d.kind === 'work_out') {
        const raw = clientXToTime(e.clientX);
        const s = snapTime(raw);
        setSnapGuideTime(s.snapped ? s.time : null);
        onReplaceSilent((prev) => {
          const curIn = prev.workAreaIn ?? 0;
          const curOut = prev.workAreaOut ?? Math.max(1, sequenceDuration);
          if (d.kind === 'work_in') {
            return { ...prev, workAreaIn: Math.min(s.time, curOut - 0.1) };
          }
          return { ...prev, workAreaOut: Math.max(s.time, curIn + 0.1) };
        });
        setHud({ x: e.clientX, y: e.clientY, text: `${d.kind === 'work_in' ? 'In' : 'Out'}: ${formatTimecode(s.time, useHours)}` });
        return;
      }

      if (d.kind === 'hand_pan') {
        const vp = viewportRef.current;
        if (!vp) return;
        vp.scrollLeft = Math.max(0, d.startScrollLeft - (e.clientX - d.startClientX));
        vp.scrollTop = Math.max(0, d.startScrollTop - (e.clientY - d.startClientY));
        setScrollLeft(vp.scrollLeft);
        if (headersScrollRef.current) headersScrollRef.current.scrollTop = vp.scrollTop;
        return;
      }

      if (d.kind === 'track_resize') {
        const nextH = Math.max(26, Math.min(128, Math.round(d.startHeight + (e.clientY - d.startClientY))));
        onReplaceSilent((prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === d.trackId ? { ...t, height: nextH } : t)),
        }));
        return;
      }

      if (d.kind === 'scrollbar_pan' || d.kind === 'scrollbar_left' || d.kind === 'scrollbar_right') {
        const vp = viewportRef.current;
        if (!vp) return;
        const dx = e.clientX - d.startClientX;
        const totalDur = canvasDuration;
        if (d.kind === 'scrollbar_pan') {
          const totalW = Math.max(d.viewportWidth, totalDur * d.startPps);
          const maxScroll = Math.max(0, totalW - d.viewportWidth);
          const thumbFrac = Math.min(1, d.viewportWidth / totalW);
          const trackUsable = Math.max(1, d.barWidth * (1 - thumbFrac));
          const nextScroll = Math.max(0, Math.min(maxScroll, d.startScrollLeft + (dx / trackUsable) * maxScroll));
          vp.scrollLeft = nextScroll;
          setScrollLeft(nextScroll);
        } else {
          // Zoom by dragging left or right circular cap of Premiere bottom scrollbar
          const startVisDur = d.viewportWidth / d.startPps;
          const startLeftTime = d.startScrollLeft / d.startPps;
          const startRightTime = startLeftTime + startVisDur;
          const deltaTime = (dx / Math.max(1, d.barWidth)) * totalDur;

          let nextLeft = startLeftTime;
          let nextRight = startRightTime;
          if (d.kind === 'scrollbar_left') {
            nextLeft = Math.max(0, Math.min(startRightTime - 1.5, startLeftTime + deltaTime));
          } else {
            nextRight = Math.max(startLeftTime + 1.5, Math.min(totalDur, startRightTime + deltaTime));
          }
          const nextPps = Math.max(
            MIN_PPS,
            Math.min(MAX_PPS, d.viewportWidth / Math.max(1.5, nextRight - nextLeft))
          );
          setPps(Number(nextPps.toFixed(2)));
          const nextScroll = Math.max(0, nextLeft * nextPps);
          vp.scrollLeft = nextScroll;
          setScrollLeft(nextScroll);
        }
        return;
      }

      if (d.kind === 'marquee' || d.kind === 'zoom_box') {
        const vp = viewportRef.current;
        if (!vp) return;
        const rect = vp.getBoundingClientRect();
        const curX = e.clientX - rect.left + vp.scrollLeft;
        const curY = e.clientY - rect.top + vp.scrollTop - RULER_HEIGHT;
        d.curX = curX;
        d.curY = curY;
        setMarqueeRect({
          left: Math.min(d.startX, curX),
          top: Math.min(d.startY, curY),
          width: Math.abs(curX - d.startX),
          height: Math.abs(curY - d.startY),
          kind: d.kind,
        });
        return;
      }

      if (d.kind === 'move') {
        const rawDelta = (e.clientX - d.startClientX) / pps;
        const excludeSet = new Set(d.clipIds);
        const targetStart = Math.max(0, d.anchorStartTime + rawDelta);
        const snapStart = snapTime(targetStart, excludeSet, d.baseSeq);
        const snapEnd = snapTime(targetStart + d.anchorDuration, excludeSet, d.baseSeq);

        let effectiveDelta = rawDelta;
        let snappedAt: number | null = null;
        if (snapStart.snapped && (!snapEnd.snapped || Math.abs(snapStart.time - targetStart) <= Math.abs(snapEnd.time - (targetStart + d.anchorDuration)))) {
          effectiveDelta = snapStart.time - d.anchorStartTime;
          snappedAt = snapStart.time;
        } else if (snapEnd.snapped) {
          effectiveDelta = snapEnd.time - d.anchorDuration - d.anchorStartTime;
          snappedAt = snapEnd.time;
        }
        setSnapGuideTime(snappedAt);

        // Vertical track switch (only compatible kind, e.g., video/text on video tracks, audio on audio tracks)
        const hoverTrack = trackAtClientY(e.clientY);
        const anchorClip = d.baseSeq.clips.find((c) => c.id === d.anchorClipId);
        let trackOverrides: Record<string, string> | undefined;
        if (hoverTrack && anchorClip && !hoverTrack.locked) {
          const compatible =
            (anchorClip.kind === 'audio' && hoverTrack.kind === 'audio') ||
            ((anchorClip.kind === 'video' || anchorClip.kind === 'text') && hoverTrack.kind === 'video');
          if (compatible && hoverTrack.id !== d.anchorOriginTrackId) {
            trackOverrides = { [d.anchorClipId]: hoverTrack.id };
          }
        }

        if (!d.moved && Math.abs(e.clientX - d.startClientX) < 3 && Math.abs(e.clientY - d.startClientY) < 3) {
          return;
        }
        d.moved = true;
        d.mode = e.altKey ? 'duplicate' : e.ctrlKey || e.metaKey ? 'insert' : 'overwrite';
        const nextSeq =
          d.mode === 'duplicate'
            ? opDuplicateClips(d.baseSeq, d.clipIds, effectiveDelta, d.dupIdMap, trackOverrides)
            : opMoveClips(d.baseSeq, d.clipIds, effectiveDelta, trackOverrides);
        d.preview = nextSeq;
        onReplaceSilent(() => nextSeq);
        const sign = effectiveDelta >= 0 ? '+' : '';
        const modeLabel =
          d.mode === 'duplicate' ? 'Duplicate (Alt)' : d.mode === 'insert' ? 'Insert (Ctrl)' : 'Overwrite';
        setHud({
          x: e.clientX,
          y: e.clientY,
          text: `${modeLabel} · ${sign}${effectiveDelta.toFixed(2)}s${trackOverrides ? ` · ${hoverTrack?.name}` : ''}`,
        });
        return;
      }

      if (d.kind === 'track_shift') {
        const rawDelta = (e.clientX - d.startClientX) / pps;
        const excludeSet = new Set(d.clipIds);
        const s = snapTime(Math.max(0, d.minOriginStart + rawDelta), excludeSet, d.baseSeq);
        const delta = s.snapped ? s.time - d.minOriginStart : rawDelta;
        setSnapGuideTime(s.snapped ? s.time : null);
        const nextSeq = opMoveClips(d.baseSeq, d.clipIds, delta);
        onReplaceSilent(() => nextSeq);
        const sign = delta >= 0 ? '+' : '';
        setHud({ x: e.clientX, y: e.clientY, text: `Track Shift: ${sign}${delta.toFixed(2)}s (${d.clipIds.length} clips)` });
        return;
      }

      if (d.kind === 'trim') {
        const rawDelta = (e.clientX - d.startClientX) / pps;
        const excludeSet = new Set([d.clipId]);
        const s = snapTime(Math.max(0, d.originEdgeTime + rawDelta), excludeSet, d.baseSeq);
        const delta = s.snapped ? s.time - d.originEdgeTime : rawDelta;
        setSnapGuideTime(s.snapped ? s.time : null);

        let nextSeq = d.baseSeq;
        if (d.mode === 'standard') {
          nextSeq = opStandardTrim(d.baseSeq, d.clipId, d.edge, delta);
          const sign = delta >= 0 ? '+' : '';
          setHud({ x: e.clientX, y: e.clientY, text: `Trim ${d.edge.toUpperCase()}: ${sign}${delta.toFixed(2)}s` });
        } else if (d.mode === 'ripple') {
          nextSeq = opRippleTrim(d.baseSeq, d.clipId, d.edge, delta);
          const sign = delta >= 0 ? '+' : '';
          setHud({ x: e.clientX, y: e.clientY, text: `Ripple ${d.edge.toUpperCase()}: ${sign}${delta.toFixed(2)}s` });
        } else {
          nextSeq = opRateStretch(d.baseSeq, d.clipId, d.edge, delta);
          const upd = nextSeq.clips.find((c) => c.id === d.clipId);
          setHud({
            x: e.clientX,
            y: e.clientY,
            text: upd
              ? `Rate Stretch: ${Math.round(upd.speed * 100)}% (${getClipDuration(upd).toFixed(2)}s)`
              : 'Rate Stretch',
          });
        }
        onReplaceSilent(() => nextSeq);
        return;
      }

      if (d.kind === 'rolling') {
        const rawDelta = (e.clientX - d.startClientX) / pps;
        const s = snapTime(Math.max(0, d.originCutTime + rawDelta), new Set([d.leftClipId, d.rightClipId]), d.baseSeq);
        const delta = s.snapped ? s.time - d.originCutTime : rawDelta;
        setSnapGuideTime(s.snapped ? s.time : null);
        const nextSeq = opRollingEdit(d.baseSeq, d.leftClipId, d.rightClipId, delta);
        onReplaceSilent(() => nextSeq);
        const sign = delta >= 0 ? '+' : '';
        setHud({ x: e.clientX, y: e.clientY, text: `Rolling Cut: ${sign}${delta.toFixed(2)}s` });
        return;
      }

      if (d.kind === 'slip') {
        const deltaSec = (e.clientX - d.startClientX) / pps;
        const nextSeq = opSlipClip(d.baseSeq, d.clipId, deltaSec);
        onReplaceSilent(() => nextSeq);
        const upd = nextSeq.clips.find((c) => c.id === d.clipId);
        if (upd) {
          setHud({
            x: e.clientX,
            y: e.clientY,
            text: `Slip: In ${formatTimecode(upd.sourceIn, useHours)} → Out ${formatTimecode(upd.sourceOut, useHours)}`,
          });
        }
        return;
      }

      if (d.kind === 'slide') {
        const deltaSec = (e.clientX - d.startClientX) / pps;
        const nextSeq = opSlideClip(d.baseSeq, d.clipId, deltaSec);
        onReplaceSilent(() => nextSeq);
        const sign = deltaSec >= 0 ? '+' : '';
        setHud({ x: e.clientX, y: e.clientY, text: `Slide: ${sign}${deltaSec.toFixed(2)}s` });
        return;
      }

      if (d.kind === 'keyframe') {
        const vp = viewportRef.current;
        if (!vp) return;
        const rect = vp.getBoundingClientRect();
        const xInClip = e.clientX - rect.left + vp.scrollLeft - d.clipLeftPx;
        const yInClip = e.clientY - rect.top + vp.scrollTop - RULER_HEIGHT - d.clipTopPx;
        const localTime = Math.max(0, xInClip / pps);
        const normY = Math.max(0, Math.min(1, yInClip / Math.max(12, d.clipHeightPx)));
        const nextVal = d.property === 'opacity' ? normYToOpacity(normY) : normYToDb(normY);

        // Replace that specific keyframe from baseSeq cleanly
        const nextSeq: SequenceState = {
          ...d.baseSeq,
          clips: d.baseSeq.clips.map((c) => {
            if (c.id !== d.clipId) return c;
            const dur = getClipDuration(c);
            const field = d.property === 'opacity' ? 'opacityKeyframes' : 'volumeKeyframes';
            const copy = [...c[field]];
            if (d.kfIndex >= 0 && d.kfIndex < copy.length) {
              copy[d.kfIndex] = {
                time: Number(Math.max(0, Math.min(dur, localTime)).toFixed(3)),
                value: nextVal,
              };
            }
            copy.sort((a, b) => a.time - b.time);
            return { ...c, [field]: copy };
          }),
        };
        onReplaceSilent(() => nextSeq);
        setHud({
          x: e.clientX,
          y: e.clientY,
          text:
            d.property === 'opacity'
              ? `Opacity: ${nextVal}% @ ${localTime.toFixed(2)}s`
              : `Volume: ${nextVal > 0 ? '+' : ''}${nextVal.toFixed(1)} dB @ ${localTime.toFixed(2)}s`,
        });
      }
    };

    const onUp = () => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setSnapGuideTime(null);
      setHud(null);

      if (d.kind === 'marquee') {
        const x1 = Math.min(d.startX, d.curX);
        const x2 = Math.max(d.startX, d.curX);
        const y1 = Math.min(d.startY, d.curY);
        const y2 = Math.max(d.startY, d.curY);
        setMarqueeRect(null);
        if (x2 - x1 > 4 || y2 - y1 > 4) {
          const t1 = x1 / pps;
          const t2 = x2 / pps;
          const hitIds: string[] = [];
          for (const row of trackLayout.rows) {
            if (row.bottom < y1 || row.top > y2) continue;
            for (const c of latestSeqRef.current.clips) {
              if (c.trackId !== row.track.id) continue;
              if (getClipEnd(c) >= t1 && c.timelineStart <= t2) {
                hitIds.push(c.id);
              }
            }
          }
          onSelectClips(
            d.additive ? Array.from(new Set([...selectedClipIds, ...hitIds])) : hitIds
          );
        }
        return;
      }

      if (d.kind === 'zoom_box') {
        const x1 = Math.min(d.startX, d.curX);
        const x2 = Math.max(d.startX, d.curX);
        setMarqueeRect(null);
        const vp = viewportRef.current;
        if (vp && x2 - x1 > 16) {
          const t1 = x1 / pps;
          const t2 = x2 / pps;
          const span = Math.max(0.5, t2 - t1);
          const nextPps = Math.max(MIN_PPS, Math.min(MAX_PPS, (vp.clientWidth * 0.92) / span));
          setPps(Number(nextPps.toFixed(2)));
          requestAnimationFrame(() => {
            if (viewportRef.current) {
              viewportRef.current.scrollLeft = Math.max(0, t1 * nextPps);
              setScrollLeft(viewportRef.current.scrollLeft);
            }
          });
        }
        return;
      }

      if (d.kind === 'move') {
        const finalState = d.preview;
        if (!d.moved || !finalState || finalState === d.baseSeq) return;
        const placedIds =
          d.mode === 'duplicate'
            ? d.clipIds.map((id) => d.dupIdMap.get(id)).filter((id): id is string => Boolean(id))
            : d.clipIds;
        const resolved =
          d.mode === 'insert'
            ? opInsertClips(finalState, placedIds)
            : opOverwriteClips(finalState, placedIds);
        onReplaceSilent(() => d.baseSeq);
        onCommitSequence(() => resolved);
        if (d.mode === 'duplicate' && placedIds.length > 0) onSelectClips(placedIds);
        return;
      }

      if (d.kind === 'track_shift') {
        const finalState = latestSeqRef.current;
        if (finalState !== d.baseSeq) {
          onReplaceSilent(() => d.baseSeq);
          onCommitSequence(() => opOverwriteClips(finalState, d.clipIds));
        }
        return;
      }

      if (
        d.kind === 'trim' ||
        d.kind === 'rolling' ||
        d.kind === 'slip' ||
        d.kind === 'slide' ||
        d.kind === 'keyframe' ||
        d.kind === 'work_in' ||
        d.kind === 'work_out'
      ) {
        const finalState = latestSeqRef.current;
        if (finalState !== d.baseSeq) {
          onReplaceSilent(() => d.baseSeq);
          onCommitSequence(() => finalState);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [
    canvasDuration,
    clientXToTime,
    onCommitSequence,
    onReplaceSilent,
    onSeek,
    onSelectClips,
    pps,
    selectedClipIds,
    sequenceDuration,
    snapTime,
    trackAtClientY,
    trackLayout.rows,
    useHours,
  ]);

  // Dynamic crisp Time Ruler ticks based on pixelsPerSecond
  const rulerTicks = useMemo(() => {
    const steps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const majorStep = steps.find((s) => s * pps >= 76) ?? 300;
    const minorCount = majorStep >= 10 ? 5 : 4;
    const ticks: Array<{ time: number; x: number; major: boolean; label?: string }> = [];
    const totalMinor = Math.ceil(canvasDuration / (majorStep / minorCount));
    for (let i = 0; i <= totalMinor; i++) {
      const t = Number(((i * majorStep) / minorCount).toFixed(3));
      if (t > canvasDuration) break;
      const isMajor = i % minorCount === 0;
      ticks.push({
        time: t,
        x: t * pps,
        major: isMajor,
        label: isMajor ? formatTimecode(t, useHours) : undefined,
      });
    }
    return ticks;
  }, [canvasDuration, pps, useHours]);

  // Track controls handlers
  const updateTrack = (trackId: string, patch: Partial<TrackState>) => {
    onCommitSequence((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
    }));
  };

  const handleAddTrack = (kind: 'video' | 'audio') => {
    onCommitSequence((prev) => {
      const prefix = kind === 'video' ? 'V' : 'A';
      const used = new Set(prev.tracks.map((t) => t.id));
      let nextNum = prev.tracks.filter((t) => t.kind === kind).length + 1;
      while (used.has(`${prefix}${nextNum}`)) nextNum += 1;
      const id = `${prefix}${nextNum}`;
      const newTrack: TrackState = {
        id,
        name: id,
        kind,
        locked: false,
        visible: true,
        muted: false,
        solo: false,
        syncLock: true,
        targeted: false,
        height: 44,
      };
      if (kind === 'video') {
        // Insert just below C1 (top of video stack)
        const c1Idx = prev.tracks.findIndex((t) => t.kind === 'captions');
        const copy = [...prev.tracks];
        copy.splice(c1Idx >= 0 ? c1Idx + 1 : 0, 0, newTrack);
        return { ...prev, tracks: copy };
      }
      return { ...prev, tracks: [...prev.tracks, newTrack] };
    });
  };

  const handleDeleteTrack = (trackId: string) => {
    if (BUILT_IN_TRACK_IDS.has(trackId)) return;
    const track = sequence.tracks.find((t) => t.id === trackId);
    const removed = sequence.clips.filter((c) => c.trackId === trackId).length;
    onCommitSequence((prev) => ({
      ...prev,
      tracks: prev.tracks.filter((t) => t.id !== trackId),
      clips: prev.clips.filter((c) => c.trackId !== trackId),
    }));
    onSelectClips(selectedClipIds.filter((id) => sequence.clips.find((c) => c.id === id)?.trackId !== trackId));
    showToast(
      `Deleted track ${track?.name ?? trackId}${removed ? ` and ${removed} clip${removed === 1 ? '' : 's'}` : ''} — Ctrl+Z to undo`
    );
  };

  // Smart Silence Remover applied to V1 (+ linked A1)
  const proposedRemovals = useMemo<TimeInterval[]>(() => {
    if (!primaryAnalysis) return [];
    const list: TimeInterval[] = [...primaryAnalysis.silences];
    if (includeBlacks) list.push(...primaryAnalysis.blacks);
    if (includeFreezes) list.push(...primaryAnalysis.freezes);
    return list;
  }, [primaryAnalysis, includeBlacks, includeFreezes]);

  const silencePreview = useMemo(() => {
    if (!primaryMeta || primaryMeta.duration <= 0) {
      return { segments: [], removedSeconds: 0, removedCount: 0 };
    }
    return computeKeptSegmentsExcluding(primaryMeta.duration, proposedRemovals, paddingSec);
  }, [paddingSec, primaryMeta, proposedRemovals]);

  const handleApplySilenceCut = () => {
    if (!primaryMeta || silencePreview.removedCount === 0) return;
    onCommitSequence((prev) => {
      const kept = silencePreview.segments;
      const nonPrimary = prev.clips.filter(
        (c) => c.mediaJobId !== primaryMeta.jobId || (c.trackId !== 'V1' && c.trackId !== 'A1')
      );
      const newClips: TimelineClip[] = [];
      let cursor = 0;
      const ts = Date.now();
      kept.forEach((seg, idx) => {
        const dur = Number((seg.end - seg.start).toFixed(3));
        const linkId = primaryMeta.hasAudio ? `sil-link-${ts}-${idx}` : null;
        if (primaryMeta.mediaType !== 'audio') {
          newClips.push({
            id: `sil-v-${ts}-${idx}`,
            name: `${primaryMeta.originalName} #${idx + 1}`,
            kind: 'video',
            trackId: 'V1',
            mediaJobId: primaryMeta.jobId,
            mediaDuration: primaryMeta.duration,
            linkGroupId: linkId,
            timelineStart: Number(cursor.toFixed(3)),
            sourceIn: seg.start,
            sourceOut: seg.end,
            speed: 1,
            opacity: 100,
            opacityKeyframes: [],
            volumeDb: 0,
            volumeKeyframes: [],
            transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
            transitionIn: { type: 'none', duration: 0 },
            transitionOut: { type: 'none', duration: 0 },
            labelColor: 'cerulean',
            disabled: false,
          });
        }
        if (primaryMeta.hasAudio) {
          newClips.push({
            id: `sil-a-${ts}-${idx}`,
            name: `${primaryMeta.originalName} #${idx + 1}`,
            kind: 'audio',
            trackId: 'A1',
            mediaJobId: primaryMeta.jobId,
            mediaDuration: primaryMeta.duration,
            linkGroupId: linkId,
            timelineStart: Number(cursor.toFixed(3)),
            sourceIn: seg.start,
            sourceOut: seg.end,
            speed: 1,
            opacity: 100,
            opacityKeyframes: [],
            volumeDb: 0,
            volumeKeyframes: [],
            transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
            transitionIn: { type: 'none', duration: 0 },
            transitionOut: { type: 'none', duration: 0 },
            labelColor: 'forest',
            disabled: false,
          });
        }
        cursor += dur;
      });
      return { ...prev, clips: [...nonPrimary, ...newClips] };
    });
    showToast(
      `Removed ${silencePreview.removedCount} silence gap(s) (−${silencePreview.removedSeconds.toFixed(1)}s). Press Ctrl+Z to undo.`
    );
  };

  // Context Menu helper: compute empty gap around clickTime on a track
  const findEmptyGap = (trackId: string, clickTime: number): { start: number; end: number } => {
    const trackClips = sequence.clips
      .filter((c) => c.trackId === trackId)
      .sort((a, b) => a.timelineStart - b.timelineStart);
    let start = 0;
    let end = 0;
    for (const c of trackClips) {
      if (getClipEnd(c) <= clickTime + 0.01) {
        start = Math.max(start, getClipEnd(c));
      } else if (c.timelineStart >= clickTime - 0.01) {
        end = c.timelineStart;
        break;
      }
    }
    return { start, end };
  };

  const addShapeAt = (shape: 'rectangle' | 'ellipse', time: number, trackId: string) => {
    const createdId = `shape-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    onCommitSequence((prev) => opAddShapeClip(prev, time, shape, { trackId, id: createdId }).state);
    onSelectClips([createdId]);
    onSeek(Number((time + 0.3).toFixed(2)));
    showToast(`${shape === 'ellipse' ? 'Ellipse' : 'Rectangle'} added on ${trackId} — style it in Effect Controls › Shape`);
  };

  // Handle clicking on empty track lane
  const handleLanePointerDown = (e: React.PointerEvent, track: TrackState) => {
    if (e.button !== 0 || disabled) return;
    onFocus();
    const clickTime = clientXToTime(e.clientX);

    if (activeTool === 'hand') {
      const vp = viewportRef.current;
      if (!vp) return;
      dragRef.current = {
        kind: 'hand_pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startScrollLeft: vp.scrollLeft,
        startScrollTop: vp.scrollTop,
      };
      return;
    }

    if (activeTool === 'zoom') {
      const vp = viewportRef.current;
      if (!vp) return;
      if (e.altKey) {
        setPps((prev) => Number(Math.max(MIN_PPS, prev * 0.72).toFixed(2)));
        return;
      }
      const rect = vp.getBoundingClientRect();
      const sx = e.clientX - rect.left + vp.scrollLeft;
      const sy = e.clientY - rect.top + vp.scrollTop - RULER_HEIGHT;
      dragRef.current = {
        kind: 'zoom_box',
        startX: sx,
        startY: sy,
        curX: sx,
        curY: sy,
        additive: false,
      };
      // If user just clicks without dragging, zoom in centered on cursor
      const onQuickUp = (upEvt: PointerEvent) => {
        window.removeEventListener('pointerup', onQuickUp);
        if (Math.abs(upEvt.clientX - e.clientX) < 6 && Math.abs(upEvt.clientY - e.clientY) < 6) {
          setPps((prev) => {
            const next = Number(Math.min(MAX_PPS, prev * 1.4).toFixed(2));
            requestAnimationFrame(() => {
              if (viewportRef.current) {
                const targetScroll = Math.max(0, clickTime * next - viewportRef.current.clientWidth * 0.45);
                viewportRef.current.scrollLeft = targetScroll;
                setScrollLeft(targetScroll);
              }
            });
            return next;
          });
        }
      };
      window.addEventListener('pointerup', onQuickUp);
      return;
    }

    if (activeTool === 'rectangle' || activeTool === 'ellipse') {
      if (track.kind !== 'video') {
        showToast('Shapes go on a video track — click a V track, or drag in the Program Monitor.');
        return;
      }
      if (track.locked) {
        showToast(`Track ${track.name} is locked.`);
        return;
      }
      addShapeAt(activeTool, snapTime(clickTime).time, track.id);
      return;
    }

    if (activeTool === 'type') {
      const s = snapTime(clickTime);
      const createdId = `title-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      onCommitSequence((prev) => opAddTitleClip(prev, s.time, 'New Title', 4, createdId).state);
      onSelectClips([createdId]);
      onSeek(Number((s.time + 0.3).toFixed(2)));
      showToast('Title Graphic added on V3 — edit text in Effect Controls');
      return;
    }

    if (activeTool === 'razor' && e.shiftKey) {
      const s = snapTime(clickTime);
      onCommitSequence((prev) => opRazorSplit(prev, s.time, { allTracks: true }));
      return;
    }

    if (activeTool === 'select') {
      const vp = viewportRef.current;
      if (!vp) return;
      if (!e.shiftKey) onSelectClips([]);
      const rect = vp.getBoundingClientRect();
      const sx = e.clientX - rect.left + vp.scrollLeft;
      const sy = e.clientY - rect.top + vp.scrollTop - RULER_HEIGHT;
      dragRef.current = {
        kind: 'marquee',
        startX: sx,
        startY: sy,
        curX: sx,
        curY: sy,
        additive: e.shiftKey,
      };
      onSeek(clickTime);
      return;
    }

    if (activeTool === 'track_forward' || activeTool === 'track_backward') {
      const dir = activeTool === 'track_forward' ? 'forward' : 'backward';
      const ids = opSelectTrackDirection(sequence, clickTime, dir, e.shiftKey ? track.id : undefined);
      onSelectClips(ids);
      return;
    }

    onSeek(clickTime);
  };

  // Handle clicking on a clip body
  const handleClipPointerDown = (
    e: React.PointerEvent,
    clip: TimelineClip,
    track: TrackState,
    trackTop: number
  ) => {
    if (e.button !== 0 || disabled) return;
    e.stopPropagation();
    onFocus();

    if (activeTool === 'hand') {
      const vp = viewportRef.current;
      if (!vp) return;
      dragRef.current = {
        kind: 'hand_pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startScrollLeft: vp.scrollLeft,
        startScrollTop: vp.scrollTop,
      };
      return;
    }

    if (activeTool === 'zoom') {
      setPps((prev) =>
        Number(
          Math.max(MIN_PPS, Math.min(MAX_PPS, prev * (e.altKey ? 0.72 : 1.4))).toFixed(2)
        )
      );
      return;
    }

    if (activeTool === 'type') {
      const clickTime = snapTime(clientXToTime(e.clientX)).time;
      const createdId = `title-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      onCommitSequence((prev) => opAddTitleClip(prev, clickTime, 'New Title', 4, createdId).state);
      onSelectClips([createdId]);
      onSeek(Number((clickTime + 0.3).toFixed(2)));
      return;
    }

    if (track.locked) {
      showToast(`Track ${track.name} is locked.`);
      return;
    }

    const clickTime = clientXToTime(e.clientX);

    if (activeTool === 'razor') {
      const s = snapTime(clickTime);
      onCommitSequence((prev) =>
        opRazorSplit(prev, s.time, e.shiftKey ? { allTracks: true } : { clipId: clip.id })
      );
      return;
    }

    if (activeTool === 'track_forward' || activeTool === 'track_backward') {
      const dir = activeTool === 'track_forward' ? 'forward' : 'backward';
      const anchorTime = dir === 'forward' ? clip.timelineStart : getClipEnd(clip);
      const ids = opSelectTrackDirection(sequence, anchorTime, dir, e.shiftKey ? clip.trackId : undefined);
      onSelectClips(ids);
      if (ids.length > 0) {
        const minOriginStart = Math.min(
          ...sequence.clips.filter((c) => ids.includes(c.id)).map((c) => c.timelineStart)
        );
        dragRef.current = {
          kind: 'track_shift',
          baseSeq: sequence,
          clipIds: ids,
          startClientX: e.clientX,
          minOriginStart,
        };
      }
      return;
    }

    if (activeTool === 'slip') {
      onSelectClips([clip.id]);
      dragRef.current = {
        kind: 'slip',
        baseSeq: sequence,
        clipId: clip.id,
        startClientX: e.clientX,
      };
      return;
    }

    if (activeTool === 'slide') {
      onSelectClips([clip.id]);
      dragRef.current = {
        kind: 'slide',
        baseSeq: sequence,
        clipId: clip.id,
        startClientX: e.clientX,
      };
      return;
    }

    if (activeTool === 'pen') {
      onSelectClips([clip.id]);
      const prop: 'opacity' | 'volume' = clip.kind === 'audio' ? 'volume' : 'opacity';
      const clipLeftPx = clip.timelineStart * pps;
      const clipTopPx = trackTop + 14; // below 14px clip header bar
      const clipHeightPx = Math.max(16, track.height - 18);
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const xInClip = e.clientX - rect.left + vp.scrollLeft - clipLeftPx;
      const yInClip = e.clientY - rect.top + vp.scrollTop - RULER_HEIGHT - clipTopPx;
      const localTime = Math.max(0, xInClip / pps);
      const normY = Math.max(0, Math.min(1, yInClip / clipHeightPx));
      const val = prop === 'opacity' ? normYToOpacity(normY) : normYToDb(normY);
      onCommitSequence((prev) => opUpsertKeyframe(prev, clip.id, prop, localTime, val));
      return;
    }

    // Default / Selection Tool (V)
    const alreadySel = selectedClipIds.includes(clip.id);
    let nextSelected: string[];
    if (e.shiftKey) {
      nextSelected = alreadySel
        ? selectedClipIds.filter((id) => id !== clip.id)
        : [...selectedClipIds, clip.id];
    } else if (alreadySel) {
      nextSelected = selectedClipIds;
    } else {
      nextSelected = [clip.id];
    }
    onSelectClips(nextSelected);

    if (activeTool === 'select') {
      dragRef.current = {
        kind: 'move',
        baseSeq: sequence,
        clipIds: nextSelected,
        anchorClipId: clip.id,
        anchorOriginTrackId: clip.trackId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        anchorStartTime: clip.timelineStart,
        anchorDuration: getClipDuration(clip),
        mode: e.altKey ? 'duplicate' : e.ctrlKey || e.metaKey ? 'insert' : 'overwrite',
        dupIdMap: new Map(),
        moved: false,
        preview: null,
      };
    }
  };

  // Edge handle pointer down (V Standard Trim, B Ripple Edit, N Rolling Edit, R Rate Stretch)
  const handleEdgePointerDown = (
    e: React.PointerEvent,
    clip: TimelineClip,
    track: TrackState,
    edge: 'in' | 'out'
  ) => {
    if (e.button !== 0 || disabled || track.locked) return;
    e.stopPropagation();
    onFocus();
    onSelectClips([clip.id]);

    if (activeTool === 'rolling') {
      const partner = findRollingPartner(clip, edge);
      if (!partner) {
        showToast('Rolling Edit (N) requires two adjacent clips touching at the cut boundary.');
        return;
      }
      const leftId = edge === 'in' ? partner.id : clip.id;
      const rightId = edge === 'in' ? clip.id : partner.id;
      const cutTime = edge === 'in' ? clip.timelineStart : getClipEnd(clip);
      dragRef.current = {
        kind: 'rolling',
        baseSeq: sequence,
        leftClipId: leftId,
        rightClipId: rightId,
        startClientX: e.clientX,
        originCutTime: cutTime,
      };
      return;
    }

    const mode: 'standard' | 'ripple' | 'rate' =
      activeTool === 'ripple'
        ? 'ripple'
        : activeTool === 'rate_stretch'
        ? 'rate'
        : 'standard';

    dragRef.current = {
      kind: 'trim',
      mode,
      edge,
      baseSeq: sequence,
      clipId: clip.id,
      startClientX: e.clientX,
      originEdgeTime: edge === 'in' ? clip.timelineStart : getClipEnd(clip),
    };
  };

  // Context menu action helpers
  const speedModalClip = speedModalClipId
    ? sequence.clips.find((c) => c.id === speedModalClipId) ?? null
    : null;

  const cursorClass =
    activeTool === 'razor'
      ? 'cursor-crosshair'
      : activeTool === 'hand'
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool === 'zoom'
      ? 'cursor-zoom-in'
      : activeTool === 'type'
      ? 'cursor-text'
      : activeTool === 'rectangle' || activeTool === 'ellipse'
      ? 'cursor-crosshair'
      : 'cursor-default';

  // Bottom Premiere Pro Zoom Scrollbar metrics
  const thumbLeftFrac = Math.min(1, scrollLeft / Math.max(1, timelineWidthPx));
  const thumbWidthFrac = Math.max(0.06, Math.min(1, viewportWidth / Math.max(1, timelineWidthPx)));

  const anySoloAudio = sequence.tracks.some((t) => t.kind === 'audio' && t.solo);

  return (
    <section
      onMouseDown={onFocus}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // OS file drop fallback
        if (e.dataTransfer.types.includes('application/x-mp4studio-job')) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) onFilesDropped(files);
      }}
      className={`pr-panel flex min-h-0 flex-1 overflow-hidden select-none ${
        isFocused ? 'pr-panel-focused' : ''
      }`}
    >
      {/* 1. Authentic 12-Tool Adobe Premiere Pro Vertical Tools Panel */}
      <PremiereToolsPanel
        activeTool={activeTool}
        disabled={disabled}
        onSelectTool={onSelectTool}
      />

      {/* 2. Main Multi-Track Sequence Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Timeline Header Bar */}
        <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 border-b border-[#2b2b2b] bg-[#252525] px-2.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`truncate font-medium ${isFocused ? 'text-[#4EA1FF]' : 'text-[#cccccc]'}`}>
              Sequence 01
            </span>
            <span className="font-mono text-[10px] text-[#7c7c7c]">
              {formatTimecode(sequenceDuration, useHours)}
            </span>

            <span className="mx-1 h-3.5 w-px bg-[#383838]" />

            {/* Snap Toggle (S) */}
            <button
              type="button"
              onClick={() =>
                onCommitSequence((prev) => ({ ...prev, snapEnabled: !prev.snapEnabled }))
              }
              title="Snap in Timeline (S)"
              className={`inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] transition ${
                sequence.snapEnabled
                  ? 'bg-[#2680EB]/25 text-[#4EA1FF]'
                  : 'text-[#8c8c8c] hover:text-white'
              }`}
            >
              <Magnet className="h-3 w-3" />
              <span className="hidden lg:inline">Snap</span>
            </button>

            {/* Linked Selection Toggle */}
            <button
              type="button"
              onClick={() =>
                onCommitSequence((prev) => ({
                  ...prev,
                  linkedSelection: !prev.linkedSelection,
                }))
              }
              title="Linked Selection — Move/Cut Linked Video & Audio Together"
              className={`inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] transition ${
                sequence.linkedSelection
                  ? 'bg-[#2680EB]/25 text-[#4EA1FF]'
                  : 'text-[#8c8c8c] hover:text-white'
              }`}
            >
              <Link2 className="h-3 w-3" />
              <span className="hidden lg:inline">Linked</span>
            </button>

            {/* Add Marker (M) */}
            <button
              type="button"
              disabled={disabled}
              onClick={onAddMarkerAtPlayhead}
              title="Add Sequence Marker at Playhead (M)"
              className="inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] text-[#cccccc] hover:bg-[#333333] hover:text-white disabled:opacity-35"
            >
              <Bookmark className="h-3 w-3 text-emerald-400" />
              <span className="hidden xl:inline">Marker</span>
            </button>

            {/* Timeline Display Settings (wrench) */}
            <TimelineDisplayMenu
              settings={display}
              onChange={setDisplay}
              onTrackHeights={(mode) => onCommitSequence((prev) => opSetAllTrackHeights(prev, mode))}
            />

            {/* Split All / Selected at Playhead */}
            <button
              type="button"
              disabled={disabled || sequence.clips.length === 0}
              onClick={() =>
                onCommitSequence((prev) => opRazorSplit(prev, currentTime, { allTracks: true }))
              }
              title="Add Edit to All Tracks at the playhead (Ctrl+Shift+K) · Ctrl+K cuts only the targeted tracks"
              className="inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] text-[#cccccc] hover:bg-[#333333] hover:text-white disabled:opacity-35"
            >
              <Scissors className="h-3 w-3" />
              <span className="hidden xl:inline">Cut</span>
            </button>

            {/* Smart Silence Remover Drawer Toggle */}
            <button
              type="button"
              disabled={disabled || !primaryMeta}
              onClick={onToggleSilenceDrawer}
              title="Smart Silence & Dead-Air Remover"
              className={`inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[10px] transition disabled:opacity-35 ${
                showSilenceDrawer
                  ? 'bg-rose-500/25 text-rose-300'
                  : primaryAnalysis && primaryAnalysis.silences.length > 0
                  ? 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                  : 'text-[#8c8c8c] hover:text-white'
              }`}
            >
              <VolumeX className="h-3 w-3" />
              <span>Silences ({primaryAnalysis?.silences.length ?? 0})</span>
            </button>

            {/* Work Area In/Out Badge */}
            {(sequence.workAreaIn !== null || sequence.workAreaOut !== null) && (
              <button
                type="button"
                onClick={() =>
                  onCommitSequence((prev) => ({
                    ...prev,
                    workAreaIn: null,
                    workAreaOut: null,
                  }))
                }
                title="Clear In/Out Work Area (Alt+X)"
                className="inline-flex items-center gap-1 rounded-[2px] bg-[#2680EB]/20 px-1.5 py-0.5 font-mono text-[9px] text-[#7ec2ff] hover:bg-[#2680EB]/35"
              >
                I/O {formatTimecode(sequence.workAreaIn ?? 0, useHours)}–
                {formatTimecode(sequence.workAreaOut ?? sequenceDuration, useHours)} ×
              </button>
            )}
          </div>

          {/* Right side: playhead timecode — click it to type a time */}
          <div className="flex shrink-0 items-center gap-2">
            <TimecodeField
              time={currentTime}
              fps={sequenceFps}
              useHours={useHours}
              onCommit={(t) => onSeek(Number(t.toFixed(3)))}
              className="text-[11px]"
            />
          </div>
        </div>

        {/* Inline Notice / Toast */}
        {notice && (
          <div className="shrink-0 border-b border-[#2680EB]/40 bg-[#1a2b40] px-3 py-1 text-[10px] text-[#9ed0ff]">
            {notice}
          </div>
        )}

        {/* Collapsible Smart Silence Remover Drawer */}
        {showSilenceDrawer && primaryMeta && (
          <div className="shrink-0 border-b border-[#2b2b2b] bg-[#1e1e1e] px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-rose-300">Smart Silence Remover (V1+A1)</span>
                <label className="flex items-center gap-1 text-[10px] text-[#b4b4b4]">
                  Noise
                  <input
                    type="number"
                    min={-60}
                    max={-15}
                    value={noiseDb}
                    onChange={(e) => setNoiseDb(Number(e.target.value))}
                    className="w-12 rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 font-mono text-[10px] text-white"
                  />
                  dB
                </label>
                <label className="flex items-center gap-1 text-[10px] text-[#b4b4b4]">
                  Min
                  <input
                    type="number"
                    min={0.2}
                    max={5}
                    step={0.1}
                    value={minSilenceSec}
                    onChange={(e) => setMinSilenceSec(Number(e.target.value))}
                    className="w-12 rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 font-mono text-[10px] text-white"
                  />
                  s
                </label>
                <label className="flex items-center gap-1 text-[10px] text-[#b4b4b4]">
                  Pad
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={paddingSec}
                    onChange={(e) => setPaddingSec(Number(e.target.value))}
                    className="w-12 rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 font-mono text-[10px] text-white"
                  />
                  s
                </label>
                <label className="flex items-center gap-1 text-[10px] text-[#b4b4b4]">
                  <input
                    type="checkbox"
                    checked={includeBlacks}
                    onChange={(e) => setIncludeBlacks(e.target.checked)}
                  />
                  Blacks ({primaryAnalysis?.blacks.length ?? 0})
                </label>
                <label className="flex items-center gap-1 text-[10px] text-[#b4b4b4]">
                  <input
                    type="checkbox"
                    checked={includeFreezes}
                    onChange={(e) => setIncludeFreezes(e.target.checked)}
                  />
                  Freezes ({primaryAnalysis?.freezes.length ?? 0})
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={detectingSilence || isAnalyzing}
                  onClick={async () => {
                    setDetectingSilence(true);
                    try {
                      await onRedetectSilences(noiseDb, minSilenceSec);
                    } finally {
                      setDetectingSilence(false);
                    }
                  }}
                  className="rounded-[2px] border border-[#3a3a3a] bg-[#2b2b2b] px-2 py-0.5 text-[10px] text-[#dddddd] hover:bg-[#383838] disabled:opacity-40"
                >
                  {detectingSilence ? 'Scanning...' : 'Re-scan'}
                </button>
                <button
                  type="button"
                  disabled={silencePreview.removedCount === 0}
                  onClick={handleApplySilenceCut}
                  className="rounded-[2px] bg-rose-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500 disabled:opacity-40"
                >
                  Cut {silencePreview.removedCount} Gaps (−{silencePreview.removedSeconds.toFixed(1)}s)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 3. Main Multi-Track Body: Fixed Track Headers Left + Scrollable Lanes Canvas Right */}
        <div className="flex min-h-0 flex-1 overflow-hidden bg-[#161616]">
          {/* Left Fixed Track Header Column */}
          <div
            style={{ width: TRACK_HEADER_WIDTH }}
            className="flex shrink-0 flex-col border-r border-[#2b2b2b] bg-[#1e1e1e]"
          >
            {/* Corner spacer aligned with Time Ruler */}
            <div
              style={{ height: RULER_HEIGHT }}
              className="flex shrink-0 items-center justify-between border-b border-[#2c2c2c] bg-[#212121] px-2 text-[9px] text-[#7c7c7c]"
            >
              <span>TRACKS</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleAddTrack('video')}
                  title="Add Video Track"
                  className="inline-flex items-center rounded-[2px] bg-[#2c2c2c] px-1 py-[1px] text-[9px] text-[#cccccc] hover:bg-[#2680EB] hover:text-white"
                >
                  <Plus className="h-2.5 w-2.5" />V
                </button>
                <button
                  type="button"
                  onClick={() => handleAddTrack('audio')}
                  title="Add Audio Track"
                  className="inline-flex items-center rounded-[2px] bg-[#2c2c2c] px-1 py-[1px] text-[9px] text-[#cccccc] hover:bg-[#2F8F6B] hover:text-white"
                >
                  <Plus className="h-2.5 w-2.5" />A
                </button>
              </div>
            </div>

            {/* Vertically synced Track Header rows */}
            <div
              ref={headersScrollRef}
              className="min-h-0 flex-1 overflow-hidden"
            >
              <div style={{ height: trackLayout.totalHeight }} className="relative">
                {trackLayout.rows.map(({ track, top, height }, idx) => (
                  <div key={track.id}>
                    {idx === trackLayout.firstAudioIdx && idx > 0 && (
                      <div
                        style={{ top: top - 4, height: 4 }}
                        className="absolute right-0 left-0 bg-[#111111]"
                      />
                    )}
                    <div
                      style={{ top, height }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setTrackMenu({ trackId: track.id, x: e.clientX, y: e.clientY });
                      }}
                      className="absolute right-0 left-0 flex items-center justify-between border-b border-[#2a2a2a] bg-[#202020] px-1.5 text-[10px]"
                    >
                      <div className="flex items-center gap-1">
                        {/* Track Target Badge (Premiere Blue) */}
                        {renamingTrackId === track.id ? (
                          <input
                            autoFocus
                            defaultValue={track.name}
                            maxLength={24}
                            aria-label={`Rename track ${track.id}`}
                            onFocus={(e) => e.currentTarget.select()}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') e.currentTarget.blur();
                              if (e.key === 'Escape') {
                                e.currentTarget.value = track.name;
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => {
                              const name = e.currentTarget.value.trim().slice(0, 24) || track.id;
                              setRenamingTrackId(null);
                              if (name !== track.name) updateTrack(track.id, { name });
                            }}
                            className="h-5 w-[62px] rounded-[2px] border border-[#2680EB] bg-[#161616] px-1 font-mono text-[10px] text-white outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { targeted: !track.targeted })}
                            onDoubleClick={() => setRenamingTrackId(track.id)}
                            title={`${track.name}: click to target (Ctrl+K, Q/W, ↑/↓, D act on targeted tracks) · double-click or right-click to rename`}
                            className={`flex h-5 max-w-[62px] min-w-7 items-center justify-center rounded-[2px] px-1 font-mono text-[10px] font-semibold transition ${
                              track.targeted
                                ? 'bg-[#2680EB] text-white'
                                : 'bg-[#2c2c2c] text-[#8c8c8c] hover:text-white'
                            }`}
                          >
                            <span className="truncate">{track.name}</span>
                          </button>
                        )}

                        {/* Track Lock */}
                        <button
                          type="button"
                          onClick={() => updateTrack(track.id, { locked: !track.locked })}
                          title={track.locked ? `Unlock ${track.name}` : `Lock ${track.name}`}
                          className={`flex h-5 w-5 items-center justify-center rounded-[2px] transition ${
                            track.locked
                              ? 'bg-amber-500/20 text-amber-400'
                              : 'text-[#6e6e6e] hover:bg-[#2f2f2f] hover:text-[#cccccc]'
                          }`}
                        >
                          {track.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                        </button>

                        {/* Sync Lock */}
                        <button
                          type="button"
                          onClick={() => updateTrack(track.id, { syncLock: !track.syncLock })}
                          title={`Toggle Sync Lock (${track.name})`}
                          className={`flex h-5 w-4 items-center justify-center rounded-[2px] font-mono text-[8px] transition ${
                            track.syncLock
                              ? 'text-[#4EA1FF]'
                              : 'text-[#555555] hover:text-[#999999]'
                          }`}
                        >
                          SL
                        </button>
                      </div>

                      {/* Right side controls: Eye for Video/Captions; M & S for Audio */}
                      <div className="flex items-center gap-0.5">
                        {track.kind === 'audio' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => updateTrack(track.id, { muted: !track.muted })}
                              title={`Mute ${track.name}`}
                              className={`flex h-5 w-5 items-center justify-center rounded-[2px] font-mono text-[10px] font-bold transition ${
                                track.muted
                                  ? 'bg-[#2F8F6B] text-white'
                                  : 'bg-[#2a2a2a] text-[#9b9b9b] hover:text-white'
                              }`}
                            >
                              M
                            </button>
                            <button
                              type="button"
                              onClick={() => updateTrack(track.id, { solo: !track.solo })}
                              title={`Solo ${track.name}`}
                              className={`flex h-5 w-5 items-center justify-center rounded-[2px] font-mono text-[10px] font-bold transition ${
                                track.solo
                                  ? 'bg-amber-500 text-black'
                                  : 'bg-[#2a2a2a] text-[#9b9b9b] hover:text-white'
                              }`}
                            >
                              S
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateTrack(track.id, { visible: !track.visible })}
                            title={track.visible ? `Hide ${track.name}` : `Show ${track.name}`}
                            className={`flex h-5 w-5 items-center justify-center rounded-[2px] transition ${
                              track.visible
                                ? 'text-[#cccccc] hover:bg-[#323232]'
                                : 'text-[#555555] hover:text-[#aaaaaa]'
                            }`}
                          >
                            {track.visible ? (
                              <Eye className="h-3.5 w-3.5" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {/* Resizable Track Bottom Edge */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragRef.current = {
                            kind: 'track_resize',
                            trackId: track.id,
                            startClientY: e.clientY,
                            startHeight: track.height,
                          };
                        }}
                        title="Drag to resize track height"
                        className="absolute right-0 bottom-0 left-0 h-[4px] cursor-ns-resize hover:bg-[#2680EB]/60"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Scrollable Ruler + Multi-Track Lanes */}
          <div
            ref={viewportRef}
            onScroll={(e) => {
              const target = e.currentTarget;
              setScrollLeft(target.scrollLeft);
              if (headersScrollRef.current) {
                headersScrollRef.current.scrollTop = target.scrollTop;
              }
            }}
            onWheel={(e) => {
              if (e.altKey || e.ctrlKey) {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.18 : 0.85;
                setPps((prev) =>
                  Number(Math.max(MIN_PPS, Math.min(MAX_PPS, prev * factor)).toFixed(2))
                );
              }
            }}
            className={`relative min-h-0 min-w-0 flex-1 overflow-auto bg-[#141414] ${cursorClass}`}
          >
            <div
              style={{ width: timelineWidthPx, minHeight: RULER_HEIGHT + trackLayout.totalHeight }}
              className="relative"
            >
              {/* Sticky Time Ruler */}
              <div
                style={{ height: RULER_HEIGHT }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  onFocus();
                  const t = clientXToTime(e.clientX);
                  onSeek(t);
                  dragRef.current = { kind: 'playhead' };
                }}
                className="sticky top-0 z-30 border-b border-[#2c2c2c] bg-[#1c1c1c]"
              >
                {/* Work Area In/Out Highlight Bar */}
                {(sequence.workAreaIn !== null || sequence.workAreaOut !== null) && (() => {
                  const inT = sequence.workAreaIn ?? 0;
                  const outT = sequence.workAreaOut ?? Math.max(inT + 0.5, sequenceDuration);
                  const leftPx = inT * pps;
                  const widthPx = Math.max(8, (outT - inT) * pps);
                  return (
                    <div
                      style={{ left: leftPx, width: widthPx }}
                      className="absolute top-0 bottom-0 z-10 border-x border-[#4EA1FF] bg-[#2680EB]/25"
                    >
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragRef.current = { kind: 'work_in', baseSeq: sequence };
                        }}
                        title="Drag Work Area In Point"
                        className="absolute top-0 bottom-0 left-[-4px] w-2 cursor-ew-resize hover:bg-[#4EA1FF]"
                      />
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragRef.current = { kind: 'work_out', baseSeq: sequence };
                        }}
                        title="Drag Work Area Out Point"
                        className="absolute top-0 right-[-4px] bottom-0 w-2 cursor-ew-resize hover:bg-[#4EA1FF]"
                      />
                    </div>
                  );
                })()}

                {/* Ruler Ticks */}
                {rulerTicks.map((tk, i) => (
                  <div
                    key={i}
                    style={{ left: tk.x }}
                    className="pointer-events-none absolute top-0 bottom-0"
                  >
                    <div
                      className={`absolute bottom-0 w-px ${
                        tk.major ? 'h-2.5 bg-[#666666]' : 'h-1.5 bg-[#3b3b3b]'
                      }`}
                    />
                    {tk.label && (
                      <span className="absolute top-[2px] left-1 font-mono text-[9px] text-[#8c8c8c]">
                        {tk.label}
                      </span>
                    )}
                  </div>
                ))}

                {/* Sequence Markers on Ruler */}
                {sequence.markers.map((mk) => (
                  <button
                    key={mk.id}
                    type="button"
                    style={{ left: mk.time * pps }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSeek(mk.time);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingMarker(mk);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingMarker(mk);
                    }}
                    title={`${mk.name} (${formatTimecode(mk.time, useHours)})${mk.comment ? `\n${mk.comment}` : ''}\nDouble-click to edit`}
                    className="absolute bottom-0 z-20 -translate-x-1/2 cursor-pointer transition hover:scale-125"
                  >
                    <div
                      className="h-[10px] w-[10px]"
                      style={{
                        backgroundColor: MARKER_HEX[mk.color],
                        clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)',
                      }}
                    />
                  </button>
                ))}

                {/* Playhead Blue Pentagon Scrub Handle */}
                <div
                  style={{ left: currentTime * pps }}
                  className="pointer-events-none absolute top-[1px] z-30 -translate-x-1/2"
                >
                  <div
                    className="h-[12px] w-[11px] bg-[#2680EB] shadow"
                    style={{ clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)' }}
                  />
                </div>
              </div>

              {/* Track Lanes Container */}
              <div
                style={{ height: trackLayout.totalHeight }}
                onPointerMove={(e) => {
                  if (activeTool === 'razor') {
                    const rawT = clientXToTime(e.clientX);
                    const s = snapTime(rawT);
                    const tr = trackAtClientY(e.clientY);
                    setRazorHover({ time: s.time, trackId: tr?.id ?? null, allTracks: e.shiftKey });
                  } else if (razorHover) {
                    setRazorHover(null);
                  }
                }}
                onPointerLeave={() => {
                  if (razorHover) setRazorHover(null);
                }}
                className="relative"
              >
                {/* Empty Sequence Helpful Prompt */}
                {sequence.clips.length === 0 && !binDropGhost && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                    <div className="rounded-[3px] border border-dashed border-[#343434] bg-[#1a1a1a]/90 px-4 py-2 text-center text-[11px] text-[#8c8c8c]">
                      Drop media from <span className="text-[#4EA1FF]">Project Bin</span> or drag video/audio files directly onto tracks to begin editing
                    </div>
                  </div>
                )}

                {trackLayout.rows.map(({ track, top, height }, idx) => {
                  const trackClips = sequence.clips.filter((c) => c.trackId === track.id);
                  const audioMutedEffectively =
                    track.kind === 'audio' && (track.muted || (anySoloAudio && !track.solo));

                  return (
                    <div key={track.id}>
                      {idx === trackLayout.firstAudioIdx && idx > 0 && (
                        <div
                          style={{ top: top - 4, height: 4 }}
                          className="absolute right-0 left-0 bg-[#0e0e0e]"
                        />
                      )}

                      <div
                        style={{ top, height }}
                        onPointerDown={(e) => handleLanePointerDown(e, track)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          const t = clientXToTime(e.clientX);
                          const gap = findEmptyGap(track.id, t);
                          setContextTarget({
                            kind: 'gap',
                            x: e.clientX,
                            y: e.clientY,
                            gapStart: gap.start,
                            gapEnd: gap.end,
                            clickTime: t,
                            hasClipboard,
                          });
                        }}
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes('application/x-mp4studio-job')) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'copy';
                          const jobId =
                            e.dataTransfer.getData('application/x-mp4studio-job') ||
                            Object.keys(mediaMap)[0] ||
                            '';
                          const meta = mediaMap[jobId];
                          const t = snapTime(clientXToTime(e.clientX)).time;
                          setBinDropGhost({
                            jobId,
                            trackId: track.id,
                            time: t,
                            duration: meta?.duration ?? 5,
                            label: meta?.originalName ?? 'Media Clip',
                          });
                        }}
                        onDragLeave={() => setBinDropGhost(null)}
                        onDrop={(e) => {
                          const jobId = e.dataTransfer.getData('application/x-mp4studio-job');
                          if (!jobId) return;
                          e.preventDefault();
                          e.stopPropagation();
                          const t = snapTime(clientXToTime(e.clientX)).time;
                          setBinDropGhost(null);
                          onDropBinMedia(jobId, track.id, t, e.ctrlKey || e.metaKey ? 'insert' : 'overwrite');
                        }}
                        className={`absolute right-0 left-0 border-b border-[#242424] ${
                          track.kind === 'captions'
                            ? 'bg-[#1a1826]/75'
                            : track.kind === 'audio'
                            ? 'bg-[#141716]'
                            : 'bg-[#171717]'
                        } ${track.locked ? 'opacity-60' : ''}`}
                      >
                        {/* Locked Track Subtle Diagonal Pattern */}
                        {track.locked && (
                          <div
                            className="pointer-events-none absolute inset-0 opacity-25"
                            style={{
                              backgroundImage:
                                'repeating-linear-gradient(-45deg, transparent, transparent 6px, #555 6px, #555 7px)',
                            }}
                          />
                        )}

                        {/* C1 Captions Track Rendering */}
                        {track.kind === 'captions' && track.visible && (
                          <>
                            {subtitleCues.map((cue) => {
                              const leftPx = cue.start * pps;
                              const widthPx = Math.max(8, (cue.end - cue.start) * pps);
                              return (
                                <button
                                  key={cue.id}
                                  type="button"
                                  style={{ left: leftPx, width: widthPx }}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    onSelectCaptionCue(cue);
                                  }}
                                  title={`${formatTimecode(cue.start)}–${formatTimecode(cue.end)}: ${cue.text}`}
                                  className="absolute top-[3px] bottom-[3px] z-10 overflow-hidden rounded-[2px] border border-violet-400/70 bg-violet-600/75 px-1.5 text-left text-[9px] text-white hover:bg-violet-500"
                                >
                                  <span className="block truncate">{cue.text}</span>
                                </button>
                              );
                            })}
                          </>
                        )}

                        {/* Scene & Silence Hint Markers on V1/A1 */}
                        {track.id === 'V1' &&
                          primaryAnalysis?.scenes.map((sc, i) => (
                            <div
                              key={`sc-${i}`}
                              style={{ left: sc * pps }}
                              className="pointer-events-none absolute top-0 bottom-0 w-px bg-amber-400/20"
                            />
                          ))}

                        {track.id === 'A1' &&
                          primaryAnalysis?.silences.map((sil, i) => (
                            <div
                              key={`sil-${i}`}
                              style={{
                                left: sil.start * pps,
                                width: Math.max(2, (sil.end - sil.start) * pps),
                              }}
                              className="pointer-events-none absolute top-0 bottom-0 bg-rose-500/15"
                            />
                          ))}

                        {/* Drag-from-Bin Live Ghost Preview */}
                        {binDropGhost && binDropGhost.trackId === track.id && (
                          <div
                            style={{
                              left: binDropGhost.time * pps,
                              width: Math.max(16, binDropGhost.duration * pps),
                            }}
                            className="pointer-events-none absolute top-[2px] bottom-[2px] z-20 rounded-[2px] border border-dashed border-[#4EA1FF] bg-[#2680EB]/30 px-1.5 py-0.5 text-[9px] font-medium text-[#cfe8ff]"
                          >
                            <span className="truncate">{binDropGhost.label}</span>
                          </div>
                        )}

                        {/* Multi-Track Clips */}
                        {trackClips.map((clip) => {
                          const clipDur = getClipDuration(clip);
                          const leftPx = clip.timelineStart * pps;
                          const widthPx = Math.max(10, clipDur * pps);
                          const isSelected = selectedClipIds.includes(clip.id);
                          const pal = CLIP_LABEL_COLORS[clip.labelColor] ?? CLIP_LABEL_COLORS.cerulean;
                          const clipAnalysis = clip.mediaJobId
                            ? analysesByJob[clip.mediaJobId]
                            : null;
                          const isVisuallyDimmed =
                            clip.disabled ||
                            (track.kind !== 'audio' && !track.visible) ||
                            audioMutedEffectively;

                          const rollingLeftPartner =
                            activeTool === 'rolling' ? findRollingPartner(clip, 'in') : null;
                          const rollingRightPartner =
                            activeTool === 'rolling' ? findRollingPartner(clip, 'out') : null;

                          const showKeyframes =
                            activeTool === 'pen' ||
                            (display.showKeyframes &&
                              (clip.kind === 'audio'
                                ? clip.volumeKeyframes.length > 0
                                : clip.opacityKeyframes.length > 0));

                          return (
                            <div
                              key={clip.id}
                              style={{
                                left: leftPx,
                                width: widthPx,
                                backgroundColor: pal.bg,
                                borderColor: isSelected ? pal.activeBorder : pal.border,
                              }}
                              onPointerDown={(e) => handleClipPointerDown(e, clip, track, top)}
                              onDragOver={(e) => {
                                const types = e.dataTransfer.types;
                                const isFx = types.includes(EFFECT_DRAG_MIME.effect);
                                const isTr = types.includes(EFFECT_DRAG_MIME.transition);
                                if (!isFx && !isTr) return;
                                e.stopPropagation();
                                const category = types.includes(EFFECT_DRAG_MIME.categoryAudio)
                                  ? 'audio'
                                  : types.includes(EFFECT_DRAG_MIME.categoryVideo)
                                  ? 'video'
                                  : null;
                                const fits = !category || (category === 'audio') === (clip.kind === 'audio');
                                const rect = e.currentTarget.getBoundingClientRect();
                                const edge =
                                  isTr && fits
                                    ? transitionEdgeAtDrop((e.clientX - rect.left) / Math.max(1, rect.width))
                                    : null;
                                const multi = isSelected && selectedClipIds.length > 1;
                                if (fits) {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'copy';
                                } else {
                                  e.dataTransfer.dropEffect = 'none';
                                }
                                setFxDropHint((prev) =>
                                  prev &&
                                  prev.clipId === clip.id &&
                                  prev.edge === edge &&
                                  prev.invalid === !fits &&
                                  prev.multi === multi
                                    ? prev
                                    : { clipId: clip.id, edge, category, multi, invalid: !fits }
                                );
                              }}
                              onDragLeave={(e) => {
                                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                                setFxDropHint((prev) => (prev?.clipId === clip.id ? null : prev));
                              }}
                              onDrop={(e) => {
                                setFxDropHint(null);
                                const fxType = e.dataTransfer.getData(EFFECT_DRAG_MIME.effect) as AppliedEffectType;
                                const trType = e.dataTransfer.getData(EFFECT_DRAG_MIME.transition) as TransitionType;
                                if (!fxType && !trType) return;
                                e.preventDefault();
                                e.stopPropagation();
                                // Premiere: dropping onto one of several selected clips applies to all of them
                                const targets =
                                  isSelected && selectedClipIds.length > 1 ? selectedClipIds : [clip.id];
                                const seqNow = latestSeqRef.current;
                                const fitting = (wantsAudio: boolean) =>
                                  targets.filter((id) => {
                                    const c = seqNow.clips.find((x) => x.id === id);
                                    return Boolean(c) && (c!.kind === 'audio') === wantsAudio;
                                  });
                                const onWhat = (n: number) => (n > 1 ? `${n} clips` : clip.name);
                                if (fxType) {
                                  const entry = getEffectCatalogEntry(fxType);
                                  let effect: AppliedEffectType | AppliedEffectInstance = fxType;
                                  const builtIn = e.dataTransfer.getData(EFFECT_DRAG_MIME.builtInPreset);
                                  if (builtIn) {
                                    const [kind, key = ''] = builtIn.split(':');
                                    effect = createBuiltInPresetInstance(kind === 'eq' ? 'eq' : 'look', key) ?? fxType;
                                  }
                                  const ids = fitting(entry.category === 'audio');
                                  if (ids.length === 0) {
                                    showToast(
                                      entry.category === 'audio'
                                        ? `${entry.name} is an audio effect — drop it on an audio clip`
                                        : `${entry.name} is a video effect — drop it on a video or title clip`
                                    );
                                    return;
                                  }
                                  onCommitSequence((prev) => ids.reduce((acc, id) => opAddAppliedEffect(acc, id, effect), prev));
                                  if (targets.length === 1) onSelectClips([clip.id]);
                                  showToast(`Applied ${entry.name} to ${onWhat(ids.length)}`);
                                } else {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const edge = transitionEdgeAtDrop((e.clientX - rect.left) / Math.max(1, rect.width));
                                  const durRaw = Number(e.dataTransfer.getData(EFFECT_DRAG_MIME.transitionDuration));
                                  const duration = durRaw > 0 ? durRaw : transitionDefaultDuration(trType);
                                  const ids = fitting(isAudioTransition(trType));
                                  if (ids.length === 0) {
                                    showToast(
                                      isAudioTransition(trType)
                                        ? `${transitionName(trType)} is an audio transition — drop it on an audio clip`
                                        : `${transitionName(trType)} is a video transition — drop it on a video or title clip`
                                    );
                                    return;
                                  }
                                  onCommitSequence((prev) => opApplyTransition(prev, ids, edge, trType, duration));
                                  if (targets.length === 1) onSelectClips([clip.id]);
                                  const where = edge === 'both' ? 'both ends of' : edge === 'in' ? 'the start of' : 'the end of';
                                  showToast(`${transitionName(trType)} added to ${where} ${onWhat(ids.length)}`);
                                }
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                const nextSel = isSelected ? selectedClipIds : [clip.id];
                                if (!isSelected) onSelectClips(nextSel);
                                setContextTarget({
                                  kind: 'clip',
                                  x: e.clientX,
                                  y: e.clientY,
                                  clip,
                                  selectedCount: nextSel.length,
                                  isLinked: clip.linkGroupId !== null,
                                  hasClipboard,
                                });
                              }}
                              className={`group/clip absolute top-[2px] bottom-[2px] z-10 overflow-hidden rounded-[2px] border transition-shadow ${
                                isSelected ? 'z-20 ring-1 ring-white/80' : ''
                              } ${isVisuallyDimmed ? 'opacity-40 grayscale-[45%]' : ''}`}
                            >
                              {/* Media Filmstrip / Waveform Backdrop */}
                              {clip.kind === 'video' && display.showThumbnails && clipAnalysis?.filmstripUrl && (
                                <img
                                  src={clipAnalysis.filmstripUrl}
                                  alt=""
                                  draggable={false}
                                  className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-45 mix-blend-luminosity"
                                />
                              )}
                              {clip.kind === 'audio' && display.showWaveforms && clipAnalysis?.waveformUrl && (
                                <img
                                  src={clipAnalysis.waveformUrl}
                                  alt=""
                                  draggable={false}
                                  className="pointer-events-none absolute inset-0 h-full w-full object-fill opacity-55"
                                />
                              )}

                              {/* Clip Top 14px Header Strip */}
                              <div
                                style={{ backgroundColor: pal.header }}
                                className="pointer-events-none relative z-10 flex h-[14px] items-center justify-between gap-1 px-1 text-[9px] font-medium text-white/95"
                              >
                                <span className="truncate">
                                  {clip.kind === 'text' ? 'T ' : ''}
                                  {clip.linkGroupId ? `[${clip.kind === 'audio' ? 'A' : 'V'}] ` : ''}
                                  {clip.kind === 'text' && clip.titleStyle?.text
                                    ? clip.titleStyle.text
                                    : clip.name}
                                </span>
                                <span className="flex shrink-0 items-center gap-1 font-mono text-[8px] text-white/75">
                                  {display.showClipBadges && (clip.appliedEffects?.length ?? 0) > 0 && (
                                    <span
                                      title={`${clip.appliedEffects!.length} Applied Effect(s)`}
                                      className="rounded-[2px] bg-[#9b59b6]/80 px-1 font-serif text-[8px] font-bold italic text-white"
                                    >
                                      fx
                                    </span>
                                  )}
                                  {display.showClipBadges && Math.abs(clip.speed - 1) > 0.01 && (
                                    <span className="rounded-[2px] bg-black/45 px-1 text-amber-300">
                                      {Math.round(clip.speed * 100)}%
                                    </span>
                                  )}
                                  {clip.disabled && (
                                    <span className="rounded-[2px] bg-black/50 px-1 text-rose-300">
                                      OFF
                                    </span>
                                  )}
                                </span>
                              </div>

                              {/* Transition Corner Triangles */}
                              {clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0 && (
                                <div
                                  style={{
                                    width: Math.min(widthPx / 2, Math.max(10, clip.transitionIn.duration * pps)),
                                  }}
                                  title={`Transition In: ${transitionName(clip.transitionIn.type)} (${clip.transitionIn.duration}s)`}
                                  className="pointer-events-none absolute top-[14px] bottom-0 left-0 z-10 bg-white/25"
                                  // Diagonal wedge visually matching Premiere transition
                                  data-transition-in={clip.transitionIn.type}
                                >
                                  <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                                    <polygon points="0,100 100,0 0,0" fill="rgba(255,255,255,0.28)" />
                                    <line x1="0" y1="100" x2="100" y2="0" stroke="#ffffff" strokeWidth="2" />
                                  </svg>
                                  {Math.min(widthPx / 2, clip.transitionIn.duration * pps) >= 52 && (
                                    <span className="absolute bottom-0.5 left-0.5 max-w-[calc(100%-4px)] truncate rounded-[2px] bg-black/55 px-1 text-[8px] leading-[12px] text-white/90">
                                      {transitionName(clip.transitionIn.type)}
                                    </span>
                                  )}
                                </div>
                              )}
                              {clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0 && (
                                <div
                                  style={{
                                    width: Math.min(widthPx / 2, Math.max(10, clip.transitionOut.duration * pps)),
                                  }}
                                  title={`Transition Out: ${transitionName(clip.transitionOut.type)} (${clip.transitionOut.duration}s)`}
                                  className="pointer-events-none absolute top-[14px] right-0 bottom-0 z-10"
                                >
                                  <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
                                    <polygon points="0,0 100,0 100,100" fill="rgba(255,255,255,0.28)" />
                                    <line x1="0" y1="0" x2="100" y2="100" stroke="#ffffff" strokeWidth="2" />
                                  </svg>
                                  {Math.min(widthPx / 2, clip.transitionOut.duration * pps) >= 52 && (
                                    <span className="absolute right-0.5 bottom-0.5 max-w-[calc(100%-4px)] truncate rounded-[2px] bg-black/55 px-1 text-[8px] leading-[12px] text-white/90">
                                      {transitionName(clip.transitionOut.type)}
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Effects panel drag feedback: where the transition goes / which clips get the effect */}
                              {fxDropHint &&
                                (fxDropHint.clipId === clip.id ||
                                  (fxDropHint.multi &&
                                    isSelected &&
                                    !fxDropHint.invalid &&
                                    (!fxDropHint.category || (fxDropHint.category === 'audio') === (clip.kind === 'audio')))) &&
                                (fxDropHint.invalid ? (
                                  <div className="pointer-events-none absolute inset-0 z-20 rounded-[2px] border-2 border-rose-500/80 bg-rose-500/10" />
                                ) : fxDropHint.edge ? (
                                  <>
                                    {fxDropHint.edge !== 'out' && (
                                      <div
                                        className="pointer-events-none absolute top-0 bottom-0 left-0 z-20 w-[22%] max-w-[90px] min-w-[10px] border-l-2 border-violet-300"
                                        style={{ background: 'linear-gradient(90deg, rgba(167,139,250,0.7), rgba(167,139,250,0))' }}
                                      />
                                    )}
                                    {fxDropHint.edge !== 'in' && (
                                      <div
                                        className="pointer-events-none absolute top-0 right-0 bottom-0 z-20 w-[22%] max-w-[90px] min-w-[10px] border-r-2 border-violet-300"
                                        style={{ background: 'linear-gradient(270deg, rgba(167,139,250,0.7), rgba(167,139,250,0))' }}
                                      />
                                    )}
                                  </>
                                ) : (
                                  <div className="pointer-events-none absolute inset-0 z-20 rounded-[2px] border-2 border-[#4EA1FF] bg-[#4EA1FF]/15" />
                                ))}

                              {/* Pen Tool Rubber-Band Keyframe Automation Overlay */}
                              {showKeyframes && (
                                <ClipKeyframeOverlay
                                  clip={clip}
                                  widthPx={widthPx}
                                  heightPx={Math.max(12, height - 18)}
                                  pps={pps}
                                  interactive={activeTool === 'pen' && !track.locked}
                                  onStartDragKeyframe={(kfIdx, e) => {
                                    e.stopPropagation();
                                    const prop: 'opacity' | 'volume' =
                                      clip.kind === 'audio' ? 'volume' : 'opacity';
                                    if (e.altKey) {
                                      onCommitSequence((prev) =>
                                        opDeleteKeyframe(prev, clip.id, prop, kfIdx)
                                      );
                                      return;
                                    }
                                    dragRef.current = {
                                      kind: 'keyframe',
                                      baseSeq: sequence,
                                      clipId: clip.id,
                                      property: prop,
                                      kfIndex: kfIdx,
                                      clipLeftPx: leftPx,
                                      clipTopPx: top + 14,
                                      clipHeightPx: Math.max(12, height - 18),
                                    };
                                  }}
                                />
                              )}

                              {/* Edge Handles for V (Standard), B (Ripple Yellow), N (Rolling Red), R (Rate Stretch) */}
                              {(activeTool === 'select' ||
                                activeTool === 'ripple' ||
                                activeTool === 'rolling' ||
                                activeTool === 'rate_stretch') &&
                                !track.locked && (
                                  <>
                                    <div
                                      onPointerDown={(e) => handleEdgePointerDown(e, clip, track, 'in')}
                                      title={
                                        activeTool === 'ripple'
                                          ? 'Ripple Trim In (B)'
                                          : activeTool === 'rolling'
                                          ? 'Rolling Edit Cut (N)'
                                          : activeTool === 'rate_stretch'
                                          ? 'Rate Stretch In (R)'
                                          : 'Trim Clip In Edge'
                                      }
                                      className={`absolute top-0 bottom-0 left-0 z-20 w-[7px] cursor-ew-resize transition ${
                                        activeTool === 'ripple'
                                          ? 'bg-amber-400/35 hover:bg-amber-400'
                                          : activeTool === 'rolling'
                                          ? rollingLeftPartner
                                            ? 'bg-rose-500/50 hover:bg-rose-400'
                                            : 'hover:bg-rose-500/20'
                                          : activeTool === 'rate_stretch'
                                          ? 'bg-cyan-400/30 hover:bg-cyan-400'
                                          : 'hover:bg-white/45'
                                      }`}
                                    />
                                    <div
                                      onPointerDown={(e) => handleEdgePointerDown(e, clip, track, 'out')}
                                      title={
                                        activeTool === 'ripple'
                                          ? 'Ripple Trim Out (B)'
                                          : activeTool === 'rolling'
                                          ? 'Rolling Edit Cut (N)'
                                          : activeTool === 'rate_stretch'
                                          ? 'Rate Stretch Out (R)'
                                          : 'Trim Clip Out Edge'
                                      }
                                      className={`absolute top-0 right-0 bottom-0 z-20 w-[7px] cursor-ew-resize transition ${
                                        activeTool === 'ripple'
                                          ? 'bg-amber-400/35 hover:bg-amber-400'
                                          : activeTool === 'rolling'
                                          ? rollingRightPartner
                                            ? 'bg-rose-500/50 hover:bg-rose-400'
                                            : 'hover:bg-rose-500/20'
                                          : activeTool === 'rate_stretch'
                                          ? 'bg-cyan-400/30 hover:bg-cyan-400'
                                          : 'hover:bg-white/45'
                                      }`}
                                    />
                                  </>
                                )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Marquee Select / Zoom Box Overlay */}
                {marqueeRect && (
                  <div
                    style={{
                      left: marqueeRect.left,
                      top: marqueeRect.top,
                      width: marqueeRect.width,
                      height: marqueeRect.height,
                    }}
                    className={`pointer-events-none absolute z-30 border ${
                      marqueeRect.kind === 'zoom_box'
                        ? 'border-cyan-400 bg-cyan-400/15'
                        : 'border-[#4EA1FF] bg-[#2680EB]/15'
                    }`}
                  />
                )}

                {/* Magnetic White Vertical Snap Line */}
                {snapGuideTime !== null && (
                  <div
                    style={{ left: snapGuideTime * pps }}
                    className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]"
                  />
                )}

                {/* Razor Hover Preview Line */}
                {activeTool === 'razor' && razorHover && (() => {
                  const singleRow = !razorHover.allTracks
                    ? trackLayout.rows.find((r) => r.track.id === razorHover.trackId)
                    : null;
                  return (
                    <div
                      style={{
                        left: razorHover.time * pps,
                        top: singleRow ? singleRow.top : 0,
                        height: singleRow ? singleRow.height : trackLayout.totalHeight,
                      }}
                      className="pointer-events-none absolute z-30 w-px border-l border-dashed border-rose-400"
                    />
                  );
                })()}

                {/* Vertical Playhead Line spanning all tracks */}
                <div
                  style={{ left: currentTime * pps }}
                  className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-[#2680EB] shadow-[0_0_5px_rgba(38,128,235,0.9)]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* 4. Authentic Adobe Premiere Pro Bottom Dual-Handle Zoom Scrollbar */}
        <div className="flex h-[22px] shrink-0 items-center gap-2 border-t border-[#2b2b2b] bg-[#1e1e1e] px-2 text-[10px]">
          <div style={{ width: TRACK_HEADER_WIDTH - 16 }} className="flex shrink-0 items-center justify-between text-[#8c8c8c]">
            <span className="font-mono text-[9px]">{Math.round(pps)} px/s</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPps((p) => Number(Math.max(MIN_PPS, p * 0.75).toFixed(2)))}
                title="Zoom Out (-)"
                className="rounded-[2px] p-0.5 hover:bg-[#323232] hover:text-white"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={zoomToFit}
                title="Zoom to Fit Sequence (\)"
                className="rounded-[2px] p-0.5 hover:bg-[#323232] hover:text-white"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setPps((p) => Number(Math.min(MAX_PPS, p * 1.33).toFixed(2)))}
                title="Zoom In (+)"
                className="rounded-[2px] p-0.5 hover:bg-[#323232] hover:text-white"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>
          </div>

          {/* Interactive Premiere Zoom Scrollbar Track */}
          <div
            ref={scrollbarTrackRef}
            className="relative h-[10px] flex-1 rounded-full bg-[#121212]"
          >
            <div
              style={{
                left: `${thumbLeftFrac * 100}%`,
                width: `${thumbWidthFrac * 100}%`,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                const bar = scrollbarTrackRef.current;
                if (!bar) return;
                dragRef.current = {
                  kind: 'scrollbar_pan',
                  startClientX: e.clientX,
                  barWidth: bar.clientWidth,
                  startScrollLeft: scrollLeft,
                  startPps: pps,
                  viewportWidth,
                };
              }}
              className="absolute top-0 bottom-0 cursor-grab rounded-full bg-[#454545] hover:bg-[#585858] active:cursor-grabbing"
            >
              {/* Left Circular Zoom Handle */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const bar = scrollbarTrackRef.current;
                  if (!bar) return;
                  dragRef.current = {
                    kind: 'scrollbar_left',
                    startClientX: e.clientX,
                    barWidth: bar.clientWidth,
                    startScrollLeft: scrollLeft,
                    startPps: pps,
                    viewportWidth,
                  };
                }}
                title="Drag to zoom timeline"
                className="absolute top-1/2 left-0 h-[10px] w-[10px] -translate-y-1/2 cursor-ew-resize rounded-full border border-[#1a1a1a] bg-[#8c8c8c] hover:bg-[#4EA1FF]"
              />
              {/* Right Circular Zoom Handle */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const bar = scrollbarTrackRef.current;
                  if (!bar) return;
                  dragRef.current = {
                    kind: 'scrollbar_right',
                    startClientX: e.clientX,
                    barWidth: bar.clientWidth,
                    startScrollLeft: scrollLeft,
                    startPps: pps,
                    viewportWidth,
                  };
                }}
                title="Drag to zoom timeline"
                className="absolute top-1/2 right-0 h-[10px] w-[10px] -translate-y-1/2 cursor-ew-resize rounded-full border border-[#1a1a1a] bg-[#8c8c8c] hover:bg-[#4EA1FF]"
              />
            </div>
          </div>

          {/* Active tool hint, like Premiere's status line */}
          <div
            title={PREMIERE_TOOL_INFO[activeTool].hint}
            className="hidden min-w-0 flex-[1.4] items-center gap-1.5 text-[10px] text-[#8f8f8f] md:flex"
          >
            <span className="shrink-0 rounded-[2px] bg-[#2a2a2a] px-1 font-medium text-[#d6d6d6]">
              {PREMIERE_TOOL_INFO[activeTool].label}
              {PREMIERE_TOOL_INFO[activeTool].shortcut ? ` (${PREMIERE_TOOL_INFO[activeTool].shortcut})` : ''}
            </span>
            <span className="truncate">{PREMIERE_TOOL_INFO[activeTool].hint}</span>
          </div>
        </div>
      </div>

      {/* 5. Right Premiere Stereo Audio VU Meter */}
      <div className="hidden w-[38px] shrink-0 flex-col border-l border-[#2b2b2b] bg-[#1a1a1a] px-1 py-1.5 sm:flex">
        <div className="mb-1 text-center font-mono text-[8px] uppercase text-[#787878]">dB</div>
        <div className="relative flex flex-1 items-end justify-center gap-1 rounded-[2px] bg-[#101010] p-1">
          <VuMeterBar level={audioLevels.left} peak={audioLevels.peakL} />
          <VuMeterBar level={audioLevels.right} peak={audioLevels.peakR} />
        </div>
        <div className="mt-1 flex justify-around font-mono text-[8px] text-[#787878]">
          <span>L</span>
          <span>R</span>
        </div>
      </div>

      {/* Live Drag Floating HUD */}
      {hud && (
        <div
          style={{ left: Math.min(hud.x + 14, window.innerWidth - 200), top: Math.max(8, hud.y - 28) }}
          className="pointer-events-none fixed z-50 rounded-[2px] border border-[#2680EB] bg-[#141414]/95 px-2 py-0.5 font-mono text-[10px] font-medium text-[#9ed0ff] shadow-xl"
        >
          {hud.text}
        </div>
      )}

      {/* Track header right-click menu */}
      <TrackContextMenu
        track={trackMenu ? sequence.tracks.find((t) => t.id === trackMenu.trackId) ?? null : null}
        x={trackMenu?.x ?? 0}
        y={trackMenu?.y ?? 0}
        clipCount={trackMenu ? sequence.clips.filter((c) => c.trackId === trackMenu.trackId).length : 0}
        canDelete={!!trackMenu && !BUILT_IN_TRACK_IDS.has(trackMenu.trackId)}
        onClose={() => setTrackMenu(null)}
        onRename={() => trackMenu && setRenamingTrackId(trackMenu.trackId)}
        onUpdate={(patch) => trackMenu && updateTrack(trackMenu.trackId, patch)}
        onAddTrack={handleAddTrack}
        onDelete={() => trackMenu && handleDeleteTrack(trackMenu.trackId)}
        onSelectAllOnTrack={() =>
          trackMenu && onSelectClips(sequence.clips.filter((c) => c.trackId === trackMenu.trackId).map((c) => c.id))
        }
      />

      {/* Right-Click Context Menu */}
      <ClipContextMenu
        target={contextTarget}
        onClose={() => setContextTarget(null)}
        onCut={() => {
          onCopyClips(selectedClipIds);
          onCommitSequence((prev) => opDeleteClips(prev, selectedClipIds, false));
          onSelectClips([]);
        }}
        onCopy={() => onCopyClips(selectedClipIds)}
        onPaste={onPasteAtPlayhead}
        onPasteAttributes={onOpenPasteAttributes}
        hasCopiedAttributes={hasCopiedAttributes}
        onDuplicate={() => {
          // Copies (fresh effect & keyframe ids, links kept) land right after the selection.
          const base = latestSeqRef.current;
          const sel = new Set(selectedClipIds);
          const groups = new Set(
            base.clips.filter((c) => sel.has(c.id) && c.linkGroupId).map((c) => c.linkGroupId)
          );
          const chosen = base.clips.filter(
            (c) => sel.has(c.id) || (base.linkedSelection && c.linkGroupId !== null && groups.has(c.linkGroupId))
          );
          if (chosen.length === 0) return;
          const minStart = Math.min(...chosen.map((c) => c.timelineStart));
          const maxEnd = Math.max(...chosen.map((c) => getClipEnd(c)));
          const idMap = new Map<string, string>();
          const placed = opDuplicateClips(base, selectedClipIds, maxEnd - minStart, idMap);
          const copyIds = [...idMap.entries()].filter(([k]) => !k.startsWith('link:')).map(([, v]) => v);
          if (copyIds.length === 0) return;
          onCommitSequence(() => opOverwriteClips(placed, copyIds));
          onSelectClips(copyIds);
        }}
        onDelete={(ripple) => {
          onCommitSequence((prev) => opDeleteClips(prev, selectedClipIds, ripple));
          onSelectClips([]);
        }}
        onToggleLink={() =>
          onCommitSequence((prev) => opToggleLinkClips(prev, selectedClipIds))
        }
        onOpenSpeedModal={() => {
          if (contextTarget?.kind === 'clip') setSpeedModalClipId(contextTarget.clip.id);
        }}
        onApplyTransition={(type: TransitionType) =>
          onCommitSequence((prev) =>
            opApplyTransition(prev, selectedClipIds, 'both', type, type === 'none' ? 0 : 0.5)
          )
        }
        onToggleEnable={() => {
          const idSet = new Set(selectedClipIds);
          onCommitSequence((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              idSet.has(c.id) ? { ...c, disabled: !c.disabled } : c
            ),
          }));
        }}
        onSetLabelColor={(color: ClipLabelColor) => {
          const idSet = new Set(selectedClipIds);
          onCommitSequence((prev) => ({
            ...prev,
            clips: prev.clips.map((c) => (idSet.has(c.id) ? { ...c, labelColor: color } : c)),
          }));
        }}
        onRippleDeleteGap={(start, end) =>
          onCommitSequence((prev) => opRippleDeleteGap(prev, start, end))
        }
        onAddTitleAt={(time) => {
          const newId = `title-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
          onCommitSequence((prev) => opAddTitleClip(prev, time, 'New Title', 4, newId).state);
          onSelectClips([newId]);
          onSeek(Number((time + 0.3).toFixed(2)));
        }}
      />

      {/* Speed / Duration Modal */}
      <SpeedDurationModal
        clip={speedModalClip}
        onClose={() => setSpeedModalClipId(null)}
        onApply={(newSpeed, ripple) => {
          if (!speedModalClip) return;
          onCommitSequence((prev) => {
            const oldEnd = getClipEnd(speedModalClip);
            const raw = Math.max(0.05, speedModalClip.sourceOut - speedModalClip.sourceIn);
            const oldDur = getClipDuration(speedModalClip);
            const newDur = raw / newSpeed;
            const delta = newDur - oldDur;
            const targetLink = prev.linkedSelection ? speedModalClip.linkGroupId : null;

            return {
              ...prev,
              clips: prev.clips.map((c) => {
                if (c.id === speedModalClip.id || (targetLink && c.linkGroupId === targetLink)) {
                  return { ...c, speed: newSpeed };
                }
                if (ripple && c.timelineStart >= oldEnd - 0.03) {
                  const tr = prev.tracks.find((t) => t.id === c.trackId);
                  if (tr && !tr.locked && tr.syncLock) {
                    return {
                      ...c,
                      timelineStart: Number(Math.max(0, c.timelineStart + delta).toFixed(3)),
                    };
                  }
                }
                return c;
              }),
            };
          });
        }}
      />

      {/* Marker Edit Modal */}
      <MarkerModal
        marker={editingMarker}
        onClose={() => setEditingMarker(null)}
        onSave={(updated) =>
          onCommitSequence((prev) => ({
            ...prev,
            markers: prev.markers.map((m) => (m.id === updated.id ? updated : m)),
          }))
        }
        onDelete={(id) =>
          onCommitSequence((prev) => ({
            ...prev,
            markers: prev.markers.filter((m) => m.id !== id),
          }))
        }
      />
    </section>
  );
}

/**
 * SVG Pen Tool rubber-band automation curve + interactive diamond keyframe nodes.
 */
function ClipKeyframeOverlay({
  clip,
  widthPx,
  heightPx,
  pps,
  interactive,
  onStartDragKeyframe,
}: {
  clip: TimelineClip;
  widthPx: number;
  heightPx: number;
  pps: number;
  interactive: boolean;
  onStartDragKeyframe: (kfIndex: number, e: React.PointerEvent) => void;
}) {
  const isAudio = clip.kind === 'audio';
  const kfs = isAudio ? clip.volumeKeyframes : clip.opacityKeyframes;
  const fallbackY = isAudio ? dbToNormY(clip.volumeDb) * heightPx : opacityToNormY(clip.opacity) * heightPx;

  const points: Array<{ x: number; y: number; kfIdx: number | null; label: string }> = [];
  if (kfs.length === 0) {
    points.push({ x: 0, y: fallbackY, kfIdx: null, label: '' });
    points.push({ x: widthPx, y: fallbackY, kfIdx: null, label: '' });
  } else {
    const firstY = (isAudio ? dbToNormY(kfs[0].value) : opacityToNormY(kfs[0].value)) * heightPx;
    points.push({ x: 0, y: firstY, kfIdx: null, label: '' });
    kfs.forEach((kf, idx) => {
      const x = Math.max(0, Math.min(widthPx, kf.time * pps));
      const y = (isAudio ? dbToNormY(kf.value) : opacityToNormY(kf.value)) * heightPx;
      points.push({
        x,
        y,
        kfIdx: idx,
        label: isAudio ? `${kf.value > 0 ? '+' : ''}${kf.value.toFixed(1)} dB` : `${kf.value}%`,
      });
    });
    const last = kfs[kfs.length - 1];
    const lastY = (isAudio ? dbToNormY(last.value) : opacityToNormY(last.value)) * heightPx;
    points.push({ x: widthPx, y: lastY, kfIdx: null, label: '' });
  }

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const strokeColor = isAudio ? '#fbbf24' : '#93c5fd';

  return (
    <svg
      width={widthPx}
      height={heightPx}
      className={`absolute right-0 bottom-0 left-0 z-20 overflow-visible ${
        interactive ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
      }`}
      style={{ top: 14 }}
    >
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth={interactive ? 1.8 : 1.2}
        strokeOpacity={0.95}
        points={polyline}
      />
      {points.map((p, i) =>
        p.kfIdx !== null ? (
          <g
            key={i}
            transform={`translate(${p.x}, ${p.y})`}
            onPointerDown={(e) => interactive && onStartDragKeyframe(p.kfIdx!, e)}
            className={interactive ? 'cursor-move' : ''}
          >
            <title>{`${p.label} (Drag to adjust, Alt+Click to delete)`}</title>
            <polygon
              points="0,-5 5,0 0,5 -5,0"
              fill="#ffffff"
              stroke={strokeColor}
              strokeWidth="1.5"
            />
          </g>
        ) : null
      )}
    </svg>
  );
}

function VuMeterBar({ level, peak }: { level: number; peak: number }) {
  const heightPct = Math.round(Math.max(0, Math.min(1, level)) * 100);
  const peakPct = Math.round(Math.max(0, Math.min(1, peak)) * 100);

  return (
    <div className="relative h-full w-2 overflow-hidden rounded-[1px] bg-[#1d1d1d]">
      <div
        className="absolute right-0 bottom-0 left-0 transition-all duration-75"
        style={{
          height: `${heightPct}%`,
          background:
            'linear-gradient(to top, #16a34a 0%, #22c55e 65%, #eab308 84%, #ef4444 100%)',
        }}
      />
      {peakPct > 2 && (
        <div
          className="absolute right-0 left-0 h-[2px] bg-white/85"
          style={{ bottom: `${Math.min(98, peakPct)}%` }}
        />
      )}
    </div>
  );
}
