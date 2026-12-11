import type {
  AdvancedExportSettings,
  AudioConfig,
  CropConfig,
  ExportFormat,
  ResolutionPreset,
  SizeMode,
  SplitConfig,
  SubtitleStyleConfig,
  TextPosition,
  VideoEffectsConfig,
} from './video';

export type PremiereToolId =
  | 'select' // V
  | 'track_forward' // A
  | 'track_backward' // Shift+A
  | 'ripple' // B
  | 'rolling' // N
  | 'rate_stretch' // R
  | 'razor' // C
  | 'slip' // Y
  | 'slide' // U
  | 'pen' // P
  | 'rectangle' // Pen group: Rectangle (draws a shape graphic)
  | 'ellipse' // Pen group: Ellipse (draws a shape graphic)
  | 'hand' // H
  | 'zoom' // Z
  | 'type'; // T

export type TrackKind = 'video' | 'audio' | 'captions';

export type ClipKind = 'video' | 'audio' | 'text';

export type ClipLabelColor =
  | 'cerulean'
  | 'iris'
  | 'forest'
  | 'mango'
  | 'rose'
  | 'violet'
  | 'caribbean';

export type TransitionType =
  | 'none'
  | 'cross_dissolve'
  | 'dip_to_black'
  | 'dip_to_white'
  | 'wipe'
  | 'iris_round'
  | 'barn_doors'
  | 'slide'
  | 'constant_power'
  | 'constant_gain'
  | 'exponential_fade';

export interface ClipTransition {
  type: TransitionType;
  duration: number; // seconds
}

export type KeyframeInterpolation =
  | 'linear'
  | 'ease_in'
  | 'ease_out'
  | 'ease_in_out'
  | 'hold';

export interface KeyframePoint {
  /** Time offset in seconds relative to clip's timelineStart */
  time: number;
  /** Opacity: 0..100 (%), Volume: -48..+12 (dB) */
  value: number;
  interpolation?: KeyframeInterpolation;
}

export interface PropertyKeyframe {
  id: string;
  /** Time offset in seconds relative to clip's timelineStart */
  time: number;
  value: number;
  interpolation: KeyframeInterpolation;
}

export type AnimatedTrackMap = Record<string, PropertyKeyframe[]>;

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'hard_light'
  | 'soft_light'
  | 'difference'
  | 'exclusion';

export interface OpacityMaskConfig {
  shape: 'none' | 'ellipse' | 'rectangle';
  /** Normalized 0..1 center & dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
  feather: number; // 0..100 px
  expansion: number; // -50..50 (%)
  opacity: number; // 0..100 (%)
  inverted: boolean;
}

export interface FixedVideoEffects {
  motionEnabled: boolean;
  uniformScale: boolean;
  /** Width scale % when uniformScale is false (10..400) */
  scaleWidth: number;
  /** Continuous rotation in degrees (-360..360) */
  rotation: number;
  /** Pivot anchor point offset (-100..100 %) */
  anchorX: number;
  anchorY: number;
  opacityEnabled: boolean;
  blendMode: BlendMode;
  mask: OpacityMaskConfig;
  reverseSpeed: boolean;
}

export interface FixedAudioEffects {
  volumeEnabled: boolean;
  channelVolumeEnabled: boolean;
  leftDb: number; // -48..+12 dB
  rightDb: number; // -48..+12 dB
  pannerEnabled: boolean;
  /** -100 (Full Left) .. 0 (Center) .. +100 (Full Right) */
  balance: number;
}

export type AppliedEffectType =
  | 'lumetri_color'
  | 'gaussian_blur'
  | 'crop'
  | 'ultra_key'
  | 'sharpen'
  | 'drop_shadow'
  | 'film_grain'
  | 'warp_stabilizer'
  | 'brightness_contrast'
  | 'procamp'
  | 'black_white'
  | 'tint'
  | 'invert'
  | 'horizontal_flip'
  | 'vertical_flip'
  | 'parametric_eq'
  | 'compressor'
  | 'lowpass_filter'
  | 'highpass_filter'
  | 'denoise_fft'
  | 'studio_echo'
  | 'loudness_normalize'
  | 'amplify'
  | 'bass'
  | 'treble';

export interface AppliedEffectInstance {
  id: string;
  type: AppliedEffectType;
  category: 'video' | 'audio';
  name: string;
  enabled: boolean; // Premiere fx bypass button
  collapsed: boolean;
  params: Record<string, number | string | boolean>;
}

export interface SavedEffectPreset {
  id: string;
  name: string;
  category: 'video' | 'audio' | 'mixed';
  createdAt: number;
  fixedVideo?: Partial<FixedVideoEffects>;
  transform?: Partial<ClipTransform>;
  fixedAudio?: Partial<FixedAudioEffects>;
  appliedEffects: AppliedEffectInstance[];
}

export interface PasteAttributesMask {
  motion: boolean;
  opacity: boolean;
  speed: boolean;
  volumeAndPanner: boolean;
  videoEffects: boolean;
  audioEffects: boolean;
  scaleAttributeTimes: boolean;
}

export interface ClipTransform {
  scale: number; // 10..400 (%)
  posX: number; // -100..100 (% offset from center)
  posY: number; // -100..100 (% offset from center)
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
}

export interface TitleClipStyle {
  text: string;
  position: TextPosition;
  posX?: number; // normalized 0..1 optional custom placement
  posY?: number;
  fontSize: number;
  color: string;
  opacity: number;
  boxBg: boolean;
  // Essential Graphics extensions
  fontFamily?: string;
  fontWeight?: 400 | 600 | 700 | 800;
  letterSpacing?: number; // px (-5..30)
  lineHeight?: number; // 0.9..2.2
  align?: 'left' | 'center' | 'right';
  strokeEnabled?: boolean;
  strokeColor?: string;
  strokeWidth?: number; // 0..10 px
  shadowEnabled?: boolean;
  shadowColor?: string;
  shadowBlur?: number; // 0..30 px
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  boxColor?: string;
  boxOpacity?: number; // 0..1
  boxPadding?: number; // 2..36 px
}

export type ShapeKind = 'rectangle' | 'ellipse';

/** A Rectangle / Ellipse graphic (Pen-group shape tools). */
export interface ShapeStyle {
  shape: ShapeKind;
  /** Bounding box as a fraction of the frame; x / y = top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  fillEnabled: boolean;
  fillColor: string;
  /** 0..1 */
  fillOpacity: number;
  strokeEnabled: boolean;
  strokeColor: string;
  /** Inner stroke width in pixels at 1080p. */
  strokeWidth: number;
  /** Rectangle corner radius in pixels at 1080p. */
  cornerRadius: number;
}

export interface TimelineClip {
  id: string;
  name: string;
  kind: ClipKind;
  trackId: string;
  /** References uploaded media jobId (null for generated text/title clips) */
  mediaJobId: string | null;
  /** Source file total duration (used to clamp trims, slip, rolling, slide) */
  mediaDuration: number;
  /** Links video & audio clips together (null when unlinked) */
  linkGroupId: string | null;
  /** Position on sequence timeline (seconds) */
  timelineStart: number;
  /** Source in/out points inside the media file (seconds) */
  sourceIn: number;
  sourceOut: number;
  /** Playback speed multiplier (0.25..4.0) */
  speed: number;
  /** Opacity 0..100 for video/text clips */
  opacity: number;
  opacityKeyframes: KeyframePoint[];
  /** Volume in dB (-48..+12) for audio clips */
  volumeDb: number;
  volumeKeyframes: KeyframePoint[];
  transform: ClipTransform;
  transitionIn: ClipTransition;
  transitionOut: ClipTransition;
  labelColor: ClipLabelColor;
  disabled: boolean;
  titleStyle?: TitleClipStyle;
  /** Graphic clips (kind 'text') drawn with the Rectangle / Ellipse tools */
  shapeStyle?: ShapeStyle;
  /** Adobe Premiere Pro Effect Controls full state */
  fixedVideo?: FixedVideoEffects;
  fixedAudio?: FixedAudioEffects;
  animatedProps?: AnimatedTrackMap;
  appliedEffects?: AppliedEffectInstance[];
}

export interface TrackState {
  id: string;
  name: string;
  kind: TrackKind;
  locked: boolean;
  visible: boolean; // video & captions
  muted: boolean; // audio
  solo: boolean; // audio
  syncLock: boolean;
  targeted: boolean;
  height: number; // px
}

export interface SequenceMarker {
  id: string;
  time: number;
  name: string;
  comment: string;
  color: 'green' | 'amber' | 'red' | 'blue';
}

export interface SequenceSettings {
  resolutionPreset: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  preventUpscale: boolean;
  crop: CropConfig;
  effects: VideoEffectsConfig;
  audio: AudioConfig;
  subtitleEnabled: boolean;
  subtitleFileName?: string | null;
  subtitleStyle: SubtitleStyleConfig;
  output: {
    format: ExportFormat;
    sizeMode: SizeMode;
    targetSizeBytes?: number;
    strictMaxSize: boolean;
    crf: number;
    useGpu: boolean;
    split: SplitConfig;
    exportRange: 'entire' | 'in_out';
    /** Advanced encoder settings (always fully populated in the client state). */
    advanced: AdvancedExportSettings;
  };
  platformPresetId?: string | null;
}

export interface SequenceState {
  tracks: TrackState[];
  clips: TimelineClip[];
  markers: SequenceMarker[];
  workAreaIn: number | null;
  workAreaOut: number | null;
  linkedSelection: boolean;
  snapEnabled: boolean;
  settings: SequenceSettings;
}

export const CLIP_LABEL_COLORS: Record<
  ClipLabelColor,
  { bg: string; header: string; border: string; activeBorder: string; label: string }
> = {
  cerulean: {
    bg: 'rgba(74, 116, 184, 0.72)',
    header: 'rgba(37, 62, 104, 0.94)',
    border: '#3a5c94',
    activeBorder: '#9fd0ff',
    label: 'Cerulean',
  },
  iris: {
    bg: 'rgba(114, 108, 196, 0.72)',
    header: 'rgba(65, 60, 125, 0.94)',
    border: '#5a54a8',
    activeBorder: '#c8c3ff',
    label: 'Iris',
  },
  forest: {
    bg: 'rgba(47, 143, 107, 0.65)',
    header: 'rgba(24, 74, 55, 0.92)',
    border: '#267054',
    activeBorder: '#7ef0c2',
    label: 'Forest',
  },
  mango: {
    bg: 'rgba(212, 138, 42, 0.75)',
    header: 'rgba(130, 81, 18, 0.94)',
    border: '#a86b1d',
    activeBorder: '#ffd485',
    label: 'Mango',
  },
  rose: {
    bg: 'rgba(186, 78, 114, 0.72)',
    header: 'rgba(115, 41, 66, 0.94)',
    border: '#993d5c',
    activeBorder: '#ffadc6',
    label: 'Rose',
  },
  violet: {
    bg: 'rgba(148, 82, 186, 0.72)',
    header: 'rgba(89, 44, 115, 0.94)',
    border: '#784099',
    activeBorder: '#e2b5ff',
    label: 'Violet',
  },
  caribbean: {
    bg: 'rgba(45, 148, 166, 0.72)',
    header: 'rgba(24, 88, 99, 0.94)',
    border: '#237887',
    activeBorder: '#8ee9f7',
    label: 'Caribbean',
  },
};
