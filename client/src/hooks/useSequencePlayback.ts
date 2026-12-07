import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getClipDuration, getClipEnd, getSequenceDuration } from '../state/sequenceStore';
import type { KeyframePoint, SequenceState, TimelineClip } from '../types/sequence';
import type { AudioMeterLevels } from './useAudioMeter';

export interface ActiveVideoLayer {
  clip: TimelineClip;
  mediaUrl: string;
  sourceTime: number;
  opacity: number; // 0..1
  dipColor: 'black' | 'white' | null;
  dipOpacity: number; // 0..1
}

export interface ActiveTitleLayer {
  clip: TimelineClip;
  opacity: number; // 0..1
}

export interface ActiveAudioLayer {
  clip: TimelineClip;
  mediaUrl: string;
  sourceTime: number;
  gain: number; // linear amplitude
}

const MAX_AUDIO_SLOTS = 4;

interface AudioSlotNode {
  audioEl: HTMLAudioElement;
  sourceNode: MediaElementAudioSourceNode;
  gainNode: GainNode;
}

/**
 * Evaluates piecewise-linear keyframes at clip-local output time.
 */
export function evaluateKeyframes(
  keyframes: KeyframePoint[],
  localTime: number,
  fallback: number
): number {
  if (keyframes.length === 0) return fallback;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.001, b.time - a.time);
      const t = (localTime - a.time) / span;
      return a.value + (b.value - a.value) * t;
    }
  }
  return fallback;
}

function evaluateClipVisualEnvelope(
  clip: TimelineClip,
  localTime: number,
  clipDur: number
): { opacity: number; dipColor: 'black' | 'white' | null; dipOpacity: number } {
  const basePct = evaluateKeyframes(clip.opacityKeyframes, localTime, clip.opacity ?? 100);
  let opacity = Math.max(0, Math.min(1, basePct / 100));
  let dipColor: 'black' | 'white' | null = null;
  let dipOpacity = 0;

  if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
    const td = Math.min(clip.transitionIn.duration, clipDur / 2);
    if (localTime < td) {
      const progress = Math.max(0, Math.min(1, localTime / Math.max(0.01, td)));
      if (clip.transitionIn.type === 'cross_dissolve') {
        opacity *= progress;
      } else if (
        clip.transitionIn.type === 'dip_to_black' ||
        clip.transitionIn.type === 'dip_to_white'
      ) {
        dipColor = clip.transitionIn.type === 'dip_to_white' ? 'white' : 'black';
        dipOpacity = Math.max(dipOpacity, 1 - progress);
      }
    }
  }

  if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
    const td = Math.min(clip.transitionOut.duration, clipDur / 2);
    const rem = clipDur - localTime;
    if (rem < td) {
      const progress = Math.max(0, Math.min(1, rem / Math.max(0.01, td)));
      if (clip.transitionOut.type === 'cross_dissolve') {
        opacity *= progress;
      } else if (
        clip.transitionOut.type === 'dip_to_black' ||
        clip.transitionOut.type === 'dip_to_white'
      ) {
        dipColor = clip.transitionOut.type === 'dip_to_white' ? 'white' : 'black';
        dipOpacity = Math.max(dipOpacity, 1 - progress);
      }
    }
  }

  return { opacity, dipColor, dipOpacity };
}

function evaluateClipAudioGain(
  clip: TimelineClip,
  localTime: number,
  clipDur: number
): number {
  const db = evaluateKeyframes(clip.volumeKeyframes, localTime, clip.volumeDb ?? 0);
  let gain = db <= -47.5 ? 0 : Math.pow(10, db / 20);

  if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
    const td = Math.min(clip.transitionIn.duration, clipDur / 2);
    if (localTime < td) {
      gain *= Math.max(0, Math.min(1, localTime / Math.max(0.01, td)));
    }
  }
  if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
    const td = Math.min(clip.transitionOut.duration, clipDur / 2);
    const rem = clipDur - localTime;
    if (rem < td) {
      gain *= Math.max(0, Math.min(1, rem / Math.max(0.01, td)));
    }
  }
  return Math.max(0, Math.min(4, gain));
}

function computeActiveLayers(sequence: SequenceState, time: number): {
  v1Layer: ActiveVideoLayer | null;
  v2Layer: ActiveVideoLayer | null;
  activeTitles: ActiveTitleLayer[];
  activeAudioLayers: ActiveAudioLayer[];
} {
  const tracksById = new Map(sequence.tracks.map((t) => [t.id, t]));
  const videoTracksBottomUp = [...sequence.tracks]
    .filter((t) => t.kind === 'video' && t.visible)
    .reverse();
  const trackRank = new Map(videoTracksBottomUp.map((t, i) => [t.id, i]));

  const activeVideos: Array<{ rank: number; layer: ActiveVideoLayer }> = [];
  const activeTitles: ActiveTitleLayer[] = [];

  for (const clip of sequence.clips) {
    if (clip.disabled) continue;
    const clipDur = getClipDuration(clip);
    const clipEnd = clip.timelineStart + clipDur;
    if (time < clip.timelineStart - 0.01 || time > clipEnd + 0.01) continue;

    const tr = tracksById.get(clip.trackId);
    if (!tr || !tr.visible) continue;

    const localTime = Math.max(0, Math.min(clipDur, time - clip.timelineStart));
    const env = evaluateClipVisualEnvelope(clip, localTime, clipDur);

    if (clip.kind === 'text' && clip.titleStyle?.text.trim()) {
      activeTitles.push({ clip, opacity: env.opacity });
    } else if (clip.kind === 'video' && clip.mediaJobId) {
      const sourceTime = Math.max(
        clip.sourceIn,
        Math.min(clip.sourceOut, clip.sourceIn + localTime * (clip.speed || 1))
      );
      activeVideos.push({
        rank: trackRank.get(clip.trackId) ?? 0,
        layer: {
          clip,
          mediaUrl: `/api/videos/${encodeURIComponent(clip.mediaJobId)}/preview`,
          sourceTime,
          opacity: env.opacity,
          dipColor: env.dipColor,
          dipOpacity: env.dipOpacity,
        },
      });
    }
  }

  activeVideos.sort((a, b) => a.rank - b.rank);
  const v1Layer = activeVideos[0]?.layer ?? null;
  const v2Layer = activeVideos[1]?.layer ?? null;

  // Audio tracks (respecting Mute / Solo & master mute)
  const anySolo = sequence.tracks.some((t) => t.kind === 'audio' && t.solo);
  const masterMute = sequence.settings.audio.mode === 'mute';
  const activeAudioLayers: ActiveAudioLayer[] = [];

  if (!masterMute) {
    for (const clip of sequence.clips) {
      if (clip.disabled || clip.kind !== 'audio' || !clip.mediaJobId) continue;
      const tr = tracksById.get(clip.trackId);
      if (!tr || tr.muted) continue;
      if (anySolo && !tr.solo) continue;

      const clipDur = getClipDuration(clip);
      const clipEnd = clip.timelineStart + clipDur;
      if (time < clip.timelineStart - 0.01 || time > clipEnd + 0.01) continue;

      const localTime = Math.max(0, Math.min(clipDur, time - clip.timelineStart));
      const sourceTime = Math.max(
        clip.sourceIn,
        Math.min(clip.sourceOut, clip.sourceIn + localTime * (clip.speed || 1))
      );
      const gain = evaluateClipAudioGain(clip, localTime, clipDur);
      activeAudioLayers.push({
        clip,
        mediaUrl: `/api/videos/${encodeURIComponent(clip.mediaJobId)}/preview`,
        sourceTime,
        gain,
      });
    }
  }

  return { v1Layer, v2Layer, activeTitles, activeAudioLayers };
}

/**
 * Multi-track Premiere Pro real-time playback engine driving V1/V2 video layers,
 * V3 title overlays, simultaneous A1/A2+ Web Audio mixing with Pen Tool dB automation,
 * and live Stereo VU Meter levels.
 */
export function useSequencePlayback(sequence: SequenceState) {
  const v1VideoRef = useRef<HTMLVideoElement | null>(null);
  const v2VideoRef = useRef<HTMLVideoElement | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopPlayback, setLoopPlayback] = useState(true);
  const [playWithinWorkArea, setPlayWithinWorkArea] = useState(false);
  const [audioLevels, setAudioLevels] = useState<AudioMeterLevels>({
    left: 0,
    right: 0,
    peakL: 0,
    peakR: 0,
  });

  const timeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const rateRef = useRef(1);
  const loopRef = useRef(true);
  const workAreaModeRef = useRef(false);
  const seqRef = useRef(sequence);
  seqRef.current = sequence;
  isPlayingRef.current = isPlaying;
  rateRef.current = playbackRate;
  loopRef.current = loopPlayback;
  workAreaModeRef.current = playWithinWorkArea;

  // Web Audio multi-track audio pool & stereo VU analysers
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSlotsRef = useRef<AudioSlotNode[]>([]);
  const analyserLRef = useRef<AnalyserNode | null>(null);
  const analyserRRef = useRef<AnalyserNode | null>(null);
  const peakLRef = useRef(0);
  const peakRRef = useRef(0);

  const ensureAudioGraph = useCallback(() => {
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => undefined);
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 1;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 256;
      analyserR.fftSize = 256;
      analyserL.smoothingTimeConstant = 0.72;
      analyserR.smoothingTimeConstant = 0.72;

      masterGain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);
      masterGain.connect(ctx.destination);

      const slots: AudioSlotNode[] = [];
      for (let i = 0; i < MAX_AUDIO_SLOTS; i++) {
        const audioEl = document.createElement('audio');
        audioEl.crossOrigin = 'anonymous';
        audioEl.preload = 'auto';
        const sourceNode = ctx.createMediaElementSource(audioEl);
        const gainNode = ctx.createGain();
        gainNode.gain.value = 0;
        sourceNode.connect(gainNode);
        gainNode.connect(masterGain);
        slots.push({ audioEl, sourceNode, gainNode });
      }

      audioCtxRef.current = ctx;
      audioSlotsRef.current = slots;
      analyserLRef.current = analyserL;
      analyserRRef.current = analyserR;
    } catch {
      // AudioContext unavailable
    }
  }, []);

  // Cleanup audio pool on unmount
  useEffect(() => {
    return () => {
      for (const slot of audioSlotsRef.current) {
        slot.audioEl.pause();
        slot.audioEl.src = '';
      }
      audioSlotsRef.current = [];
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, []);

  const syncMediaElements = useCallback(
    (time: number, playing: boolean, shuttleRate: number, forceSeek = false) => {
      const { v1Layer, v2Layer, activeAudioLayers } = computeActiveLayers(seqRef.current, time);

      const syncVideo = (el: HTMLVideoElement | null, layer: ActiveVideoLayer | null) => {
        if (!el) return;
        if (!layer) {
          if (!el.paused) el.pause();
          return;
        }
        const targetSrc = new URL(layer.mediaUrl, window.location.origin).href;
        if (el.src !== targetSrc) {
          el.src = layer.mediaUrl;
        }
        const desiredRate = Math.max(0.25, Math.min(4, (layer.clip.speed || 1) * Math.abs(shuttleRate)));
        if (Math.abs(el.playbackRate - desiredRate) > 0.02) {
          el.playbackRate = desiredRate;
        }
        const drift = Math.abs(el.currentTime - layer.sourceTime);
        if (forceSeek || drift > (playing ? 0.22 : 0.04)) {
          if (el.readyState >= 1) {
            try {
              el.currentTime = layer.sourceTime;
            } catch {
              // ignore seek while loading
            }
          }
        }
        if (playing && shuttleRate > 0) {
          if (el.paused && el.readyState >= 2) {
            void el.play().catch(() => undefined);
          }
        } else if (!el.paused) {
          el.pause();
        }
      };

      syncVideo(v1VideoRef.current, v1Layer);
      syncVideo(v2VideoRef.current, v2Layer);

      // Sync Web Audio multi-track pool (A1, A2, ...)
      const slots = audioSlotsRef.current;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const layer = activeAudioLayers[i] ?? null;
        if (!layer || !playing || shuttleRate <= 0) {
          slot.gainNode.gain.value = 0;
          if (!slot.audioEl.paused) slot.audioEl.pause();
          continue;
        }
        const targetSrc = new URL(layer.mediaUrl, window.location.origin).href;
        if (slot.audioEl.src !== targetSrc) {
          slot.audioEl.src = layer.mediaUrl;
        }
        const desiredRate = Math.max(0.25, Math.min(4, (layer.clip.speed || 1) * shuttleRate));
        if (Math.abs(slot.audioEl.playbackRate - desiredRate) > 0.02) {
          slot.audioEl.playbackRate = desiredRate;
        }
        slot.gainNode.gain.value = layer.gain;
        const drift = Math.abs(slot.audioEl.currentTime - layer.sourceTime);
        if (forceSeek || drift > 0.24) {
          if (slot.audioEl.readyState >= 1) {
            try {
              slot.audioEl.currentTime = layer.sourceTime;
            } catch {
              // ignore
            }
          }
        }
        if (slot.audioEl.paused && slot.audioEl.readyState >= 2) {
          void slot.audioEl.play().catch(() => undefined);
        }
      }
    },
    []
  );

  // Main requestAnimationFrame clock & VU Meter sampling loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const bufL = new Uint8Array(256);
    const bufR = new Uint8Array(256);

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const seq = seqRef.current;
      const totalDur = getSequenceDuration(seq);
      const startBound =
        workAreaModeRef.current && seq.workAreaIn !== null ? seq.workAreaIn : 0;
      const endBound =
        workAreaModeRef.current && seq.workAreaOut !== null && seq.workAreaOut > startBound + 0.1
          ? seq.workAreaOut
          : totalDur;

      if (isPlayingRef.current && endBound > 0) {
        let next = timeRef.current + dt * rateRef.current;
        if (next >= endBound) {
          if (loopRef.current) {
            next = startBound;
          } else {
            next = endBound;
            isPlayingRef.current = false;
            setIsPlaying(false);
          }
        } else if (next < startBound) {
          next = startBound;
          isPlayingRef.current = false;
          setIsPlaying(false);
        }
        timeRef.current = Number(next.toFixed(3));
        setCurrentTime(timeRef.current);
        syncMediaElements(timeRef.current, isPlayingRef.current, rateRef.current, false);

        // Sample stereo VU meter
        const aL = analyserLRef.current;
        const aR = analyserRRef.current;
        if (aL && aR) {
          aL.getByteTimeDomainData(bufL);
          aR.getByteTimeDomainData(bufR);
          let sumL = 0;
          let sumR = 0;
          for (let i = 0; i < bufL.length; i++) {
            const vL = (bufL[i] - 128) / 128;
            const vR = (bufR[i] - 128) / 128;
            sumL += vL * vL;
            sumR += vR * vR;
          }
          const rmsL = Math.min(1, Math.sqrt(sumL / bufL.length) * 2.8);
          const rmsR = Math.min(1, Math.sqrt(sumR / bufR.length) * 2.8);
          peakLRef.current = Math.max(rmsL, peakLRef.current * 0.982);
          peakRRef.current = Math.max(rmsR, peakRRef.current * 0.982);
          setAudioLevels({ left: rmsL, right: rmsR, peakL: peakLRef.current, peakR: peakRRef.current });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [syncMediaElements]);

  // Reset VU meter when paused
  useEffect(() => {
    if (!isPlaying) {
      peakLRef.current = 0;
      peakRRef.current = 0;
      setAudioLevels({ left: 0, right: 0, peakL: 0, peakR: 0 });
      syncMediaElements(timeRef.current, false, 1, false);
    }
  }, [isPlaying, syncMediaElements]);

  // Re-sync paused preview frame whenever sequence changes (edits/trims/moves!)
  useEffect(() => {
    if (!isPlayingRef.current) {
      syncMediaElements(timeRef.current, false, 1, true);
    }
  }, [sequence, syncMediaElements]);

  const seek = useCallback(
    (seconds: number) => {
      const totalDur = Math.max(0, getSequenceDuration(seqRef.current));
      const clamped = Number(Math.max(0, Math.min(totalDur || 3600, seconds)).toFixed(3));
      timeRef.current = clamped;
      setCurrentTime(clamped);
      syncMediaElements(clamped, isPlayingRef.current, rateRef.current, true);
    },
    [syncMediaElements]
  );

  const play = useCallback(
    (rate = 1, withinWorkArea = false) => {
      ensureAudioGraph();
      const totalDur = getSequenceDuration(seqRef.current);
      if (totalDur <= 0) return;
      setPlayWithinWorkArea(withinWorkArea);
      workAreaModeRef.current = withinWorkArea;
      setPlaybackRate(rate);
      rateRef.current = rate;
      if (withinWorkArea && seqRef.current.workAreaIn !== null) {
        timeRef.current = seqRef.current.workAreaIn;
        setCurrentTime(seqRef.current.workAreaIn);
      } else if (timeRef.current >= totalDur - 0.05 && rate > 0) {
        timeRef.current = 0;
        setCurrentTime(0);
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      syncMediaElements(timeRef.current, true, rate, true);
    },
    [ensureAudioGraph, syncMediaElements]
  );

  const pause = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPlaybackRate(1);
    rateRef.current = 1;
    syncMediaElements(timeRef.current, false, 1, false);
  }, [syncMediaElements]);

  const togglePlayPause = useCallback(() => {
    if (isPlayingRef.current) pause();
    else play(1, false);
  }, [pause, play]);

  const playInToOut = useCallback(() => {
    const seq = seqRef.current;
    if (seq.workAreaIn !== null || seq.workAreaOut !== null) {
      play(1, true);
    } else {
      play(1, false);
    }
  }, [play]);

  const shuttleForward = useCallback(() => {
    const nextRate = isPlayingRef.current ? Math.min(4, rateRef.current >= 1 ? rateRef.current + 0.5 : 1) : 1;
    play(nextRate, workAreaModeRef.current);
  }, [play]);

  const shuttleReverse = useCallback(() => {
    seek(Math.max(0, timeRef.current - 2));
  }, [seek]);

  const activeLayers = useMemo(
    () => computeActiveLayers(sequence, currentTime),
    [sequence, currentTime]
  );

  // Also check if sequence has any clips ending past currentTime
  const sequenceDuration = useMemo(() => {
    let maxEnd = 0;
    for (const c of sequence.clips) {
      if (!c.disabled) maxEnd = Math.max(maxEnd, getClipEnd(c));
    }
    return Number(maxEnd.toFixed(3));
  }, [sequence.clips]);

  return {
    v1VideoRef,
    v2VideoRef,
    currentTime,
    sequenceDuration,
    isPlaying,
    playbackRate,
    loopPlayback,
    setLoopPlayback,
    audioLevels,
    activeLayers,
    seek,
    play,
    pause,
    togglePlayPause,
    playInToOut,
    shuttleForward,
    shuttleReverse,
  };
}
