import { useEffect, useRef } from 'react';
import {
  CLIP_LABEL_COLORS,
  type ClipLabelColor,
  type TimelineClip,
  type TransitionType,
} from '../../types/sequence';

export type TimelineContextTarget =
  | {
      kind: 'clip';
      x: number;
      y: number;
      clip: TimelineClip;
      selectedCount: number;
      isLinked: boolean;
      hasClipboard: boolean;
    }
  | {
      kind: 'gap';
      x: number;
      y: number;
      gapStart: number;
      gapEnd: number;
      clickTime: number;
      hasClipboard: boolean;
    };

interface ClipContextMenuProps {
  target: TimelineContextTarget | null;
  onClose: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onPasteAttributes?: () => void;
  hasCopiedAttributes?: boolean;
  onDuplicate: () => void;
  onDelete: (ripple: boolean) => void;
  onToggleLink: () => void;
  onOpenSpeedModal: () => void;
  onApplyTransition: (type: TransitionType) => void;
  onToggleEnable: () => void;
  onSetLabelColor: (color: ClipLabelColor) => void;
  onRippleDeleteGap: (start: number, end: number) => void;
  onAddTitleAt: (time: number) => void;
}

export function ClipContextMenu({
  target,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onPasteAttributes,
  hasCopiedAttributes = false,
  onDuplicate,
  onDelete,
  onToggleLink,
  onOpenSpeedModal,
  onApplyTransition,
  onToggleEnable,
  onSetLabelColor,
  onRippleDeleteGap,
  onAddTitleAt,
}: ClipContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!target) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, target]);

  if (!target) return null;

  const left = Math.min(target.x, window.innerWidth - 236);
  const top = Math.min(target.y, window.innerHeight - (target.kind === 'clip' ? 375 : 130));

  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div
      ref={menuRef}
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      className="fixed z-50 w-[224px] rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 text-[11px] text-[#dddddd] shadow-2xl"
    >
      {target.kind === 'gap' ? (
        <>
          <MenuItem
            label="Ripple Delete Gap"
            shortcut="Shift+Del"
            disabled={target.gapEnd - target.gapStart < 0.05}
            onClick={() => run(() => onRippleDeleteGap(target.gapStart, target.gapEnd))}
          />
          <MenuItem
            label="Paste at Playhead"
            shortcut="Ctrl+V"
            disabled={!target.hasClipboard}
            onClick={() => run(onPaste)}
          />
          <div className="my-1 border-t border-[#363636]" />
          <MenuItem
            label="Add Title Graphic Here"
            shortcut="T"
            onClick={() => run(() => onAddTitleAt(target.clickTime))}
          />
        </>
      ) : (
        <>
          <div className="truncate border-b border-[#333333] px-2.5 py-1 text-[10px] font-medium text-[#8c8c8c]">
            {target.selectedCount > 1
              ? `${target.selectedCount} Clips Selected`
              : target.clip.name}
          </div>
          <MenuItem label="Cut" shortcut="Ctrl+X" onClick={() => run(onCut)} />
          <MenuItem label="Copy" shortcut="Ctrl+C" onClick={() => run(onCopy)} />
          <MenuItem
            label="Paste at Playhead"
            shortcut="Ctrl+V"
            disabled={!target.hasClipboard}
            onClick={() => run(onPaste)}
          />
          {onPasteAttributes && (
            <MenuItem
              label="Paste Attributes..."
              shortcut="Ctrl+Alt+V"
              disabled={!hasCopiedAttributes}
              onClick={() => run(onPasteAttributes)}
            />
          )}
          <MenuItem label="Duplicate" onClick={() => run(onDuplicate)} />
          <div className="my-1 border-t border-[#363636]" />
          <MenuItem label="Clear (Lift)" shortcut="Del" onClick={() => run(() => onDelete(false))} />
          <MenuItem
            label="Ripple Delete"
            shortcut="Shift+Del"
            danger
            onClick={() => run(() => onDelete(true))}
          />
          <div className="my-1 border-t border-[#363636]" />
          <MenuItem
            label={target.isLinked ? 'Unlink Video & Audio' : 'Link Selected Clips'}
            onClick={() => run(onToggleLink)}
          />
          <MenuItem
            label="Speed / Duration..."
            shortcut="Ctrl+R"
            onClick={() => run(onOpenSpeedModal)}
          />
          <MenuItem
            label={target.clip.disabled ? 'Enable Clip' : 'Disable Clip'}
            shortcut="Shift+E"
            onClick={() => run(onToggleEnable)}
          />
          <div className="my-1 border-t border-[#363636]" />
          {target.clip.kind === 'audio' ? (
            <MenuItem
              label="Apply Constant Power Fade"
              shortcut="Ctrl+Shift+D"
              onClick={() => run(() => onApplyTransition('constant_power'))}
            />
          ) : (
            <>
              <MenuItem
                label="Apply Cross Dissolve"
                shortcut="Ctrl+D"
                onClick={() => run(() => onApplyTransition('cross_dissolve'))}
              />
              <MenuItem
                label="Apply Dip to Black"
                onClick={() => run(() => onApplyTransition('dip_to_black'))}
              />
              <MenuItem
                label="Remove Transitions"
                onClick={() => run(() => onApplyTransition('none'))}
              />
            </>
          )}
          <div className="my-1 border-t border-[#363636]" />
          <div className="px-2.5 py-1">
            <div className="mb-1 text-[10px] text-[#8c8c8c]">Label Color</div>
            <div className="flex items-center gap-1.5">
              {(Object.keys(CLIP_LABEL_COLORS) as ClipLabelColor[]).map((cKey) => {
                const pal = CLIP_LABEL_COLORS[cKey];
                const isSel = target.clip.labelColor === cKey;
                return (
                  <button
                    key={cKey}
                    type="button"
                    title={pal.label}
                    onClick={() => run(() => onSetLabelColor(cKey))}
                    className={`h-4 w-4 rounded-[2px] border transition ${
                      isSel ? 'scale-110 border-white' : 'border-black/40 hover:scale-110'
                    }`}
                    style={{ backgroundColor: pal.bg }}
                  />
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MenuItem({
  label,
  shortcut,
  disabled = false,
  danger = false,
  onClick,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center justify-between px-2.5 py-1 text-left transition ${
        danger
          ? 'text-rose-300 hover:bg-rose-500/20'
          : 'text-[#dddddd] hover:bg-[#2680EB] hover:text-white'
      } disabled:opacity-35 disabled:hover:bg-transparent`}
    >
      <span>{label}</span>
      {shortcut && <span className="font-mono text-[9px] opacity-65">{shortcut}</span>}
    </button>
  );
}
