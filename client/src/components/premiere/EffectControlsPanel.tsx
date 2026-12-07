import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  Link2,
  Maximize2,
  PanelRight,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Unlink2,
  Volume2,
} from 'lucide-react';
import { useState } from 'react';
import { toEvenDimension } from '../../lib/bitratePreview';
import {
  EFFECTS_CATALOG,
  getEffectCatalogEntry,
  LUMETRI_LOOK_PRESETS,
  PARAMETRIC_EQ_PRESETS,
} from '../../lib/effectsCatalog';
import {
  evaluateClipProperty,
  findAdjacentKeyframes,
  getPropertyKeyframes,
} from '../../lib/keyframeEngine';
import {
  getClipDuration,
  getClipFixedAudio,
  getClipFixedVideo,
  opAddAppliedEffect,
  opDeletePropertyKeyframe,
  opDuplicateAppliedEffect,
  opMovePropertyKeyframe,
  opRemoveAppliedEffect,
  opReorderAppliedEffect,
  opResetAppliedEffect,
  opResetFixedEffect,
  opSetClipParamSmart,
  opSetKeyframeInterpolation,
  opToggleAppliedEffectBypass,
  opToggleAppliedEffectCollapsed,
  opToggleStopwatch,
  opUpdateAppliedEffectParam,
  opUpdateAppliedEffectParamsBatch,
  opUpdateFixedAudio,
  opUpdateFixedVideo,
  opUpsertPropertyKeyframe,
} from '../../state/sequenceStore';
import type {
  AppliedEffectType,
  BlendMode,
  KeyframeInterpolation,
  SequenceSettings,
  SequenceState,
  TimelineClip,
  TitleClipStyle,
  TransitionType,
} from '../../types/sequence';
import type {
  AspectPreset,
  AudioConfig,
  AudioMode,
  CropConfig,
  DetectedCropBox,
  ReframeFill,
  ResolutionPreset,
  TextPosition,
  VideoEffectsConfig,
  VideoMetadata,
} from '../../types/video';
import { HotTextScrubber } from './HotTextScrubber';
import {
  KeyframeInterpolationMenu,
  KeyframeLaneRow,
  KeyframeMiniRuler,
  KeyframeValueGraph,
  type KeyframeMenuState,
} from './KeyframeMiniTimeline';

interface EffectControlsPanelProps {
  primaryMeta: VideoMetadata | null;
  settings: SequenceSettings;
  selectedClip: TimelineClip | null;
  currentTime: number;
  resolvedWidth: number;
  resolvedHeight: number;
  detectedCrop: DetectedCropBox | null;
  motionOverlayActive: boolean;
  maskOverlayActive: boolean;
  hasCopiedAttributes: boolean;
  disabled?: boolean;
  onSeek: (seconds: number) => void;
  onToggleMotionOverlay: (active: boolean) => void;
  onToggleMaskOverlay: (active: boolean) => void;
  onCopyClipAttributes: (clip: TimelineClip) => void;
  onOpenPasteAttributes: () => void;
  onSaveEffectPreset: (clip: TimelineClip, presetName: string) => void;
  onCommitSequence: (updater: (prev: SequenceState) => SequenceState) => void;
  onReplaceSilent: (updater: (prev: SequenceState) => SequenceState) => void;
  onUpdateSelectedClip: (patch: Partial<TimelineClip>) => void;
  onUpdateSelectedTitleStyle: (patch: Partial<TitleClipStyle>) => void;
  onChangeResolution: (patch: {
    resolutionPreset?: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    preventUpscale?: boolean;
  }) => void;
  onChangeCrop: (patch: Partial<CropConfig>) => void;
  onChangeEffects: (patch: Partial<VideoEffectsConfig>) => void;
  onChangeAudio: (patch: Partial<AudioConfig>) => void;
}

const BLEND_MODES: Array<{ value: BlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'hard_light', label: 'Hard Light' },
  { value: 'soft_light', label: 'Soft Light' },
  { value: 'difference', label: 'Difference' },
  { value: 'exclusion', label: 'Exclusion' },
];

const FONT_FAMILIES = [
  'Segoe UI',
  'Arial',
  'Impact',
  'Georgia',
  'Courier New',
  'Verdana',
];

const RES_PRESETS: Array<{ id: ResolutionPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '2160p', label: '2160p' },
  { id: '1440p', label: '1440p' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
  { id: '360p', label: '360p' },
  { id: '240p', label: '240p' },
  { id: 'custom', label: 'Custom' },
];

const ASPECTS: Array<{ id: AspectPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16' },
  { id: '16:9', label: '16:9' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: 'free', label: 'Free' },
];

const FILLS: Array<{ id: ReframeFill; label: string }> = [
  { id: 'blur', label: 'Blur BG' },
  { id: 'crop', label: 'Full Crop' },
  { id: 'solid', label: 'Solid BG' },
];

const SPEEDS = [0.5, 0.75, 1, 1.5, 2];

const TEXT_POS: Array<{ id: TextPosition; label: string }> = [
  { id: 'top-left', label: '↖' },
  { id: 'top-center', label: '↑' },
  { id: 'top-right', label: '↗' },
  { id: 'center', label: '•' },
  { id: 'bottom-left', label: '↙' },
  { id: 'bottom-center', label: '↓' },
  { id: 'bottom-right', label: '↘' },
];

export function EffectControlsPanel({
  primaryMeta,
  settings,
  selectedClip,
  currentTime,
  resolvedWidth,
  resolvedHeight,
  detectedCrop,
  motionOverlayActive,
  maskOverlayActive,
  hasCopiedAttributes,
  disabled = false,
  onSeek,
  onToggleMotionOverlay,
  onToggleMaskOverlay,
  onCopyClipAttributes,
  onOpenPasteAttributes,
  onSaveEffectPreset,
  onCommitSequence,
  onReplaceSilent,
  onUpdateSelectedClip,
  onUpdateSelectedTitleStyle,
  onChangeResolution,
  onChangeCrop,
  onChangeEffects,
  onChangeAudio,
}: EffectControlsPanelProps) {
  const [showMiniTimeline, setShowMiniTimeline] = useState(true);
  const [miniZoom, setMiniZoom] = useState(1);
  const [expandedGraphs, setExpandedGraphs] = useState<Record<string, boolean>>({});
  const [kfMenu, setKfMenu] = useState<KeyframeMenuState | null>(null);
  const [addFxOpen, setAddFxOpen] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [lockAspect, setLockAspect] = useState(true);
  const [isDragOverFx, setIsDragOverFx] = useState(false);

  const [openFixed, setOpenFixed] = useState({
    text: true,
    motion: true,
    opacity: true,
    time: false,
    volume: true,
    channelVolume: false,
    panner: true,
    seqSettings: false,
  });

  if (!primaryMeta && !selectedClip) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-[11px] text-[#787878]">
        No clip selected. Import media or select a clip on the Timeline to edit Effect Controls.
      </div>
    );
  }

  const clip = selectedClip;
  const clipDur = clip ? getClipDuration(clip) : 0;
  const localTime = clip
    ? Number(Math.max(0, Math.min(clipDur, currentTime - clip.timelineStart)).toFixed(3))
    : 0;

  const fv = clip ? getClipFixedVideo(clip) : null;
  const fa = clip ? getClipFixedAudio(clip) : null;

  const seekClipLocal = (lt: number) => {
    if (!clip) return;
    onSeek(Number((clip.timelineStart + Math.max(0, Math.min(clipDur, lt))).toFixed(3)));
  };

  const applySeqUpdate = (
    commit: boolean,
    updater: (prev: SequenceState) => SequenceState
  ) => {
    if (commit) onCommitSequence(updater);
    else onReplaceSilent(updater);
  };

  const toggleGraph = (propPath: string) =>
    setExpandedGraphs((prev) => ({ ...prev, [propPath]: !prev[propPath] }));

  // Render an authentic Adobe Premiere Pro keyframeable parameter row (+ aligned Mini Timeline lane + expandable Value Graph!)
  const renderAnimatedParam = (cfg: {
    propPath: string;
    label: string;
    baseValue: number;
    min: number;
    max: number;
    step: number;
    unit?: string;
    defaultReset: number;
    onSetValue: (nextVal: number, commit: boolean) => void;
    onReset: () => void;
  }) => {
    if (!clip) return null;
    const kfs = getPropertyKeyframes(clip, cfg.propPath);
    const isAnimated = kfs.length > 0;
    const liveVal = evaluateClipProperty(clip, cfg.propPath, cfg.baseValue, localTime);
    const adj = findAdjacentKeyframes(kfs, localTime);
    const graphOpen = Boolean(expandedGraphs[cfg.propPath]);

    return (
      <div key={cfg.propPath} className="border-b border-[#222222]/80">
        <div className="flex min-h-[24px] items-stretch">
          {/* Left: Parameter Controls */}
          <div className="flex min-w-0 flex-1 items-center justify-between gap-1 px-1.5 py-0.5">
            <div className="flex min-w-0 items-center gap-1">
              {/* Graph Disclosure Triangle */}
              <button
                type="button"
                onClick={() => toggleGraph(cfg.propPath)}
                title="Toggle Value Graph"
                className="text-[#707070] hover:text-white"
              >
                {graphOpen ? (
                  <ChevronDown className="h-2.5 w-2.5" />
                ) : (
                  <ChevronRight className="h-2.5 w-2.5" />
                )}
              </button>

              {/* Toggle Animation Stopwatch (⏱) */}
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onCommitSequence((prev) =>
                    opToggleStopwatch(prev, clip.id, cfg.propPath, localTime, liveVal)
                  )
                }
                title={
                  isAnimated
                    ? `Disable Animation Stopwatch (clears ${kfs.length} keyframe(s))`
                    : 'Toggle Animation (add keyframe at Playhead)'
                }
                className={`rounded-[2px] p-0.5 transition ${
                  isAnimated
                    ? 'bg-[#2680EB]/25 text-[#4EA1FF]'
                    : 'text-[#6e6e6e] hover:text-[#cccccc]'
                } disabled:opacity-35`}
              >
                <Timer className="h-3 w-3" />
              </button>

              <span className="truncate text-[10px] text-[#c8c8c8]">{cfg.label}</span>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <HotTextScrubber
                value={liveVal}
                min={cfg.min}
                max={cfg.max}
                step={cfg.step}
                unit={cfg.unit}
                disabled={disabled}
                onChange={(v, commit) => cfg.onSetValue(v, commit)}
              />

              {/* Keyframe Navigator [◄ ◆ ►] */}
              <div className="flex items-center">
                <button
                  type="button"
                  disabled={!adj.prev}
                  onClick={() => adj.prev && seekClipLocal(adj.prev.time)}
                  title="Go to Previous Keyframe"
                  className="p-[1px] text-[#909090] hover:text-white disabled:opacity-25"
                >
                  <ChevronLeft className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (adj.atCurrent) {
                      onCommitSequence((prev) =>
                        opDeletePropertyKeyframe(prev, clip.id, cfg.propPath, adj.atCurrent!.id)
                      );
                    } else {
                      onCommitSequence((prev) =>
                        opUpsertPropertyKeyframe(prev, clip.id, cfg.propPath, localTime, liveVal)
                      );
                    }
                  }}
                  title={
                    adj.atCurrent ? 'Remove Keyframe at Playhead' : 'Add Keyframe at Playhead'
                  }
                  className="p-[2px] hover:scale-125 disabled:opacity-30"
                >
                  <span
                    className={`block h-[6px] w-[6px] rotate-45 border ${
                      adj.atCurrent
                        ? 'border-white bg-[#2680EB]'
                        : isAnimated
                        ? 'border-[#4EA1FF] bg-transparent'
                        : 'border-[#666666] bg-transparent'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  disabled={!adj.next}
                  onClick={() => adj.next && seekClipLocal(adj.next.time)}
                  title="Go to Next Keyframe"
                  className="p-[1px] text-[#909090] hover:text-white disabled:opacity-25"
                >
                  <ChevronRight className="h-2.5 w-2.5" />
                </button>
              </div>

              {/* Reset Single Parameter */}
              <button
                type="button"
                disabled={disabled}
                onClick={cfg.onReset}
                title={`Reset ${cfg.label}`}
                className="p-0.5 text-[#666666] hover:text-white disabled:opacity-30"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>

          {/* Right: Aligned Mini Keyframe Timeline Cell */}
          {showMiniTimeline && (
            <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] xl:w-[116px]">
              <KeyframeLaneRow
                keyframes={kfs}
                clipDuration={clipDur}
                localTime={localTime}
                zoom={miniZoom}
                disabled={disabled}
                onSeekLocal={seekClipLocal}
                onMoveKeyframe={(kfId, nextT, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opMovePropertyKeyframe(prev, clip.id, cfg.propPath, kfId, nextT)
                  )
                }
                onOpenContextMenu={(e, kf) =>
                  setKfMenu({ x: e.clientX, y: e.clientY, propPath: cfg.propPath, kf })
                }
              />
            </div>
          )}
        </div>

        {/* Inline Expanded Value Graph + Slider */}
        {graphOpen && (
          <div className="flex items-stretch bg-[#141414]">
            <div className="flex flex-1 flex-col justify-center gap-1 px-3 py-1.5">
              <input
                type="range"
                min={cfg.min}
                max={cfg.max}
                step={cfg.step}
                disabled={disabled}
                value={liveVal}
                onChange={(e) => cfg.onSetValue(Number(e.target.value), true)}
                className="pr-slider w-full"
              />
              <div className="flex justify-between font-mono text-[8px] text-[#6d6d6d]">
                <span>
                  {cfg.min}
                  {cfg.unit ?? ''}
                </span>
                <span>Value Graph ({kfs.length} kf)</span>
                <span>
                  {cfg.max}
                  {cfg.unit ?? ''}
                </span>
              </div>
            </div>
            {showMiniTimeline && (
              <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] xl:w-[116px]">
                <KeyframeValueGraph
                  keyframes={kfs}
                  baseValue={cfg.baseValue}
                  min={cfg.min}
                  max={cfg.max}
                  clipDuration={clipDur}
                  localTime={localTime}
                  zoom={miniZoom}
                  disabled={disabled}
                  onMoveKeyframe={(kfId, nextT, nextV, commit) =>
                    applySeqUpdate(commit, (prev) =>
                      opMovePropertyKeyframe(prev, clip.id, cfg.propPath, kfId, nextT, nextV)
                    )
                  }
                  onOpenContextMenu={(e, kf) =>
                    setKfMenu({ x: e.clientX, y: e.clientY, propPath: cfg.propPath, kf })
                  }
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const compatibleCatalog = clip
    ? EFFECTS_CATALOG.filter((e) =>
        clip.kind === 'audio' ? e.category === 'audio' : e.category === 'video'
      )
    : [];

  const srcW = primaryMeta?.displayWidth || 1280;
  const srcH = primaryMeta?.displayHeight || 720;
  const aspectRatio = srcW / srcH;
  const needsFillChoice =
    settings.crop.targetAspect !== 'original' && settings.crop.targetAspect !== 'free';

  return (
    <div
      onDragOver={(e) => {
        if (!clip || !e.dataTransfer.types.includes('application/x-mp4studio-effect')) return;
        e.preventDefault();
        setIsDragOverFx(true);
      }}
      onDragLeave={() => setIsDragOverFx(false)}
      onDrop={(e) => {
        const fxType = e.dataTransfer.getData('application/x-mp4studio-effect') as AppliedEffectType;
        setIsDragOverFx(false);
        if (!fxType || !clip) return;
        e.preventDefault();
        onCommitSequence((prev) => opAddAppliedEffect(prev, clip.id, fxType));
      }}
      className={`flex min-h-0 flex-1 flex-col overflow-hidden text-[11px] ${
        isDragOverFx ? 'ring-2 ring-inset ring-[#2680EB]' : ''
      }`}
    >
      {/* Sticky Premiere Effect Controls Header + Mini Keyframe Ruler */}
      {clip && (
        <div className="flex h-[26px] shrink-0 items-stretch border-b border-[#2c2c2c] bg-[#212121]">
          <div className="flex min-w-0 flex-1 items-center justify-between gap-1 px-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-[2px] bg-[#2680EB]/30 px-1 py-[1px] font-mono text-[9px] font-semibold text-[#8ec5ff]">
                {clip.trackId}
              </span>
              <span className="truncate text-[10px] font-semibold text-[#e6e6e6]">
                {clip.kind === 'text' ? clip.titleStyle?.text || 'Title' : clip.name}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => onCopyClipAttributes(clip)}
                title="Copy Clip Attributes"
                className="rounded-[2px] p-1 text-[#9a9a9a] hover:bg-[#323232] hover:text-white"
              >
                <ClipboardCopy className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={!hasCopiedAttributes || disabled}
                onClick={onOpenPasteAttributes}
                title="Paste Attributes (Ctrl+Alt+V)"
                className="rounded-[2px] p-1 text-[#9a9a9a] hover:bg-[#323232] hover:text-white disabled:opacity-30"
              >
                <ClipboardPaste className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPresetNameDraft(`${clip.name.slice(0, 14)} FX`);
                  setSavingPreset((v) => !v);
                }}
                title="Save as Custom Effect Preset"
                className="rounded-[2px] p-1 text-[#9a9a9a] hover:bg-[#323232] hover:text-[#4EA1FF]"
              >
                <BookmarkPlus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setShowMiniTimeline((v) => !v)}
                title="Show / Hide Mini Keyframe Timeline"
                className={`rounded-[2px] p-1 transition ${
                  showMiniTimeline
                    ? 'bg-[#2680EB]/25 text-[#4EA1FF]'
                    : 'text-[#8c8c8c] hover:text-white'
                }`}
              >
                <PanelRight className="h-3 w-3" />
              </button>
            </div>
          </div>

          {showMiniTimeline && (
            <div className="w-[104px] shrink-0 border-l border-[#2c2c2c] xl:w-[116px]">
              <KeyframeMiniRuler
                clipDuration={clipDur}
                localTime={localTime}
                zoom={miniZoom}
                onSeekLocal={seekClipLocal}
              />
            </div>
          )}
        </div>
      )}

      {/* Save Preset Inline Bar */}
      {savingPreset && clip && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-[#2680EB]/40 bg-[#182334] px-2 py-1.5 text-[10px]">
          <input
            type="text"
            value={presetNameDraft}
            onChange={(e) => setPresetNameDraft(e.target.value)}
            placeholder="Preset name..."
            className="min-w-0 flex-1 rounded-[2px] border border-[#3a3a3a] bg-[#121212] px-1.5 py-0.5 text-[10px] text-white outline-none focus:border-[#2680EB]"
          />
          <button
            type="button"
            onClick={() => {
              if (presetNameDraft.trim()) {
                onSaveEffectPreset(clip, presetNameDraft.trim());
                setSavingPreset(false);
              }
            }}
            className="rounded-[2px] bg-[#2680EB] px-2 py-0.5 font-medium text-white hover:bg-[#318bf5]"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setSavingPreset(false)}
            className="text-[#999] hover:text-white"
          >
            ×
          </button>
        </div>
      )}

      {/* Scrollable Inspector + Aligned Mini Timeline Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {clip && clip.kind !== 'audio' && fv && (
          <>
            {/* Section Divider: VIDEO EFFECTS */}
            <div className="flex items-center justify-between border-b border-[#2a2a2a] bg-[#191919] px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#888888]">
              <span>Video Effects</span>
              <div className="relative">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAddFxOpen((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded-[2px] bg-[#2680EB]/25 px-1.5 py-[1px] text-[9px] font-medium normal-case text-[#7ec2ff] hover:bg-[#2680EB] hover:text-white"
                >
                  <Plus className="h-2.5 w-2.5" /> Add FX
                </button>
                {addFxOpen && (
                  <div className="absolute top-full right-0 z-40 mt-1 w-44 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
                    {compatibleCatalog.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => {
                          onCommitSequence((prev) => opAddAppliedEffect(prev, clip.id, item.type));
                          setAddFxOpen(false);
                        }}
                        className="flex w-full items-center justify-between px-2.5 py-1 text-left text-[10px] normal-case text-[#dddddd] hover:bg-[#2680EB] hover:text-white"
                      >
                        <span>{item.name}</span>
                        <span className="text-[8px] opacity-60">{item.folder}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 1. TEXT (ESSENTIAL GRAPHICS) — V3 Title Clips */}
            {clip.kind === 'text' && clip.titleStyle && (
              <EffectHeader
                title="Text (Essential Graphics)"
                open={openFixed.text}
                showMiniTimeline={showMiniTimeline}
                onToggleOpen={() => setOpenFixed((p) => ({ ...p, text: !p.text }))}
              >
                <div className="space-y-2 bg-[#1a1a1a] p-2">
                  <textarea
                    rows={2}
                    disabled={disabled}
                    value={clip.titleStyle.text}
                    onChange={(e) => onUpdateSelectedTitleStyle({ text: e.target.value })}
                    placeholder="Title graphic text..."
                    className="w-full resize-none rounded-[2px] border border-[#3a3a3a] bg-[#131313] px-2 py-1 text-[11px] text-white outline-none focus:border-[#2680EB]"
                  />

                  <div className="grid grid-cols-[1fr_64px] gap-1.5">
                    <select
                      disabled={disabled}
                      value={clip.titleStyle.fontFamily ?? 'Segoe UI'}
                      onChange={(e) => onUpdateSelectedTitleStyle({ fontFamily: e.target.value })}
                      className="rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1.5 py-1 text-[10px] text-[#e0e0e0]"
                    >
                      {FONT_FAMILIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                    <select
                      disabled={disabled}
                      value={clip.titleStyle.fontWeight ?? 700}
                      onChange={(e) =>
                        onUpdateSelectedTitleStyle({
                          fontWeight: Number(e.target.value) as 400 | 600 | 700 | 800,
                        })
                      }
                      className="rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-1 text-[10px] text-[#e0e0e0]"
                    >
                      <option value={400}>Reg</option>
                      <option value={600}>Semi</option>
                      <option value={700}>Bold</option>
                      <option value={800}>Black</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                    <div className="flex items-center gap-1">
                      <span className="text-[#8c8c8c]">Size</span>
                      <HotTextScrubber
                        value={clip.titleStyle.fontSize}
                        min={12}
                        max={160}
                        step={1}
                        unit="px"
                        disabled={disabled}
                        onChange={(v) => onUpdateSelectedTitleStyle({ fontSize: v })}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[#8c8c8c]">Track</span>
                      <HotTextScrubber
                        value={clip.titleStyle.letterSpacing ?? 0}
                        min={-5}
                        max={30}
                        step={0.5}
                        unit="px"
                        disabled={disabled}
                        onChange={(v) => onUpdateSelectedTitleStyle({ letterSpacing: v })}
                      />
                    </div>
                    <div className="flex items-center gap-0.5">
                      {(['left', 'center', 'right'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          onClick={() => onUpdateSelectedTitleStyle({ align: al })}
                          className={`rounded-[2px] p-1 ${
                            (clip.titleStyle?.align ?? 'center') === al
                              ? 'bg-[#2680EB] text-white'
                              : 'bg-[#242424] text-[#9a9a9a]'
                          }`}
                        >
                          {al === 'left' ? (
                            <AlignLeft className="h-3 w-3" />
                          ) : al === 'center' ? (
                            <AlignCenter className="h-3 w-3" />
                          ) : (
                            <AlignRight className="h-3 w-3" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Fill, Stroke, Shadow, BG Box */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#262626] pt-1.5 text-[10px]">
                    <label className="flex items-center gap-1 text-[#b4b4b4]">
                      <span>Fill</span>
                      <input
                        type="color"
                        value={clip.titleStyle.color}
                        onChange={(e) => onUpdateSelectedTitleStyle({ color: e.target.value })}
                        className="h-5 w-6 border border-[#3a3a3a] bg-[#141414]"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-1 text-[#b4b4b4]">
                      <input
                        type="checkbox"
                        checked={Boolean(clip.titleStyle.strokeEnabled)}
                        onChange={(e) =>
                          onUpdateSelectedTitleStyle({ strokeEnabled: e.target.checked })
                        }
                      />
                      <span>Stroke</span>
                      {clip.titleStyle.strokeEnabled && (
                        <input
                          type="color"
                          value={clip.titleStyle.strokeColor ?? '#000000'}
                          onChange={(e) =>
                            onUpdateSelectedTitleStyle({ strokeColor: e.target.value })
                          }
                          className="h-4 w-5 border border-[#3a3a3a] bg-[#141414]"
                        />
                      )}
                    </label>
                    <label className="flex cursor-pointer items-center gap-1 text-[#b4b4b4]">
                      <input
                        type="checkbox"
                        checked={Boolean(clip.titleStyle.shadowEnabled)}
                        onChange={(e) =>
                          onUpdateSelectedTitleStyle({ shadowEnabled: e.target.checked })
                        }
                      />
                      <span>Shadow</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1 text-[#b4b4b4]">
                      <input
                        type="checkbox"
                        checked={clip.titleStyle.boxBg}
                        onChange={(e) => onUpdateSelectedTitleStyle({ boxBg: e.target.checked })}
                      />
                      <span>Box BG</span>
                    </label>
                  </div>

                  {/* Anchor Position 7-grid */}
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    <span className="text-[10px] text-[#8c8c8c]">Preset Anchor</span>
                    <div className="flex gap-0.5">
                      {TEXT_POS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onUpdateSelectedTitleStyle({ position: p.id })}
                          className={`h-5 w-5 rounded-[2px] border text-[9px] font-bold ${
                            clip.titleStyle?.position === p.id
                              ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                              : 'border-[#333] bg-[#222] text-[#9e9e9e]'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </EffectHeader>
            )}

            {/* 2. FIXED VIDEO EFFECT: MOTION (Click Title for On-Canvas Blue Transform Box!) */}
            <EffectHeader
              title="Motion"
              open={openFixed.motion}
              enabled={fv.motionEnabled}
              highlighted={motionOverlayActive}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() => setOpenFixed((p) => ({ ...p, motion: !p.motion }))}
              onClickTitle={() => {
                onToggleMaskOverlay(false);
                onToggleMotionOverlay(!motionOverlayActive);
              }}
              titleTooltip="Click Motion to show interactive Blue Bounding Box & Handles in Program Monitor"
              onToggleBypass={() =>
                onCommitSequence((prev) =>
                  opUpdateFixedVideo(prev, clip.id, { motionEnabled: !fv.motionEnabled })
                )
              }
              onReset={() => onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'motion'))}
            >
              {renderAnimatedParam({
                propPath: 'motion.posX',
                label: 'Position X',
                baseValue: clip.transform.posX,
                min: -100,
                max: 100,
                step: 0.5,
                unit: '%',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.posX', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.posX', localTime, 0)
                  ),
              })}
              {renderAnimatedParam({
                propPath: 'motion.posY',
                label: 'Position Y',
                baseValue: clip.transform.posY,
                min: -100,
                max: 100,
                step: 0.5,
                unit: '%',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.posY', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.posY', localTime, 0)
                  ),
              })}
              {renderAnimatedParam({
                propPath: 'motion.scale',
                label: fv.uniformScale ? 'Scale' : 'Scale Height',
                baseValue: clip.transform.scale,
                min: 10,
                max: 400,
                step: 1,
                unit: '%',
                defaultReset: 100,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.scale', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.scale', localTime, 100)
                  ),
              })}
              {!fv.uniformScale &&
                renderAnimatedParam({
                  propPath: 'motion.scaleWidth',
                  label: 'Scale Width',
                  baseValue: fv.scaleWidth,
                  min: 10,
                  max: 400,
                  step: 1,
                  unit: '%',
                  defaultReset: 100,
                  onSetValue: (v, commit) =>
                    applySeqUpdate(commit, (prev) =>
                      opSetClipParamSmart(prev, clip.id, 'motion.scaleWidth', localTime, v)
                    ),
                  onReset: () =>
                    onCommitSequence((prev) =>
                      opSetClipParamSmart(prev, clip.id, 'motion.scaleWidth', localTime, 100)
                    ),
                })}

              {/* Uniform Scale & Flip Controls Row */}
              <div className="flex items-stretch border-b border-[#222222]/80">
                <div className="flex flex-1 items-center justify-between gap-1 px-2 py-1 text-[10px]">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[#b4b4b4]">
                    <input
                      type="checkbox"
                      checked={fv.uniformScale}
                      onChange={(e) =>
                        onCommitSequence((prev) =>
                          opUpdateFixedVideo(prev, clip.id, {
                            uniformScale: e.target.checked,
                            ...(e.target.checked ? { scaleWidth: clip.transform.scale } : {}),
                          })
                        )
                      }
                    />
                    <span>Uniform Scale</span>
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSelectedClip({
                          transform: { ...clip.transform, flipH: !clip.transform.flipH },
                        })
                      }
                      title="Flip Horizontal"
                      className={`rounded-[2px] border px-1 py-[1px] text-[9px] ${
                        clip.transform.flipH
                          ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                          : 'border-[#333] bg-[#222] text-[#a8a8a8]'
                      }`}
                    >
                      <FlipHorizontal2 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSelectedClip({
                          transform: { ...clip.transform, flipV: !clip.transform.flipV },
                        })
                      }
                      title="Flip Vertical"
                      className={`rounded-[2px] border px-1 py-[1px] text-[9px] ${
                        clip.transform.flipV
                          ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                          : 'border-[#333] bg-[#222] text-[#a8a8a8]'
                      }`}
                    >
                      <FlipVertical2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                {showMiniTimeline && (
                  <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] bg-[#151515] xl:w-[116px]" />
                )}
              </div>

              {renderAnimatedParam({
                propPath: 'motion.rotation',
                label: 'Rotation',
                baseValue: fv.rotation + clip.transform.rotate,
                min: -360,
                max: 360,
                step: 0.5,
                unit: '°',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.rotation', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.rotation', localTime, 0)
                  ),
              })}
              {renderAnimatedParam({
                propPath: 'motion.anchorX',
                label: 'Anchor X',
                baseValue: fv.anchorX,
                min: -100,
                max: 100,
                step: 1,
                unit: '%',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.anchorX', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.anchorX', localTime, 0)
                  ),
              })}
              {renderAnimatedParam({
                propPath: 'motion.anchorY',
                label: 'Anchor Y',
                baseValue: fv.anchorY,
                min: -100,
                max: 100,
                step: 1,
                unit: '%',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.anchorY', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'motion.anchorY', localTime, 0)
                  ),
              })}
            </EffectHeader>

            {/* 3. FIXED VIDEO EFFECT: OPACITY + BLEND MODE + PREMIERE MASKS */}
            <EffectHeader
              title="Opacity"
              open={openFixed.opacity}
              enabled={fv.opacityEnabled}
              highlighted={maskOverlayActive}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() => setOpenFixed((p) => ({ ...p, opacity: !p.opacity }))}
              onToggleBypass={() =>
                onCommitSequence((prev) =>
                  opUpdateFixedVideo(prev, clip.id, { opacityEnabled: !fv.opacityEnabled })
                )
              }
              onReset={() => onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'opacity'))}
            >
              {/* Premiere Pro Mask Creation Icons Row (Ellipse / 4-Point Polygon) */}
              <div className="flex items-stretch border-b border-[#222222]/80">
                <div className="flex flex-1 items-center justify-between px-2 py-1 text-[10px]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const nextShape = fv.mask.shape === 'ellipse' ? 'none' : 'ellipse';
                        onCommitSequence((prev) =>
                          opUpdateFixedVideo(prev, clip.id, {
                            mask: { ...fv.mask, shape: nextShape },
                          })
                        );
                        onToggleMotionOverlay(false);
                        onToggleMaskOverlay(nextShape !== 'none');
                      }}
                      title="Create / Toggle Ellipse Opacity Mask"
                      className={`flex h-5 w-5 items-center justify-center rounded-[2px] border transition ${
                        fv.mask.shape === 'ellipse'
                          ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                          : 'border-[#343434] bg-[#222] text-[#aaaaaa] hover:text-white'
                      }`}
                    >
                      <Circle className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextShape = fv.mask.shape === 'rectangle' ? 'none' : 'rectangle';
                        onCommitSequence((prev) =>
                          opUpdateFixedVideo(prev, clip.id, {
                            mask: { ...fv.mask, shape: nextShape },
                          })
                        );
                        onToggleMotionOverlay(false);
                        onToggleMaskOverlay(nextShape !== 'none');
                      }}
                      title="Create / Toggle 4-Point Polygon Mask"
                      className={`flex h-5 w-5 items-center justify-center rounded-[2px] border transition ${
                        fv.mask.shape === 'rectangle'
                          ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                          : 'border-[#343434] bg-[#222] text-[#aaaaaa] hover:text-white'
                      }`}
                    >
                      <Square className="h-3 w-3" />
                    </button>
                    <span className="ml-1 text-[9px] text-[#7e7e7e]">
                      {fv.mask.shape === 'none'
                        ? 'Opacity Mask'
                        : `${fv.mask.shape === 'ellipse' ? 'Ellipse' : '4-Pt'} Mask`}
                    </span>
                  </div>
                  {fv.mask.shape !== 'none' && (
                    <label className="flex cursor-pointer items-center gap-1 text-[9px] text-[#b4b4b4]">
                      <input
                        type="checkbox"
                        checked={fv.mask.inverted}
                        onChange={(e) =>
                          onCommitSequence((prev) =>
                            opUpdateFixedVideo(prev, clip.id, {
                              mask: { ...fv.mask, inverted: e.target.checked },
                            })
                          )
                        }
                      />
                      Inverted
                    </label>
                  )}
                </div>
                {showMiniTimeline && (
                  <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] bg-[#151515] xl:w-[116px]" />
                )}
              </div>

              {fv.mask.shape !== 'none' && (
                <div className="space-y-1 border-b border-[#252525] bg-[#171c26] px-2.5 py-1.5 text-[10px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#9bb5d6]">Mask Feather</span>
                    <HotTextScrubber
                      value={fv.mask.feather}
                      min={0}
                      max={100}
                      step={1}
                      unit="px"
                      onChange={(v, commit) =>
                        applySeqUpdate(commit, (prev) =>
                          opUpdateFixedVideo(prev, clip.id, { mask: { ...fv.mask, feather: v } })
                        )
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9bb5d6]">Mask Size (W / H)</span>
                    <div className="flex items-center gap-1">
                      <HotTextScrubber
                        value={Math.round(fv.mask.w * 100)}
                        min={5}
                        max={100}
                        step={1}
                        unit="%"
                        onChange={(v, commit) =>
                          applySeqUpdate(commit, (prev) =>
                            opUpdateFixedVideo(prev, clip.id, {
                              mask: { ...fv.mask, w: v / 100 },
                            })
                          )
                        }
                      />
                      <HotTextScrubber
                        value={Math.round(fv.mask.h * 100)}
                        min={5}
                        max={100}
                        step={1}
                        unit="%"
                        onChange={(v, commit) =>
                          applySeqUpdate(commit, (prev) =>
                            opUpdateFixedVideo(prev, clip.id, {
                              mask: { ...fv.mask, h: v / 100 },
                            })
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {renderAnimatedParam({
                propPath: 'opacity',
                label: 'Opacity',
                baseValue: clip.opacity,
                min: 0,
                max: 100,
                step: 1,
                unit: '%',
                defaultReset: 100,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'opacity', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'opacity', localTime, 100)
                  ),
              })}

              {/* Blend Mode Dropdown */}
              <div className="flex items-stretch border-b border-[#222222]/80">
                <div className="flex flex-1 items-center justify-between gap-2 px-2 py-1 text-[10px]">
                  <span className="text-[#a8a8a8]">Blend Mode</span>
                  <select
                    disabled={disabled}
                    value={fv.blendMode}
                    onChange={(e) =>
                      onCommitSequence((prev) =>
                        opUpdateFixedVideo(prev, clip.id, {
                          blendMode: e.target.value as BlendMode,
                        })
                      )
                    }
                    className="rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1.5 py-0.5 text-[10px] text-[#dcdcdc]"
                  >
                    {BLEND_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                {showMiniTimeline && (
                  <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] bg-[#151515] xl:w-[116px]" />
                )}
              </div>
            </EffectHeader>

            {/* 4. FIXED VIDEO EFFECT: TIME REMAPPING & TRANSITIONS */}
            <EffectHeader
              title="Time Remapping & Transitions"
              open={openFixed.time}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() => setOpenFixed((p) => ({ ...p, time: !p.time }))}
              onReset={() => onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'time'))}
            >
              <div className="space-y-2 bg-[#1a1a1a] p-2 text-[10px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#a8a8a8]">Speed</span>
                  <HotTextScrubber
                    value={Math.round(clip.speed * 100)}
                    min={25}
                    max={400}
                    step={5}
                    unit="%"
                    disabled={disabled}
                    onChange={(v) => onUpdateSelectedClip({ speed: Number((v / 100).toFixed(2)) })}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex gap-1">
                    {SPEEDS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => onUpdateSelectedClip({ speed: s })}
                        className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[9px] ${
                          Math.abs(clip.speed - s) < 0.01
                            ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                            : 'border-[#333] bg-[#141414] text-[#b4b4b4]'
                        }`}
                      >
                        {s}×
                      </button>
                    ))}
                  </div>
                  <label className="flex cursor-pointer items-center gap-1 text-[#b4b4b4]">
                    <input
                      type="checkbox"
                      checked={fv.reverseSpeed}
                      onChange={(e) =>
                        onCommitSequence((prev) =>
                          opUpdateFixedVideo(prev, clip.id, { reverseSpeed: e.target.checked })
                        )
                      }
                    />
                    Reverse
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <div>
                    <label className="mb-0.5 block text-[9px] text-[#8c8c8c]">Transition In</label>
                    <select
                      value={clip.transitionIn.type}
                      onChange={(e) => {
                        const t = e.target.value as TransitionType;
                        onUpdateSelectedClip({
                          transitionIn: {
                            type: t,
                            duration: t === 'none' ? 0 : clip.transitionIn.duration || 0.5,
                          },
                        });
                      }}
                      className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 text-[10px] text-[#dcdcdc]"
                    >
                      <option value="none">None</option>
                      <option value="cross_dissolve">Cross Dissolve</option>
                      <option value="dip_to_black">Dip to Black</option>
                      <option value="dip_to_white">Dip to White</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[9px] text-[#8c8c8c]">Transition Out</label>
                    <select
                      value={clip.transitionOut.type}
                      onChange={(e) => {
                        const t = e.target.value as TransitionType;
                        onUpdateSelectedClip({
                          transitionOut: {
                            type: t,
                            duration: t === 'none' ? 0 : clip.transitionOut.duration || 0.5,
                          },
                        });
                      }}
                      className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 text-[10px] text-[#dcdcdc]"
                    >
                      <option value="none">None</option>
                      <option value="cross_dissolve">Cross Dissolve</option>
                      <option value="dip_to_black">Dip to Black</option>
                      <option value="dip_to_white">Dip to White</option>
                    </select>
                  </div>
                </div>
              </div>
            </EffectHeader>
          </>
        )}

        {/* ==================== FIXED AUDIO EFFECTS ==================== */}
        {clip && clip.kind === 'audio' && fa && (
          <>
            <div className="flex items-center justify-between border-b border-[#2a2a2a] bg-[#191919] px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#888888]">
              <span>Audio Effects</span>
              <div className="relative">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAddFxOpen((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded-[2px] bg-[#2F8F6B]/30 px-1.5 py-[1px] text-[9px] font-medium normal-case text-emerald-300 hover:bg-[#2F8F6B] hover:text-white"
                >
                  <Plus className="h-2.5 w-2.5" /> Add Audio FX
                </button>
                {addFxOpen && (
                  <div className="absolute top-full right-0 z-40 mt-1 w-48 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
                    {compatibleCatalog.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => {
                          onCommitSequence((prev) => opAddAppliedEffect(prev, clip.id, item.type));
                          setAddFxOpen(false);
                        }}
                        className="flex w-full items-center justify-between px-2.5 py-1 text-left text-[10px] normal-case text-[#dddddd] hover:bg-[#2680EB] hover:text-white"
                      >
                        <span>{item.name}</span>
                        <span className="text-[8px] opacity-60">{item.folder}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 1. VOLUME */}
            <EffectHeader
              title="Volume"
              open={openFixed.volume}
              enabled={fa.volumeEnabled}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() => setOpenFixed((p) => ({ ...p, volume: !p.volume }))}
              onToggleBypass={() =>
                onCommitSequence((prev) =>
                  opUpdateFixedAudio(prev, clip.id, { volumeEnabled: !fa.volumeEnabled })
                )
              }
              onReset={() => onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'volume'))}
            >
              {renderAnimatedParam({
                propPath: 'volume',
                label: 'Level',
                baseValue: clip.volumeDb,
                min: -48,
                max: 12,
                step: 0.5,
                unit: ' dB',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'volume', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'volume', localTime, 0)
                  ),
              })}
            </EffectHeader>

            {/* 2. CHANNEL VOLUME (Left / Right) */}
            <EffectHeader
              title="Channel Volume"
              open={openFixed.channelVolume}
              enabled={fa.channelVolumeEnabled}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() =>
                setOpenFixed((p) => ({ ...p, channelVolume: !p.channelVolume }))
              }
              onToggleBypass={() =>
                onCommitSequence((prev) =>
                  opUpdateFixedAudio(prev, clip.id, {
                    channelVolumeEnabled: !fa.channelVolumeEnabled,
                  })
                )
              }
              onReset={() =>
                onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'channelVolume'))
              }
            >
              {renderAnimatedParam({
                propPath: 'audio.leftDb',
                label: 'Left',
                baseValue: fa.leftDb,
                min: -48,
                max: 12,
                step: 0.5,
                unit: ' dB',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.leftDb', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.leftDb', localTime, 0)
                  ),
              })}
              {renderAnimatedParam({
                propPath: 'audio.rightDb',
                label: 'Right',
                baseValue: fa.rightDb,
                min: -48,
                max: 12,
                step: 0.5,
                unit: ' dB',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.rightDb', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.rightDb', localTime, 0)
                  ),
              })}
            </EffectHeader>

            {/* 3. PANNER (Stereo Balance) */}
            <EffectHeader
              title="Panner"
              open={openFixed.panner}
              enabled={fa.pannerEnabled}
              showMiniTimeline={showMiniTimeline}
              onToggleOpen={() => setOpenFixed((p) => ({ ...p, panner: !p.panner }))}
              onToggleBypass={() =>
                onCommitSequence((prev) =>
                  opUpdateFixedAudio(prev, clip.id, { pannerEnabled: !fa.pannerEnabled })
                )
              }
              onReset={() => onCommitSequence((prev) => opResetFixedEffect(prev, clip.id, 'panner'))}
            >
              {renderAnimatedParam({
                propPath: 'audio.balance',
                label: 'Balance (L/R)',
                baseValue: fa.balance,
                min: -100,
                max: 100,
                step: 1,
                unit: '',
                defaultReset: 0,
                onSetValue: (v, commit) =>
                  applySeqUpdate(commit, (prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.balance', localTime, v)
                  ),
                onReset: () =>
                  onCommitSequence((prev) =>
                    opSetClipParamSmart(prev, clip.id, 'audio.balance', localTime, 0)
                  ),
              })}
            </EffectHeader>
          </>
        )}

        {/* ==================== APPLIED STACKABLE EFFECTS ==================== */}
        {clip && (clip.appliedEffects?.length ?? 0) > 0 && (
          <div>
            {(clip.appliedEffects ?? []).map((fx, fxIdx, allFx) => {
              const schema = getEffectCatalogEntry(fx.type);
              return (
                <EffectHeader
                  key={fx.id}
                  title={fx.name}
                  open={!fx.collapsed}
                  enabled={fx.enabled}
                  showMiniTimeline={showMiniTimeline}
                  onToggleOpen={() =>
                    onCommitSequence((prev) => opToggleAppliedEffectCollapsed(prev, clip.id, fx.id))
                  }
                  onToggleBypass={() =>
                    onCommitSequence((prev) => opToggleAppliedEffectBypass(prev, clip.id, fx.id))
                  }
                  onReset={() =>
                    onCommitSequence((prev) => opResetAppliedEffect(prev, clip.id, fx.id))
                  }
                  extraActions={
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={fxIdx === 0 || disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitSequence((prev) =>
                            opReorderAppliedEffect(prev, clip.id, fx.id, fxIdx - 1)
                          );
                        }}
                        title="Move Effect Up"
                        className="p-0.5 text-[#7c7c7c] hover:text-white disabled:opacity-20"
                      >
                        <ArrowUp className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={fxIdx === allFx.length - 1 || disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitSequence((prev) =>
                            opReorderAppliedEffect(prev, clip.id, fx.id, fxIdx + 1)
                          );
                        }}
                        title="Move Effect Down"
                        className="p-0.5 text-[#7c7c7c] hover:text-white disabled:opacity-20"
                      >
                        <ArrowDown className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitSequence((prev) => opDuplicateAppliedEffect(prev, clip.id, fx.id));
                        }}
                        title="Duplicate Effect"
                        className="p-0.5 text-[#7c7c7c] hover:text-white disabled:opacity-30"
                      >
                        <Copy className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitSequence((prev) => opRemoveAppliedEffect(prev, clip.id, fx.id));
                        }}
                        title="Delete Effect"
                        className="p-0.5 text-[#7c7c7c] hover:text-rose-400 disabled:opacity-30"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  }
                >
                  {schema.params.map((p) => {
                    const curVal = fx.params[p.key] ?? schema.defaults[p.key];
                    const propPath = `fx:${fx.id}.${p.key}`;

                    if (p.kind === 'number' && p.keyframeable) {
                      return renderAnimatedParam({
                        propPath,
                        label: p.label,
                        baseValue: Number(curVal) || 0,
                        min: p.min ?? -100,
                        max: p.max ?? 100,
                        step: p.step ?? 1,
                        unit: p.unit ? (p.unit.startsWith(' ') || p.unit === '%' || p.unit === '°' ? p.unit : ` ${p.unit}`) : '',
                        defaultReset: Number(schema.defaults[p.key]) || 0,
                        onSetValue: (v, commit) =>
                          applySeqUpdate(commit, (prev) =>
                            opUpdateAppliedEffectParam(prev, clip.id, fx.id, p.key, v, localTime)
                          ),
                        onReset: () =>
                          onCommitSequence((prev) =>
                            opUpdateAppliedEffectParam(
                              prev,
                              clip.id,
                              fx.id,
                              p.key,
                              Number(schema.defaults[p.key]) || 0,
                              localTime
                            )
                          ),
                      });
                    }

                    return (
                      <div
                        key={p.key}
                        className="flex min-h-[24px] items-stretch border-b border-[#222222]/80"
                      >
                        <div className="flex flex-1 items-center justify-between gap-2 px-2 py-1 text-[10px]">
                          <span className="truncate text-[#b8b8b8]">{p.label}</span>
                          {p.kind === 'select' ? (
                            <select
                              disabled={disabled}
                              value={String(curVal)}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (fx.type === 'lumetri_color' && p.key === 'look') {
                                  const preset = LUMETRI_LOOK_PRESETS[val];
                                  onCommitSequence((prev) =>
                                    opUpdateAppliedEffectParamsBatch(prev, clip.id, fx.id, {
                                      look: val,
                                      ...(preset?.patch ?? {}),
                                    })
                                  );
                                } else if (fx.type === 'parametric_eq' && p.key === 'preset') {
                                  const preset = PARAMETRIC_EQ_PRESETS[val];
                                  onCommitSequence((prev) =>
                                    opUpdateAppliedEffectParamsBatch(prev, clip.id, fx.id, {
                                      preset: val,
                                      ...(preset?.patch ?? {}),
                                    })
                                  );
                                } else {
                                  onCommitSequence((prev) =>
                                    opUpdateAppliedEffectParam(prev, clip.id, fx.id, p.key, val)
                                  );
                                }
                              }}
                              className="max-w-[130px] rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 text-[10px] text-[#dcdcdc]"
                            >
                              {(p.options ?? []).map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : p.kind === 'color' ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="color"
                                disabled={disabled}
                                value={String(curVal)}
                                onChange={(e) =>
                                  onCommitSequence((prev) =>
                                    opUpdateAppliedEffectParam(
                                      prev,
                                      clip.id,
                                      fx.id,
                                      p.key,
                                      e.target.value
                                    )
                                  )
                                }
                                className="h-5 w-7 cursor-pointer border border-[#3a3a3a] bg-[#141414]"
                              />
                              <span className="font-mono text-[9px] text-[#9a9a9a]">
                                {String(curVal)}
                              </span>
                            </div>
                          ) : (
                            <HotTextScrubber
                              value={Number(curVal) || 0}
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              unit={p.unit}
                              disabled={disabled}
                              onChange={(v, commit) =>
                                applySeqUpdate(commit, (prev) =>
                                  opUpdateAppliedEffectParam(prev, clip.id, fx.id, p.key, v)
                                )
                              }
                            />
                          )}
                        </div>
                        {showMiniTimeline && (
                          <div className="w-[104px] shrink-0 border-l border-[#2a2a2a] bg-[#151515] xl:w-[116px]" />
                        )}
                      </div>
                    );
                  })}
                </EffectHeader>
              );
            })}
          </div>
        )}

        {/* ==================== SEQUENCE OUTPUT & REFRAME ==================== */}
        <div className="border-t border-[#2c2c2c]">
          <button
            type="button"
            onClick={() => setOpenFixed((p) => ({ ...p, seqSettings: !p.seqSettings }))}
            className="flex w-full items-center justify-between bg-[#1b1b1b] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8e8e8e] hover:text-white"
          >
            <span className="flex items-center gap-1">
              {openFixed.seqSettings || !clip ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Sequence Output & Reframe
            </span>
            <span className="font-mono text-[9px] text-[#4EA1FF]">
              {resolvedWidth > 0 ? `${resolvedWidth}×${resolvedHeight}` : 'Audio'}
            </span>
          </button>

          {(openFixed.seqSettings || !clip) && (
            <div className="space-y-3 bg-[#1a1a1a] p-2.5 text-[10px]">
              {/* Sequence Resolution */}
              <div className="space-y-1.5">
                <div className="font-medium text-[#b8b8b8]">Output Resolution</div>
                <div className="grid grid-cols-3 gap-1">
                  {RES_PRESETS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChangeResolution({ resolutionPreset: item.id })}
                      className={`rounded-[2px] border px-1.5 py-1 font-mono text-[9px] ${
                        settings.resolutionPreset === item.id
                          ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                          : 'border-[#333] bg-[#141414] text-[#b4b4b4]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {settings.resolutionPreset === 'custom' && (
                  <div className="flex items-end gap-1.5 rounded-[2px] border border-[#2f2f2f] bg-[#141414] p-1.5">
                    <input
                      type="number"
                      min={2}
                      max={7680}
                      step={2}
                      value={settings.customWidth ?? srcW}
                      onChange={(e) => {
                        const val = Math.max(2, Number(e.target.value) || 2);
                        onChangeResolution(
                          lockAspect
                            ? { customWidth: val, customHeight: toEvenDimension(val / aspectRatio) }
                            : { customWidth: val }
                        );
                      }}
                      className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#202020] px-1.5 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                    />
                    <button
                      type="button"
                      onClick={() => setLockAspect((v) => !v)}
                      className="rounded-[2px] border border-[#3a3a3a] p-1 text-[#4EA1FF]"
                    >
                      {lockAspect ? <Link2 className="h-3 w-3" /> : <Unlink2 className="h-3 w-3" />}
                    </button>
                    <input
                      type="number"
                      min={2}
                      max={4320}
                      step={2}
                      value={settings.customHeight ?? srcH}
                      onChange={(e) => {
                        const val = Math.max(2, Number(e.target.value) || 2);
                        onChangeResolution(
                          lockAspect
                            ? { customWidth: toEvenDimension(val * aspectRatio), customHeight: val }
                            : { customHeight: val }
                        );
                      }}
                      className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#202020] px-1.5 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                    />
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-1.5 text-[#a8a8a8]">
                  <input
                    type="checkbox"
                    checked={settings.preventUpscale}
                    onChange={(e) => onChangeResolution({ preventUpscale: e.target.checked })}
                  />
                  Prevent Upscaling
                </label>
              </div>

              {/* Crop & Auto Reframe */}
              <div className="space-y-1.5 border-t border-[#262626] pt-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#b8b8b8]">Crop & Auto Reframe</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeCrop({
                        enabled: !settings.crop.enabled,
                        ...(!settings.crop.enabled && settings.crop.w === 1 && settings.crop.h === 1
                          ? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }
                          : {}),
                      })
                    }
                    className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 text-[9px] ${
                      settings.crop.enabled
                        ? 'border-amber-500/70 bg-amber-500/20 text-amber-300'
                        : 'border-[#363636] bg-[#242424] text-[#cccccc]'
                    }`}
                  >
                    <Maximize2 className="h-2.5 w-2.5" />
                    {settings.crop.enabled ? 'Box ON' : 'Crop Box'}
                  </button>
                </div>

                {detectedCrop && (
                  <div className="flex items-center justify-between rounded-[2px] border border-amber-500/40 bg-amber-950/25 px-2 py-1">
                    <span className="text-amber-300">
                      Black bars ({detectedCrop.pixelW}×{detectedCrop.pixelH})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeCrop({
                          enabled: true,
                          x: detectedCrop.x,
                          y: detectedCrop.y,
                          w: detectedCrop.w,
                          h: detectedCrop.h,
                        })
                      }
                      className="inline-flex items-center gap-0.5 rounded-[2px] bg-amber-500 px-1.5 py-0.5 font-semibold text-black"
                    >
                      <Sparkles className="h-2.5 w-2.5" /> Auto
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1">
                  {ASPECTS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        onChangeCrop({
                          targetAspect: a.id,
                          ...(a.id === 'free' ? { enabled: true } : {}),
                        })
                      }
                      className={`rounded-[2px] border py-1 text-[9px] ${
                        settings.crop.targetAspect === a.id
                          ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                          : 'border-[#333] bg-[#141414] text-[#b4b4b4]'
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>

                {needsFillChoice && (
                  <div className="grid grid-cols-3 gap-1">
                    {FILLS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => onChangeCrop({ fill: f.id })}
                        className={`rounded-[2px] border py-0.5 text-[9px] ${
                          settings.crop.fill === f.id
                            ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                            : 'border-[#333] bg-[#141414] text-[#b4b4b4]'
                        }`}
                      >
                        <Crop className="mr-0.5 inline h-2.5 w-2.5" />
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Master Fades, FPS & Master Audio FX */}
              <div className="grid grid-cols-3 gap-1.5 border-t border-[#262626] pt-2">
                <div>
                  <label className="mb-0.5 block text-[9px] text-[#8c8c8c]">Fade In (s)</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.5}
                    value={settings.effects.fadeIn}
                    onChange={(e) =>
                      onChangeEffects({ fadeIn: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[9px] text-[#8c8c8c]">Fade Out (s)</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.5}
                    value={settings.effects.fadeOut}
                    onChange={(e) =>
                      onChangeEffects({ fadeOut: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[9px] text-[#8c8c8c]">FPS</label>
                  <select
                    value={settings.effects.fps ?? ''}
                    onChange={(e) =>
                      onChangeEffects({ fps: e.target.value ? Number(e.target.value) : null })
                    }
                    className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-0.5 text-[10px] text-[#dcdcdc]"
                  >
                    <option value="">Source</option>
                    <option value="60">60</option>
                    <option value="30">30</option>
                    <option value="24">24</option>
                    <option value="15">15</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-[#262626] pt-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[#a8a8a8]">
                    <Volume2 className="h-3 w-3" /> Master Audio
                  </span>
                  <select
                    value={settings.audio.mode}
                    onChange={(e) => onChangeAudio({ mode: e.target.value as AudioMode })}
                    className="rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1.5 py-0.5 text-[10px] text-[#dcdcdc]"
                  >
                    <option value="auto">Auto</option>
                    <option value="192k">192k</option>
                    <option value="128k">128k</option>
                    <option value="96k">96k</option>
                    <option value="64k">64k</option>
                    <option value="mute">Mute</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#b4b4b4]">
                  <label className="flex cursor-pointer items-center gap-1">
                    <input
                      type="checkbox"
                      checked={settings.audio.normalize}
                      onChange={(e) => onChangeAudio({ normalize: e.target.checked })}
                    />
                    EBU R128 Loudnorm
                  </label>
                  <label className="flex cursor-pointer items-center gap-1">
                    <input
                      type="checkbox"
                      checked={settings.audio.denoise}
                      onChange={(e) => onChangeAudio({ denoise: e.target.checked })}
                    />
                    Master Denoise
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Mini Timeline Zoom Bar */}
      {clip && showMiniTimeline && (
        <div className="flex h-[20px] shrink-0 items-center justify-between border-t border-[#2a2a2a] bg-[#1c1c1c] px-2 text-[9px] text-[#7c7c7c]">
          <span>Drag blue values · Right-click ◆ for Bezier</span>
          <div className="flex items-center gap-1">
            <span>Zoom</span>
            <input
              type="range"
              min={1}
              max={6}
              step={0.5}
              value={miniZoom}
              onChange={(e) => setMiniZoom(Number(e.target.value))}
              className="pr-slider w-14"
            />
          </div>
        </div>
      )}

      {/* Right-Click Temporal Interpolation Context Menu */}
      <KeyframeInterpolationMenu
        menu={kfMenu}
        onClose={() => setKfMenu(null)}
        onSelectInterpolation={(interp: KeyframeInterpolation) => {
          if (!clip || !kfMenu) return;
          onCommitSequence((prev) =>
            opSetKeyframeInterpolation(prev, clip.id, kfMenu.propPath, kfMenu.kf.id, interp)
          );
        }}
        onDelete={() => {
          if (!clip || !kfMenu) return;
          onCommitSequence((prev) =>
            opDeletePropertyKeyframe(prev, clip.id, kfMenu.propPath, kfMenu.kf.id)
          );
        }}
      />
    </div>
  );
}

function EffectHeader({
  title,
  open,
  enabled = true,
  highlighted = false,
  showMiniTimeline,
  titleTooltip,
  onToggleOpen,
  onClickTitle,
  onToggleBypass,
  onReset,
  extraActions,
  children,
}: {
  title: string;
  open: boolean;
  enabled?: boolean;
  highlighted?: boolean;
  showMiniTimeline: boolean;
  titleTooltip?: string;
  onToggleOpen: () => void;
  onClickTitle?: () => void;
  onToggleBypass?: () => void;
  onReset?: () => void;
  extraActions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-[#2b2b2b]">
      <div
        className={`flex h-[24px] items-stretch ${
          highlighted ? 'bg-[#1c2c44]' : 'bg-[#242424]'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center justify-between gap-1 px-1.5">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={onToggleOpen}
              className="text-[#8c8c8c] hover:text-white"
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>

            {onToggleBypass && (
              <button
                type="button"
                onClick={onToggleBypass}
                title={enabled ? `Bypass ${title}` : `Enable ${title}`}
                className={`flex h-4 w-5 items-center justify-center rounded-[2px] font-serif text-[10px] italic transition ${
                  enabled
                    ? 'bg-[#2680EB]/25 font-bold text-[#7ec2ff]'
                    : 'bg-[#181818] text-[#555555] line-through'
                }`}
              >
                fx
              </button>
            )}

            <button
              type="button"
              onClick={onClickTitle ?? onToggleOpen}
              title={titleTooltip}
              className={`truncate text-left text-[11px] font-medium transition ${
                highlighted
                  ? 'text-[#4EA1FF]'
                  : enabled
                  ? 'text-[#e0e0e0] hover:text-white'
                  : 'text-[#6c6c6c]'
              }`}
            >
              {title}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {extraActions}
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                title={`Reset ${title}`}
                className="p-0.5 text-[#7c7c7c] hover:text-white"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
        </div>

        {showMiniTimeline && (
          <div className="w-[104px] shrink-0 border-l border-[#2c2c2c] bg-[#1a1a1a] xl:w-[116px]" />
        )}
      </div>

      {open && <div className="bg-[#1b1b1b]">{children}</div>}
    </div>
  );
}
