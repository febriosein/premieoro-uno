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

export type AudioMode = 'auto' | '192k' | '128k' | '96k' | '64k' | 'mute';

export type SizeMode = 'target_size' | 'crf';

export type ExportFormat =
  | 'mp4'
  | 'hevc'
  | 'webm'
  | 'gif'
  | 'webp'
  | 'mp3'
  | 'm4a'
  | 'opus';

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
  /** Normalized coordinates (0..1) relative to display dimensions */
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
  };
  platformPresetId?: string | null;
}

/**
 * Legacy v1 conversion payload kept for backwards compatibility.
 */
export interface ConversionRequest {
  startTime: number;
  endTime: number;
  resolutionPreset: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  preventUpscale?: boolean;
  sizeMode: SizeMode;
  targetSizeBytes?: number;
  strictMaxSize?: boolean;
  crf?: number;
  audioMode: AudioMode;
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
  label: string;
  detectedEncoders: string[];
}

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

export type KeyframeInterpolation =
  | 'linear'
  | 'ease_in'
  | 'ease_out'
  | 'ease_in_out'
  | 'hold';

export interface SequenceKeyframe {
  id?: string;
  time: number;
  value: number;
  interpolation?: KeyframeInterpolation;
}

export interface SequenceFixedVideoPayload {
  motionEnabled: boolean;
  uniformScale: boolean;
  scaleWidth: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  opacityEnabled: boolean;
  blendMode: string;
  mask: {
    shape: 'none' | 'ellipse' | 'rectangle';
    x: number;
    y: number;
    w: number;
    h: number;
    feather: number;
    expansion: number;
    opacity: number;
    inverted: boolean;
  };
  reverseSpeed: boolean;
}

export interface SequenceFixedAudioPayload {
  volumeEnabled: boolean;
  channelVolumeEnabled: boolean;
  leftDb: number;
  rightDb: number;
  pannerEnabled: boolean;
  balance: number;
}

export interface SequenceAppliedEffectPayload {
  id: string;
  type: string;
  category: 'video' | 'audio';
  name: string;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

export interface SequenceClipPayload {
  id: string;
  name?: string;
  kind: 'video' | 'audio' | 'text';
  trackId: string;
  mediaJobId: string | null;
  mediaDuration?: number;
  timelineStart: number;
  sourceIn: number;
  sourceOut: number;
  speed: number;
  opacity: number;
  opacityKeyframes: SequenceKeyframe[];
  volumeDb: number;
  volumeKeyframes: SequenceKeyframe[];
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
  disabled: boolean;
  titleStyle?: {
    text: string;
    position: TextPosition;
    fontSize: number;
    color: string;
    opacity: number;
    boxBg: boolean;
  };
  fixedVideo?: SequenceFixedVideoPayload;
  fixedAudio?: SequenceFixedAudioPayload;
  animatedProps?: Record<string, SequenceKeyframe[]>;
  appliedEffects?: SequenceAppliedEffectPayload[];
}

export interface SequenceTrackPayload {
  id: string;
  kind: 'video' | 'audio' | 'captions';
  visible: boolean;
  muted: boolean;
  solo: boolean;
}

export interface SequenceExportPayload {
  primaryJobId: string;
  tracks: SequenceTrackPayload[];
  clips: SequenceClipPayload[];
  workAreaIn: number | null;
  workAreaOut: number | null;
  subtitleCues?: SubtitleCue[];
  settings: {
    resolutionPreset: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    preventUpscale: boolean;
    crop: CropConfig;
    effects: VideoEffectsConfig;
    audio: AudioConfig;
    subtitleEnabled: boolean;
    subtitleFileName?: string | null;
    subtitleStyle?: SubtitleStyleConfig;
    output: {
      format: ExportFormat;
      sizeMode: SizeMode;
      targetSizeBytes?: number;
      strictMaxSize: boolean;
      crf: number;
      useGpu: boolean;
      split: SplitConfig;
      exportRange?: 'entire' | 'in_out';
    };
  };
}
