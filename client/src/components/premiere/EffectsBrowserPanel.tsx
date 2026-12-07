import {
  AudioLines,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Folder,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  EFFECTS_CATALOG,
  TRANSITIONS_CATALOG,
} from '../../lib/effectsCatalog';
import type {
  AppliedEffectType,
  SavedEffectPreset,
  TransitionType,
} from '../../types/sequence';

interface EffectsBrowserPanelProps {
  hasSelectedClip: boolean;
  selectedClipKind: 'video' | 'audio' | 'text' | null;
  savedPresets: SavedEffectPreset[];
  disabled?: boolean;
  onApplyEffect: (effectType: AppliedEffectType) => void;
  onApplyTransition: (transType: TransitionType) => void;
  onApplyPreset: (preset: SavedEffectPreset) => void;
  onDeletePreset: (presetId: string) => void;
}

export function EffectsBrowserPanel({
  hasSelectedClip,
  selectedClipKind,
  savedPresets,
  disabled = false,
  onApplyEffect,
  onApplyTransition,
  onApplyPreset,
  onDeletePreset,
}: EffectsBrowserPanelProps) {
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    presets: true,
    videoEffects: true,
    audioEffects: true,
    videoTransitions: false,
    audioTransitions: false,
  });

  const q = query.trim().toLowerCase();

  const videoFolders = useMemo(() => {
    const map = new Map<string, typeof EFFECTS_CATALOG>();
    for (const item of EFFECTS_CATALOG) {
      if (item.category !== 'video') continue;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.folder.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        continue;
      }
      const list = map.get(item.folder) ?? [];
      list.push(item);
      map.set(item.folder, list);
    }
    return Array.from(map.entries());
  }, [q]);

  const audioFolders = useMemo(() => {
    const map = new Map<string, typeof EFFECTS_CATALOG>();
    for (const item of EFFECTS_CATALOG) {
      if (item.category !== 'audio') continue;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.folder.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        continue;
      }
      const list = map.get(item.folder) ?? [];
      list.push(item);
      map.set(item.folder, list);
    }
    return Array.from(map.entries());
  }, [q]);

  const filteredPresets = useMemo(
    () => savedPresets.filter((p) => !q || p.name.toLowerCase().includes(q)),
    [q, savedPresets]
  );

  const videoTrans = useMemo(
    () =>
      TRANSITIONS_CATALOG.filter(
        (t) => t.category === 'video' && (!q || t.name.toLowerCase().includes(q))
      ),
    [q]
  );
  const audioTrans = useMemo(
    () =>
      TRANSITIONS_CATALOG.filter(
        (t) => t.category === 'audio' && (!q || t.name.toLowerCase().includes(q))
      ),
    [q]
  );

  const toggleGroup = (k: string) =>
    setOpenGroups((prev) => ({ ...prev, [k]: !prev[k] }));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-[11px]">
      {/* Premiere Search Box */}
      <div className="border-b border-[#2b2b2b] bg-[#212121] p-1.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#7a7a7a]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search effects (Lumetri, Blur, EQ, Key)..."
            className="w-full rounded-[2px] border border-[#363636] bg-[#141414] py-1 pr-2 pl-6 text-[10px] text-[#e0e0e0] outline-none placeholder:text-[#666666] focus:border-[#2680EB]"
          />
        </div>
        <div className="mt-1 text-[9px] text-[#787878]">
          {hasSelectedClip
            ? 'Double-click or drag onto any Timeline clip to apply'
            : 'Select a clip or drag effect directly onto Timeline'}
        </div>
      </div>

      {/* Categorized Premiere Effects Tree */}
      <div className="flex-1 overflow-y-auto p-1">
        {/* 1. Saved Custom Presets */}
        <TreeSection
          label={`Presets (${filteredPresets.length})`}
          icon={<Bookmark className="h-3 w-3 text-amber-400" />}
          open={Boolean(q) || openGroups.presets}
          onToggle={() => toggleGroup('presets')}
        >
          {filteredPresets.length === 0 ? (
            <div className="px-4 py-1 text-[9px] text-[#666666]">
              Save presets from Effect Controls header
            </div>
          ) : (
            filteredPresets.map((preset) => (
              <div
                key={preset.id}
                onDoubleClick={() => !disabled && onApplyPreset(preset)}
                className="group flex cursor-pointer items-center justify-between gap-1 rounded-[2px] px-3 py-1 hover:bg-[#2680EB]/25"
              >
                <span className="truncate text-[10px] text-amber-200">{preset.name}</span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={disabled || !hasSelectedClip}
                    onClick={() => onApplyPreset(preset)}
                    title="Apply Preset to Selected Clip"
                    className="rounded p-0.5 text-[#9a9a9a] hover:bg-[#2680EB] hover:text-white disabled:opacity-25"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePreset(preset.id)}
                    title="Delete Preset"
                    className="rounded p-0.5 text-[#777] hover:text-rose-400"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </TreeSection>

        {/* 2. Video Effects */}
        <TreeSection
          label="Video Effects"
          icon={<Sparkles className="h-3 w-3 text-[#4EA1FF]" />}
          open={Boolean(q) || openGroups.videoEffects}
          onToggle={() => toggleGroup('videoEffects')}
        >
          {videoFolders.map(([folder, items]) => (
            <div key={folder} className="pl-2">
              <div className="flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-[#8c8c8c]">
                <Folder className="h-2.5 w-2.5 text-[#6f8ab0]" />
                <span>{folder}</span>
              </div>
              {items.map((item) => {
                const compat = !selectedClipKind || selectedClipKind !== 'audio';
                return (
                  <div
                    key={item.type}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-mp4studio-effect', item.type);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => {
                      if (!disabled && hasSelectedClip && compat) onApplyEffect(item.type);
                    }}
                    title={`${item.name}\n${item.description}\nDrag onto video clip or double-click`}
                    className="group flex cursor-grab items-center justify-between gap-1 rounded-[2px] py-1 pr-1.5 pl-4 transition hover:bg-[#2680EB]/25 active:cursor-grabbing"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded-[2px] bg-[#2680EB]/20 px-1 font-serif text-[8px] font-bold italic text-[#7ec2ff]">
                        fx
                      </span>
                      <span className="truncate text-[10px] text-[#dcdcdc]">{item.name}</span>
                    </div>
                    <button
                      type="button"
                      disabled={disabled || !hasSelectedClip || !compat}
                      onClick={() => onApplyEffect(item.type)}
                      title={
                        compat
                          ? `Apply ${item.name} to selected clip`
                          : 'Select a video or title clip'
                      }
                      className="rounded p-0.5 text-[#8c8c8c] opacity-70 hover:bg-[#2680EB] hover:text-white group-hover:opacity-100 disabled:opacity-20"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </TreeSection>

        {/* 3. Audio Effects */}
        <TreeSection
          label="Audio Effects"
          icon={<AudioLines className="h-3 w-3 text-emerald-400" />}
          open={Boolean(q) || openGroups.audioEffects}
          onToggle={() => toggleGroup('audioEffects')}
        >
          {audioFolders.map(([folder, items]) => (
            <div key={folder} className="pl-2">
              <div className="flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-[#8c8c8c]">
                <Folder className="h-2.5 w-2.5 text-emerald-600/80" />
                <span>{folder}</span>
              </div>
              {items.map((item) => {
                const compat = !selectedClipKind || selectedClipKind === 'audio';
                return (
                  <div
                    key={item.type}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-mp4studio-effect', item.type);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => {
                      if (!disabled && hasSelectedClip && compat) onApplyEffect(item.type);
                    }}
                    title={`${item.name}\n${item.description}\nDrag onto audio clip or double-click`}
                    className="group flex cursor-grab items-center justify-between gap-1 rounded-[2px] py-1 pr-1.5 pl-4 transition hover:bg-[#2F8F6B]/25 active:cursor-grabbing"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded-[2px] bg-[#2F8F6B]/25 px-1 font-serif text-[8px] font-bold italic text-emerald-300">
                        fx
                      </span>
                      <span className="truncate text-[10px] text-[#dcdcdc]">{item.name}</span>
                    </div>
                    <button
                      type="button"
                      disabled={disabled || !hasSelectedClip || !compat}
                      onClick={() => onApplyEffect(item.type)}
                      title={
                        compat ? `Apply ${item.name} to selected audio clip` : 'Select an audio clip'
                      }
                      className="rounded p-0.5 text-[#8c8c8c] opacity-70 hover:bg-[#2F8F6B] hover:text-white group-hover:opacity-100 disabled:opacity-20"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </TreeSection>

        {/* 4. Video Transitions */}
        <TreeSection
          label="Video Transitions"
          icon={<Wand2 className="h-3 w-3 text-violet-400" />}
          open={Boolean(q) || openGroups.videoTransitions}
          onToggle={() => toggleGroup('videoTransitions')}
        >
          {videoTrans.map((tr) => (
            <div
              key={tr.type}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-mp4studio-transition', tr.type);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onDoubleClick={() => !disabled && hasSelectedClip && onApplyTransition(tr.type)}
              className="group flex cursor-grab items-center justify-between rounded-[2px] py-1 pr-1.5 pl-4 hover:bg-violet-500/20"
            >
              <span className="text-[10px] text-[#d4d4d4]">{tr.name}</span>
              <button
                type="button"
                disabled={disabled || !hasSelectedClip || selectedClipKind === 'audio'}
                onClick={() => onApplyTransition(tr.type)}
                className="rounded p-0.5 text-[#8c8c8c] hover:bg-violet-600 hover:text-white disabled:opacity-20"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          ))}
        </TreeSection>

        {/* 5. Audio Transitions */}
        <TreeSection
          label="Audio Transitions"
          icon={<Wand2 className="h-3 w-3 text-teal-400" />}
          open={Boolean(q) || openGroups.audioTransitions}
          onToggle={() => toggleGroup('audioTransitions')}
        >
          {audioTrans.map((tr) => (
            <div
              key={tr.type}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-mp4studio-transition', tr.type);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onDoubleClick={() => !disabled && hasSelectedClip && onApplyTransition(tr.type)}
              className="group flex cursor-grab items-center justify-between rounded-[2px] py-1 pr-1.5 pl-4 hover:bg-teal-500/20"
            >
              <span className="text-[10px] text-[#d4d4d4]">{tr.name}</span>
              <button
                type="button"
                disabled={disabled || !hasSelectedClip || selectedClipKind !== 'audio'}
                onClick={() => onApplyTransition(tr.type)}
                className="rounded p-0.5 text-[#8c8c8c] hover:bg-teal-600 hover:text-white disabled:opacity-20"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          ))}
        </TreeSection>
      </div>
    </div>
  );
}

function TreeSection({
  label,
  icon,
  open,
  onToggle,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-0.5">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 rounded-[2px] px-1.5 py-1 text-left font-medium text-[#d4d4d4] hover:bg-[#2a2a2a]"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 text-[#8c8c8c]" />
        ) : (
          <ChevronRight className="h-3 w-3 text-[#8c8c8c]" />
        )}
        {icon}
        <span className="text-[10px]">{label}</span>
      </button>
      {open && <div className="py-0.5">{children}</div>}
    </div>
  );
}
