import type {
  AnimatedTrackMap,
  AppliedEffectInstance,
  FixedAudioEffects,
  FixedVideoEffects,
  SequenceState,
  ShapeStyle,
} from '../types/sequence';
import { resolveAdvancedSettings } from './exportSettings';
import type {
  BitratePlan,
  EditDecisionList,
  ExportJobInfo,
  ExportStreamMessage,
  HardwareEncoderInfo,
  JobProgressEvent,
  PlatformPreset,
  SamplePreviewResult,
  SessionJobSummary,
  SubtitleCue,
  SubtitleStyleConfig,
  TimeInterval,
  TranscribeProgressEvent,
  VideoAnalysis,
  VideoMetadata,
  WhisperModelId,
  WhisperStatus,
} from '../types/video';

export interface SequenceExportPayloadDto {
  primaryJobId: string;
  tracks: Array<{
    id: string;
    kind: 'video' | 'audio' | 'captions';
    visible: boolean;
    muted: boolean;
    solo: boolean;
  }>;
  clips: Array<{
    id: string;
    name?: string;
    trackId: string;
    kind: 'video' | 'audio' | 'text';
    mediaJobId: string | null;
    timelineStart: number;
    sourceIn: number;
    sourceOut: number;
    speed: number;
    disabled: boolean;
    opacity: number;
    opacityKeyframes: Array<{ id: string; time: number; value: number }>;
    volumeDb: number;
    volumeKeyframes: Array<{ id: string; time: number; value: number }>;
    transform: {
      scale: number;
      posX: number;
      posY: number;
      rotate: 0 | 90 | 180 | 270;
      flipH: boolean;
      flipV: boolean;
    };
    transitionIn: { type: string; duration: number };
    transitionOut: { type: string; duration: number };
    titleStyle?: {
      text: string;
      position: string;
      fontSize: number;
      color: string;
      opacity: number;
      boxBg: boolean;
    };
    shapeStyle?: ShapeStyle;
    fixedVideo?: FixedVideoEffects;
    fixedAudio?: FixedAudioEffects;
    animatedProps?: AnimatedTrackMap;
    appliedEffects?: AppliedEffectInstance[];
  }>;
  workAreaIn: number | null;
  workAreaOut: number | null;
  settings: SequenceState['settings'];
  subtitleCues?: SubtitleCue[];
  /** Sequence markers, written as chapters when advanced.chapters is on. */
  markers?: Array<{ time: number; name: string }>;
}

export function buildSequenceExportPayload(
  primaryJobId: string,
  sequence: SequenceState,
  subtitleCues?: SubtitleCue[]
): SequenceExportPayloadDto {
  return {
    primaryJobId,
    tracks: sequence.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      visible: t.visible,
      muted: t.muted,
      solo: t.solo,
    })),
    clips: sequence.clips.map((c) => ({
      id: c.id,
      name: c.name,
      trackId: c.trackId,
      kind: c.kind,
      mediaJobId: c.mediaJobId,
      timelineStart: c.timelineStart,
      sourceIn: c.sourceIn,
      sourceOut: c.sourceOut,
      speed: c.speed,
      disabled: c.disabled,
      opacity: c.opacity,
      opacityKeyframes: c.opacityKeyframes.map((k, idx) => ({
        id: `${c.id}-op-${idx}`,
        time: k.time,
        value: k.value,
      })),
      volumeDb: c.volumeDb,
      volumeKeyframes: c.volumeKeyframes.map((k, idx) => ({
        id: `${c.id}-vol-${idx}`,
        time: k.time,
        value: k.value,
      })),
      transform: c.transform,
      transitionIn: c.transitionIn,
      transitionOut: c.transitionOut,
      titleStyle: c.titleStyle
        ? {
            text: c.titleStyle.text,
            position: c.titleStyle.position,
            fontSize: c.titleStyle.fontSize,
            color: c.titleStyle.color,
            opacity: c.titleStyle.opacity,
            boxBg: c.titleStyle.boxBg,
          }
        : undefined,
      shapeStyle: c.shapeStyle,
      fixedVideo: c.fixedVideo,
      fixedAudio: c.fixedAudio,
      animatedProps: c.animatedProps,
      appliedEffects: c.appliedEffects,
    })),
    workAreaIn: sequence.workAreaIn,
    workAreaOut: sequence.workAreaOut,
    settings: {
      ...sequence.settings,
      output: {
        ...sequence.settings.output,
        advanced: resolveAdvancedSettings(sequence.settings.output.advanced),
      },
    },
    subtitleCues,
    markers: sequence.markers.map((m) => ({ time: m.time, name: m.name })),
  };
}

// ---------------------------------------------------------------------------
// Export queue (Media Encoder style): every render is its own record
// ---------------------------------------------------------------------------

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/** Adds a snapshot of the sequence + settings to the server export queue. */
export async function createExport(payload: SequenceExportPayloadDto): Promise<ExportJobInfo> {
  const res = await fetch('/api/exports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(String(data.error ?? 'Gagal menambahkan ekspor ke antrean.'));
  return data.export as ExportJobInfo;
}

export async function fetchExports(): Promise<ExportJobInfo[]> {
  const res = await fetch('/api/exports');
  if (!res.ok) return [];
  const data = await readJson(res);
  return (data.exports ?? []) as ExportJobInfo[];
}

export async function cancelExport(exportId: string): Promise<void> {
  await fetch(`/api/exports/${encodeURIComponent(exportId)}/cancel`, { method: 'POST' });
}

/** Re-queues an export with exactly the same sequence snapshot and settings. */
export async function retryExport(exportId: string): Promise<ExportJobInfo> {
  const res = await fetch(`/api/exports/${encodeURIComponent(exportId)}/retry`, { method: 'POST' });
  const data = await readJson(res);
  if (!res.ok) throw new Error(String(data.error ?? 'Gagal mengulang ekspor.'));
  return data.export as ExportJobInfo;
}

export async function deleteExport(exportId: string): Promise<void> {
  await fetch(`/api/exports/${encodeURIComponent(exportId)}`, { method: 'DELETE' });
}

export async function clearFinishedExports(): Promise<number> {
  const res = await fetch('/api/exports/clear', { method: 'POST' });
  const data = await readJson(res);
  return Number(data.removed ?? 0);
}

/** Download URL of one export file; `inline` streams it for <video>/<audio> preview. */
export function exportFileUrl(exportId: string, fileId: string, inline = false): string {
  const base = `/api/exports/${encodeURIComponent(exportId)}/files/${encodeURIComponent(fileId)}`;
  return inline ? `${base}?inline=1` : base;
}

/**
 * Live export queue over SSE. EventSource reconnects by itself and the server answers every
 * (re)connection with a full snapshot, so state self-heals after a dropped connection.
 */
export function subscribeToExports(
  onMessage: (msg: ExportStreamMessage) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  const source = new EventSource('/api/exports/stream');
  source.onopen = () => onConnectionChange?.(true);
  source.onmessage = (msg) => {
    try {
      onMessage(JSON.parse(msg.data) as ExportStreamMessage);
    } catch {
      // Ignore malformed chunk
    }
  };
  source.onerror = () => onConnectionChange?.(false);
  return () => source.close();
}

export async function requestSequenceComparisonSample(
  sequence: SequenceExportPayloadDto,
  sampleStartOffset?: number
): Promise<SamplePreviewResult> {
  const res = await fetch('/api/sequence/sample-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sequence, sampleStartOffset }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal membuat preview 3 detik sequence.');
  return data as SamplePreviewResult;
}

export async function fetchCapabilities(): Promise<{
  presets: PlatformPreset[];
  hardware: HardwareEncoderInfo;
  whisper: WhisperStatus;
}> {
  const res = await fetch('/api/system/capabilities');
  if (!res.ok) throw new Error('Gagal memuat konfigurasi sistem.');
  return res.json();
}

export async function fetchWhisperStatus(): Promise<WhisperStatus> {
  const res = await fetch('/api/whisper/status');
  if (!res.ok) throw new Error('Gagal memeriksa status Whisper.');
  const data = await res.json();
  return data.whisper as WhisperStatus;
}

export async function downloadWhisperModelApi(modelId: WhisperModelId): Promise<WhisperStatus> {
  const res = await fetch(`/api/whisper/models/${encodeURIComponent(modelId)}/download`, {
    method: 'POST',
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal mengunduh model Whisper.');
  return data.whisper as WhisperStatus;
}

export async function startWhisperTranscription(
  jobId: string,
  options: {
    modelId: WhisperModelId;
    language: string;
    translateToEnglish?: boolean;
    maxCharsPerLine?: number;
  }
): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal memulai transkripsi AI.');
}

export function subscribeToTranscribeEvents(
  jobId: string,
  onEvent: (event: TranscribeProgressEvent) => void,
  onError: (msg: string) => void
): () => void {
  const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/transcribe-events`);
  let done = false;

  source.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as TranscribeProgressEvent;
      onEvent(parsed);
      if (
        parsed.status === 'completed' ||
        parsed.status === 'failed' ||
        parsed.status === 'cancelled'
      ) {
        done = true;
        source.close();
      }
    } catch {
      // Ignore malformed chunk
    }
  };

  source.onerror = () => {
    if (!done) {
      source.close();
      onError('Koneksi progress transkripsi terputus.');
    }
  };

  return () => {
    done = true;
    source.close();
  };
}

export async function cancelWhisperTranscription(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}/transcribe/cancel`, { method: 'POST' });
}

export async function fetchSubtitleCues(jobId: string): Promise<{
  cues: SubtitleCue[];
  fileName: string | null;
  style: SubtitleStyleConfig;
}> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/subtitle/cues`);
  if (!res.ok) throw new Error('Gagal memuat subtitle.');
  return res.json();
}

export async function saveSubtitleCuesApi(
  jobId: string,
  cues: SubtitleCue[],
  style?: Partial<SubtitleStyleConfig>
): Promise<{ cues: SubtitleCue[]; fileName: string; style: SubtitleStyleConfig }> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/subtitle/cues`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cues, style }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal menyimpan subtitle.');
  return data;
}

export async function fetchSessionJobs(): Promise<SessionJobSummary[]> {
  const res = await fetch('/api/jobs');
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs ?? []) as SessionJobSummary[];
}

export function uploadVideoFile(
  file: File,
  onUploadProgress: (percent: number) => void
): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('video', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload');

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onUploadProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && data.metadata) {
          resolve(data.metadata as VideoMetadata);
        } else {
          reject(new Error(data.error ?? `Upload gagal (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Respon server tidak valid (${xhr.status})`));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Koneksi terputus saat mengunggah video.'));
    });

    xhr.send(formData);
  });
}

export function uploadVideoBatch(
  files: File[],
  onUploadProgress: (percent: number) => void
): Promise<{ items: VideoMetadata[]; errors: Array<{ fileName: string; error: string }> }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const f of files) {
      formData.append('videos', f);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload-batch');

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) {
        onUploadProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ items: data.items ?? [], errors: data.errors ?? [] });
        } else {
          reject(new Error(data.error ?? `Upload batch gagal (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Respon server tidak valid (${xhr.status})`));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Koneksi terputus saat mengunggah video.'));
    });

    xhr.send(formData);
  });
}

export async function analyzeVideoJob(
  jobId: string,
  options?: { force?: boolean; noiseDb?: number; minSilenceSec?: number }
): Promise<VideoAnalysis> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options ?? {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal menganalisis video.');
  return data.analysis as VideoAnalysis;
}

export async function redetectJobSilences(
  jobId: string,
  noiseDb: number,
  minDurationSec: number
): Promise<TimeInterval[]> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/silences`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ noiseDb, minDurationSec }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal mendeteksi jeda.');
  return (data.silences ?? []) as TimeInterval[];
}

export async function uploadSubtitleFile(
  jobId: string,
  file: File
): Promise<{ fileName: string; cues: SubtitleCue[]; style: SubtitleStyleConfig }> {
  const formData = new FormData();
  formData.append('subtitle', file);
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/subtitle`, {
    method: 'POST',
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal mengunggah subtitle.');
  return {
    fileName: String(data.fileName),
    cues: (data.cues ?? []) as SubtitleCue[],
    style: data.style as SubtitleStyleConfig,
  };
}

export async function deleteSubtitleFile(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}/subtitle`, { method: 'DELETE' });
}

export async function requestComparisonSample(
  jobId: string,
  edl: EditDecisionList,
  sampleStartOffset?: number
): Promise<SamplePreviewResult> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/sample-preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ edl, sampleStartOffset }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal membuat preview 3 detik.');
  return data as SamplePreviewResult;
}

export async function triggerSnapshotDownload(
  jobId: string,
  mode: 'frame' | 'best_thumbnail' | 'contact_sheet',
  timestampSec?: number
): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/snapshot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, timestampSec }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error ?? 'Gagal mengambil gambar.');
  }
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disp);
  const fileName = match ? decodeURIComponent(match[1]) : `snapshot_${mode}.jpg`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function startConversionJob(
  jobId: string,
  edl: EditDecisionList
): Promise<{ jobId: string; plan: BitratePlan; queuePosition?: number }> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(edl),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal memulai konversi.');
  return data;
}

export async function startBatchConversion(
  jobIds: string[],
  templateEdl: EditDecisionList
): Promise<{
  queued: Array<{ jobId: string; position: number }>;
  failed: Array<{ jobId: string; error: string }>;
}> {
  const res = await fetch('/api/jobs/batch-convert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobIds, templateEdl }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Gagal memulai batch konversi.');
  return data;
}

export function subscribeToJobEvents(
  jobId: string,
  onEvent: (event: JobProgressEvent) => void,
  onConnectionError: (message: string) => void
): () => void {
  const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  let finished = false;

  source.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as JobProgressEvent;
      onEvent(parsed);
      if (
        parsed.status === 'completed' ||
        parsed.status === 'failed' ||
        parsed.status === 'cancelled'
      ) {
        finished = true;
        source.close();
      }
    } catch {
      // Ignore malformed chunk
    }
  };

  source.onerror = () => {
    if (!finished) {
      source.close();
      onConnectionError('Koneksi pemantauan progress terputus.');
    }
  };

  return () => {
    finished = true;
    source.close();
  };
}

export async function cancelConversionJob(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
}

export async function deleteVideoJob(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}
