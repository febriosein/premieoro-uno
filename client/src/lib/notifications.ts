const DEFAULT_TITLE = 'MP4 Studio — Smart Converter, Target Size & Video Editor';

/**
 * Updates browser tab title with live conversion progress so users can multitask.
 */
export function updateTabProgressTitle(percent: number | null, label?: string): void {
  if (percent === null) {
    document.title = DEFAULT_TITLE;
    return;
  }
  const rounded = Math.round(percent);
  document.title = `[${rounded}%] ${label ? `${label} · ` : ''}MP4 Studio`;
}

/**
 * Plays a subtle two-note completion chime using Web Audio API (no external audio assets).
 */
export function playCompletionChime(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    playTone(587.33, now, 0.16); // D5
    playTone(880.0, now + 0.13, 0.28); // A5
    setTimeout(() => void ctx.close(), 600);
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

export function requestDesktopNotificationPermission(): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => undefined);
  }
}

export function notifyConversionDone(title: string, body: string): void {
  playCompletionChime();
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, icon: '/icon.svg' });
    } catch {
      // Ignore notification failure
    }
  }
}
