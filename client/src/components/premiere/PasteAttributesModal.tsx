import { X } from 'lucide-react';
import { useState } from 'react';
import type { PasteAttributesMask, TimelineClip } from '../../types/sequence';

interface PasteAttributesModalProps {
  open: boolean;
  sourceClip: TimelineClip | null;
  targetCount: number;
  onClose: () => void;
  onApply: (mask: PasteAttributesMask) => void;
}

export function PasteAttributesModal({
  open,
  sourceClip,
  targetCount,
  onClose,
  onApply,
}: PasteAttributesModalProps) {
  const [mask, setMask] = useState<PasteAttributesMask>({
    motion: true,
    opacity: true,
    speed: false,
    volumeAndPanner: true,
    videoEffects: true,
    audioEffects: true,
    scaleAttributeTimes: true,
  });

  if (!open || !sourceClip) return null;

  const videoFxCount = (sourceClip.appliedEffects ?? []).filter((e) => e.category === 'video').length;
  const audioFxCount = (sourceClip.appliedEffects ?? []).filter((e) => e.category === 'audio').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="w-full max-w-[360px] rounded-[4px] border border-[#3d3d3d] bg-[#232323] text-[12px] text-[#dddddd] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#333333] bg-[#1e1e1e] px-3.5 py-2">
          <span className="font-semibold text-white">Paste Attributes</span>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8c8c8c] hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-3.5 text-[11px]">
          <div className="rounded-[2px] border border-[#303030] bg-[#191919] px-2.5 py-1.5 text-[10px] text-[#9b9b9b]">
            Source: <span className="font-medium text-[#e0e0e0]">{sourceClip.name}</span> · Target:{' '}
            <span className="font-semibold text-[#4EA1FF]">{targetCount} clip(s)</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
              Video Attributes
            </div>
            <CheckRow
              checked={mask.motion}
              label="Motion (Position, Scale, Rotation, Anchor Point)"
              onChange={(v) => setMask((m) => ({ ...m, motion: v }))}
            />
            <CheckRow
              checked={mask.opacity}
              label="Opacity, Blend Mode & Masks"
              onChange={(v) => setMask((m) => ({ ...m, opacity: v }))}
            />
            <CheckRow
              checked={mask.videoEffects}
              label={`Applied Video Effects (${videoFxCount} effect${videoFxCount === 1 ? '' : 's'})`}
              onChange={(v) => setMask((m) => ({ ...m, videoEffects: v }))}
            />
          </div>

          <div className="space-y-1.5 border-t border-[#303030] pt-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
              Audio & Time Attributes
            </div>
            <CheckRow
              checked={mask.volumeAndPanner}
              label="Volume, Channel Volume & Panner"
              onChange={(v) => setMask((m) => ({ ...m, volumeAndPanner: v }))}
            />
            <CheckRow
              checked={mask.audioEffects}
              label={`Applied Audio Effects (${audioFxCount} effect${audioFxCount === 1 ? '' : 's'})`}
              onChange={(v) => setMask((m) => ({ ...m, audioEffects: v }))}
            />
            <CheckRow
              checked={mask.speed}
              label="Speed / Time Remapping"
              onChange={(v) => setMask((m) => ({ ...m, speed: v }))}
            />
          </div>

          <div className="border-t border-[#303030] pt-2">
            <CheckRow
              checked={mask.scaleAttributeTimes}
              label="Scale Attribute Times (fit keyframes to target clip duration)"
              onChange={(v) => setMask((m) => ({ ...m, scaleAttributeTimes: v }))}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#333333] bg-[#1e1e1e] px-3.5 py-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[2px] border border-[#3c3c3c] bg-[#2a2a2a] px-3 py-1 text-[11px] text-[#cccccc] hover:bg-[#353535]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(mask);
              onClose();
            }}
            className="rounded-[2px] bg-[#2680EB] px-3.5 py-1 text-[11px] font-medium text-white hover:bg-[#1f6fd1]"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

function CheckRow({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (val: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[#cccccc] hover:text-white">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-[#2680EB]"
      />
      <span>{label}</span>
    </label>
  );
}
