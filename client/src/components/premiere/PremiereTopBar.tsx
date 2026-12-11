import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bookmark,
  BoxSelect,
  Camera,
  Captions,
  ChevronDown,
  Clipboard,
  Copy,
  Cpu,
  Download,
  Eye,
  FileUp,
  FolderOpen,
  Grid,
  Keyboard,
  LayoutGrid,
  ListEnd,
  ListStart,
  PlayCircle,
  Redo2,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EDIT_COMMAND_KEYS, type EditCommandId } from '../../lib/premiereShortcuts';
import type { HardwareEncoderInfo } from '../../types/video';

export type WorkspaceMode = 'import' | 'editing' | 'captions' | 'export';

interface PremiereTopBarProps {
  workspace: WorkspaceMode;
  hasMedia: boolean;
  hasSelection: boolean;
  hasClipboard: boolean;
  hasSubtitles: boolean;
  hasBatch: boolean;
  /** In and Out are both marked (Lift / Extract need them). */
  hasInOut: boolean;
  isBusy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hardware: HardwareEncoderInfo | null;
  onChangeWorkspace: (ws: WorkspaceMode) => void;
  onImportMedia: () => void;
  onImportSubtitle: () => void;
  onSnapshot: (mode: 'frame' | 'best_thumbnail' | 'contact_sheet') => void;
  onClearAll: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCopySelected: () => void;
  onPasteAtPlayhead: () => void;
  onAddMarker: () => void;
  onSplitAtPlayhead: () => void;
  onOpenSilenceRemover: () => void;
  onAutoCropBlackBars: () => void;
  onResetFullDuration: () => void;
  onOpenComparePreview: () => void;
  onResetLayout: () => void;
  onExportNow: () => void;
  onBatchExportAll: () => void;
  onDownloadSrt: () => void;
  onToggleShortcutsModal: () => void;
  onRunEditCommand: (cmd: EditCommandId) => void;
}

type OpenMenu = 'file' | 'edit' | 'sequence' | 'export' | null;

export function PremiereTopBar({
  workspace,
  hasMedia,
  hasSelection,
  hasClipboard,
  hasSubtitles,
  hasBatch,
  hasInOut,
  isBusy,
  canUndo,
  canRedo,
  hardware,
  onChangeWorkspace,
  onImportMedia,
  onImportSubtitle,
  onSnapshot,
  onClearAll,
  onUndo,
  onRedo,
  onCopySelected,
  onPasteAtPlayhead,
  onAddMarker,
  onSplitAtPlayhead,
  onOpenSilenceRemover,
  onAutoCropBlackBars,
  onResetFullDuration,
  onOpenComparePreview,
  onResetLayout,
  onExportNow,
  onBatchExportAll,
  onDownloadSrt,
  onToggleShortcutsModal,
  onRunEditCommand,
}: PremiereTopBarProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!menuContainerRef.current?.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openMenu]);

  const runAction = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const WORKSPACES: Array<{ id: WorkspaceMode; label: string }> = [
    { id: 'import', label: 'Import' },
    { id: 'editing', label: 'Editing' },
    { id: 'captions', label: 'Captions' },
    { id: 'export', label: 'Export' },
  ];

  return (
    <header className="relative z-40 flex h-[38px] shrink-0 select-none items-center justify-between border-b border-[#2c2c2c] bg-[#1e1e1e] px-2.5 text-[11px]">
      {/* Left: Premiere-style Badge + Menu Bar */}
      <div ref={menuContainerRef} className="flex items-center gap-1">
        <div
          className="mr-1.5 flex h-6 w-6 items-center justify-center rounded-[3px] border border-[#9999FF]/70 bg-[#00005B] font-bold tracking-tighter text-[#9999FF]"
          title="MP4 Studio Pro — Premiere NLE Workspace"
        >
          Pr
        </div>

        {/* File Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'file' ? null : 'file')}
            className={`rounded-[3px] px-2 py-1 transition ${
              openMenu === 'file'
                ? 'bg-[#2680EB] text-white'
                : 'text-[#cccccc] hover:bg-[#2c2c2c] hover:text-white'
            }`}
          >
            File
          </button>
          {openMenu === 'file' && (
            <div className="absolute top-full left-0 mt-1 w-56 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
              <MenuItem
                icon={<FileUp className="h-3.5 w-3.5" />}
                label="Import Media..."
                shortcut="Ctrl+I"
                onClick={() => runAction(onImportMedia)}
              />
              <MenuItem
                icon={<Captions className="h-3.5 w-3.5" />}
                label="Import Subtitle (.SRT/.VTT)..."
                disabled={!hasMedia}
                onClick={() => runAction(onImportSubtitle)}
              />
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Camera className="h-3.5 w-3.5" />}
                label="Export Current Frame (PNG)"
                disabled={!hasMedia}
                onClick={() => runAction(() => onSnapshot('frame'))}
              />
              <MenuItem
                icon={<Sparkles className="h-3.5 w-3.5" />}
                label="Export Best Thumbnail (JPG)"
                disabled={!hasMedia}
                onClick={() => runAction(() => onSnapshot('best_thumbnail'))}
              />
              <MenuItem
                icon={<Grid className="h-3.5 w-3.5" />}
                label="Export Contact Sheet (3×3)"
                disabled={!hasMedia}
                onClick={() => runAction(() => onSnapshot('contact_sheet'))}
              />
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
                label="Close All Media"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onClearAll)}
              />
            </div>
          )}
        </div>

        {/* Edit Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'edit' ? null : 'edit')}
            className={`rounded-[3px] px-2 py-1 transition ${
              openMenu === 'edit'
                ? 'bg-[#2680EB] text-white'
                : 'text-[#cccccc] hover:bg-[#2c2c2c] hover:text-white'
            }`}
          >
            Edit
          </button>
          {openMenu === 'edit' && (
            <div className="absolute top-full left-0 mt-1 w-56 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
              <MenuItem
                icon={<Undo2 className="h-3.5 w-3.5" />}
                label="Undo"
                shortcut="Ctrl+Z"
                disabled={!canUndo || isBusy}
                onClick={() => runAction(onUndo)}
              />
              <MenuItem
                icon={<Redo2 className="h-3.5 w-3.5" />}
                label="Redo"
                shortcut="Ctrl+Y"
                disabled={!canRedo || isBusy}
                onClick={() => runAction(onRedo)}
              />
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Copy className="h-3.5 w-3.5" />}
                label="Copy Clip"
                shortcut="Ctrl+C"
                disabled={!hasSelection || isBusy}
                onClick={() => runAction(onCopySelected)}
              />
              <MenuItem
                icon={<Clipboard className="h-3.5 w-3.5" />}
                label="Paste at Playhead"
                shortcut="Ctrl+V"
                disabled={!hasClipboard || isBusy}
                onClick={() => runAction(onPasteAtPlayhead)}
              />
              <MenuItem
                icon={<Clipboard className="h-3.5 w-3.5" />}
                label="Paste Insert"
                shortcut={EDIT_COMMAND_KEYS.paste_insert}
                disabled={!hasClipboard || isBusy}
                onClick={() => runAction(() => onRunEditCommand('paste_insert'))}
              />
              <MenuItem
                icon={<BoxSelect className="h-3.5 w-3.5" />}
                label="Select All"
                shortcut={EDIT_COMMAND_KEYS.select_all}
                disabled={!hasMedia}
                onClick={() => runAction(() => onRunEditCommand('select_all'))}
              />
              <MenuItem
                label="Deselect All"
                shortcut={EDIT_COMMAND_KEYS.deselect_all}
                disabled={!hasSelection}
                onClick={() => runAction(() => onRunEditCommand('deselect_all'))}
              />
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Scissors className="h-3.5 w-3.5" />}
                label="Add Edit"
                shortcut="Ctrl+K"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onSplitAtPlayhead)}
              />
              <MenuItem
                icon={<Bookmark className="h-3.5 w-3.5 text-emerald-400" />}
                label="Add Sequence Marker"
                shortcut="M"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onAddMarker)}
              />
              <MenuItem
                icon={<VolumeX className="h-3.5 w-3.5" />}
                label="Smart Silence Remover..."
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onOpenSilenceRemover)}
              />
              <MenuItem
                icon={<Sparkles className="h-3.5 w-3.5" />}
                label="Auto-Crop Black Bars"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onAutoCropBlackBars)}
              />
              <MenuItem
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                label="Reset Sequence Duration"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onResetFullDuration)}
              />
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Keyboard className="h-3.5 w-3.5" />}
                label="Keyboard Shortcuts…"
                shortcut={EDIT_COMMAND_KEYS.shortcuts}
                onClick={() => runAction(onToggleShortcutsModal)}
              />
            </div>
          )}
        </div>

        {/* Sequence Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'sequence' ? null : 'sequence')}
            className={`rounded-[3px] px-2 py-1 transition ${
              openMenu === 'sequence'
                ? 'bg-[#2680EB] text-white'
                : 'text-[#cccccc] hover:bg-[#2c2c2c] hover:text-white'
            }`}
          >
            Sequence
          </button>
          {openMenu === 'sequence' && (
            <div className="absolute top-full left-0 mt-1 w-72 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
              {(
                [
                  { cmd: 'add_edit', label: 'Add Edit', icon: <Scissors className="h-3.5 w-3.5" /> },
                  { cmd: 'add_edit_all', label: 'Add Edit to All Tracks', icon: <Scissors className="h-3.5 w-3.5" /> },
                  { cmd: 'ripple_trim_prev', label: 'Ripple Trim Previous Edit to Playhead', icon: <ListStart className="h-3.5 w-3.5" />, sep: true },
                  { cmd: 'ripple_trim_next', label: 'Ripple Trim Next Edit to Playhead', icon: <ListEnd className="h-3.5 w-3.5" /> },
                  { cmd: 'lift', label: 'Lift (In → Out)', icon: <ArrowUpToLine className="h-3.5 w-3.5" />, needsInOut: true, sep: true },
                  { cmd: 'extract', label: 'Extract (In → Out)', icon: <ArrowDownToLine className="h-3.5 w-3.5" />, needsInOut: true },
                  { cmd: 'mark_clip', label: 'Mark Clip' },
                  { cmd: 'go_prev_edit', label: 'Go to Previous Edit Point', sep: true },
                  { cmd: 'go_next_edit', label: 'Go to Next Edit Point' },
                  { cmd: 'select_at_playhead', label: 'Select Clip at Playhead' },
                  { cmd: 'expand_tracks', label: 'Expand All Tracks', sep: true },
                  { cmd: 'minimize_tracks', label: 'Minimize All Tracks' },
                ] as Array<{ cmd: EditCommandId; label: string; icon?: React.ReactNode; needsInOut?: boolean; sep?: boolean }>
              ).map((item) => (
                <div key={item.cmd}>
                  {item.sep && <div className="my-1 border-t border-[#343434]" />}
                  <MenuItem
                    icon={item.icon}
                    label={item.label}
                    shortcut={EDIT_COMMAND_KEYS[item.cmd]}
                    disabled={!hasMedia || isBusy || (item.needsInOut === true && !hasInOut)}
                    onClick={() => runAction(() => onRunEditCommand(item.cmd))}
                  />
                </div>
              ))}
              <div className="my-1 border-t border-[#343434]" />
              <MenuItem
                icon={<Eye className="h-3.5 w-3.5" />}
                label="3s Quality Compare Preview"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onOpenComparePreview)}
              />
              <MenuItem
                icon={<LayoutGrid className="h-3.5 w-3.5" />}
                label="Reset Panel Layout"
                onClick={() => runAction(onResetLayout)}
              />
            </div>
          )}
        </div>

        {/* Export Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'export' ? null : 'export')}
            className={`rounded-[3px] px-2 py-1 transition ${
              openMenu === 'export'
                ? 'bg-[#2680EB] text-white'
                : 'text-[#cccccc] hover:bg-[#2c2c2c] hover:text-white'
            }`}
          >
            Export
          </button>
          {openMenu === 'export' && (
            <div className="absolute top-full left-0 mt-1 w-56 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 shadow-2xl">
              <MenuItem
                icon={<PlayCircle className="h-3.5 w-3.5 text-[#4EA1FF]" />}
                label="Export Media..."
                shortcut="Ctrl+M"
                disabled={!hasMedia || isBusy}
                onClick={() => runAction(onExportNow)}
              />
              <MenuItem
                icon={<FolderOpen className="h-3.5 w-3.5" />}
                label="Batch Export All Queue"
                disabled={!hasBatch || isBusy}
                onClick={() => runAction(onBatchExportAll)}
              />
              <MenuItem
                icon={<Download className="h-3.5 w-3.5" />}
                label="Export Subtitle (.SRT)"
                disabled={!hasSubtitles}
                onClick={() => runAction(onDownloadSrt)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Center: Adobe Premiere Pro Workspace Switcher */}
      <nav aria-label="Workspaces" className="hidden items-center gap-0.5 md:flex">
        {WORKSPACES.map((ws) => {
          const active = workspace === ws.id;
          return (
            <button
              key={ws.id}
              type="button"
              onClick={() => onChangeWorkspace(ws.id)}
              className={`relative px-3.5 py-2 text-[11px] font-medium transition ${
                active
                  ? 'text-[#4EA1FF]'
                  : 'text-[#9e9e9e] hover:text-[#e6e6e6]'
              }`}
            >
              {ws.label}
              {active && (
                <span className="absolute right-2 bottom-0 left-2 h-[2px] bg-[#2680EB]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Undo/Redo, Shortcuts, GPU Badge */}
      <div className="flex items-center gap-1.5">
        <div className="hidden items-center gap-0.5 border-r border-[#303030] pr-1.5 sm:flex">
          <button
            type="button"
            disabled={!canUndo || isBusy}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            className="rounded-[3px] p-1 text-[#b5b5b5] hover:bg-[#2c2c2c] hover:text-white disabled:opacity-30"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo || isBusy}
            onClick={onRedo}
            title="Redo (Ctrl+Y)"
            className="rounded-[3px] p-1 text-[#b5b5b5] hover:bg-[#2c2c2c] hover:text-white disabled:opacity-30"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleShortcutsModal}
            title="Keyboard Shortcuts"
            className="rounded-[3px] p-1 text-[#b5b5b5] hover:bg-[#2c2c2c] hover:text-white"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Mobile workspace picker */}
        <div className="relative md:hidden">
          <select
            aria-label="Workspace"
            value={workspace}
            onChange={(e) => onChangeWorkspace(e.target.value as WorkspaceMode)}
            className="appearance-none rounded-[3px] border border-[#3a3a3a] bg-[#262626] py-0.5 pr-5 pl-2 text-[11px] text-[#e0e0e0]"
          >
            {WORKSPACES.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1.5 right-1 h-3 w-3 text-[#999]" />
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 text-[10px] font-medium ${
            hardware?.available
              ? 'border-[#3a4a33] bg-[#1e291b] text-[#7ee787]'
              : 'border-[#333333] bg-[#252525] text-[#a0a0a0]'
          }`}
          title={hardware?.available ? `Hardware Encoder: ${hardware.label}` : 'Software CPU libx264'}
        >
          {hardware?.available ? (
            <Zap className="h-2.5 w-2.5 text-[#f0b429]" />
          ) : (
            <Cpu className="h-2.5 w-2.5" />
          )}
          <span className="hidden sm:inline">
            {hardware?.available ? hardware.label : 'CPU libx264'}
          </span>
        </span>
      </div>
    </header>
  );
}

function MenuItem({
  icon,
  label,
  shortcut,
  disabled = false,
  onClick,
}: {
  icon?: React.ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[11px] text-[#dcdcdc] transition hover:bg-[#2680EB] hover:text-white disabled:pointer-events-none disabled:opacity-35"
    >
      <span className="flex items-center gap-2">
        {icon ?? <span className="inline-block h-3.5 w-3.5" />}
        <span>{label}</span>
      </span>
      {shortcut && <span className="font-mono text-[10px] opacity-65">{shortcut}</span>}
    </button>
  );
}
