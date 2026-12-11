import {
  AlertTriangle,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  FileText,
  Film,
  Gauge,
  HardDrive,
  Lightbulb,
  ListVideo,
  Loader2,
  Play,
  Sliders,
  Split,
  Tag,
  Volume2,
  XCircle,
  Zap,
} from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { isAnimatedImageFormat, isAudioOnlyFormat } from '../lib/bitratePreview';
import {
  codecEfficiencyFor,
  defaultExportBaseName,
  describePlanRateControl,
  FORMAT_INFO,
  formatKbps,
  getFormatInfo,
  gpuEncoderFor,
  isLosslessAudioFormat,
  isVideoCodecFormat,
  PRORES_MBPS_1080P30,
  PRORES_PROFILE_LABEL,
  resolveAdvancedSettings,
  sanitizeExportBaseName,
  softwareEncoderFor,
  SPEED_OPTIONS,
  supportsChapters,
  supportsEmbeddedCaptions,
  supportsRateControl,
  supportsTenBit,
  type FormatGroup,
} from '../lib/exportSettings';
import { formatBytes, formatTimecode } from '../lib/formatters';
import type { SequenceSettings } from '../types/sequence';
import type {
  AdvancedExportSettings,
  AudioConfig,
  AudioMode,
  BitratePlan,
  ContentTune,
  EncodingSpeed,
  ExportFormat,
  H264Level,
  H264Profile,
  HardwareEncoderInfo,
  ResolutionPreset,
  SizeMode,
  SizeUnit,
  SplitConfig,
  VideoEffectsConfig,
  VideoMetadata,
} from '../types/video';

interface ExportPanelProps {
  settings: SequenceSettings;
  plan: BitratePlan;
  sourceMeta: VideoMetadata;
  targetSizeInput: string;
  sizeUnit: SizeUnit;
  hasAudio: boolean;
  captionCount: number;
  markerCount: number;
  hardware: HardwareEncoderInfo | null;
  isGeneratingSample: boolean;
  hasWorkArea: boolean;
  /** Exports currently queued or rendering. */
  queueActiveCount: number;
  /** Short confirmation shown after adding an export to the queue. */
  queueNotice: string | null;
  onUpdateSettings: (updater: (prev: SequenceSettings) => SequenceSettings) => void;
  onChangeTargetSizeInput: (val: string, unit: SizeUnit) => void;
  onGenerateSamplePreview: () => void;
  onStartExport: () => void;
  onOpenQueue: () => void;
}

// ---------------------------------------------------------------------------
// Static option tables
// ---------------------------------------------------------------------------

const GROUPS: Array<{ id: FormatGroup | 'video_master'; label: string; formats: ExportFormat[] }> = [
  { id: 'video_master', label: 'Video', formats: ['mp4', 'hevc', 'av1', 'webm', 'prores'] },
  { id: 'image', label: 'Animated image', formats: ['gif', 'webp'] },
  { id: 'audio', label: 'Audio only', formats: ['mp3', 'm4a', 'opus', 'wav', 'flac'] },
];

const SIZE_PRESETS: Array<{ label: string; value: string; unit: SizeUnit }> = [
  { label: '8 MB', value: '8', unit: 'MB' },
  { label: '10 MB', value: '10', unit: 'MB' },
  { label: '16 MB', value: '16', unit: 'MB' },
  { label: '25 MB', value: '25', unit: 'MB' },
  { label: '50 MB', value: '50', unit: 'MB' },
  { label: '100 MB', value: '100', unit: 'MB' },
];

const BITRATE_CHIPS_MBPS = [2.5, 5, 8, 12, 20, 35];

const RESOLUTIONS: Array<{ id: ResolutionPreset; label: string }> = [
  { id: 'original', label: 'Match source' },
  { id: '2160p', label: '2160p (4K)' },
  { id: '1440p', label: '1440p (2K)' },
  { id: '1080p', label: '1080p (Full HD)' },
  { id: '720p', label: '720p (HD)' },
  { id: '480p', label: '480p' },
  { id: '360p', label: '360p' },
  { id: '240p', label: '240p' },
  { id: 'custom', label: 'Custom…' },
];

const VIDEO_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
const ANIMATED_FPS = [8, 10, 12, 15, 20, 24, 30];

const KEYFRAME_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Auto (encoder default)' },
  { value: 0.5, label: 'Every 0.5 s' },
  { value: 1, label: 'Every 1 s' },
  { value: 2, label: 'Every 2 s (streaming)' },
  { value: 4, label: 'Every 4 s' },
  { value: 10, label: 'Every 10 s' },
];

const TUNE_LABEL: Record<ContentTune, string> = {
  auto: 'Auto',
  film: 'Film / live action',
  animation: 'Animation',
  grain: 'Preserve film grain',
  screen: 'Screen recording',
};

const LOUDNESS_TARGETS: Array<{ value: number; label: string }> = [
  { value: -14, label: '−14 LUFS · YouTube / Spotify' },
  { value: -16, label: '−16 LUFS · Podcast / Apple' },
  { value: -23, label: '−23 LUFS · Broadcast EBU R128' },
  { value: -24, label: '−24 LUFS · Broadcast ATSC A/85' },
];

const AUDIO_BITRATES: Array<{ value: AudioMode; label: string }> = [
  { value: 'auto', label: 'Auto (adaptive)' },
  { value: '320k', label: '320 kbps' },
  { value: '256k', label: '256 kbps' },
  { value: '192k', label: '192 kbps' },
  { value: '128k', label: '128 kbps' },
  { value: '96k', label: '96 kbps' },
  { value: '64k', label: '64 kbps' },
];

const SPEED_PRESETS: Record<string, Record<EncodingSpeed, string>> = {
  libx264: { fastest: 'preset veryfast', fast: 'preset faster', balanced: 'preset medium', quality: 'preset slow', best: 'preset slower' },
  libx265: { fastest: 'preset ultrafast', fast: 'preset veryfast', balanced: 'preset medium', quality: 'preset slow', best: 'preset slower' },
  'libaom-av1': { fastest: 'cpu-used 8', fast: 'cpu-used 7', balanced: 'cpu-used 6', quality: 'cpu-used 5', best: 'cpu-used 4' },
  'libvpx-vp9': { fastest: 'cpu-used 8', fast: 'cpu-used 6', balanced: 'cpu-used 4', quality: 'cpu-used 2', best: 'cpu-used 1' },
  nvenc: { fastest: 'preset p1', fast: 'preset p2', balanced: 'preset p4', quality: 'preset p6', best: 'preset p7' },
  qsv: { fastest: 'preset veryfast', fast: 'preset faster', balanced: 'preset medium', quality: 'preset slow', best: 'preset veryslow' },
  amf: { fastest: 'quality speed', fast: 'quality speed', balanced: 'quality balanced', quality: 'quality quality', best: 'quality quality' },
};

const TIER_BADGE: Record<BitratePlan['qualityTier'], { label: string; cls: string }> = {
  high: { label: 'High', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  balanced: { label: 'Balanced', cls: 'bg-[#2680EB]/20 text-[#7ab8ff] border-[#2680EB]/40' },
  compressed: { label: 'Tight', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  critical: { label: 'Critical', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
};

const SECTIONS_KEY = 'mp4studio.export.sections.v1';
type SectionId = 'video' | 'rate' | 'audio' | 'captions' | 'metadata' | 'split';
const DEFAULT_OPEN: Record<SectionId, boolean> = {
  video: true,
  rate: true,
  audio: false,
  captions: false,
  metadata: false,
  split: false,
};

function loadOpenSections(): Record<SectionId, boolean> {
  try {
    const raw = localStorage.getItem(SECTIONS_KEY);
    if (raw) return { ...DEFAULT_OPEN, ...(JSON.parse(raw) as Partial<Record<SectionId, boolean>>) };
  } catch {
    // ignore corrupted storage
  }
  return DEFAULT_OPEN;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tuneOptionsFor(format: ExportFormat): ContentTune[] {
  if (format === 'mp4') return ['auto', 'film', 'animation', 'grain', 'screen'];
  if (format === 'hevc') return ['auto', 'animation', 'grain'];
  if (format === 'webm') return ['auto', 'film', 'screen'];
  return [];
}

function speedPresetHint(encoder: string, speed: EncodingSpeed): string {
  const key = encoder.endsWith('_nvenc')
    ? 'nvenc'
    : encoder.endsWith('_qsv')
    ? 'qsv'
    : encoder.endsWith('_amf')
    ? 'amf'
    : encoder;
  const map = SPEED_PRESETS[key];
  return map ? `${encoder} · ${map[speed]}` : encoder;
}

function audioCodecLabel(format: ExportFormat): string {
  switch (format) {
    case 'webm':
    case 'opus':
      return 'Opus';
    case 'mp3':
      return 'MP3 (LAME)';
    case 'prores':
    case 'wav':
      return 'PCM 16-bit';
    case 'flac':
      return 'FLAC lossless';
    default:
      return 'AAC-LC';
  }
}

/** YouTube-style recommended SDR upload bitrate for the output size / frame rate. */
function recommendedBitrateKbps(width: number, height: number, fps: number, format: ExportFormat): number {
  const short = Math.min(width, height);
  const hfr = fps > 40;
  let kbps: number;
  if (short >= 2000) kbps = hfr ? 53_000 : 35_000;
  else if (short >= 1400) kbps = hfr ? 24_000 : 16_000;
  else if (short >= 1000) kbps = hfr ? 12_000 : 8_000;
  else if (short >= 700) kbps = hfr ? 7_500 : 5_000;
  else if (short >= 460) kbps = hfr ? 4_000 : 2_500;
  else kbps = hfr ? 1_500 : 1_000;
  return Math.round(kbps / codecEfficiencyFor(format) / 100) * 100;
}

function roundFps(fps: number): number {
  return Math.round(fps * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Small UI primitives
// ---------------------------------------------------------------------------

const SELECT_CLS =
  'max-w-[180px] rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1.5 py-1 text-[11px] text-[#dcdcdc] focus:border-[#2680EB] focus:outline-none disabled:opacity-40';
const INPUT_CLS =
  'rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2 py-1 text-[11px] text-[#e0e0e0] placeholder:text-[#5f5f5f] focus:border-[#2680EB] focus:outline-none';

function Section({
  title,
  icon,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  icon: ReactNode;
  summary?: string | null;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-t border-[#2b2b2b]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 py-2 text-left"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-[#8c8c8c]" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-[#8c8c8c]" />
        )}
        <span className="shrink-0 text-[#4EA1FF]">{icon}</span>
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-[#c4c4c4]">
          {title}
        </span>
        {summary && (
          <span className="ml-auto min-w-0 truncate pl-2 font-mono text-[10px] text-[#7d7d7d]">
            {summary}
          </span>
        )}
      </button>
      {open && <div className="space-y-2.5 pb-3 pl-1">{children}</div>}
    </div>
  );
}

interface SegOption<T> {
  value: T;
  label: string;
  title?: string;
  disabled?: boolean;
}

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<SegOption<T>>;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex w-full rounded-[2px] bg-[#151515] p-0.5">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={`flex-1 rounded-[2px] px-1 py-1 text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${
              active ? 'bg-[#2680EB] text-white' : 'text-[#8c8c8c] hover:text-white'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 text-[#a8a8a8]">{label}</span>
        <div className="flex min-w-0 items-center justify-end gap-1">{children}</div>
      </div>
      {hint && <div className="mt-0.5 text-right text-[9px] text-[#707070]">{hint}</div>}
    </div>
  );
}

function Check({
  checked,
  onChange,
  disabled,
  children,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <label className={`block ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}>
      <span className="flex items-center gap-2 text-[#cfcfcf]">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{children}</span>
      </span>
      {hint && <span className="mt-0.5 block pl-5 text-[9px] text-[#707070]">{hint}</span>}
    </label>
  );
}

/** Text input that commits on blur / Enter (keeps undo history clean); Esc reverts. */
function DraftText({
  value,
  onCommit,
  placeholder,
  maxLength,
  ariaLabel,
  className,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelRef = useRef(false);
  return (
    <input
      type="text"
      aria-label={ariaLabel}
      value={draft ?? value}
      placeholder={placeholder}
      maxLength={maxLength}
      onFocus={() => setDraft(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancelRef.current && draft !== null && draft !== value) onCommit(draft);
        cancelRef.current = false;
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          cancelRef.current = true;
          e.currentTarget.blur();
        }
      }}
      className={`${INPUT_CLS} ${className ?? ''}`}
    />
  );
}

/** Numeric input that commits on blur / Enter; empty commits null. */
function DraftNumber({
  value,
  onCommit,
  placeholder,
  min,
  max,
  step,
  ariaLabel,
  className,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const shown = draft ?? (value === null ? '' : String(value));
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={shown}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step ?? 'any'}
      onFocus={() => setDraft(value === null ? '' : String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancelRef.current && draft !== null) {
          const num = draft.trim() === '' ? null : Number(draft);
          if (num === null) onCommit(null);
          else if (Number.isFinite(num)) {
            const clamped = Math.min(max ?? num, Math.max(min ?? num, num));
            if (clamped !== value) onCommit(clamped);
          }
        }
        cancelRef.current = false;
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          cancelRef.current = true;
          e.currentTarget.blur();
        }
      }}
      className={`${INPUT_CLS} font-mono text-[#4EA1FF] ${className ?? ''}`}
    />
  );
}

// ---------------------------------------------------------------------------
// Export panel
// ---------------------------------------------------------------------------

export function ExportPanel({
  settings,
  plan,
  sourceMeta,
  targetSizeInput,
  sizeUnit,
  hasAudio,
  captionCount,
  markerCount,
  hardware,
  isGeneratingSample,
  hasWorkArea,
  queueActiveCount,
  queueNotice,
  onUpdateSettings,
  onChangeTargetSizeInput,
  onGenerateSamplePreview,
  onStartExport,
  onOpenQueue,
}: ExportPanelProps) {
  const [open, setOpen] = useState<Record<SectionId, boolean>>(loadOpenSections);
  const toggle = (id: SectionId) => {
    const next = { ...open, [id]: !open[id] };
    setOpen(next);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
    } catch {
      // storage full / disabled
    }
  };

  // ----- state updaters -----
  const setSettings = (patch: Partial<SequenceSettings>) =>
    onUpdateSettings((prev) => ({ ...prev, ...patch }));
  const setOutput = (patch: Partial<SequenceSettings['output']>) =>
    onUpdateSettings((prev) => ({ ...prev, output: { ...prev.output, ...patch } }));
  const setAdvanced = (patch: Partial<AdvancedExportSettings>) =>
    onUpdateSettings((prev) => ({
      ...prev,
      output: { ...prev.output, advanced: { ...resolveAdvancedSettings(prev.output.advanced), ...patch } },
    }));
  const setAudio = (patch: Partial<AudioConfig>) =>
    onUpdateSettings((prev) => ({ ...prev, audio: { ...prev.audio, ...patch } }));
  const setEffects = (patch: Partial<VideoEffectsConfig>) =>
    onUpdateSettings((prev) => ({ ...prev, effects: { ...prev.effects, ...patch } }));
  const setSplit = (patch: Partial<SplitConfig>) =>
    onUpdateSettings((prev) => ({
      ...prev,
      output: { ...prev.output, split: { ...prev.output.split, ...patch } },
    }));

  // ----- derived -----
  const output = settings.output;
  const adv = resolveAdvancedSettings(output.advanced);
  const format = output.format;
  const info = getFormatInfo(format);
  const audioOnly = isAudioOnlyFormat(format);
  const animated = isAnimatedImageFormat(format);
  const codecFormat = isVideoCodecFormat(format);
  const rateFormat = supportsRateControl(format);
  const isProres = format === 'prores';
  const lossless = isLosslessAudioFormat(format);
  const split = output.split;
  const splitActive = split.enabled && !audioOnly;
  const tier = TIER_BADGE[plan.qualityTier];

  const gpuEncoder = gpuEncoderFor(format, hardware);
  const usingGpu = Boolean(output.useGpu && gpuEncoder);
  const encoderName = codecFormat
    ? usingGpu
      ? gpuEncoder!
      : softwareEncoderFor(format)
    : animated
    ? format === 'gif'
      ? 'palette 2-pass'
      : 'libwebp'
    : audioCodecLabel(format);

  const defaultAnimFps = format === 'gif' ? 12 : 15;
  const fpsValue = settings.effects.fps ?? null;
  const sourceFps = roundFps(sourceMeta.fps || 30);
  const outFps = animated ? fpsValue ?? defaultAnimFps : fpsValue ?? sourceFps;
  const fpsChoices = animated ? ANIMATED_FPS : VIDEO_FPS;
  const fpsOptions =
    fpsValue !== null && !fpsChoices.includes(fpsValue)
      ? [...fpsChoices, fpsValue].sort((a, b) => a - b)
      : fpsChoices;

  const sampleRate = format === 'webm' || format === 'opus' ? 48000 : adv.audioSampleRate;
  const channelsLabel = adv.audioChannels === 1 ? 'Mono' : 'Stereo';
  const audioMuted = !audioOnly && settings.audio.mode === 'mute';
  const loudness = settings.audio.loudnessTarget ?? -16;

  const autoBaseName = defaultExportBaseName(
    sourceMeta.originalName,
    plan.outputWidth,
    plan.outputHeight,
    format
  );
  const customBase = sanitizeExportBaseName(adv.fileName);
  const baseName = customBase || autoBaseName;
  const outputFileLabel = splitActive
    ? `${baseName}_part01${info.ext} … + ${baseName}_parts.zip`
    : `${baseName}${info.ext}`;

  const recommendedKbps =
    rateFormat && plan.outputWidth > 0
      ? recommendedBitrateKbps(plan.outputWidth, plan.outputHeight, outFps, format)
      : null;
  const bitrateTotalKbps = (plan.videoBitrateKbps ?? 0) + (plan.audioBitrateKbps ?? 0);

  const proresKbps = isProres
    ? Math.round(
        (PRORES_MBPS_1080P30[adv.proresProfile] ?? 220) *
          1000 *
          Math.max(0.05, (plan.outputWidth * plan.outputHeight * outFps) / (1920 * 1080 * 29.97))
      )
    : 0;

  const tuneOptions = tuneOptionsFor(format);
  const captionsAvailable = captionCount > 0 && !audioOnly;
  const captionsOn = captionsAvailable && settings.subtitleEnabled;
  const chaptersSupported = supportsChapters(format);
  const chaptersOn = adv.chapters && chaptersSupported && markerCount > 0;
  const tagCount = Object.values(adv.metadata).filter((v) => v.trim().length > 0).length;

  // ----- section summaries -----
  const videoSummary = audioOnly
    ? null
    : [
        `${plan.outputWidth}×${plan.outputHeight}`,
        `${outFps} fps`,
        isProres
          ? PRORES_PROFILE_LABEL[adv.proresProfile].replace('ProRes ', '')
          : codecFormat
          ? SPEED_OPTIONS.find((s) => s.id === adv.encodingSpeed)?.label
          : null,
        supportsTenBit(format) && adv.bitDepth === 10 ? '10-bit' : null,
        usingGpu ? 'GPU' : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const audioSummary = !hasAudio
    ? 'No audio'
    : audioMuted
    ? 'Muted'
    : [
        `${audioCodecLabel(format).split(' ')[0]}${lossless || isProres ? '' : ` ${plan.audioBitrateKbps} kbps`}`,
        `${sampleRate / 1000} kHz`,
        channelsLabel,
        settings.audio.normalize ? `${loudness} LUFS` : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const captionsSummary =
    [
      captionsOn
        ? adv.captionsMode === 'embedded' && supportsEmbeddedCaptions(format)
          ? 'Soft track'
          : adv.captionsMode === 'sidecar'
          ? '.srt sidecar'
          : 'Burn-in'
        : null,
      chaptersOn ? `Chapters (${markerCount} marker${markerCount > 1 ? 's' : ''})` : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Off';

  const metadataSummary = [
    adv.stripSourceMetadata ? 'Strip source' : 'Keep source',
    tagCount > 0 ? `${tagCount} tag${tagCount > 1 ? 's' : ''}` : null,
    adv.thumbnail && codecFormat ? 'JPG thumbnail' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const splitSummary = split.enabled
    ? split.mode === 'size'
      ? `≤ ${((split.maxBytes ?? 16 * 1024 * 1024) / (1024 * 1024)).toFixed(1)} MB parts`
      : `${split.maxDurationSec ?? 60}s parts`
    : 'Off';

  const estimateLabel = plan.estimatedOutputBytes
    ? `~${formatBytes(plan.estimatedOutputBytes)}`
    : plan.rateControl === 'crf'
    ? 'Varies (CRF)'
    : 'Auto';

  return (
    <div className="space-y-2.5 p-2.5 text-[11px]">
      {/* Output name */}
      <div>
        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
          <span>Output Name</span>
          <span className="font-mono normal-case tracking-normal text-[#6f6f6f]">{info.ext}</span>
        </div>
        <DraftText
          ariaLabel="Output file name"
          value={adv.fileName}
          placeholder={autoBaseName}
          maxLength={120}
          onCommit={(v) => setAdvanced({ fileName: v.trim() })}
          className="w-full"
        />
        <div className="mt-1 truncate font-mono text-[9.5px] text-[#7a7a7a]" title={outputFileLabel}>
          → {outputFileLabel}
        </div>
      </div>

      {/* Source range */}
      <div>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
          Source Range
        </div>
        <Segmented
          ariaLabel="Source range"
          value={output.exportRange}
          onChange={(v) => setOutput({ exportRange: v })}
          options={[
            { value: 'entire', label: 'Entire Sequence' },
            {
              value: 'in_out',
              label: 'Sequence In / Out',
              disabled: !hasWorkArea,
              title: hasWorkArea ? 'Export only the In → Out work area' : 'Press I and O to set In/Out',
            },
          ]}
        />
      </div>

      {/* Format */}
      <div>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">Format</div>
        <div className="space-y-1.5">
          {GROUPS.map((g) => (
            <div key={g.id}>
              <div className="mb-0.5 text-[9px] text-[#6c6c6c]">{g.label}</div>
              <div className="grid grid-cols-5 gap-1">
                {g.formats.map((id) => {
                  const f = FORMAT_INFO.find((x) => x.id === id)!;
                  const active = format === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={`${f.label} · ${f.codec} (${f.ext}) — ${f.hint}`}
                      aria-pressed={active}
                      onClick={() => setOutput({ format: id })}
                      className={`min-w-0 rounded-[2px] border px-1 py-1 text-left transition ${
                        active
                          ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                          : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
                      }`}
                    >
                      <div className="truncate text-[10.5px] font-bold">{f.label}</div>
                      <div className="truncate text-[8.5px] text-[#808080]">{f.codec}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-1 text-[9.5px] text-[#7a7a7a]">
          {info.label} · {info.codec} · <span className="font-mono">{info.ext}</span> — {info.hint}
        </div>
      </div>

      {/* VIDEO */}
      {!audioOnly && (
        <Section
          title="Video"
          icon={<Film className="h-3.5 w-3.5" />}
          summary={videoSummary}
          open={open.video}
          onToggle={() => toggle('video')}
        >
          <Row label="Frame size" hint={settings.preventUpscale ? 'Never upscales beyond the source' : undefined}>
            <select
              aria-label="Frame size"
              value={settings.resolutionPreset}
              onChange={(e) => setSettings({ resolutionPreset: e.target.value as ResolutionPreset })}
              className={SELECT_CLS}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id === 'original'
                    ? `Match source (${sourceMeta.displayWidth}×${sourceMeta.displayHeight})`
                    : r.label}
                </option>
              ))}
            </select>
            <span className="shrink-0 font-mono text-[10px] text-[#4EA1FF]">
              {plan.outputWidth}×{plan.outputHeight}
            </span>
          </Row>
          {settings.resolutionPreset === 'custom' && (
            <div className="flex items-center justify-end gap-1.5">
              <DraftNumber
                ariaLabel="Custom width"
                value={settings.customWidth ?? sourceMeta.displayWidth}
                min={16}
                max={7680}
                step={2}
                onCommit={(v) => setSettings({ customWidth: v ?? undefined })}
                className="w-20"
              />
              <span className="text-[#6c6c6c]">×</span>
              <DraftNumber
                ariaLabel="Custom height"
                value={settings.customHeight ?? sourceMeta.displayHeight}
                min={16}
                max={4320}
                step={2}
                onCommit={(v) => setSettings({ customHeight: v ?? undefined })}
                className="w-20"
              />
            </div>
          )}
          <Check
            checked={settings.preventUpscale}
            onChange={(v) => setSettings({ preventUpscale: v })}
          >
            Prevent upscaling
          </Check>

          <Row label="Frame rate">
            <select
              aria-label="Frame rate"
              value={fpsValue === null ? '' : String(fpsValue)}
              onChange={(e) => setEffects({ fps: e.target.value ? Number(e.target.value) : null })}
              className={SELECT_CLS}
            >
              <option value="">
                {animated ? `Default (${defaultAnimFps} fps)` : `Match source (${sourceFps} fps)`}
              </option>
              {fpsOptions.map((f) => (
                <option key={f} value={String(f)}>
                  {f} fps
                </option>
              ))}
            </select>
          </Row>

          {codecFormat && !isProres && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[#a8a8a8]">
                  <Gauge className="h-3 w-3" /> Encoding speed
                </span>
                <span className="font-mono text-[9px] text-[#707070]">
                  {speedPresetHint(encoderName, adv.encodingSpeed)}
                </span>
              </div>
              <Segmented
                ariaLabel="Encoding speed"
                value={adv.encodingSpeed}
                onChange={(v) => setAdvanced({ encodingSpeed: v })}
                options={SPEED_OPTIONS.map((s) => ({
                  value: s.id,
                  label: s.label,
                  title:
                    s.id === 'fastest'
                      ? 'Fastest render, larger file / lower quality per bit'
                      : s.id === 'best'
                      ? 'Slowest render, best compression'
                      : undefined,
                }))}
              />
              {format === 'av1' && !usingGpu && adv.encodingSpeed !== 'fastest' && (
                <div className="text-[9px] text-amber-300/80">
                  AV1 on CPU is slow; use Fast/Fastest for long sequences.
                </div>
              )}
            </div>
          )}

          {isProres && (
            <>
              <Row label="ProRes profile">
                <select
                  aria-label="ProRes profile"
                  value={adv.proresProfile}
                  onChange={(e) =>
                    setAdvanced({ proresProfile: e.target.value as AdvancedExportSettings['proresProfile'] })
                  }
                  className={SELECT_CLS}
                >
                  {(Object.keys(PRORES_PROFILE_LABEL) as Array<AdvancedExportSettings['proresProfile']>).map(
                    (p) => (
                      <option key={p} value={p}>
                        {PRORES_PROFILE_LABEL[p]} (~{PRORES_MBPS_1080P30[p]} Mbps @1080p30)
                      </option>
                    )
                  )}
                </select>
              </Row>
              <div className="rounded-[2px] border border-[#2c2c2c] bg-[#151515] p-1.5 text-[9.5px] text-[#9a9a9a]">
                Intra-frame 10-bit {adv.proresProfile === '4444' ? '4:4:4' : '4:2:2'} master for editing /
                grading. Fixed data rate ≈ <span className="font-mono text-[#4EA1FF]">{formatKbps(proresKbps)}</span>{' '}
                at {plan.outputWidth}×{plan.outputHeight} {outFps} fps; PCM audio.
              </div>
            </>
          )}

          {format === 'mp4' && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-0.5">
                <span className="block text-[9px] text-[#8c8c8c]">H.264 profile</span>
                <select
                  aria-label="H.264 profile"
                  value={adv.h264Profile}
                  onChange={(e) => setAdvanced({ h264Profile: e.target.value as H264Profile })}
                  className={`${SELECT_CLS} w-full max-w-none`}
                >
                  <option value="auto">Auto</option>
                  <option value="high">High</option>
                  <option value="main">Main</option>
                  <option value="baseline">Baseline (old devices)</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="block text-[9px] text-[#8c8c8c]">Level</span>
                <select
                  aria-label="H.264 level"
                  value={adv.h264Level}
                  onChange={(e) => setAdvanced({ h264Level: e.target.value as H264Level })}
                  className={`${SELECT_CLS} w-full max-w-none`}
                >
                  <option value="auto">Auto</option>
                  {(['3.1', '4.0', '4.1', '4.2', '5.1', '5.2'] as H264Level[]).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {tuneOptions.length > 0 && (
            <Row
              label="Content tune"
              hint={usingGpu ? 'Applies to the CPU encoder only (GPU uses its own HQ tune)' : undefined}
            >
              <select
                aria-label="Content tune"
                value={tuneOptions.includes(adv.tune) ? adv.tune : 'auto'}
                disabled={usingGpu}
                onChange={(e) => setAdvanced({ tune: e.target.value as ContentTune })}
                className={SELECT_CLS}
              >
                {tuneOptions.map((t) => (
                  <option key={t} value={t}>
                    {TUNE_LABEL[t]}
                  </option>
                ))}
              </select>
            </Row>
          )}

          {supportsTenBit(format) && (
            <Row label="Bit depth" hint={adv.bitDepth === 10 ? 'Smoother gradients, less banding; HDR-ready' : undefined}>
              <div className="w-[150px]">
                <Segmented
                  ariaLabel="Bit depth"
                  value={adv.bitDepth}
                  onChange={(v) => setAdvanced({ bitDepth: v })}
                  options={[
                    { value: 8, label: '8-bit' },
                    { value: 10, label: '10-bit' },
                  ]}
                />
              </div>
            </Row>
          )}

          {codecFormat && !isProres && (
            <Row label="Keyframe interval">
              <select
                aria-label="Keyframe interval"
                value={adv.keyframeIntervalSec === null ? '' : String(adv.keyframeIntervalSec)}
                onChange={(e) =>
                  setAdvanced({ keyframeIntervalSec: e.target.value ? Number(e.target.value) : null })
                }
                className={SELECT_CLS}
              >
                {KEYFRAME_OPTIONS.map((k) => (
                  <option key={String(k.value)} value={k.value === null ? '' : String(k.value)}>
                    {k.label}
                  </option>
                ))}
                {adv.keyframeIntervalSec !== null &&
                  !KEYFRAME_OPTIONS.some((k) => k.value === adv.keyframeIntervalSec) && (
                    <option value={String(adv.keyframeIntervalSec)}>Every {adv.keyframeIntervalSec} s</option>
                  )}
              </select>
            </Row>
          )}

          {codecFormat && !isProres && (
            <label
              className={`flex items-center justify-between gap-2 rounded-[2px] border px-2 py-1.5 ${
                gpuEncoder ? 'cursor-pointer border-[#3a3324] bg-[#1d1a13]' : 'border-[#2c2c2c] bg-[#151515]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {gpuEncoder ? (
                  <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                ) : (
                  <Cpu className="h-3.5 w-3.5 shrink-0 text-[#777]" />
                )}
                <span className="min-w-0">
                  <span className="block font-medium text-[#d4d4d4]">
                    GPU encoding {gpuEncoder ? `(${hardware?.label ?? 'hardware'})` : ''}
                  </span>
                  <span className="block truncate text-[9px] text-[#7d7d7d]">
                    {gpuEncoder
                      ? `${gpuEncoder} · works with Target Size, CRF & Bitrate`
                      : hardware?.available
                      ? `No GPU encoder for ${info.codec} — ${softwareEncoderFor(format)} (CPU)`
                      : 'No hardware encoder detected — CPU encoding'}
                  </span>
                </span>
              </span>
              <input
                type="checkbox"
                aria-label="Use GPU encoding"
                disabled={!gpuEncoder}
                checked={usingGpu}
                onChange={(e) => setOutput({ useGpu: e.target.checked })}
              />
            </label>
          )}
        </Section>
      )}

      {/* RATE CONTROL */}
      {rateFormat && (
        <Section
          title="Bitrate"
          icon={<Sliders className="h-3.5 w-3.5" />}
          summary={describePlanRateControl(plan)}
          open={open.rate}
          onToggle={() => toggle('rate')}
        >
          <Segmented
            ariaLabel="Rate control mode"
            value={output.sizeMode}
            onChange={(v) => setOutput({ sizeMode: v as SizeMode })}
            options={[
              { value: 'target_size', label: 'Target Size', title: '2-pass VBR sized to a file budget' },
              { value: 'crf', label: 'Quality (CRF)', title: 'Constant quality, size varies' },
              { value: 'bitrate', label: 'Bitrate', title: 'CBR / VBR 1-pass / VBR 2-pass' },
            ]}
          />

          {output.sizeMode === 'target_size' && (
            <div className="space-y-2">
              <div className="flex gap-1.5">
                <input
                  id="target-size-input"
                  aria-label="Target file size"
                  type="number"
                  inputMode="decimal"
                  min="0.1"
                  step="any"
                  value={targetSizeInput}
                  onChange={(e) => onChangeTargetSizeInput(e.target.value, sizeUnit)}
                  className="min-w-0 flex-1 rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#4EA1FF] focus:border-[#2680EB] focus:outline-none"
                />
                <div className="flex rounded-[2px] border border-[#3a3a3a] bg-[#161616] p-0.5">
                  {(['MB', 'KB'] as SizeUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => onChangeTargetSizeInput(targetSizeInput, u)}
                      className={`rounded-[2px] px-2.5 py-1 text-[10px] font-semibold ${
                        sizeUnit === u ? 'bg-[#2680EB] text-white' : 'text-[#8c8c8c]'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {SIZE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => onChangeTargetSizeInput(p.value, p.unit)}
                    className={`rounded-[2px] border px-2 py-0.5 font-mono text-[10px] ${
                      targetSizeInput === p.value && sizeUnit === p.unit
                        ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                        : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <Check
                checked={output.strictMaxSize}
                onChange={(v) => setOutput({ strictMaxSize: v })}
                hint={usingGpu ? `GPU: ${gpuEncoder} multipass VBR, re-encoded if it overshoots` : undefined}
              >
                Strict ≤ target (2-pass + safety margin)
              </Check>
            </div>
          )}

          {output.sizeMode === 'crf' && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[10px]">
                <span className="text-[#9e9e9e]">
                  {usingGpu ? 'Constant quality (CQ)' : 'Constant Rate Factor'}
                </span>
                <span className="pr-timecode font-semibold">CRF {output.crf}</span>
              </div>
              <input
                id="crf-slider"
                aria-label="CRF"
                type="range"
                min={14}
                max={40}
                step={1}
                value={output.crf}
                onChange={(e) => setOutput({ crf: Number(e.target.value) })}
                className="pr-slider w-full"
              />
              <div className="flex justify-between text-[9px] text-[#787878]">
                <span>14 Best</span>
                <span>23 Balanced</span>
                <span>40 Smallest</span>
              </div>
            </div>
          )}

          {output.sizeMode === 'bitrate' && (
            <div className="space-y-2">
              <Segmented
                ariaLabel="Bitrate encoding"
                value={adv.bitrateEncoding}
                onChange={(v) => setAdvanced({ bitrateEncoding: v })}
                options={[
                  { value: 'cbr', label: 'CBR', title: 'Constant bitrate (live / streaming ingest)' },
                  { value: 'vbr1', label: 'VBR, 1-pass', title: 'Variable bitrate, fast' },
                  { value: 'vbr2', label: 'VBR, 2-pass', title: 'Variable bitrate, best quality per MB' },
                ]}
              />
              <Row label="Target bitrate">
                <DraftNumber
                  ariaLabel="Target bitrate in Mbps"
                  value={Number((adv.targetBitrateKbps / 1000).toFixed(2))}
                  min={0.05}
                  max={400}
                  step={0.5}
                  onCommit={(v) => setAdvanced({ targetBitrateKbps: Math.round((v ?? 8) * 1000) })}
                  className="w-20 text-right"
                />
                <span className="text-[#8c8c8c]">Mbps</span>
              </Row>
              <div className="flex flex-wrap justify-end gap-1">
                {BITRATE_CHIPS_MBPS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAdvanced({ targetBitrateKbps: Math.round(m * 1000) })}
                    className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[9.5px] ${
                      adv.targetBitrateKbps === Math.round(m * 1000)
                        ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                        : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {adv.bitrateEncoding !== 'cbr' && (
                <Row label="Maximum bitrate" hint="Peak cap for complex scenes; empty = automatic">
                  <DraftNumber
                    ariaLabel="Maximum bitrate in Mbps"
                    value={adv.maxBitrateKbps === null ? null : Number((adv.maxBitrateKbps / 1000).toFixed(2))}
                    placeholder="Auto"
                    min={0.05}
                    max={600}
                    step={0.5}
                    onCommit={(v) =>
                      setAdvanced({ maxBitrateKbps: v === null ? null : Math.round(v * 1000) })
                    }
                    className="w-20 text-right"
                  />
                  <span className="text-[#8c8c8c]">Mbps</span>
                </Row>
              )}
              {recommendedKbps && (
                <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[#2c2c2c] bg-[#151515] px-2 py-1 text-[9.5px] text-[#9a9a9a]">
                  <span>
                    Recommended for {plan.outputWidth}×{plan.outputHeight} {outFps > 40 ? 'HFR' : ''} {info.codec}:{' '}
                    <span className="font-mono text-[#4EA1FF]">{formatKbps(recommendedKbps)}</span>
                  </span>
                  {adv.targetBitrateKbps !== recommendedKbps && (
                    <button
                      type="button"
                      onClick={() => setAdvanced({ targetBitrateKbps: recommendedKbps })}
                      className="shrink-0 rounded-[2px] bg-[#2680EB]/30 px-1.5 py-0.5 font-semibold text-white hover:bg-[#2680EB]/50"
                    >
                      Use
                    </button>
                  )}
                </div>
              )}
              {bitrateTotalKbps > 0 && (
                <div className="text-right text-[9.5px] text-[#7a7a7a]">
                  ≈ {formatBytes((bitrateTotalKbps * 1000 * 60) / 8)} per minute
                </div>
              )}
            </div>
          )}
        </Section>
      )}

      {/* AUDIO */}
      {!animated && (
        <Section
          title="Audio"
          icon={<Volume2 className="h-3.5 w-3.5" />}
          summary={audioSummary}
          open={open.audio}
          onToggle={() => toggle('audio')}
        >
          {!hasAudio ? (
            <div className="text-[10px] text-[#7a7a7a]">The sequence has no active audio clips.</div>
          ) : (
            <>
              <Row label="Codec">
                <span className="font-mono text-[10.5px] text-[#d0d0d0]">{audioCodecLabel(format)}</span>
              </Row>
              {lossless || isProres ? (
                isProres && (
                  <Check
                    checked={settings.audio.mode !== 'mute'}
                    onChange={(v) => setAudio({ mode: v ? 'auto' : 'mute' })}
                  >
                    Include audio (uncompressed PCM)
                  </Check>
                )
              ) : (
                <Row label="Bitrate">
                  <select
                    id="audio-mode-select"
                    aria-label="Audio bitrate"
                    value={settings.audio.mode}
                    onChange={(e) => setAudio({ mode: e.target.value as AudioMode })}
                    className={SELECT_CLS}
                  >
                    {AUDIO_BITRATES.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                    {!audioOnly && <option value="mute">Mute (no audio)</option>}
                  </select>
                </Row>
              )}
              {!audioMuted && (
                <>
                  <Row
                    label="Sample rate"
                    hint={format === 'webm' || format === 'opus' ? 'Opus always encodes at 48 kHz' : undefined}
                  >
                    <div className="w-[150px]">
                      <Segmented
                        ariaLabel="Sample rate"
                        value={sampleRate}
                        onChange={(v) => setAdvanced({ audioSampleRate: v as 44100 | 48000 })}
                        options={[
                          { value: 44100, label: '44.1 kHz', disabled: format === 'webm' || format === 'opus' },
                          { value: 48000, label: '48 kHz' },
                        ]}
                      />
                    </div>
                  </Row>
                  <Row label="Channels">
                    <div className="w-[150px]">
                      <Segmented
                        ariaLabel="Channels"
                        value={adv.audioChannels}
                        onChange={(v) => setAdvanced({ audioChannels: v })}
                        options={[
                          { value: 2, label: 'Stereo' },
                          { value: 1, label: 'Mono' },
                        ]}
                      />
                    </div>
                  </Row>
                  <Check
                    checked={settings.audio.normalize}
                    onChange={(v) => setAudio({ normalize: v })}
                    hint="EBU R128 loudnorm on the final mix"
                  >
                    Normalize loudness
                  </Check>
                  {settings.audio.normalize && (
                    <Row label="Loudness target">
                      <select
                        aria-label="Loudness target"
                        value={String(loudness)}
                        onChange={(e) => setAudio({ loudnessTarget: Number(e.target.value) })}
                        className={SELECT_CLS}
                      >
                        {LOUDNESS_TARGETS.map((l) => (
                          <option key={l.value} value={String(l.value)}>
                            {l.label}
                          </option>
                        ))}
                        {!LOUDNESS_TARGETS.some((l) => l.value === loudness) && (
                          <option value={String(loudness)}>{loudness} LUFS</option>
                        )}
                      </select>
                    </Row>
                  )}
                </>
              )}
            </>
          )}
        </Section>
      )}

      {/* CAPTIONS & CHAPTERS */}
      {(!audioOnly || chaptersSupported) && (
        <Section
          title="Captions & Chapters"
          icon={<Captions className="h-3.5 w-3.5" />}
          summary={captionsSummary}
          open={open.captions}
          onToggle={() => toggle('captions')}
        >
          {!audioOnly &&
            (captionCount === 0 ? (
              <div className="text-[10px] text-[#7a7a7a]">
                No captions yet. Create them in the Captions tab (offline AI or .srt import).
              </div>
            ) : (
              <div className="space-y-1.5">
                <Check
                  checked={settings.subtitleEnabled}
                  onChange={(v) => setSettings({ subtitleEnabled: v })}
                >
                  Include captions ({captionCount} cues)
                </Check>
                {settings.subtitleEnabled && (
                  <>
                    <Segmented
                      ariaLabel="Caption delivery"
                      value={
                        adv.captionsMode === 'embedded' && !supportsEmbeddedCaptions(format)
                          ? 'burn_in'
                          : adv.captionsMode
                      }
                      onChange={(v) => setAdvanced({ captionsMode: v })}
                      options={[
                        { value: 'burn_in', label: 'Burn in', title: 'Rendered into the picture' },
                        {
                          value: 'embedded',
                          label: 'Embedded',
                          title: 'Soft subtitle track viewers can toggle',
                          disabled: !supportsEmbeddedCaptions(format),
                        },
                        { value: 'sidecar', label: 'Sidecar .srt', title: 'Separate .srt file' },
                      ]}
                    />
                    <div className="text-[9px] text-[#707070]">
                      {adv.captionsMode === 'embedded' && supportsEmbeddedCaptions(format)
                        ? `Soft ${format === 'webm' ? 'WebVTT' : 'mov_text'} track — players can switch it on/off.`
                        : adv.captionsMode === 'sidecar'
                        ? 'A matching .srt file is saved next to the video (one per part when splitting).'
                        : 'Always visible, styled like the Program Monitor preview.'}
                    </div>
                  </>
                )}
              </div>
            ))}
          <Check
            checked={adv.chapters && chaptersSupported}
            disabled={!chaptersSupported || markerCount === 0}
            onChange={(v) => setAdvanced({ chapters: v })}
            hint={
              !chaptersSupported
                ? `${info.label} has no chapter support`
                : markerCount === 0
                ? 'Add sequence markers (M) to create chapters'
                : 'Each marker starts a named chapter (players show a chapter list)'
            }
          >
            Chapters from sequence markers ({markerCount})
          </Check>
        </Section>
      )}

      {/* METADATA & EXTRAS */}
      <Section
        title="Metadata & Extras"
        icon={<Tag className="h-3.5 w-3.5" />}
        summary={metadataSummary}
        open={open.metadata}
        onToggle={() => toggle('metadata')}
      >
        <Check
          checked={adv.stripSourceMetadata}
          onChange={(v) => setAdvanced({ stripSourceMetadata: v })}
          hint="Removes GPS location, camera/device model and capture dates from the source"
        >
          Strip source metadata
        </Check>
        <div className="grid grid-cols-2 gap-1.5">
          <DraftText
            ariaLabel="Title tag"
            value={adv.metadata.title}
            placeholder="Title"
            maxLength={200}
            onCommit={(v) => setAdvanced({ metadata: { ...adv.metadata, title: v } })}
          />
          <DraftText
            ariaLabel="Artist tag"
            value={adv.metadata.artist}
            placeholder="Artist / Author"
            maxLength={200}
            onCommit={(v) => setAdvanced({ metadata: { ...adv.metadata, artist: v } })}
          />
          <DraftText
            ariaLabel="Copyright tag"
            value={adv.metadata.copyright}
            placeholder="Copyright"
            maxLength={200}
            onCommit={(v) => setAdvanced({ metadata: { ...adv.metadata, copyright: v } })}
          />
          <DraftText
            ariaLabel="Comment tag"
            value={adv.metadata.comment}
            placeholder="Comment"
            maxLength={500}
            onCommit={(v) => setAdvanced({ metadata: { ...adv.metadata, comment: v } })}
          />
        </div>
        {codecFormat && (
          <Check
            checked={adv.thumbnail}
            onChange={(v) => setAdvanced({ thumbnail: v })}
            hint="Poster frame at 20% of the export, up to 1920 px wide"
          >
            Also save a JPG thumbnail
          </Check>
        )}
      </Section>

      {/* AUTO SPLIT */}
      {!audioOnly && (
        <Section
          title="Auto Split + ZIP"
          icon={<Split className="h-3.5 w-3.5" />}
          summary={splitSummary}
          open={open.split}
          onToggle={() => toggle('split')}
        >
          <Check checked={split.enabled} onChange={(v) => setSplit({ enabled: v })}>
            Split the export into parts and pack them as a ZIP
          </Check>
          {split.enabled && (
            <div className="space-y-2 rounded-[2px] border border-emerald-500/35 bg-[#15221c] p-2">
              <Segmented
                ariaLabel="Split mode"
                value={split.mode}
                onChange={(v) => setSplit({ mode: v })}
                options={[
                  { value: 'size', label: 'Max size (MB)' },
                  { value: 'duration', label: 'Max duration (s)' },
                ]}
              />
              {split.mode === 'size' ? (
                <Row label="Per part">
                  <DraftNumber
                    ariaLabel="Maximum part size in MB"
                    value={Number(((split.maxBytes ?? 16 * 1024 * 1024) / (1024 * 1024)).toFixed(1))}
                    min={0.2}
                    max={4000}
                    step={0.5}
                    onCommit={(v) => setSplit({ maxBytes: Math.round((v ?? 16) * 1024 * 1024) })}
                    className="w-20 text-right"
                  />
                  <span className="text-[#8c8c8c]">MB</span>
                </Row>
              ) : (
                <Row label="Per part">
                  <DraftNumber
                    ariaLabel="Maximum part duration in seconds"
                    value={split.maxDurationSec ?? 60}
                    min={2}
                    max={36000}
                    step={5}
                    onCommit={(v) => setSplit({ maxDurationSec: v ?? 60 })}
                    className="w-20 text-right"
                  />
                  <span className="text-[#8c8c8c]">sec</span>
                </Row>
              )}
              <Check checked={split.snapToMarkers} onChange={(v) => setSplit({ snapToMarkers: v })}>
                Snap split points to scene / silence markers
              </Check>
            </div>
          )}
        </Section>
      )}

      {/* SUMMARY */}
      <div className="space-y-2 rounded-[3px] border border-[#303030] bg-[#151515] p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
            Export Summary
          </span>
          <span className={`rounded-[2px] border px-1.5 py-0.5 text-[9px] font-semibold ${tier.cls}`}>
            {tier.label}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
          <SummaryCell label="Output" value={audioOnly ? `${info.label} · ${info.codec}` : `${plan.outputWidth}×${plan.outputHeight}`} />
          <SummaryCell label="Duration" value={formatTimecode(plan.outputDuration)} />
          <SummaryCell
            label={audioOnly ? 'Audio' : 'Frame rate'}
            value={audioOnly ? `${sampleRate / 1000} kHz · ${channelsLabel}` : `${outFps} fps`}
          />
          <SummaryCell label="Rate control" value={describePlanRateControl(plan)} tone="blue" />
          <SummaryCell label="Est. file size" value={estimateLabel} tone="green" />
          <SummaryCell
            label="Encoder"
            value={
              <span className="inline-flex items-center gap-1">
                {usingGpu ? <Zap className="h-2.5 w-2.5 text-amber-400" /> : <Cpu className="h-2.5 w-2.5 text-[#777]" />}
                {encoderName}
              </span>
            }
          />
        </div>

        {plan.feasible && plan.recommendation && (
          <div className="space-y-1.5 rounded-[2px] border border-[#2680EB]/45 bg-[#162436] p-2 text-[10px]">
            <div className="flex items-start gap-1.5 text-[#a9d1ff]">
              <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{plan.recommendation.reason}</span>
            </div>
            <button
              type="button"
              onClick={() => setSettings({ resolutionPreset: plan.recommendation!.recommendedPreset })}
              className="w-full rounded-[2px] bg-[#2680EB]/30 py-1 font-semibold text-white hover:bg-[#2680EB]/50"
            >
              Apply Suggestion ({plan.recommendation.recommendedPreset})
            </button>
          </div>
        )}

        {!plan.feasible && plan.errorReason && (
          <div className="flex items-start gap-1.5 rounded-[2px] border border-rose-500/40 bg-rose-950/35 p-2 text-[10px] text-rose-200">
            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>{plan.errorReason}</span>
          </div>
        )}

        {plan.feasible && plan.warnings.length > 0 && (
          <div className="space-y-1">
            {plan.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-1.5 rounded-[2px] border border-amber-500/35 bg-amber-950/25 p-1.5 text-[10px] text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ACTIONS */}
      <div className="space-y-1.5">
        {queueNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-[2px] border border-emerald-500/35 bg-emerald-950/30 px-2 py-1.5 text-[10px] text-emerald-200"
          >
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> {queueNotice}
            </span>
            <button type="button" onClick={onOpenQueue} className="font-semibold text-emerald-300 hover:underline">
              View queue
            </button>
          </div>
        )}

        {!audioOnly && (
          <button
            type="button"
            disabled={!plan.feasible || isGeneratingSample}
            onClick={onGenerateSamplePreview}
            className="flex w-full items-center justify-center gap-1.5 rounded-[2px] border border-[#3d3d3d] bg-[#282828] py-1.5 text-[11px] font-medium text-[#dcdcdc] transition hover:border-[#2680EB] hover:text-white disabled:opacity-40"
          >
            {isGeneratingSample ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4EA1FF]" /> Rendering 3s Preview...
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5 text-[#4EA1FF]" /> 3s Quality Preview (Before / After)
              </>
            )}
          </button>
        )}

        <button
          type="button"
          disabled={!plan.feasible}
          onClick={onStartExport}
          title="Ctrl+M"
          className="flex w-full items-center justify-center gap-1.5 rounded-[2px] bg-[#2680EB] py-2 text-xs font-semibold text-white transition hover:bg-[#338cf7] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {queueActiveCount > 0 ? <ListVideo className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {queueActiveCount > 0
            ? `Add to Queue · ${info.label}`
            : `Export ${info.label}${splitActive ? ' (Split + ZIP)' : ''}`}
        </button>

        <div className="flex items-center justify-between text-[9.5px] text-[#727272]">
          <span className="flex items-center gap-1">
            <HardDrive className="h-3 w-3" />
            {queueActiveCount > 0
              ? `${queueActiveCount} export${queueActiveCount > 1 ? 's' : ''} in progress`
              : 'Renders in the background — keep editing'}
          </span>
          <button type="button" onClick={onOpenQueue} className="flex items-center gap-1 text-[#8fbfff] hover:underline">
            <FileText className="h-3 w-3" /> Export queue
          </button>
        </div>
      </div>
    </div>
  );
}

function SummaryCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: 'blue' | 'green';
}) {
  return (
    <div className="min-w-0 rounded-[2px] bg-[#1e1e1e] p-1.5">
      <div className="font-sans text-[9px] text-[#808080]">{label}</div>
      <div
        className={`truncate ${
          tone === 'blue' ? 'text-[#4EA1FF]' : tone === 'green' ? 'text-emerald-400' : 'text-[#e0e0e0]'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
