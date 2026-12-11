export type ResolutionPreset =
  | 'original'
  | '2160p'
  | '1440p'
  | '1080p'
  | '720p'
  | '480p'
  | '360p'
  | '240p'
  | 'custom';

export type AudioMode = 'auto' | '320k' | '256k' | '192k' | '128k' | '96k' | '64k' | 'mute';

/**
 * Video rate control:
 * - target_size: 2-pass VBR sized to a file budget
 * - crf: constant quality
 * - bitrate: explicit bitrate (CBR / VBR 1-pass / VBR 2-pass)
 */
export type SizeMode = 'target_size' | 'crf' | 'bitrate';

export type SizeUnit = 'MB' | 'KB';

export type ExportFormat =
  | 'mp4'
  | 'hevc'
  | 'av1'
  | 'webm'
  | 'prores'
  | 'gif'
  | 'webp'
  | 'mp3'
  | 'm4a'
  | 'opus'
  | 'wav'
  | 'flac';

export type EncodingSpeed = 'fastest' | 'fast' | 'balanced' | 'quality' | 'best';

export type BitrateEncoding = 'cbr' | 'vbr1' | 'vbr2';

export type ContentTune = 'auto' | 'film' | 'animation' | 'grain' | 'screen';

export type H264Profile = 'auto' | 'baseline' | 'main' | 'high';

export type H264Level = 'auto' | '3.1' | '4.0' | '4.1' | '4.2' | '5.1' | '5.2';

export type ProResProfile = 'proxy' | 'lt' | 'standard' | 'hq' | '4444';

export type CaptionExportMode = 'burn_in' | 'embedded' | 'sidecar';

export interface ExportMetadataTags {
  title: string;
  artist: string;
  comment: string;
  copyright: string;
}

/** Media Encoder style advanced settings (mirrors server AdvancedExportSettings). */
export interface AdvancedExportSettings {
  encodingSpeed: EncodingSpeed;
  bitrateEncoding: BitrateEncoding;
  targetBitrateKbps: number;
  maxBitrateKbps: number | null;
  h264Profile: H264Profile;
  h264Level: H264Level;
  tune: ContentTune;
  bitDepth: 8 | 10;
  proresProfile: ProResProfile;
  keyframeIntervalSec: number | null;
  audioSampleRate: 44100 | 48000;
  audioChannels: 1 | 2;
  captionsMode: CaptionExportMode;
  chapters: boolean;
  stripSourceMetadata: boolean;
  metadata: ExportMetadataTags;
  fileName: string;
  thumbnail: boolean;
}

export type AspectPreset = 'original' | '16:9' | '9:16' | '1:1' | '4:5' | 'free';

export type ReframeFill = 'crop' | 'blur' | 'solid';

export type TextPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export interface VideoMetadata {
  jobId: string;
  originalName: string;
  mediaType?: 'video' | 'audio';
  fileSizeBytes: number;
  duration: number;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  rotation: number;
  fps: number;
  videoCodec: string;
  hasAudio: boolean;
  audioCodec: string | null;
  audioBitrateKbps: number | null;
  bitrateKbps: number | null;
  browserPlayable: boolean;
}

export interface SegmentRange {
  id: string;
  start: number;
  end: number;
}

export interface CropConfig {
  enabled: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  targetAspect: AspectPreset;
  fill: ReframeFill;
  solidColor?: string;
}

export interface TransformConfig {
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  speed: number;
}

export interface VideoEffectsConfig {
  stabilize: boolean;
  fadeIn: number;
  fadeOut: number;
  fps?: number | null;
}

export interface AudioConfig {
  mode: AudioMode;
  normalize: boolean;
  denoise: boolean;
  /** Integrated loudness target (LUFS) used when `normalize` is on. Default -16. */
  loudnessTarget?: number;
}

export interface TextOverlayConfig {
  enabled: boolean;
  text: string;
  position: TextPosition;
  fontSize: number;
  color: string;
  opacity: number;
  boxBg: boolean;
}

export interface SubtitleStyleConfig {
  fontSize: number;
  primaryColor: string;
  outlineColor: string;
  position: 'bottom' | 'middle' | 'top';
  boxBg: boolean;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface SubtitleConfig {
  enabled: boolean;
  fileName?: string | null;
  style?: SubtitleStyleConfig;
}

export type WhisperModelId = 'tiny' | 'base' | 'small';

export interface WhisperModelInfo {
  id: WhisperModelId;
  name: string;
  sizeLabel: string;
  description: string;
  installed: boolean;
  fileSizeBytes?: number;
}

export interface WhisperStatus {
  binaryInstalled: boolean;
  binaryPath: string | null;
  models: WhisperModelInfo[];
  activeDownload?: { modelId: WhisperModelId; percent: number } | null;
}

export interface TranscribeProgressEvent {
  jobId: string;
  status: 'idle' | 'transcribing' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  message: string;
  cues?: SubtitleCue[];
  fileName?: string;
  detectedLanguage?: string | null;
  error?: string;
}

export interface SplitConfig {
  enabled: boolean;
  mode: 'size' | 'duration';
  maxBytes?: number;
  maxDurationSec?: number;
  snapToMarkers: boolean;
}

export interface EditDecisionList {
  segments: SegmentRange[];
  resolutionPreset: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  preventUpscale: boolean;
  crop: CropConfig;
  transform: TransformConfig;
  effects: VideoEffectsConfig;
  audio: AudioConfig;
  overlay: TextOverlayConfig;
  subtitle: SubtitleConfig;
  output: {
    format: ExportFormat;
    sizeMode: SizeMode;
    targetSizeBytes?: number;
    strictMaxSize: boolean;
    crf: number;
    useGpu: boolean;
    split: SplitConfig;
    advanced?: Partial<AdvancedExportSettings>;
  };
  platformPresetId?: string | null;
}

export interface ResolutionRecommendation {
  recommendedPreset: ResolutionPreset;
  recommendedWidth: number;
  recommendedHeight: number;
  currentBpp: number;
  recommendedBpp: number;
  reason: string;
}

export interface BitratePlan {
  trimmedDuration: number;
  outputDuration: number;
  outputWidth: number;
  outputHeight: number;
  totalBitrateKbps: number | null;
  videoBitrateKbps: number | null;
  audioBitrateKbps: number;
  includeAudio: boolean;
  twoPass: boolean;
  crf: number | null;
  estimatedOutputBytes: number | null;
  qualityTier: 'high' | 'balanced' | 'compressed' | 'critical';
  recommendation?: ResolutionRecommendation | null;
  warnings: string[];
  feasible: boolean;
  errorReason?: string;
  rateControl?: 'target_size' | 'crf' | 'cbr' | 'vbr1' | 'vbr2' | 'intra' | 'lossless' | 'none';
  /** Peak bitrate for VBR/CBR (kbps). */
  maxBitrateKbps?: number | null;
}

export interface TimeInterval {
  start: number;
  end: number;
  duration: number;
}

export interface DetectedCropBox {
  pixelX: number;
  pixelY: number;
  pixelW: number;
  pixelH: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FilmstripMeta {
  count: number;
  cols: number;
  rows: number;
  thumbWidth: number;
  thumbHeight: number;
  intervalSec: number;
}

export interface VideoAnalysis {
  filmstripUrl: string | null;
  filmstripMeta: FilmstripMeta | null;
  waveformUrl: string | null;
  scenes: number[];
  silences: TimeInterval[];
  blacks: TimeInterval[];
  freezes: TimeInterval[];
  detectedCrop: DetectedCropBox | null;
}

export interface OutputPartInfo {
  index: number;
  fileName: string;
  sizeBytes: number;
  duration: number;
  startTime: number;
  endTime: number;
}

export type JobStatus =
  | 'uploaded'
  | 'queued'
  | 'converting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface JobProgressEvent {
  jobId: string;
  status: JobStatus;
  pass: number;
  totalPasses: number;
  percent: number;
  speed: string | null;
  etaSeconds: number | null;
  message: string;
  format?: ExportFormat;
  encoderUsed?: string;
  outputFileName?: string;
  outputSizeBytes?: number;
  outputDuration?: number;
  outputWidth?: number;
  outputHeight?: number;
  outputParts?: OutputPartInfo[];
  zipFileName?: string;
  queuePosition?: number;
  error?: string;
}

export interface PlatformPreset {
  id: string;
  name: string;
  subtitle: string;
  category: 'messaging' | 'social' | 'work' | 'archive';
  badge: string;
  maxDurationSec?: number;
  maxSizeBytes?: number;
  recommendedFill?: ReframeFill;
  patch: {
    resolutionPreset: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    preventUpscale?: boolean;
    targetAspect?: AspectPreset;
    fill?: ReframeFill;
    fps?: number | null;
    format: ExportFormat;
    sizeMode: SizeMode;
    targetSizeBytes?: number;
    strictMaxSize?: boolean;
    crf?: number;
    audioMode: AudioMode;
    normalizeAudio?: boolean;
    suggestSplitDurationSec?: number;
  };
}

export interface HardwareEncoderInfo {
  available: boolean;
  h264Encoder: string;
  hevcEncoder: string | null;
  av1Encoder?: string | null;
  label: string;
  detectedEncoders: string[];
}

// ---------------------------------------------------------------------------
// Export queue (Media Encoder style), mirrors server ExportJobInfo
// ---------------------------------------------------------------------------

export type ExportStatus = 'queued' | 'rendering' | 'completed' | 'failed' | 'cancelled';

export type ExportFileKind = 'main' | 'part' | 'zip' | 'captions' | 'thumbnail';

export interface ExportFileInfo {
  id: string;
  name: string;
  kind: ExportFileKind;
  sizeBytes: number;
  duration?: number;
  partIndex?: number;
  startTime?: number;
  endTime?: number;
}

export interface ExportProgressInfo {
  pass: number;
  totalPasses: number;
  percent: number;
  speed: string | null;
  etaSeconds: number | null;
  message: string;
  encoderUsed?: string;
}

export interface ExportJobInfo {
  exportId: string;
  primaryJobId: string;
  sourceName: string;
  label: string;
  format: ExportFormat;
  status: ExportStatus;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  queuePosition: number | null;
  progress: ExportProgressInfo;
  spec: {
    width: number;
    height: number;
    duration: number;
    fps: number | null;
    rateControl: string;
    audio: string;
    estimatedBytes: number | null;
  };
  settingsSummary: string[];
  files: ExportFileInfo[];
  primaryFileId: string | null;
  totalBytes: number;
  /** File-size budget for strict target-size exports (single file), else null. */
  targetBytes: number | null;
  encoderUsed: string | null;
  adjustedRetry: boolean;
  error?: string;
}

export type ExportStreamMessage =
  | { type: 'snapshot'; exports: ExportJobInfo[] }
  | { type: 'update'; export: ExportJobInfo }
  | { type: 'removed'; exportId: string };

export interface SamplePreviewResult {
  sampleUrl: string;
  originalSampleUrl: string;
  sampleStart: number;
  sampleDuration: number;
  sampleSizeBytes: number;
  projectedFullSizeBytes: number;
  outputWidth: number;
  outputHeight: number;
}

export interface SavedCustomPreset {
  id: string;
  name: string;
  createdAt: number;
  edlTemplate: Omit<EditDecisionList, 'segments' | 'subtitle'>;
}

export interface SessionJobSummary {
  jobId: string;
  metadata: VideoMetadata;
  latestEvent: JobProgressEvent;
  createdAt: number;
}

export interface BatchItem {
  metadata: VideoMetadata;
  event: JobProgressEvent | null;
}
