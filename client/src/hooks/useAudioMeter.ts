import { useEffect, useState, type RefObject } from 'react';

interface CachedAudioGraph {
  ctx: AudioContext;
  analyserL: AnalyserNode;
  analyserR: AnalyserNode;
}

const audioGraphCache = new WeakMap<HTMLVideoElement, CachedAudioGraph>();

export interface AudioMeterLevels {
  left: number; // 0..1 normalized meter bar height
  right: number;
  peakL: number;
  peakR: number;
}

function rmsToNormalized(buffer: Uint8Array<ArrayBuffer>): number {
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const sample = (buffer[i] - 128) / 128;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  if (rms <= 0.0005) return 0;
  const db = 20 * Math.log10(rms); // roughly -60..0 dB
  return Math.max(0, Math.min(1, (db + 54) / 54));
}

/**
 * Connects a Web Audio API stereo AnalyserNode to a <video> element safely
 * (cached per element to survive React StrictMode re-mounts) and animates live VU levels.
 */
export function useAudioMeter(
  videoRef: RefObject<HTMLVideoElement | null>,
  isPlaying: boolean,
  hasAudio: boolean,
  isMuted: boolean
): AudioMeterLevels {
  const [levels, setLevels] = useState<AudioMeterLevels>({
    left: 0,
    right: 0,
    peakL: 0,
    peakR: 0,
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isPlaying || !hasAudio || isMuted) {
      setLevels({ left: 0, right: 0, peakL: 0, peakR: 0 });
      return;
    }

    let graph = audioGraphCache.get(video);
    if (!graph) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(video);
        const splitter = ctx.createChannelSplitter(2);
        const analyserL = ctx.createAnalyser();
        const analyserR = ctx.createAnalyser();
        analyserL.fftSize = 256;
        analyserR.fftSize = 256;
        analyserL.smoothingTimeConstant = 0.72;
        analyserR.smoothingTimeConstant = 0.72;

        source.connect(splitter);
        splitter.connect(analyserL, 0);
        splitter.connect(analyserR, 1);
        // Pass audio untouched to speakers
        source.connect(ctx.destination);

        graph = { ctx, analyserL, analyserR };
        audioGraphCache.set(video, graph);
      } catch {
        return;
      }
    }

    if (graph.ctx.state === 'suspended') {
      void graph.ctx.resume().catch(() => undefined);
    }

    const bufL = new Uint8Array(new ArrayBuffer(graph.analyserL.fftSize));
    const bufR = new Uint8Array(new ArrayBuffer(graph.analyserR.fftSize));
    let rafId = 0;
    let peakL = 0;
    let peakR = 0;

    const tick = () => {
      if (!graph) return;
      graph.analyserL.getByteTimeDomainData(bufL);
      graph.analyserR.getByteTimeDomainData(bufR);
      const l = rmsToNormalized(bufL);
      const r = rmsToNormalized(bufR);
      peakL = Math.max(l, peakL * 0.985);
      peakR = Math.max(r, peakR * 0.985);
      setLevels({ left: l, right: r, peakL, peakR });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [hasAudio, isMuted, isPlaying, videoRef]);

  return levels;
}
