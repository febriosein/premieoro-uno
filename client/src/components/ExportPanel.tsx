import {
  AlertTriangle,
  Cpu,
  Eye,
  HardDrive,
  Lightbulb,
  Loader2,
  Play,
  Sliders,
  Split,
  Volume2,
  XCircle,
  Zap,
} from 'lucide-react';
import { isAnimatedImageFormat, isAudioOnlyFormat } from '../lib/bitratePreview';
import { formatBytes, formatTimecode } from '../lib/formatters';
import type {
  AudioMode,
  BitratePlan,
  EditDecisionList,
  ExportFormat,
  HardwareEncoderInfo,
  ResolutionPreset,
  SizeMode,
  SizeUnit,
} from '../types/video';

interface ExportPanelProps {
  edl: EditDecisionList;
  plan: BitratePlan;
  targetSizeInput: string;
  sizeUnit: SizeUnit;
  hasAudio: boolean;
  hardware: HardwareEncoderInfo | null;
  isConverting: boolean;
  isGeneratingSample: boolean;
  disabled?: boolean;
  exportRange?: 'entire' | 'in_out';
  hasWorkArea?: boolean;
  onChangeExportRange?: (range: 'entire' | 'in_out') => void;
  onChangeTargetSizeInput: (val: string, unit: SizeUnit) => void;
  onChangeOutput: (patch: Partial<EditDecisionList['output']>) => void;
  onChangeSplit: (patch: Partial<EditDecisionList['output']['split']>) => void;
  onChangeAudioMode: (mode: AudioMode) => void;
  onApplyRecommendation: (preset: ResolutionPreset) => void;
  onGenerateSamplePreview: () => void;
  onStartConvert: () => void;
}

const FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  { id: 'mp4', label: 'MP4', hint: 'H.264' },
  { id: 'hevc', label: 'HEVC', hint: 'H.265' },
  { id: 'webm', label: 'WebM', hint: 'VP9' },
  { id: 'gif', label: 'GIF', hint: 'Palette' },
  { id: 'webp', label: 'WebP', hint: 'Anim' },
  { id: 'mp3', label: 'MP3', hint: 'Audio' },
  { id: 'm4a', label: 'M4A', hint: 'AAC' },
  { id: 'opus', label: 'Opus', hint: 'Audio' },
];

const SIZE_PRESETS: Array<{ label: string; value: string; unit: SizeUnit }> = [
  { label: '8 MB', value: '8', unit: 'MB' },
  { label: '10 MB', value: '10', unit: 'MB' },
  { label: '16 MB', value: '16', unit: 'MB' },
  { label: '25 MB', value: '25', unit: 'MB' },
  { label: '50 MB', value: '50', unit: 'MB' },
  { label: '100 MB', value: '100', unit: 'MB' },
];

const TIER_BADGE: Record<BitratePlan['qualityTier'], { label: string; cls: string }> = {
  high: { label: 'High', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  balanced: { label: 'Balanced', cls: 'bg-[#2680EB]/20 text-[#7ab8ff] border-[#2680EB]/40' },
  compressed: { label: 'Tight', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  critical: { label: 'Critical', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
};

export function ExportPanel({
  edl,
  plan,
  targetSizeInput,
  sizeUnit,
  hasAudio,
  hardware,
  isConverting,
  isGeneratingSample,
  disabled = false,
  exportRange = 'entire',
  hasWorkArea = false,
  onChangeExportRange,
  onChangeTargetSizeInput,
  onChangeOutput,
  onChangeSplit,
  onChangeAudioMode,
  onApplyRecommendation,
  onGenerateSamplePreview,
  onStartConvert,
}: ExportPanelProps) {
  const format = edl.output.format;
  const audioOnly = isAudioOnlyFormat(format);
  const animatedImg = isAnimatedImageFormat(format);
  const supportsVideoSizeControl = !audioOnly && !animatedImg;
  const split = edl.output.split;
  const tier = TIER_BADGE[plan.qualityTier];

  return (
    <div className="space-y-3 p-2.5 text-[11px]">
      {/* Premiere Source Range Selector */}
      {onChangeExportRange && (
        <div>
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
            Source Range
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChangeExportRange('entire')}
              className={`rounded-[2px] border px-2 py-1 text-[10px] font-medium transition ${
                exportRange === 'entire'
                  ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                  : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
              }`}
            >
              Entire Sequence
            </button>
            <button
              type="button"
              disabled={disabled || !hasWorkArea}
              title={hasWorkArea ? 'Export only Work Area In to Out' : 'Press I and O to set In/Out Work Area'}
              onClick={() => onChangeExportRange('in_out')}
              className={`rounded-[2px] border px-2 py-1 text-[10px] font-medium transition disabled:opacity-35 ${
                exportRange === 'in_out'
                  ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                  : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
              }`}
            >
              Sequence In / Out
            </button>
          </div>
        </div>
      )}

      {/* Format Selector */}
      <div>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
          Format
        </div>
        <div className="grid grid-cols-4 gap-1">
          {FORMATS.map((f) => {
            const active = format === f.id;
            return (
              <button
                key={f.id}
                type="button"
                disabled={disabled}
                onClick={() => onChangeOutput({ format: f.id })}
                className={`rounded-[2px] border px-1.5 py-1.5 text-left transition ${
                  active
                    ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                    : 'border-[#303030] bg-[#161616] text-[#bcbcbc] hover:border-[#4a4a4a]'
                }`}
              >
                <div className="font-bold">{f.label}</div>
                <div className="text-[9px] text-[#808080]">{f.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bitrate / Target File Size vs CRF */}
      {supportsVideoSizeControl && (
        <div className="space-y-2.5 border-t border-[#2b2b2b] pt-2.5">
          <div className="grid grid-cols-2 gap-1 rounded-[2px] bg-[#151515] p-0.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChangeOutput({ sizeMode: 'target_size' as SizeMode })}
              className={`flex items-center justify-center gap-1 rounded-[2px] py-1.5 text-[10px] font-semibold transition ${
                edl.output.sizeMode === 'target_size'
                  ? 'bg-[#2680EB] text-white'
                  : 'text-[#8c8c8c] hover:text-white'
              }`}
            >
              <HardDrive className="h-3 w-3" /> Target Size
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChangeOutput({ sizeMode: 'crf' as SizeMode })}
              className={`flex items-center justify-center gap-1 rounded-[2px] py-1.5 text-[10px] font-semibold transition ${
                edl.output.sizeMode === 'crf'
                  ? 'bg-[#2680EB] text-white'
                  : 'text-[#8c8c8c] hover:text-white'
              }`}
            >
              <Sliders className="h-3 w-3" /> Quality (CRF)
            </button>
          </div>

          {edl.output.sizeMode === 'target_size' ? (
            <div className="space-y-2">
              <div className="flex gap-1.5">
                <input
                  id="target-size-input"
                  type="number"
                  inputMode="decimal"
                  min="0.1"
                  step="any"
                  disabled={disabled}
                  value={targetSizeInput}
                  onChange={(e) => onChangeTargetSizeInput(e.target.value, sizeUnit)}
                  className="min-w-0 flex-1 rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#4EA1FF] focus:border-[#2680EB] focus:outline-none"
                />
                <div className="flex rounded-[2px] border border-[#3a3a3a] bg-[#161616] p-0.5">
                  {(['MB', 'KB'] as SizeUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      disabled={disabled}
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
                    disabled={disabled}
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

              <label className="flex cursor-pointer items-center gap-2 text-[10px] text-[#bdbdbd]">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={edl.output.strictMaxSize}
                  onChange={(e) => onChangeOutput({ strictMaxSize: e.target.checked })}
                />
                <span>Strict ≤ Target (2-Pass VBR + safety margin)</span>
              </label>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[10px]">
                <span className="text-[#9e9e9e]">Constant Rate Factor</span>
                <span className="pr-timecode font-semibold">CRF {edl.output.crf}</span>
              </div>
              <input
                id="crf-slider"
                type="range"
                min={16}
                max={34}
                step={1}
                disabled={disabled}
                value={edl.output.crf}
                onChange={(e) => onChangeOutput({ crf: Number(e.target.value) })}
                className="pr-slider w-full"
              />
              <div className="flex justify-between text-[9px] text-[#787878]">
                <span>16 High</span>
                <span>23 Balanced</span>
                <span>34 Small</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Audio Bitrate */}
      {!animatedImg && (
        <div className="flex items-center justify-between gap-2 border-t border-[#2b2b2b] pt-2.5">
          <span className="flex items-center gap-1 text-[#a8a8a8]">
            <Volume2 className="h-3.5 w-3.5 text-[#4EA1FF]" /> Audio Bitrate
          </span>
          <select
            id="audio-mode-select"
            disabled={disabled || !hasAudio}
            value={hasAudio ? edl.audio.mode : 'mute'}
            onChange={(e) => onChangeAudioMode(e.target.value as AudioMode)}
            className="rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2 py-1 text-[11px] text-[#dcdcdc]"
          >
            <option value="auto">Auto (Adaptive)</option>
            <option value="192k">192 kbps</option>
            <option value="128k">128 kbps</option>
            <option value="96k">96 kbps</option>
            <option value="64k">64 kbps</option>
            {!audioOnly && <option value="mute">Mute</option>}
          </select>
        </div>
      )}

      {/* Auto Split + ZIP */}
      {!audioOnly && (
        <div className="space-y-2 border-t border-[#2b2b2b] pt-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium text-[#dcdcdc]">
              <Split className="h-3.5 w-3.5 text-emerald-400" /> Auto Split + ZIP
            </span>
            <input
              type="checkbox"
              disabled={disabled}
              checked={split.enabled}
              onChange={(e) => onChangeSplit({ enabled: e.target.checked })}
            />
          </label>

          {split.enabled && (
            <div className="space-y-2 rounded-[2px] border border-emerald-500/35 bg-[#15221c] p-2">
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onChangeSplit({ mode: 'size' })}
                  className={`rounded-[2px] border py-1 text-[10px] ${
                    split.mode === 'size'
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                      : 'border-[#333] bg-[#161616] text-[#999]'
                  }`}
                >
                  Max Size (MB)
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSplit({ mode: 'duration' })}
                  className={`rounded-[2px] border py-1 text-[10px] ${
                    split.mode === 'duration'
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                      : 'border-[#333] bg-[#161616] text-[#999]'
                  }`}
                >
                  Max Duration (s)
                </button>
              </div>

              {split.mode === 'size' ? (
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="text-[#bdbdbd]">Per part:</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={Number(((split.maxBytes ?? 16 * 1024 * 1024) / (1024 * 1024)).toFixed(1))}
                    onChange={(e) =>
                      onChangeSplit({
                        maxBytes: Math.round(
                          Math.max(0.2, Number(e.target.value) || 16) * 1024 * 1024
                        ),
                      })
                    }
                    className="w-16 rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1.5 py-0.5 font-mono text-[#4EA1FF]"
                  />
                  <span className="text-[#8c8c8c]">MB</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="text-[#bdbdbd]">Per part:</span>
                  <input
                    type="number"
                    min={2}
                    step={5}
                    value={split.maxDurationSec ?? 60}
                    onChange={(e) =>
                      onChangeSplit({ maxDurationSec: Math.max(2, Number(e.target.value) || 60) })
                    }
                    className="w-16 rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-1.5 py-0.5 font-mono text-[#4EA1FF]"
                  />
                  <span className="text-[#8c8c8c]">sec</span>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#bdbdbd]">
                <input
                  type="checkbox"
                  checked={split.snapToMarkers}
                  onChange={(e) => onChangeSplit({ snapToMarkers: e.target.checked })}
                />
                Snap split points to scene / silence markers
              </label>
            </div>
          )}
        </div>
      )}

      {/* GPU Hardware Acceleration */}
      {supportsVideoSizeControl && (
        <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-[#2b2b2b] pt-2.5">
          <div className="flex items-center gap-1.5">
            {hardware?.available ? (
              <Zap className="h-3.5 w-3.5 text-amber-400" />
            ) : (
              <Cpu className="h-3.5 w-3.5 text-[#777]" />
            )}
            <div>
              <div className="font-medium text-[#d4d4d4]">
                GPU Encoding {hardware?.available ? `(${hardware.label})` : '(CPU only)'}
              </div>
              <div className="text-[9px] text-[#787878]">
                Active in Quality (CRF) mode
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            disabled={disabled || !hardware?.available || edl.output.sizeMode === 'target_size'}
            checked={Boolean(hardware?.available && edl.output.useGpu)}
            onChange={(e) => onChangeOutput({ useGpu: e.target.checked })}
          />
        </label>
      )}

      {/* Export Summary Box */}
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
          <div className="rounded-[2px] bg-[#1e1e1e] p-1.5">
            <div className="font-sans text-[9px] text-[#808080]">Output</div>
            <div className="text-[#e0e0e0]">
              {audioOnly ? format.toUpperCase() : `${plan.outputWidth}×${plan.outputHeight}`}
            </div>
          </div>
          <div className="rounded-[2px] bg-[#1e1e1e] p-1.5">
            <div className="font-sans text-[9px] text-[#808080]">Duration</div>
            <div className="text-[#e0e0e0]">{formatTimecode(plan.outputDuration)}</div>
          </div>
          <div className="rounded-[2px] bg-[#1e1e1e] p-1.5">
            <div className="font-sans text-[9px] text-[#808080]">Rate Control</div>
            <div className="text-[#4EA1FF]">
              {plan.twoPass
                ? `${plan.videoBitrateKbps} kbps (2P)`
                : plan.crf !== null
                ? `CRF ${plan.crf}`
                : `${plan.audioBitrateKbps || 0} kbps`}
            </div>
          </div>
          <div className="rounded-[2px] bg-[#1e1e1e] p-1.5">
            <div className="font-sans text-[9px] text-[#808080]">Est. File Size</div>
            <div className="text-emerald-400">
              {plan.estimatedOutputBytes ? `~${formatBytes(plan.estimatedOutputBytes)}` : 'Auto'}
            </div>
          </div>
        </div>

        {/* Resolution Quality Advisor */}
        {plan.feasible && plan.recommendation && (
          <div className="space-y-1.5 rounded-[2px] border border-[#2680EB]/45 bg-[#162436] p-2 text-[10px]">
            <div className="flex items-start gap-1.5 text-[#a9d1ff]">
              <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{plan.recommendation.reason}</span>
            </div>
            <button
              type="button"
              disabled={isConverting}
              onClick={() => onApplyRecommendation(plan.recommendation!.recommendedPreset)}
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

      {/* Action CTAs */}
      <div className="space-y-1.5">
        {!audioOnly && (
          <button
            type="button"
            disabled={!plan.feasible || isConverting || isGeneratingSample}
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
          disabled={!plan.feasible || isConverting}
          onClick={onStartConvert}
          className="flex w-full items-center justify-center gap-1.5 rounded-[2px] bg-[#2680EB] py-2 text-xs font-semibold text-white transition hover:bg-[#338cf7] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isConverting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Exporting...
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" />
              {split.enabled
                ? `Export Split ${format.toUpperCase()} (+ ZIP)`
                : `Export ${format.toUpperCase()}`}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
