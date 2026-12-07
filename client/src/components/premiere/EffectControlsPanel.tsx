import {
  ChevronDown,
  ChevronRight,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  Link2,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Unlink2,
  Volume2,
} from 'lucide-react';
import { useState } from 'react';
import { toEvenDimension } from '../../lib/bitratePreview';
import type {
  ClipTransform,
  SequenceSettings,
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

interface EffectControlsPanelProps {
  primaryMeta: VideoMetadata | null;
  settings: SequenceSettings;
  selectedClip: TimelineClip | null;
  resolvedWidth: number;
  resolvedHeight: number;
  detectedCrop: DetectedCropBox | null;
  disabled?: boolean;
  onUpdateSelectedClip: (patch: Partial<TimelineClip>) => void;
  onUpdateSelectedClipTransform: (patch: Partial<ClipTransform>) => void;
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

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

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
  resolvedWidth,
  resolvedHeight,
  detectedCrop,
  disabled = false,
  onUpdateSelectedClip,
  onUpdateSelectedClipTransform,
  onUpdateSelectedTitleStyle,
  onChangeResolution,
  onChangeCrop,
  onChangeEffects,
  onChangeAudio,
}: EffectControlsPanelProps) {
  const [lockAspect, setLockAspect] = useState(true);
  const [openSections, setOpenSections] = useState({
    clipMotion: true,
    clipTitle: true,
    clipAudio: true,
    clipTime: true,
    seqScale: true,
    seqCrop: false,
    seqFx: false,
    seqAudio: false,
  });

  if (!primaryMeta && !selectedClip) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-[11px] text-[#787878]">
        No clip selected. Import media or select a clip on the Timeline to edit Effect Controls.
      </div>
    );
  }

  const toggle = (key: keyof typeof openSections) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const srcW = primaryMeta?.displayWidth || 1280;
  const srcH = primaryMeta?.displayHeight || 720;
  const aspectRatio = srcW / srcH;
  const needsFillChoice =
    settings.crop.targetAspect !== 'original' && settings.crop.targetAspect !== 'free';

  return (
    <div className="flex-1 overflow-y-auto text-[11px]">
      {/* ==================== SELECTED CLIP CONTROLS ==================== */}
      {selectedClip && (
        <div className="border-b-2 border-[#2680EB]/50 bg-[#1a2230]/40 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold text-[#7ec2ff]">
              Clip: {selectedClip.kind === 'text' ? selectedClip.titleStyle?.text || 'Title' : selectedClip.name}
            </span>
            <span className="rounded-[2px] bg-[#2680EB]/30 px-1.5 py-[1px] font-mono text-[9px] text-white">
              {selectedClip.trackId}
            </span>
          </div>
        </div>
      )}

      {/* A. Selected Title Graphic Controls (V3 Text Clip) */}
      {selectedClip?.kind === 'text' && selectedClip.titleStyle && (
        <Accordion
          title="Text Graphic (V3 Title)"
          open={openSections.clipTitle}
          onToggle={() => toggle('clipTitle')}
        >
          <div className="space-y-2">
            <input
              type="text"
              disabled={disabled}
              value={selectedClip.titleStyle.text}
              onChange={(e) => onUpdateSelectedTitleStyle({ text: e.target.value })}
              placeholder="Title text..."
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2 py-1 text-[11px] text-white outline-none focus:border-[#2680EB]"
            />
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex gap-0.5">
                {TEXT_POS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onUpdateSelectedTitleStyle({ position: p.id })}
                    className={`h-6 w-6 rounded-[2px] border text-[10px] font-bold ${
                      selectedClip.titleStyle?.position === p.id
                        ? 'border-[#2680EB] bg-[#2680EB]/30 text-white'
                        : 'border-[#333] bg-[#222] text-[#9e9e9e]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="color"
                  disabled={disabled}
                  value={selectedClip.titleStyle.color}
                  onChange={(e) => onUpdateSelectedTitleStyle({ color: e.target.value })}
                  className="h-6 w-7 border border-[#3a3a3a] bg-[#222]"
                />
                <input
                  type="number"
                  min={14}
                  max={120}
                  disabled={disabled}
                  value={selectedClip.titleStyle.fontSize}
                  onChange={(e) =>
                    onUpdateSelectedTitleStyle({ fontSize: Number(e.target.value) || 36 })
                  }
                  className="w-12 rounded-[2px] border border-[#3a3a3a] bg-[#222] px-1 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                />
              </div>
            </div>
            <div className="flex items-center justify-between text-[10px] text-[#a8a8a8]">
              <label className="flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selectedClip.titleStyle.boxBg}
                  onChange={(e) => onUpdateSelectedTitleStyle({ boxBg: e.target.checked })}
                />
                Dark Background Box
              </label>
              <div className="flex items-center gap-1">
                <span>Alpha</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  disabled={disabled}
                  value={selectedClip.titleStyle.opacity}
                  onChange={(e) =>
                    onUpdateSelectedTitleStyle({ opacity: Number(e.target.value) })
                  }
                  className="pr-slider w-16"
                />
              </div>
            </div>
          </div>
        </Accordion>
      )}

      {/* B. Selected Video/Title Clip Motion (PiP Scale, Position, Rotate, Opacity) */}
      {selectedClip && selectedClip.kind !== 'audio' && (
        <Accordion
          title="Clip Motion & Opacity (PiP)"
          badge={`${selectedClip.transform.scale}%`}
          open={openSections.clipMotion}
          onToggle={() => toggle('clipMotion')}
        >
          <div className="space-y-2">
            <SliderRow
              label="Scale"
              valueText={`${selectedClip.transform.scale}%`}
              min={10}
              max={300}
              step={1}
              value={selectedClip.transform.scale}
              disabled={disabled}
              onChange={(v) => onUpdateSelectedClipTransform({ scale: v })}
            />
            <SliderRow
              label="Position X"
              valueText={`${selectedClip.transform.posX}%`}
              min={-100}
              max={100}
              step={1}
              value={selectedClip.transform.posX}
              disabled={disabled}
              onChange={(v) => onUpdateSelectedClipTransform({ posX: v })}
            />
            <SliderRow
              label="Position Y"
              valueText={`${selectedClip.transform.posY}%`}
              min={-100}
              max={100}
              step={1}
              value={selectedClip.transform.posY}
              disabled={disabled}
              onChange={(v) => onUpdateSelectedClipTransform({ posY: v })}
            />
            <SliderRow
              label="Opacity"
              valueText={`${selectedClip.opacity}%`}
              min={0}
              max={100}
              step={1}
              value={selectedClip.opacity}
              disabled={disabled}
              onChange={(v) => onUpdateSelectedClip({ opacity: v })}
            />

            {selectedClip.opacityKeyframes.length > 0 && (
              <div className="flex items-center justify-between rounded-[2px] border border-[#2680EB]/35 bg-[#162235] px-2 py-1 text-[10px]">
                <span className="text-[#8ec5ff]">
                  Pen Keyframes: {selectedClip.opacityKeyframes.length} pt(s)
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onUpdateSelectedClip({ opacityKeyframes: [] })}
                  className="inline-flex items-center gap-0.5 text-rose-300 hover:underline"
                >
                  <Trash2 className="h-2.5 w-2.5" /> Clear
                </button>
              </div>
            )}

            <div className="flex items-center gap-1 pt-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateSelectedClipTransform({
                    rotate: (((selectedClip.transform.rotate + 90) % 360) as 0 | 90 | 180 | 270),
                  })
                }
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-[2px] border border-[#363636] bg-[#252525] py-1 text-[10px] text-[#dcdcdc] hover:border-[#4f4f4f]"
              >
                <RotateCw className="h-3 w-3 text-[#4EA1FF]" /> {selectedClip.transform.rotate}°
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateSelectedClipTransform({ flipH: !selectedClip.transform.flipH })
                }
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-[2px] border py-1 text-[10px] ${
                  selectedClip.transform.flipH
                    ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                    : 'border-[#363636] bg-[#252525] text-[#bcbcbc]'
                }`}
              >
                <FlipHorizontal2 className="h-3 w-3" /> Flip H
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateSelectedClipTransform({ flipV: !selectedClip.transform.flipV })
                }
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-[2px] border py-1 text-[10px] ${
                  selectedClip.transform.flipV
                    ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                    : 'border-[#363636] bg-[#252525] text-[#bcbcbc]'
                }`}
              >
                <FlipVertical2 className="h-3 w-3" /> Flip V
              </button>
              <button
                type="button"
                disabled={disabled}
                title="Reset Motion"
                onClick={() => {
                  onUpdateSelectedClipTransform({
                    scale: 100,
                    posX: 0,
                    posY: 0,
                    rotate: 0,
                    flipH: false,
                    flipV: false,
                  });
                  onUpdateSelectedClip({ opacity: 100 });
                }}
                className="rounded-[2px] border border-[#363636] bg-[#252525] p-1 text-[#9e9e9e] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
        </Accordion>
      )}

      {/* C. Selected Audio Clip Volume & Pen Tool Keyframes */}
      {selectedClip?.kind === 'audio' && (
        <Accordion
          title="Clip Audio Volume"
          badge={`${selectedClip.volumeDb > 0 ? '+' : ''}${selectedClip.volumeDb.toFixed(1)} dB`}
          open={openSections.clipAudio}
          onToggle={() => toggle('clipAudio')}
        >
          <div className="space-y-2">
            <SliderRow
              label="Level (dB)"
              valueText={`${selectedClip.volumeDb > 0 ? '+' : ''}${selectedClip.volumeDb.toFixed(1)} dB`}
              min={-48}
              max={12}
              step={0.5}
              value={selectedClip.volumeDb}
              disabled={disabled}
              onChange={(v) => onUpdateSelectedClip({ volumeDb: v })}
            />
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#8c8c8c]">Use Pen Tool (P) on Timeline for keyframes</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onUpdateSelectedClip({ volumeDb: 0 })}
                className="rounded-[2px] border border-[#3a3a3a] bg-[#252525] px-1.5 py-0.5 text-[#cccccc] hover:text-white"
              >
                0 dB
              </button>
            </div>
            {selectedClip.volumeKeyframes.length > 0 && (
              <div className="flex items-center justify-between rounded-[2px] border border-amber-500/35 bg-amber-950/30 px-2 py-1 text-[10px]">
                <span className="text-amber-300">
                  Volume Keyframes: {selectedClip.volumeKeyframes.length} pt(s)
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onUpdateSelectedClip({ volumeKeyframes: [] })}
                  className="inline-flex items-center gap-0.5 text-rose-300 hover:underline"
                >
                  <Trash2 className="h-2.5 w-2.5" /> Clear
                </button>
              </div>
            )}
          </div>
        </Accordion>
      )}

      {/* D. Selected Clip Speed & Transitions */}
      {selectedClip && (
        <Accordion
          title="Clip Speed & Transitions"
          badge={selectedClip.speed !== 1 ? `${Math.round(selectedClip.speed * 100)}%` : undefined}
          open={openSections.clipTime}
          onToggle={() => toggle('clipTime')}
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#9e9e9e]">Clip Speed</span>
              <span className="pr-timecode font-semibold">
                {Math.round(selectedClip.speed * 100)}% ({selectedClip.speed}×)
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={disabled}
                  onClick={() => onUpdateSelectedClip({ speed: s })}
                  className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] ${
                    Math.abs(selectedClip.speed - s) < 0.01
                      ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                      : 'border-[#333] bg-[#161616] text-[#bcbcbc]'
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
            <input
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              disabled={disabled}
              value={selectedClip.speed}
              onChange={(e) => onUpdateSelectedClip({ speed: Number(e.target.value) })}
              className="pr-slider w-full"
            />

            {/* Per-Clip In/Out Transitions */}
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <div>
                <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Transition In</label>
                <select
                  disabled={disabled}
                  value={selectedClip.transitionIn.type}
                  onChange={(e) => {
                    const t = e.target.value as TransitionType;
                    onUpdateSelectedClip({
                      transitionIn: {
                        type: t,
                        duration: t === 'none' ? 0 : selectedClip.transitionIn.duration || 0.5,
                      },
                    });
                  }}
                  className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1 py-1 text-[10px] text-[#dcdcdc]"
                >
                  <option value="none">None</option>
                  {selectedClip.kind === 'audio' ? (
                    <option value="constant_power">Constant Power</option>
                  ) : (
                    <>
                      <option value="cross_dissolve">Cross Dissolve</option>
                      <option value="dip_to_black">Dip to Black</option>
                      <option value="dip_to_white">Dip to White</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Transition Out</label>
                <select
                  disabled={disabled}
                  value={selectedClip.transitionOut.type}
                  onChange={(e) => {
                    const t = e.target.value as TransitionType;
                    onUpdateSelectedClip({
                      transitionOut: {
                        type: t,
                        duration: t === 'none' ? 0 : selectedClip.transitionOut.duration || 0.5,
                      },
                    });
                  }}
                  className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1 py-1 text-[10px] text-[#dcdcdc]"
                >
                  <option value="none">None</option>
                  {selectedClip.kind === 'audio' ? (
                    <option value="constant_power">Constant Power</option>
                  ) : (
                    <>
                      <option value="cross_dissolve">Cross Dissolve</option>
                      <option value="dip_to_black">Dip to Black</option>
                      <option value="dip_to_white">Dip to White</option>
                    </>
                  )}
                </select>
              </div>
            </div>
          </div>
        </Accordion>
      )}

      {/* ==================== SEQUENCE-LEVEL CONTROLS ==================== */}
      <div className="border-b border-[#2b2b2b] bg-[#1b1b1b] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#7c7c7c]">
        Sequence Settings
      </div>

      {/* 1. Sequence Scale / Resolution */}
      <Accordion
        title="Sequence Resolution"
        badge={resolvedWidth > 0 ? `${resolvedWidth}×${resolvedHeight}` : 'Audio'}
        open={openSections.seqScale}
        onToggle={() => toggle('seqScale')}
      >
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-1">
            {RES_PRESETS.map((item) => {
              const active = settings.resolutionPreset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChangeResolution({ resolutionPreset: item.id })}
                  className={`rounded-[2px] border px-1.5 py-1 text-center font-mono text-[10px] transition ${
                    active
                      ? 'border-[#2680EB] bg-[#2680EB]/25 font-semibold text-white'
                      : 'border-[#333] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a] hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {settings.resolutionPreset === 'custom' && (
            <div className="flex items-end gap-1.5 rounded-[2px] border border-[#2f2f2f] bg-[#161616] p-2">
              <div className="flex-1">
                <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Width</label>
                <input
                  type="number"
                  min={2}
                  max={7680}
                  step={2}
                  disabled={disabled}
                  value={settings.customWidth ?? srcW}
                  onChange={(e) => {
                    const val = Math.max(2, Number(e.target.value) || 2);
                    onChangeResolution(
                      lockAspect
                        ? { customWidth: val, customHeight: toEvenDimension(val / aspectRatio) }
                        : { customWidth: val }
                    );
                  }}
                  className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#222] px-1.5 py-1 font-mono text-[11px] text-[#4EA1FF]"
                />
              </div>
              <button
                type="button"
                onClick={() => setLockAspect((v) => !v)}
                title={lockAspect ? 'Aspect Ratio Locked' : 'Aspect Ratio Unlocked'}
                className={`mb-0.5 rounded-[2px] border p-1 ${
                  lockAspect
                    ? 'border-[#2680EB] bg-[#2680EB]/20 text-[#4EA1FF]'
                    : 'border-[#3a3a3a] bg-[#222] text-[#888]'
                }`}
              >
                {lockAspect ? <Link2 className="h-3.5 w-3.5" /> : <Unlink2 className="h-3.5 w-3.5" />}
              </button>
              <div className="flex-1">
                <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Height</label>
                <input
                  type="number"
                  min={2}
                  max={4320}
                  step={2}
                  disabled={disabled}
                  value={settings.customHeight ?? srcH}
                  onChange={(e) => {
                    const val = Math.max(2, Number(e.target.value) || 2);
                    onChangeResolution(
                      lockAspect
                        ? { customWidth: toEvenDimension(val * aspectRatio), customHeight: val }
                        : { customHeight: val }
                    );
                  }}
                  className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#222] px-1.5 py-1 font-mono text-[11px] text-[#4EA1FF]"
                />
              </div>
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#bdbdbd]">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.preventUpscale}
              onChange={(e) => onChangeResolution({ preventUpscale: e.target.checked })}
            />
            <span>Prevent Upscaling</span>
          </label>
        </div>
      </Accordion>

      {/* 2. Sequence Crop & Auto Reframe */}
      <Accordion
        title="Crop & Auto Reframe"
        badge={settings.crop.targetAspect !== 'original' ? settings.crop.targetAspect : undefined}
        open={openSections.seqCrop}
        onToggle={() => toggle('seqCrop')}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onChangeCrop({
                  enabled: !settings.crop.enabled,
                  ...(!settings.crop.enabled && settings.crop.w === 1 && settings.crop.h === 1
                    ? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }
                    : {}),
                })
              }
              className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-1 text-[10px] font-medium ${
                settings.crop.enabled
                  ? 'border-amber-500/70 bg-amber-500/20 text-amber-300'
                  : 'border-[#363636] bg-[#252525] text-[#cccccc]'
              }`}
            >
              <Maximize2 className="h-3 w-3" />
              {settings.crop.enabled ? 'Crop Box Active' : 'Enable Crop Box'}
            </button>
            {settings.crop.enabled && (
              <button
                type="button"
                onClick={() => onChangeCrop({ enabled: false, x: 0, y: 0, w: 1, h: 1 })}
                className="text-[10px] text-[#8c8c8c] underline hover:text-white"
              >
                Reset
              </button>
            )}
          </div>

          {detectedCrop && (
            <div className="flex items-center justify-between gap-1.5 rounded-[2px] border border-amber-500/40 bg-amber-950/25 px-2 py-1.5 text-[10px]">
              <span className="text-amber-300">
                Black bars ({detectedCrop.pixelW}×{detectedCrop.pixelH})
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChangeCrop({
                    enabled: true,
                    x: detectedCrop.x,
                    y: detectedCrop.y,
                    w: detectedCrop.w,
                    h: detectedCrop.h,
                  })
                }
                className="inline-flex items-center gap-1 rounded-[2px] bg-amber-500 px-1.5 py-0.5 font-semibold text-black hover:bg-amber-400"
              >
                <Sparkles className="h-2.5 w-2.5" /> Auto Crop
              </button>
            </div>
          )}

          <div className="grid grid-cols-3 gap-1">
            {ASPECTS.map((a) => (
              <button
                key={a.id}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChangeCrop({
                    targetAspect: a.id,
                    ...(a.id === 'free' ? { enabled: true } : {}),
                  })
                }
                className={`rounded-[2px] border py-1 text-[10px] transition ${
                  settings.crop.targetAspect === a.id
                    ? 'border-[#2680EB] bg-[#2680EB]/25 font-semibold text-white'
                    : 'border-[#333] bg-[#161616] text-[#bcbcbc] hover:text-white'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>

          {needsFillChoice && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1 text-[10px] text-[#8c8c8c]">
                <Crop className="h-3 w-3" /> Reframe Fill Mode
              </div>
              <div className="grid grid-cols-3 gap-1">
                {FILLS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeCrop({ fill: f.id })}
                    className={`rounded-[2px] border py-1 text-[10px] ${
                      settings.crop.fill === f.id
                        ? 'border-[#2680EB] bg-[#2680EB]/25 font-semibold text-white'
                        : 'border-[#333] bg-[#161616] text-[#bcbcbc]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {settings.crop.fill === 'solid' && (
                <div className="flex items-center gap-2 text-[10px] text-[#bdbdbd]">
                  <span>Color</span>
                  <input
                    type="color"
                    value={settings.crop.solidColor ?? '#000000'}
                    onChange={(e) => onChangeCrop({ solidColor: e.target.value })}
                    className="h-5 w-8 cursor-pointer border border-[#3a3a3a] bg-[#161616]"
                  />
                  <span className="font-mono">{settings.crop.solidColor ?? '#000000'}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </Accordion>

      {/* 3. Sequence Fades & FPS */}
      <Accordion
        title="Master Fades & Frame Rate"
        open={openSections.seqFx}
        onToggle={() => toggle('seqFx')}
      >
        <div className="grid grid-cols-3 gap-1.5">
          <div>
            <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Fade In (s)</label>
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              disabled={disabled}
              value={settings.effects.fadeIn}
              onChange={(e) =>
                onChangeEffects({ fadeIn: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1.5 py-1 font-mono text-[11px] text-[#4EA1FF]"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Fade Out (s)</label>
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              disabled={disabled}
              value={settings.effects.fadeOut}
              onChange={(e) =>
                onChangeEffects({ fadeOut: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1.5 py-1 font-mono text-[11px] text-[#4EA1FF]"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">FPS</label>
            <select
              disabled={disabled}
              value={settings.effects.fps ?? ''}
              onChange={(e) =>
                onChangeEffects({ fps: e.target.value ? Number(e.target.value) : null })
              }
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1 py-1 text-[11px] text-[#dcdcdc]"
            >
              <option value="">Source</option>
              <option value="60">60</option>
              <option value="30">30</option>
              <option value="24">24</option>
              <option value="15">15</option>
            </select>
          </div>
        </div>
      </Accordion>

      {/* 4. Master Audio Track FX */}
      <Accordion
        title="Master Audio FX"
        badge={settings.audio.normalize || settings.audio.denoise ? 'FX' : undefined}
        open={openSections.seqAudio}
        onToggle={() => toggle('seqAudio')}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[#a8a8a8]">
              <Volume2 className="h-3 w-3" /> Bitrate
            </span>
            <select
              disabled={disabled}
              value={settings.audio.mode}
              onChange={(e) => onChangeAudio({ mode: e.target.value as AudioMode })}
              className="rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2 py-1 text-[11px] text-[#dcdcdc]"
            >
              <option value="auto">Auto (Adaptive)</option>
              <option value="192k">192 kbps</option>
              <option value="128k">128 kbps</option>
              <option value="96k">96 kbps</option>
              <option value="64k">64 kbps</option>
              <option value="mute">Mute Master</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-[2px] border border-[#2f2f2f] bg-[#161616] p-2">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.audio.normalize}
              onChange={(e) => onChangeAudio({ normalize: e.target.checked })}
            />
            <div>
              <div className="font-medium text-[#dcdcdc]">Loudness Normalize (EBU R128)</div>
              <div className="text-[10px] text-[#808080]">Balances quiet & loud mix levels</div>
            </div>
          </label>

          <label className="flex cursor-pointer items-center gap-2 rounded-[2px] border border-[#2f2f2f] bg-[#161616] p-2">
            <input
              type="checkbox"
              disabled={disabled}
              checked={settings.audio.denoise}
              onChange={(e) => onChangeAudio({ denoise: e.target.checked })}
            />
            <div>
              <div className="font-medium text-[#dcdcdc]">FFT Audio Denoise (afftdn)</div>
              <div className="text-[10px] text-[#808080]">Reduces background hum & fan noise</div>
            </div>
          </label>
        </div>
      </Accordion>
    </div>
  );
}

function SliderRow({
  label,
  valueText,
  min,
  max,
  step,
  value,
  disabled,
  onChange,
}: {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <div className="mb-0.5 flex items-center justify-between text-[10px]">
        <span className="text-[#9e9e9e]">{label}</span>
        <span className="font-mono text-[#4EA1FF]">{valueText}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="pr-slider w-full"
      />
    </div>
  );
}

function Accordion({
  title,
  badge,
  open,
  onToggle,
  children,
}: {
  title: string;
  badge?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-[#2b2b2b]">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between bg-[#232323] px-2.5 py-1.5 text-left font-medium text-[#d4d4d4] transition hover:bg-[#2a2a2a]"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#8c8c8c]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#8c8c8c]" />
          )}
          <span>{title}</span>
        </span>
        {badge && (
          <span className="rounded-[2px] bg-[#161616] px-1.5 py-0.5 font-mono text-[9px] text-[#4EA1FF]">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="bg-[#1c1c1c] p-2.5">{children}</div>}
    </div>
  );
}
