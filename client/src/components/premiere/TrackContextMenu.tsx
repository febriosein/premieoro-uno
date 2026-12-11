import { useEffect, useRef } from 'react';
import type { TrackState } from '../../types/sequence';

interface TrackContextMenuProps {
  track: TrackState | null;
  x: number;
  y: number;
  clipCount: number;
  canDelete: boolean;
  onClose: () => void;
  onRename: () => void;
  onUpdate: (patch: Partial<TrackState>) => void;
  onAddTrack: (kind: 'video' | 'audio') => void;
  onDelete: () => void;
  onSelectAllOnTrack: () => void;
}

/** Right-click menu on a track header (Premiere: Rename, Add Tracks, Delete Track …). */
export function TrackContextMenu({
  track,
  x,
  y,
  clipCount,
  canDelete,
  onClose,
  onRename,
  onUpdate,
  onAddTrack,
  onDelete,
  onSelectAllOnTrack,
}: TrackContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!track) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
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
  }, [onClose, track]);

  if (!track) return null;

  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  const isAudio = track.kind === 'audio';
  const isCaptions = track.kind === 'captions';

  const items: Array<
    | { sep: true }
    | { sep?: false; label: string; hint?: string; disabled?: boolean; danger?: boolean; onClick: () => void }
  > = [
    { label: 'Rename…', hint: 'double-click', onClick: onRename },
    { label: `Select All Clips on ${track.name}`, disabled: clipCount === 0, onClick: onSelectAllOnTrack },
    { sep: true },
    {
      label: track.targeted ? 'Untarget Track' : 'Target Track',
      disabled: isCaptions,
      onClick: () => onUpdate({ targeted: !track.targeted }),
    },
    { label: track.locked ? 'Unlock Track' : 'Lock Track', onClick: () => onUpdate({ locked: !track.locked }) },
    {
      label: track.syncLock ? 'Turn Sync Lock Off' : 'Turn Sync Lock On',
      disabled: isCaptions,
      onClick: () => onUpdate({ syncLock: !track.syncLock }),
    },
    isAudio
      ? { label: track.muted ? 'Unmute Track' : 'Mute Track', onClick: () => onUpdate({ muted: !track.muted }) }
      : { label: track.visible ? 'Hide Track Output' : 'Show Track Output', onClick: () => onUpdate({ visible: !track.visible }) },
    { sep: true },
    { label: 'Add Video Track', onClick: () => onAddTrack('video') },
    { label: 'Add Audio Track', onClick: () => onAddTrack('audio') },
    {
      label: clipCount > 0 ? `Delete Track (and its ${clipCount} clip${clipCount === 1 ? '' : 's'})` : 'Delete Track',
      hint: canDelete ? undefined : 'built-in',
      disabled: !canDelete,
      danger: true,
      onClick: onDelete,
    },
  ];

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Track ${track.name}`}
      style={{ left: Math.max(8, Math.min(x, window.innerWidth - 240)), top: Math.max(8, Math.min(y, window.innerHeight - 300)) }}
      className="fixed z-50 w-[228px] rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 text-[11px] text-[#dddddd] shadow-2xl"
    >
      <div className="px-3 pt-0.5 pb-1 text-[10px] tracking-wide text-[#8c8c8c] uppercase">
        {track.name !== track.id ? `${track.name} · ${track.id}` : track.id}
      </div>
      {items.map((it, i) =>
        it.sep ? (
          <div key={`sep-${i}`} className="my-1 border-t border-[#363636]" />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => run(it.onClick)}
            className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left disabled:opacity-35 ${
              it.danger ? 'hover:bg-rose-600 hover:text-white' : 'hover:bg-[#2680EB] hover:text-white'
            } disabled:hover:bg-transparent disabled:hover:text-inherit`}
          >
            <span className="truncate">{it.label}</span>
            {it.hint && <span className="shrink-0 text-[10px] opacity-60">{it.hint}</span>}
          </button>
        )
      )}
    </div>
  );
}
