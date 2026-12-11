import type {
  AppliedEffectInstance,
  AppliedEffectType,
  FixedAudioEffects,
  FixedVideoEffects,
  TransitionType,
} from '../types/sequence';

export interface EffectParamSchema {
  key: string;
  label: string;
  kind: 'number' | 'color' | 'select' | 'boolean';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  keyframeable?: boolean;
  options?: Array<{ value: string; label: string }>;
  group?: string;
}

export interface EffectCatalogEntry {
  type: AppliedEffectType;
  name: string;
  category: 'video' | 'audio';
  folder: string;
  description: string;
  defaults: Record<string, number | string | boolean>;
  params: EffectParamSchema[];
}

export interface TransitionCatalogEntry {
  type: TransitionType;
  name: string;
  category: 'video' | 'audio';
  folder: string;
  defaultDuration: number;
  description: string;
}

export const LUMETRI_LOOK_PRESETS: Record<
  string,
  { label: string; patch: Record<string, number> }
> = {
  none: { label: 'None (Custom)', patch: {} },
  cinematic_teal_orange: {
    label: 'Cinematic Teal & Orange',
    patch: { temperature: 16, tint: -8, exposure: 0.1, contrast: 22, highlights: -10, shadows: -12, saturation: 118, vignette: -28 },
  },
  vintage_warm: {
    label: 'Vintage Warm Film',
    patch: { temperature: 28, tint: 8, exposure: 0.05, contrast: -8, highlights: -15, shadows: 14, saturation: 85, fadeFilm: 24, vignette: -22 },
  },
  noir_bw: {
    label: 'Noir High Contrast B&W',
    patch: { temperature: 0, tint: 0, exposure: 0.05, contrast: 42, highlights: 15, shadows: -20, saturation: 0, vignette: -35 },
  },
  moody_dark: {
    label: 'Moody Dark Cinema',
    patch: { temperature: -18, tint: -4, exposure: -0.35, contrast: 28, highlights: -22, shadows: -18, saturation: 82, vignette: -38 },
  },
  vibrant_vlog: {
    label: 'Vibrant Crisp Vlog',
    patch: { temperature: 6, tint: 2, exposure: 0.25, contrast: 14, highlights: 8, shadows: 12, saturation: 128, sharpen: 20, vignette: 0 },
  },
};

export const PARAMETRIC_EQ_PRESETS: Record<
  string,
  { label: string; patch: Record<string, number> }
> = {
  flat: { label: 'Default (Flat)', patch: { lowGain: 0, midFreq: 1200, midGain: 0, highGain: 0 } },
  vocal_clarity: { label: 'Vocal Enhancer', patch: { lowGain: -3, midFreq: 2400, midGain: 4.5, highGain: 3 } },
  podcast_warmth: { label: 'Podcast Warmth', patch: { lowGain: 4, midFreq: 800, midGain: -2, highGain: 2.5 } },
  bass_boost: { label: 'Bass Boost', patch: { lowGain: 7.5, midFreq: 1000, midGain: 0, highGain: 1.5 } },
  telephone: { label: 'Old Telephone', patch: { lowGain: -16, midFreq: 1600, midGain: 8, highGain: -15 } },
};

export const EFFECTS_CATALOG: EffectCatalogEntry[] = [
  // ==================== VIDEO EFFECTS ====================
  {
    type: 'lumetri_color',
    name: 'Lumetri Color',
    category: 'video',
    folder: 'Color Correction',
    description: 'Premiere Pro color grading: Basic Correction, Creative Looks & Vignette',
    defaults: {
      look: 'none',
      temperature: 0,
      tint: 0,
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      saturation: 100,
      fadeFilm: 0,
      sharpen: 0,
      vignette: 0,
    },
    params: [
      {
        key: 'look',
        label: 'Look Preset',
        kind: 'select',
        group: 'Creative',
        options: Object.entries(LUMETRI_LOOK_PRESETS).map(([v, d]) => ({
          value: v,
          label: d.label,
        })),
      },
      { key: 'temperature', label: 'Temperature', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true, group: 'Basic Correction' },
      { key: 'tint', label: 'Tint', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true, group: 'Basic Correction' },
      { key: 'exposure', label: 'Exposure', kind: 'number', min: -3, max: 3, step: 0.05, keyframeable: true, group: 'Basic Correction' },
      { key: 'contrast', label: 'Contrast', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true, group: 'Basic Correction' },
      { key: 'highlights', label: 'Highlights', kind: 'number', min: -100, max: 100, step: 1, group: 'Basic Correction' },
      { key: 'shadows', label: 'Shadows', kind: 'number', min: -100, max: 100, step: 1, group: 'Basic Correction' },
      { key: 'saturation', label: 'Saturation', kind: 'number', min: 0, max: 200, step: 1, unit: '%', keyframeable: true, group: 'Basic Correction' },
      { key: 'fadeFilm', label: 'Faded Film', kind: 'number', min: 0, max: 100, step: 1, group: 'Creative' },
      { key: 'sharpen', label: 'Sharpen', kind: 'number', min: 0, max: 100, step: 1, group: 'Creative' },
      { key: 'vignette', label: 'Vignette', kind: 'number', min: -100, max: 100, step: 1, group: 'Vignette' },
    ],
  },
  {
    type: 'gaussian_blur',
    name: 'Gaussian Blur',
    category: 'video',
    folder: 'Blur & Sharpen',
    description: 'Smooth optical blur along Horizontal, Vertical, or both axes',
    defaults: { blurriness: 12, dimensions: 'both' },
    params: [
      { key: 'blurriness', label: 'Blurriness', kind: 'number', min: 0, max: 100, step: 0.5, keyframeable: true },
      {
        key: 'dimensions',
        label: 'Blur Dimensions',
        kind: 'select',
        options: [
          { value: 'both', label: 'Horizontal & Vertical' },
          { value: 'horizontal', label: 'Horizontal Only' },
          { value: 'vertical', label: 'Vertical Only' },
        ],
      },
    ],
  },
  {
    type: 'sharpen',
    name: 'Sharpen',
    category: 'video',
    folder: 'Blur & Sharpen',
    description: 'Increases edge micro-contrast and crispness (unsharp mask)',
    defaults: { amount: 25 },
    params: [
      { key: 'amount', label: 'Sharpen Amount', kind: 'number', min: 0, max: 100, step: 1, keyframeable: true },
    ],
  },
  {
    type: 'crop',
    name: 'Crop',
    category: 'video',
    folder: 'Transform',
    description: 'Keyframable Left, Top, Right, and Bottom clip edge crop',
    defaults: { left: 0, top: 0, right: 0, bottom: 0 },
    params: [
      { key: 'left', label: 'Left', kind: 'number', min: 0, max: 95, step: 0.5, unit: '%', keyframeable: true },
      { key: 'top', label: 'Top', kind: 'number', min: 0, max: 95, step: 0.5, unit: '%', keyframeable: true },
      { key: 'right', label: 'Right', kind: 'number', min: 0, max: 95, step: 0.5, unit: '%', keyframeable: true },
      { key: 'bottom', label: 'Bottom', kind: 'number', min: 0, max: 95, step: 0.5, unit: '%', keyframeable: true },
    ],
  },
  {
    type: 'ultra_key',
    name: 'Ultra Key',
    category: 'video',
    folder: 'Keying',
    description: 'Green / Blue Screen Chroma Key with spill suppression',
    defaults: { keyColor: '#00b140', similarity: 0.18, blend: 0.08, spillSuppression: 45 },
    params: [
      { key: 'keyColor', label: 'Key Color', kind: 'color' },
      { key: 'similarity', label: 'Similarity', kind: 'number', min: 0.01, max: 0.6, step: 0.01 },
      { key: 'blend', label: 'Smoothness', kind: 'number', min: 0, max: 0.5, step: 0.01 },
      { key: 'spillSuppression', label: 'Spill Suppression', kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
    ],
  },
  {
    type: 'drop_shadow',
    name: 'Drop Shadow',
    category: 'video',
    folder: 'Perspective',
    description: 'Adds soft directional drop shadow behind PiP overlays & graphics',
    defaults: { color: '#000000', opacity: 65, direction: 135, distance: 12, softness: 14 },
    params: [
      { key: 'color', label: 'Shadow Color', kind: 'color' },
      { key: 'opacity', label: 'Opacity', kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
      { key: 'direction', label: 'Direction', kind: 'number', min: 0, max: 360, step: 1, unit: '°' },
      { key: 'distance', label: 'Distance', kind: 'number', min: 0, max: 80, step: 1, unit: 'px' },
      { key: 'softness', label: 'Softness', kind: 'number', min: 0, max: 40, step: 1, unit: 'px' },
    ],
  },
  {
    type: 'film_grain',
    name: 'Noise & Film Grain',
    category: 'video',
    folder: 'Noise & Grain',
    description: 'Adds organic analog cinema grain texture',
    defaults: { amount: 14 },
    params: [
      { key: 'amount', label: 'Amount of Noise', kind: 'number', min: 0, max: 60, step: 1, unit: '%', keyframeable: true },
    ],
  },
  {
    type: 'warp_stabilizer',
    name: 'Warp Stabilizer',
    category: 'video',
    folder: 'Distort',
    description: '2-pass handheld camera shake reduction via FFmpeg vidstab',
    defaults: { smoothness: 20, shakiness: 5 },
    params: [
      { key: 'smoothness', label: 'Smoothness', kind: 'number', min: 5, max: 60, step: 1, unit: '%' },
      { key: 'shakiness', label: 'Shakiness', kind: 'number', min: 1, max: 10, step: 1 },
    ],
  },

  {
    type: 'brightness_contrast',
    name: 'Brightness & Contrast',
    category: 'video',
    folder: 'Color Correction',
    description: 'Quick overall brightness and contrast',
    defaults: { brightness: 0, contrast: 0 },
    params: [
      { key: 'brightness', label: 'Brightness', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true },
      { key: 'contrast', label: 'Contrast', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true },
    ],
  },
  {
    type: 'procamp',
    name: 'ProcAmp',
    category: 'video',
    folder: 'Adjust',
    description: 'Brightness, Contrast, Hue and Saturation like a video processing amplifier',
    defaults: { brightness: 0, contrast: 100, hue: 0, saturation: 100 },
    params: [
      { key: 'brightness', label: 'Brightness', kind: 'number', min: -100, max: 100, step: 1, keyframeable: true },
      { key: 'contrast', label: 'Contrast', kind: 'number', min: 0, max: 200, step: 1, unit: '%', keyframeable: true },
      { key: 'hue', label: 'Hue', kind: 'number', min: -180, max: 180, step: 1, unit: '°', keyframeable: true },
      { key: 'saturation', label: 'Saturation', kind: 'number', min: 0, max: 300, step: 1, unit: '%', keyframeable: true },
    ],
  },
  {
    type: 'black_white',
    name: 'Black & White',
    category: 'video',
    folder: 'Image Control',
    description: 'Turns the clip grayscale (luminance kept)',
    defaults: {},
    params: [],
  },
  {
    type: 'tint',
    name: 'Tint',
    category: 'video',
    folder: 'Color Correction',
    description: 'Maps dark tones to one colour and light tones to another (duotone / sepia looks)',
    defaults: { mapBlack: '#000000', mapWhite: '#ffd9a0', amount: 100 },
    params: [
      { key: 'mapBlack', label: 'Map Black To', kind: 'color' },
      { key: 'mapWhite', label: 'Map White To', kind: 'color' },
      { key: 'amount', label: 'Amount to Tint', kind: 'number', min: 0, max: 100, step: 1, unit: '%', keyframeable: true },
    ],
  },
  {
    type: 'invert',
    name: 'Invert',
    category: 'video',
    folder: 'Channel',
    description: 'Inverts the colours (photo negative), blended with the original',
    defaults: { amount: 100 },
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, unit: '%', keyframeable: true },
    ],
  },
  {
    type: 'horizontal_flip',
    name: 'Horizontal Flip',
    category: 'video',
    folder: 'Transform',
    description: 'Mirrors the clip left ↔ right',
    defaults: {},
    params: [],
  },
  {
    type: 'vertical_flip',
    name: 'Vertical Flip',
    category: 'video',
    folder: 'Transform',
    description: 'Flips the clip upside down',
    defaults: {},
    params: [],
  },

  // ==================== AUDIO EFFECTS ====================
  {
    type: 'parametric_eq',
    name: 'Parametric Equalizer',
    category: 'audio',
    folder: 'Filter & EQ',
    description: '3-Band live Web Audio + FFmpeg parametric EQ with vocal presets',
    defaults: { preset: 'flat', lowGain: 0, midFreq: 1200, midGain: 0, highGain: 0 },
    params: [
      {
        key: 'preset',
        label: 'Preset',
        kind: 'select',
        options: Object.entries(PARAMETRIC_EQ_PRESETS).map(([v, d]) => ({
          value: v,
          label: d.label,
        })),
      },
      { key: 'lowGain', label: 'Low (100 Hz)', kind: 'number', min: -18, max: 18, step: 0.5, unit: 'dB' },
      { key: 'midFreq', label: 'Mid Freq', kind: 'number', min: 250, max: 4500, step: 50, unit: 'Hz' },
      { key: 'midGain', label: 'Mid Gain', kind: 'number', min: -18, max: 18, step: 0.5, unit: 'dB' },
      { key: 'highGain', label: 'High (6 kHz)', kind: 'number', min: -18, max: 18, step: 0.5, unit: 'dB' },
    ],
  },
  {
    type: 'compressor',
    name: 'Dynamics Compressor',
    category: 'audio',
    folder: 'Amplitude & Compression',
    description: 'Controls dynamic range for punchy, consistent dialogue',
    defaults: { threshold: -18, ratio: 4, attack: 10, release: 150, makeup: 2 },
    params: [
      { key: 'threshold', label: 'Threshold', kind: 'number', min: -50, max: 0, step: 1, unit: 'dB' },
      { key: 'ratio', label: 'Ratio', kind: 'number', min: 1, max: 20, step: 0.5, unit: ':1' },
      { key: 'attack', label: 'Attack', kind: 'number', min: 1, max: 200, step: 1, unit: 'ms' },
      { key: 'release', label: 'Release', kind: 'number', min: 20, max: 1000, step: 10, unit: 'ms' },
      { key: 'makeup', label: 'MakeUp Gain', kind: 'number', min: 0, max: 24, step: 0.5, unit: 'dB' },
    ],
  },
  {
    type: 'lowpass_filter',
    name: 'Lowpass Filter',
    category: 'audio',
    folder: 'Filter & EQ',
    description: 'Attenuates high frequencies (muffled / underwater effect)',
    defaults: { cutoff: 1200 },
    params: [
      { key: 'cutoff', label: 'Cutoff', kind: 'number', min: 120, max: 18000, step: 50, unit: 'Hz', keyframeable: true },
    ],
  },
  {
    type: 'highpass_filter',
    name: 'Highpass Filter',
    category: 'audio',
    folder: 'Filter & EQ',
    description: 'Removes low rumble, wind, and mic handling noise',
    defaults: { cutoff: 120 },
    params: [
      { key: 'cutoff', label: 'Cutoff', kind: 'number', min: 40, max: 4000, step: 10, unit: 'Hz', keyframeable: true },
    ],
  },
  {
    type: 'denoise_fft',
    name: 'DeNoise (FFT)',
    category: 'audio',
    folder: 'Noise Reduction',
    description: 'Reduces constant background hum, hiss, and fan noise',
    defaults: { noiseFloor: -25 },
    params: [
      { key: 'noiseFloor', label: 'Noise Floor', kind: 'number', min: -50, max: -15, step: 1, unit: 'dB' },
    ],
  },
  {
    type: 'studio_echo',
    name: 'Studio Echo',
    category: 'audio',
    folder: 'Delay & Echo',
    description: 'Adds spatial delay / echo reflection',
    defaults: { delayMs: 260, decay: 0.35 },
    params: [
      { key: 'delayMs', label: 'Delay', kind: 'number', min: 40, max: 900, step: 10, unit: 'ms' },
      { key: 'decay', label: 'Decay', kind: 'number', min: 0.05, max: 0.8, step: 0.05 },
    ],
  },
  {
    type: 'amplify',
    name: 'Amplify',
    category: 'audio',
    folder: 'Amplitude & Compression',
    description: 'Boosts or cuts the level by a fixed number of decibels',
    defaults: { gain: 6 },
    params: [
      { key: 'gain', label: 'Gain', kind: 'number', min: -24, max: 24, step: 0.5, unit: 'dB' },
    ],
  },
  {
    type: 'bass',
    name: 'Bass',
    category: 'audio',
    folder: 'Filter & EQ',
    description: 'Boosts or cuts low frequencies (shelf at 100 Hz)',
    defaults: { boost: 6 },
    params: [
      { key: 'boost', label: 'Boost', kind: 'number', min: -24, max: 24, step: 0.5, unit: 'dB' },
    ],
  },
  {
    type: 'treble',
    name: 'Treble',
    category: 'audio',
    folder: 'Filter & EQ',
    description: 'Boosts or cuts high frequencies (shelf at 6 kHz)',
    defaults: { boost: 4 },
    params: [
      { key: 'boost', label: 'Boost', kind: 'number', min: -24, max: 24, step: 0.5, unit: 'dB' },
    ],
  },
  {
    type: 'loudness_normalize',
    name: 'Loudness Normalizer',
    category: 'audio',
    folder: 'Amplitude & Compression',
    description: 'Broadcast EBU R128 loudness leveling',
    defaults: { targetLufs: -16 },
    params: [
      { key: 'targetLufs', label: 'Target Loudness', kind: 'number', min: -24, max: -12, step: 1, unit: 'LUFS' },
    ],
  },
];

export const TRANSITIONS_CATALOG: TransitionCatalogEntry[] = [
  { type: 'cross_dissolve', name: 'Cross Dissolve', category: 'video', folder: 'Dissolve', defaultDuration: 0.5, description: 'Fades the clip in / out through transparency' },
  { type: 'dip_to_black', name: 'Dip to Black', category: 'video', folder: 'Dissolve', defaultDuration: 0.5, description: 'Fades to and from black' },
  { type: 'dip_to_white', name: 'Dip to White', category: 'video', folder: 'Dissolve', defaultDuration: 0.5, description: 'Fades to and from white' },
  { type: 'wipe', name: 'Wipe', category: 'video', folder: 'Wipe', defaultDuration: 0.6, description: 'A soft edge sweeps across from left to right' },
  { type: 'barn_doors', name: 'Barn Doors', category: 'video', folder: 'Wipe', defaultDuration: 0.6, description: 'Opens from the centre like two doors (closes on the way out)' },
  { type: 'iris_round', name: 'Iris Round', category: 'video', folder: 'Iris', defaultDuration: 0.7, description: 'Opens through a growing circle from the centre' },
  { type: 'slide', name: 'Slide', category: 'video', folder: 'Slide', defaultDuration: 0.5, description: 'The clip slides in from the left (and back out)' },
  { type: 'constant_power', name: 'Constant Power', category: 'audio', folder: 'Crossfade', defaultDuration: 0.5, description: 'Equal-power fade — smooth, no dip in loudness (default in Premiere)' },
  { type: 'constant_gain', name: 'Constant Gain', category: 'audio', folder: 'Crossfade', defaultDuration: 0.5, description: 'Linear fade — can sound abrupt' },
  { type: 'exponential_fade', name: 'Exponential Fade', category: 'audio', folder: 'Crossfade', defaultDuration: 0.8, description: 'Logarithmic-feeling fade, quiet for longer then rises' },
];

export function getEffectCatalogEntry(type: AppliedEffectType): EffectCatalogEntry {
  return EFFECTS_CATALOG.find((e) => e.type === type) ?? EFFECTS_CATALOG[0];
}

let fxUid = 1;
export function createEffectInstance(type: AppliedEffectType): AppliedEffectInstance {
  const entry = getEffectCatalogEntry(type);
  return {
    id: `fx-${type}-${Date.now()}-${fxUid++}`,
    type: entry.type,
    category: entry.category,
    name: entry.name,
    enabled: true,
    collapsed: false,
    params: { ...entry.defaults },
  };
}

/**
 * An effect pre-loaded with a built-in look (Lumetri Color) or curve (Parametric EQ) —
 * what the Effects panel's Presets › Lumetri Looks / EQ Presets bins apply.
 */
export function createBuiltInPresetInstance(kind: 'look' | 'eq', key: string): AppliedEffectInstance | null {
  if (kind === 'look') {
    const look = LUMETRI_LOOK_PRESETS[key];
    if (!look || key === 'none') return null;
    const inst = createEffectInstance('lumetri_color');
    return { ...inst, params: { ...inst.params, ...look.patch, look: key } };
  }
  const eq = PARAMETRIC_EQ_PRESETS[key];
  if (!eq || key === 'flat') return null;
  const inst = createEffectInstance('parametric_eq');
  return { ...inst, params: { ...inst.params, ...eq.patch, preset: key } };
}

export function createDefaultFixedVideo(): FixedVideoEffects {
  return {
    motionEnabled: true,
    uniformScale: true,
    scaleWidth: 100,
    rotation: 0,
    anchorX: 0,
    anchorY: 0,
    opacityEnabled: true,
    blendMode: 'normal',
    mask: {
      shape: 'none',
      x: 0.5,
      y: 0.5,
      w: 0.6,
      h: 0.6,
      feather: 12,
      expansion: 0,
      opacity: 100,
      inverted: false,
    },
    reverseSpeed: false,
  };
}

export function createDefaultFixedAudio(): FixedAudioEffects {
  return {
    volumeEnabled: true,
    channelVolumeEnabled: true,
    leftDb: 0,
    rightDb: 0,
    pannerEnabled: true,
    balance: 0,
  };
}
