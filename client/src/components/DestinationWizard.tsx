import {
  Bookmark,
  Check,
  FastForward,
  Scissors,
  Send,
  Split,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type {
  EditDecisionList,
  PlatformPreset,
  SavedCustomPreset,
} from '../types/video';

interface DestinationWizardProps {
  presets: PlatformPreset[];
  activePresetId: string | null | undefined;
  edl: EditDecisionList;
  outputDuration: number;
  customPresets: SavedCustomPreset[];
  disabled?: boolean;
  onSelectPlatformPreset: (preset: PlatformPreset) => void;
  onTrimToDuration: (maxSec: number) => void;
  onSpeedUpToFit: (maxSec: number) => void;
  onEnableAutoSplitDuration: (maxSec: number) => void;
  onSaveCustomPreset: (name: string) => void;
  onApplyCustomPreset: (preset: SavedCustomPreset) => void;
  onDeleteCustomPreset: (id: string) => void;
}

export function DestinationWizard({
  presets,
  activePresetId,
  outputDuration,
  customPresets,
  disabled = false,
  onSelectPlatformPreset,
  onTrimToDuration,
  onSpeedUpToFit,
  onEnableAutoSplitDuration,
  onSaveCustomPreset,
  onApplyCustomPreset,
  onDeleteCustomPreset,
}: DestinationWizardProps) {
  const [presetName, setPresetName] = useState('');
  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;
  const exceedsMaxDur =
    activePreset?.maxDurationSec !== undefined &&
    outputDuration > activePreset.maxDurationSec + 0.2;

  const handleSave = () => {
    if (!presetName.trim()) return;
    onSaveCustomPreset(presetName.trim());
    setPresetName('');
  };

  return (
    <div className="space-y-3 p-2.5 text-[11px]">
      <div>
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
          Delivery Presets (Auto Resolution · Size · Reframe)
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((preset) => {
            const isSelected = preset.id === activePresetId;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={disabled}
                onClick={() => onSelectPlatformPreset(preset)}
                className={`group flex flex-col items-start rounded-[3px] border p-2 text-left transition ${
                  isSelected
                    ? 'border-[#2680EB] bg-[#2680EB]/20 text-white'
                    : 'border-[#303030] bg-[#161616] text-[#d0d0d0] hover:border-[#4a4a4a] hover:bg-[#222222]'
                } disabled:opacity-45`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="truncate font-semibold">{preset.name}</span>
                  {isSelected ? (
                    <Check className="h-3 w-3 shrink-0 text-[#4EA1FF]" />
                  ) : (
                    <Send className="h-2.5 w-2.5 shrink-0 text-[#666] group-hover:text-[#4EA1FF]" />
                  )}
                </div>
                <span className="mt-1 rounded-[2px] bg-[#262626] px-1.5 py-0.5 font-mono text-[9px] text-[#4EA1FF]">
                  {preset.badge}
                </span>
                <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-[#8c8c8c]">
                  {preset.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {exceedsMaxDur && activePreset?.maxDurationSec && (
          <div className="mt-2.5 space-y-2 rounded-[3px] border border-amber-500/40 bg-amber-950/25 p-2.5">
            <div className="text-[11px] font-semibold text-amber-300">
              Duration ({outputDuration.toFixed(1)}s) exceeds {activePreset.name} limit ({activePreset.maxDurationSec}s)
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onTrimToDuration(activePreset.maxDurationSec!)}
                className="inline-flex items-center gap-1 rounded-[2px] bg-amber-500/20 px-2 py-1 text-[10px] font-medium text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
              >
                <Scissors className="h-3 w-3" /> Trim to {activePreset.maxDurationSec}s
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSpeedUpToFit(activePreset.maxDurationSec!)}
                className="inline-flex items-center gap-1 rounded-[2px] bg-[#2680EB]/25 px-2 py-1 text-[10px] font-medium text-[#8fc4ff] ring-1 ring-[#2680EB]/50 hover:bg-[#2680EB]/35"
              >
                <FastForward className="h-3 w-3" /> Speed Up
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onEnableAutoSplitDuration(activePreset.maxDurationSec!)}
                className="inline-flex items-center gap-1 rounded-[2px] bg-emerald-600/25 px-2 py-1 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-600/35"
              >
                <Split className="h-3 w-3" /> Auto Split ({activePreset.maxDurationSec}s)
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Custom Saved Presets */}
      <div className="border-t border-[#2b2b2b] pt-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
          <Bookmark className="h-3 w-3 text-[#4EA1FF]" /> User Presets
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            disabled={disabled}
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSave()}
            placeholder="Save current settings..."
            className="min-w-0 flex-1 rounded-[2px] border border-[#3a3a3a] bg-[#161616] px-2 py-1 text-[11px] text-[#e0e0e0] focus:border-[#2680EB] focus:outline-none"
          />
          <button
            type="button"
            disabled={disabled || !presetName.trim()}
            onClick={handleSave}
            className="rounded-[2px] bg-[#2680EB] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#318bf5] disabled:opacity-40"
          >
            Save
          </button>
        </div>

        {customPresets.length > 0 && (
          <div className="mt-2 space-y-1">
            {customPresets.map((cp) => (
              <div
                key={cp.id}
                className="flex items-center justify-between gap-2 rounded-[2px] border border-[#2f2f2f] bg-[#161616] px-2 py-1.5"
              >
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onApplyCustomPreset(cp)}
                  className="min-w-0 flex-1 truncate text-left font-medium text-[#d4d4d4] hover:text-[#4EA1FF]"
                >
                  {cp.name}{' '}
                  <span className="font-mono text-[9px] text-[#808080]">
                    ({cp.edlTemplate.output.format.toUpperCase()} · {cp.edlTemplate.resolutionPreset})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCustomPreset(cp.id)}
                  className="rounded p-0.5 text-[#777] hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
