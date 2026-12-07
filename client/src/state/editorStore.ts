import { useCallback, useState } from 'react';
import type {
  EditDecisionList,
  PlatformPreset,
  SegmentRange,
  TimeInterval,
  VideoMetadata,
} from '../types/video';

const MAX_HISTORY = 40;

/**
 * Builds a sensible initial EditDecisionList for an uploaded video.
 */
export function createInitialEdl(metadata: VideoMetadata): EditDecisionList {
  const sizeMB = metadata.fileSizeBytes / (1024 * 1024);
  let targetSizeBytes = 10 * 1024 * 1024;
  if (sizeMB < 14 && sizeMB >= 1.5) {
    targetSizeBytes = Math.round(Math.max(0.5, Number((sizeMB * 0.6).toFixed(1))) * 1024 * 1024);
  } else if (sizeMB < 1.5) {
    targetSizeBytes = Math.max(100 * 1024, Math.round(metadata.fileSizeBytes * 0.6));
  }

  return {
    segments: [{ id: 'seg-1', start: 0, end: Number(metadata.duration.toFixed(2)) }],
    resolutionPreset: 'original',
    customWidth: metadata.displayWidth,
    customHeight: metadata.displayHeight,
    preventUpscale: true,
    crop: {
      enabled: false,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      targetAspect: 'original',
      fill: 'crop',
      solidColor: '#000000',
    },
    transform: {
      rotate: 0,
      flipH: false,
      flipV: false,
      speed: 1,
    },
    effects: {
      stabilize: false,
      fadeIn: 0,
      fadeOut: 0,
      fps: null,
    },
    audio: {
      mode: metadata.hasAudio ? 'auto' : 'mute',
      normalize: false,
      denoise: false,
    },
    overlay: {
      enabled: false,
      text: '',
      position: 'bottom-right',
      fontSize: 36,
      color: '#ffffff',
      opacity: 0.85,
      boxBg: true,
    },
    subtitle: {
      enabled: false,
      fileName: null,
      style: {
        fontSize: 34,
        primaryColor: '#ffffff',
        outlineColor: '#000000',
        position: 'bottom',
        boxBg: true,
      },
    },
    output: {
      format: 'mp4',
      sizeMode: 'target_size',
      targetSizeBytes,
      strictMaxSize: true,
      crf: 23,
      useGpu: false,
      split: {
        enabled: false,
        mode: 'size',
        maxBytes: 16 * 1024 * 1024,
        maxDurationSec: 60,
        snapToMarkers: true,
      },
    },
    platformPresetId: null,
  };
}

/**
 * Applies a PlatformPreset patch cleanly onto an existing EDL without erasing user segments.
 */
export function applyPlatformPresetToEdl(
  edl: EditDecisionList,
  preset: PlatformPreset,
  metadata: VideoMetadata
): EditDecisionList {
  const p = preset.patch;
  return {
    ...edl,
    platformPresetId: preset.id,
    resolutionPreset: p.resolutionPreset,
    customWidth: p.customWidth ?? edl.customWidth,
    customHeight: p.customHeight ?? edl.customHeight,
    preventUpscale: p.preventUpscale ?? true,
    crop: {
      ...edl.crop,
      targetAspect: p.targetAspect ?? 'original',
      fill: p.fill ?? 'crop',
    },
    effects: {
      ...edl.effects,
      fps: p.fps ?? null,
    },
    audio: {
      ...edl.audio,
      mode: metadata.hasAudio ? p.audioMode : 'mute',
      normalize: p.normalizeAudio ?? edl.audio.normalize,
    },
    output: {
      ...edl.output,
      format: p.format,
      sizeMode: p.sizeMode,
      targetSizeBytes: p.targetSizeBytes ?? edl.output.targetSizeBytes,
      strictMaxSize: p.strictMaxSize ?? true,
      crf: p.crf ?? edl.output.crf,
      split: {
        ...edl.output.split,
        enabled: false,
        maxDurationSec: p.suggestSplitDurationSec ?? edl.output.split.maxDurationSec,
        maxBytes: preset.maxSizeBytes ?? edl.output.split.maxBytes,
      },
    },
  };
}

/**
 * Converts removal intervals (silences/blacks/freezes) into kept multi-segment cuts
 * with configurable padding so cuts never sound abrupt.
 */
export function computeKeptSegmentsExcluding(
  duration: number,
  removals: TimeInterval[],
  paddingSec = 0.15
): { segments: SegmentRange[]; removedSeconds: number; removedCount: number } {
  if (removals.length === 0) {
    return {
      segments: [{ id: 'seg-1', start: 0, end: Number(duration.toFixed(2)) }],
      removedSeconds: 0,
      removedCount: 0,
    };
  }

  // Shrink each removal window by padding on both sides & merge overlapping removals
  const padded: Array<{ start: number; end: number }> = [];
  for (const r of removals) {
    const s = Math.max(0, r.start + paddingSec);
    const e = Math.min(duration, r.end - paddingSec);
    if (e - s >= 0.15) {
      padded.push({ start: s, end: e });
    }
  }
  padded.sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const cur of padded) {
    const prev = merged[merged.length - 1];
    if (prev && cur.start <= prev.end + 0.05) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }

  const kept: SegmentRange[] = [];
  let cursor = 0;
  let removedSeconds = 0;

  for (const cut of merged) {
    if (cut.start - cursor >= 0.15) {
      kept.push({
        id: `seg-${kept.length + 1}`,
        start: Number(cursor.toFixed(2)),
        end: Number(cut.start.toFixed(2)),
      });
    }
    removedSeconds += cut.end - cut.start;
    cursor = cut.end;
  }

  if (duration - cursor >= 0.15) {
    kept.push({
      id: `seg-${kept.length + 1}`,
      start: Number(cursor.toFixed(2)),
      end: Number(duration.toFixed(2)),
    });
  }

  if (kept.length === 0) {
    return {
      segments: [{ id: 'seg-1', start: 0, end: Number(duration.toFixed(2)) }],
      removedSeconds: 0,
      removedCount: 0,
    };
  }

  return {
    segments: kept,
    removedSeconds: Number(removedSeconds.toFixed(2)),
    removedCount: merged.length,
  };
}

interface HistoryState {
  past: EditDecisionList[];
  present: EditDecisionList | null;
  future: EditDecisionList[];
}

/**
 * React hook managing centralized EDL state with Undo / Redo history.
 */
export function useEdlStore() {
  const [state, setState] = useState<HistoryState>({
    past: [],
    present: null,
    future: [],
  });

  const resetEdl = useCallback((next: EditDecisionList | null) => {
    setState({ past: [], present: next, future: [] });
  }, []);

  const commitEdl = useCallback(
    (updater: (prev: EditDecisionList) => EditDecisionList) => {
      setState((prev) => {
        if (!prev.present) return prev;
        const next = updater(prev.present);
        if (next === prev.present) return prev;
        const past = [...prev.past, prev.present].slice(-MAX_HISTORY);
        return { past, present: next, future: [] };
      });
    },
    []
  );

  /** Replaces present without pushing a history entry (useful during continuous drag) */
  const replaceEdlSilent = useCallback(
    (updater: (prev: EditDecisionList) => EditDecisionList) => {
      setState((prev) => {
        if (!prev.present) return prev;
        return { ...prev, present: updater(prev.present) };
      });
    },
    []
  );

  const undo = useCallback(() => {
    setState((prev) => {
      if (prev.past.length === 0 || !prev.present) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future].slice(0, MAX_HISTORY),
      };
    });
  }, []);

  const redo = useCallback(() => {
    setState((prev) => {
      if (prev.future.length === 0 || !prev.present) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present].slice(-MAX_HISTORY),
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, []);

  return {
    edl: state.present,
    resetEdl,
    commitEdl,
    replaceEdlSilent,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}
