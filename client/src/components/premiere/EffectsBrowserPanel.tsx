import {
  AudioLines,
  Blend,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Folder,
  History,
  Info,
  Plus,
  Search,
  SearchX,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  createBuiltInPresetInstance,
  EFFECTS_CATALOG,
  LUMETRI_LOOK_PRESETS,
  PARAMETRIC_EQ_PRESETS,
  TRANSITIONS_CATALOG,
  type EffectCatalogEntry,
  type TransitionCatalogEntry,
} from '../../lib/effectsCatalog';
import {
  EFFECT_DRAG_MIME,
  loadFavoriteEffects,
  loadRecentEffects,
  pushRecentEffect,
  saveFavoriteEffects,
  saveRecentEffects,
  toggleFavoriteKey,
  type DefaultTransitions,
} from '../../lib/effectsBrowser';
import type {
  AppliedEffectInstance,
  AppliedEffectType,
  SavedEffectPreset,
  TransitionType,
} from '../../types/sequence';

type ItemKind = 'effect' | 'look' | 'eq' | 'transition' | 'preset';
type SectionId = 'presets' | 'videoEffects' | 'audioEffects' | 'videoTransitions' | 'audioTransitions';
type FilterId = 'all' | 'favorites' | 'video' | 'audio' | 'transitions';
type Edge = 'in' | 'out' | 'both';

interface BrowserItem {
  /** `fx:<type>`, `tr:<type>`, `look:<key>`, `eq:<key>` or `preset:<id>` */
  key: string;
  kind: ItemKind;
  section: SectionId;
  category: 'video' | 'audio' | 'mixed';
  folder: string;
  name: string;
  description: string;
  /** Lower-case text the search box matches against (name, folder, description, synonyms). */
  haystack: string;
  effect?: EffectCatalogEntry;
  transition?: TransitionCatalogEntry;
  presetKey?: string;
  preset?: SavedEffectPreset;
}

/** Extra search words (English synonyms + Indonesian) so people find effects by what they want to do. */
const SEARCH_ALIASES: Record<string, string> = {
  'fx:lumetri_color': 'color colour grade grading lut look exposure warna koreksi',
  'fx:gaussian_blur': 'blur soft defocus buram kabur blur',
  'fx:sharpen': 'sharp detail crisp tajam',
  'fx:crop': 'trim edges letterbox potong',
  'fx:ultra_key': 'green screen chroma key greenscreen bluescreen hijau',
  'fx:drop_shadow': 'shadow bayangan',
  'fx:film_grain': 'noise grain film butiran vintage',
  'fx:warp_stabilizer': 'stabilize shake shaky goyang stabil',
  'fx:brightness_contrast': 'bright dark exposure terang gelap kontras',
  'fx:procamp': 'hue saturation brightness contrast warna saturasi',
  'fx:black_white': 'grayscale greyscale monochrome bw hitam putih',
  'fx:tint': 'sepia duotone colorize warna',
  'fx:invert': 'negative negatif',
  'fx:horizontal_flip': 'mirror flip balik cermin',
  'fx:vertical_flip': 'upside down flip balik terbalik',
  'fx:parametric_eq': 'equalizer eq frequency bass treble',
  'fx:compressor': 'dynamics loudness kompresor',
  'fx:lowpass_filter': 'muffle phone filter',
  'fx:highpass_filter': 'rumble wind filter',
  'fx:denoise_fft': 'noise hiss hum derau bising',
  'fx:studio_echo': 'echo delay reverb gema',
  'fx:loudness_normalize': 'lufs loudness volume normalize',
  'fx:amplify': 'volume gain louder quieter keras pelan suara',
  'fx:bass': 'low boom bass',
  'fx:treble': 'high bright treble',
  'tr:cross_dissolve': 'fade dissolve mix transisi',
  'tr:dip_to_black': 'fade black hitam transisi',
  'tr:dip_to_white': 'fade white flash putih transisi',
  'tr:wipe': 'wipe sweep sapu transisi',
  'tr:barn_doors': 'doors split open pintu transisi',
  'tr:iris_round': 'circle iris round lingkaran transisi',
  'tr:slide': 'slide push move geser transisi',
  'tr:constant_power': 'crossfade fade audio transisi',
  'tr:constant_gain': 'crossfade fade linear audio transisi',
  'tr:exponential_fade': 'crossfade fade audio transisi',
};

function makeItem(item: Omit<BrowserItem, 'haystack'>): BrowserItem {
  return {
    ...item,
    haystack: `${item.name} ${item.folder} ${item.description} ${SEARCH_ALIASES[item.key] ?? ''}`.toLowerCase(),
  };
}

const CATALOG_ITEMS: BrowserItem[] = [
  ...Object.entries(LUMETRI_LOOK_PRESETS)
    .filter(([key]) => key !== 'none')
    .map(([key, look]) =>
      makeItem({
        key: `look:${key}`,
        kind: 'look',
        section: 'presets',
        category: 'video',
        folder: 'Lumetri Looks',
        name: look.label,
        description: 'Adds Lumetri Color with this look already dialled in — fine-tune it in Effect Controls.',
        presetKey: key,
      })
    ),
  ...Object.entries(PARAMETRIC_EQ_PRESETS)
    .filter(([key]) => key !== 'flat')
    .map(([key, eq]) =>
      makeItem({
        key: `eq:${key}`,
        kind: 'eq',
        section: 'presets',
        category: 'audio',
        folder: 'EQ Presets',
        name: eq.label,
        description: 'Adds a Parametric EQ with this curve — fine-tune it in Effect Controls.',
        presetKey: key,
      })
    ),
  ...EFFECTS_CATALOG.map((entry) =>
    makeItem({
      key: `fx:${entry.type}`,
      kind: 'effect',
      section: entry.category === 'video' ? 'videoEffects' : 'audioEffects',
      category: entry.category,
      folder: entry.folder,
      name: entry.name,
      description: entry.description,
      effect: entry,
    })
  ),
  ...TRANSITIONS_CATALOG.map((entry) =>
    makeItem({
      key: `tr:${entry.type}`,
      kind: 'transition',
      section: entry.category === 'video' ? 'videoTransitions' : 'audioTransitions',
      category: entry.category,
      folder: entry.folder,
      name: entry.name,
      description: entry.description,
      transition: entry,
    })
  ),
];

const SECTIONS: Array<{ id: SectionId; label: string; icon: ReactNode }> = [
  { id: 'presets', label: 'Presets', icon: <Bookmark className="h-3 w-3 text-amber-400" /> },
  { id: 'videoEffects', label: 'Video Effects', icon: <Sparkles className="h-3 w-3 text-[#4EA1FF]" /> },
  { id: 'audioEffects', label: 'Audio Effects', icon: <AudioLines className="h-3 w-3 text-emerald-400" /> },
  { id: 'videoTransitions', label: 'Video Transitions', icon: <Wand2 className="h-3 w-3 text-violet-400" /> },
  { id: 'audioTransitions', label: 'Audio Transitions', icon: <Wand2 className="h-3 w-3 text-teal-400" /> },
];

const FILTERS: Array<{ id: FilterId; label: ReactNode; title: string }> = [
  { id: 'all', label: 'All', title: 'Show everything' },
  { id: 'favorites', label: <Star className="h-2.5 w-2.5" />, title: 'Favorites only' },
  { id: 'video', label: 'Video FX', title: 'Video effects and Lumetri looks' },
  { id: 'audio', label: 'Audio FX', title: 'Audio effects and EQ presets' },
  { id: 'transitions', label: 'Transitions', title: 'Video and audio transitions' },
];

const DURATION_CHOICES = [0.25, 0.5, 0.75, 1, 1.5, 2, 3];

function passesFilter(item: BrowserItem, filter: FilterId, favorites: Set<string>): boolean {
  if (filter === 'favorites') return favorites.has(item.key);
  if (filter === 'transitions') return item.kind === 'transition';
  if (filter === 'video') return item.kind !== 'transition' && item.category === 'video';
  if (filter === 'audio') return item.kind !== 'transition' && item.category === 'audio';
  return true;
}

function describePreset(p: SavedEffectPreset): string {
  const parts = p.appliedEffects.map((f) => f.name);
  if (p.fixedVideo || p.transform) parts.push('Motion / Opacity');
  if (p.fixedAudio) parts.push('Volume / Panner');
  return parts.length ? `Your preset: ${parts.join(', ')}.` : 'Your saved preset.';
}

function kindLabel(item: BrowserItem): string {
  if (item.kind === 'effect') return item.category === 'video' ? 'Video Effect' : 'Audio Effect';
  if (item.kind === 'transition') return item.category === 'video' ? 'Video Transition' : 'Audio Transition';
  if (item.kind === 'look') return 'Lumetri Look';
  if (item.kind === 'eq') return 'EQ Preset';
  return 'Custom Preset';
}

const clipCount = (n: number) => `${n} clip${n === 1 ? '' : 's'}`;

interface SectionModel {
  id: string;
  label: string;
  icon: ReactNode;
  count: number;
  folders: Array<{ id: string; folder: string | null; items: BrowserItem[] }>;
  hint?: string;
}

interface EffectsBrowserPanelProps {
  /** Selected video + title clips (targets for video effects and video transitions). */
  selectedVisualCount: number;
  /** Selected audio clips. */
  selectedAudioCount: number;
  savedPresets: SavedEffectPreset[];
  defaultTransitions: DefaultTransitions;
  disabled?: boolean;
  /** Applies to every compatible selected clip. */
  onApplyEffect: (effect: AppliedEffectType | AppliedEffectInstance) => void;
  onApplyTransition: (type: TransitionType, edge: Edge, duration: number) => void;
  onApplyPreset: (preset: SavedEffectPreset) => void;
  onDeletePreset: (presetId: string) => void;
  onSetDefaultTransition: (category: 'video' | 'audio', type: TransitionType) => void;
}

export function EffectsBrowserPanel({
  selectedVisualCount,
  selectedAudioCount,
  savedPresets,
  defaultTransitions,
  disabled = false,
  onApplyEffect,
  onApplyTransition,
  onApplyPreset,
  onDeletePreset,
  onSetDefaultTransition,
}: EffectsBrowserPanelProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [favorites, setFavorites] = useState<string[]>(loadFavoriteEffects);
  const [recent, setRecent] = useState<string[]>(loadRecentEffects);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    favorites: true,
    recent: true,
    presets: false,
    videoEffects: true,
    audioEffects: true,
    videoTransitions: true,
    audioTransitions: false,
  });
  const [closedFolders, setClosedFolders] = useState<Set<string>>(() => new Set());
  const [focusedRow, setFocusedRow] = useState<string | null>(null);
  const [transEdge, setTransEdge] = useState<Edge>('both');
  const [transDurations, setTransDurations] = useState<Partial<Record<TransitionType, number>>>({});
  const listRef = useRef<HTMLDivElement | null>(null);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const tokens = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const searching = tokens.length > 0;
  const forceOpen = searching || filter !== 'all';

  const allItems = useMemo(
    () => [
      ...savedPresets.map((preset) =>
        makeItem({
          key: `preset:${preset.id}`,
          kind: 'preset',
          section: 'presets',
          category: preset.category,
          folder: 'My Presets',
          name: preset.name,
          description: describePreset(preset),
          preset,
        })
      ),
      ...CATALOG_ITEMS,
    ],
    [savedPresets]
  );
  const itemByKey = useMemo(() => new Map(allItems.map((i) => [i.key, i])), [allItems]);

  const sections = useMemo<SectionModel[]>(() => {
    const matches = (item: BrowserItem) =>
      passesFilter(item, filter, favoriteSet) && tokens.every((t) => item.haystack.includes(t));
    const out: SectionModel[] = [];
    if (!searching && filter === 'all') {
      const pick = (keys: string[]) => keys.map((k) => itemByKey.get(k)).filter((i): i is BrowserItem => Boolean(i));
      const favItems = pick(favorites);
      if (favItems.length > 0) {
        out.push({
          id: 'favorites',
          label: 'Favorites',
          icon: <Star className="h-3 w-3 fill-amber-400 text-amber-400" />,
          count: favItems.length,
          folders: [{ id: 'favorites/', folder: null, items: favItems }],
        });
      }
      const recentItems = pick(recent);
      if (recentItems.length > 0) {
        out.push({
          id: 'recent',
          label: 'Recently Used',
          icon: <History className="h-3 w-3 text-[#9fb4cc]" />,
          count: recentItems.length,
          folders: [{ id: 'recent/', folder: null, items: recentItems }],
        });
      }
    }
    for (const sec of SECTIONS) {
      const items = allItems.filter((i) => i.section === sec.id && matches(i));
      if (items.length === 0) continue;
      const byFolder = new Map<string, BrowserItem[]>();
      for (const it of items) byFolder.set(it.folder, [...(byFolder.get(it.folder) ?? []), it]);
      out.push({
        id: sec.id,
        label: sec.label,
        icon: sec.icon,
        count: items.length,
        folders: Array.from(byFolder, ([folder, list]) => ({ id: `${sec.id}/${folder}`, folder, items: list })),
        hint:
          sec.id === 'presets' && savedPresets.length === 0 && !forceOpen
            ? 'Save your own look with the bookmark button in Effect Controls.'
            : undefined,
      });
    }
    return out;
  }, [allItems, favoriteSet, favorites, filter, forceOpen, itemByKey, recent, savedPresets.length, searching, tokens]);

  const isSectionOpen = (id: string) => forceOpen || (openSections[id] ?? true);
  const isFolderOpen = (id: string) => searching || !closedFolders.has(id);

  // Keyboard order of the rows that are currently visible
  const navRows = useMemo(() => {
    const rows: Array<{ rowId: string; item: BrowserItem }> = [];
    for (const s of sections) {
      if (!(forceOpen || (openSections[s.id] ?? true))) continue;
      for (const f of s.folders) {
        if (f.folder && !(searching || !closedFolders.has(f.id))) continue;
        for (const item of f.items) rows.push({ rowId: `${s.id}|${item.key}`, item });
      }
    }
    return rows;
  }, [closedFolders, forceOpen, openSections, searching, sections]);

  // While searching, the first result is focused until the user picks another one
  const activeRow =
    searching && !navRows.some((r) => r.rowId === focusedRow) ? (navRows[0]?.rowId ?? null) : focusedRow;
  const activeItem = activeRow ? (itemByKey.get(activeRow.slice(activeRow.indexOf('|') + 1)) ?? null) : null;
  const resultCount = useMemo(() => new Set(navRows.map((r) => r.item.key)).size, [navRows]);

  useEffect(() => {
    if (!activeRow || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-row="${CSS.escape(activeRow)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeRow]);

  const compatibleCount = (item: BrowserItem) =>
    item.category === 'audio'
      ? selectedAudioCount
      : item.category === 'video'
      ? selectedVisualCount
      : selectedVisualCount + selectedAudioCount;

  const unavailableReason = (item: BrowserItem): string => {
    if (disabled) return 'Not available while an export is starting.';
    if (item.category === 'audio') return 'Select an audio clip in the Timeline — or drag this onto a clip.';
    if (item.category === 'video') return 'Select a video or title clip in the Timeline — or drag this onto a clip.';
    return 'Select clips in the Timeline first.';
  };

  const durationOf = (t: TransitionCatalogEntry) => transDurations[t.type] ?? t.defaultDuration;

  const remember = (key: string) => {
    const next = pushRecentEffect(recent, key);
    setRecent(next);
    saveRecentEffects(next);
  };

  const toggleFavorite = (key: string) => {
    const next = toggleFavoriteKey(favorites, key);
    setFavorites(next);
    saveFavoriteEffects(next);
  };

  const applyItem = (item: BrowserItem) => {
    if (disabled || compatibleCount(item) === 0) return;
    if (item.kind === 'effect' && item.effect) {
      onApplyEffect(item.effect.type);
    } else if ((item.kind === 'look' || item.kind === 'eq') && item.presetKey) {
      const inst = createBuiltInPresetInstance(item.kind, item.presetKey);
      if (!inst) return;
      onApplyEffect(inst);
    } else if (item.kind === 'transition' && item.transition) {
      onApplyTransition(item.transition.type, transEdge, durationOf(item.transition));
    } else if (item.kind === 'preset' && item.preset) {
      onApplyPreset(item.preset);
    } else {
      return;
    }
    remember(item.key);
  };

  const onItemDragStart = (e: ReactDragEvent, item: BrowserItem) => {
    if (item.kind === 'effect' && item.effect) {
      e.dataTransfer.setData(EFFECT_DRAG_MIME.effect, item.effect.type);
    } else if ((item.kind === 'look' || item.kind === 'eq') && item.presetKey) {
      e.dataTransfer.setData(EFFECT_DRAG_MIME.effect, item.kind === 'look' ? 'lumetri_color' : 'parametric_eq');
      e.dataTransfer.setData(EFFECT_DRAG_MIME.builtInPreset, `${item.kind}:${item.presetKey}`);
    } else if (item.kind === 'transition' && item.transition) {
      e.dataTransfer.setData(EFFECT_DRAG_MIME.transition, item.transition.type);
      e.dataTransfer.setData(EFFECT_DRAG_MIME.transitionDuration, String(durationOf(item.transition)));
    } else {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData(
      item.category === 'audio' ? EFFECT_DRAG_MIME.categoryAudio : EFFECT_DRAG_MIME.categoryVideo,
      '1'
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  const moveFocus = (delta: number | 'first' | 'last') => {
    if (navRows.length === 0) return;
    const idx = navRows.findIndex((r) => r.rowId === activeRow);
    let next: number;
    if (delta === 'first') next = 0;
    else if (delta === 'last') next = navRows.length - 1;
    else if (idx < 0) next = delta > 0 ? 0 : navRows.length - 1;
    else next = Math.max(0, Math.min(navRows.length - 1, idx + delta));
    setFocusedRow(navRows[next].rowId);
  };

  const onListKeyDown = (e: ReactKeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End') {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : k === 'Home' ? 'first' : 'last');
    } else if (k === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (activeItem) applyItem(activeItem);
    }
  };

  const renderRow = (sectionId: string, item: BrowserItem) => {
    const rowId = `${sectionId}|${item.key}`;
    const focused = rowId === activeRow;
    const fav = favoriteSet.has(item.key);
    const isDefault = Boolean(
      item.transition && defaultTransitions[item.transition.category] === item.transition.type
    );
    const n = compatibleCount(item);
    const canApply = !disabled && n > 0;
    const draggable = !disabled && item.kind !== 'preset';
    const starClass = fav
      ? 'text-amber-400'
      : focused
      ? 'text-[#9a9a9a] hover:text-amber-300'
      : 'text-[#6a6a6a] opacity-0 group-hover:opacity-100 hover:text-amber-300';
    return (
      <div
        key={rowId}
        data-row={rowId}
        role="option"
        aria-selected={focused}
        draggable={draggable}
        onDragStart={(e) => onItemDragStart(e, item)}
        onDragEnd={(e) => {
          if (e.dataTransfer.dropEffect !== 'none') remember(item.key);
        }}
        onClick={() => setFocusedRow(rowId)}
        onDoubleClick={() => applyItem(item)}
        title={`${item.name} — ${item.description}${draggable ? '\nDouble-click to apply · drag onto a Timeline clip' : ''}`}
        className={`group flex items-center justify-between gap-1 rounded-[2px] py-[3px] pr-1 pl-4 ${
          focused ? 'bg-[#2680EB]/35' : 'hover:bg-[#2a2a2a]'
        } ${draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <ItemBadge item={item} isDefault={isDefault} />
          <span className={`truncate text-[10px] ${item.kind === 'preset' ? 'text-amber-200' : 'text-[#dcdcdc]'}`}>
            <Highlight text={item.name} tokens={tokens} />
          </span>
          {isDefault && (
            <span
              title={`Default ${item.category} transition (${item.category === 'video' ? 'Ctrl+D' : 'Ctrl+Shift+D'})`}
              className="shrink-0 rounded-[2px] border border-[#2680EB]/60 px-1 text-[7.5px] uppercase tracking-wide text-[#7ec2ff]"
            >
              Default
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {item.kind === 'preset' && item.preset && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeletePreset(item.preset!.id);
              }}
              title="Delete Preset"
              className="rounded p-0.5 text-[#777] opacity-0 group-hover:opacity-100 hover:text-rose-400"
            >
              <Trash2 className="h-2.5 w-2.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(item.key);
            }}
            title={fav ? 'Remove from Favorites' : 'Add to Favorites'}
            className={`rounded p-0.5 ${starClass}`}
          >
            <Star className={`h-3 w-3 ${fav ? 'fill-amber-400' : ''}`} />
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={(e) => {
              e.stopPropagation();
              setFocusedRow(rowId);
              applyItem(item);
            }}
            title={canApply ? `Apply to ${clipCount(n)}` : unavailableReason(item)}
            className="rounded p-0.5 text-[#8c8c8c] hover:bg-[#2680EB] hover:text-white disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-[#8c8c8c]"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const selectionSummary =
    selectedVisualCount + selectedAudioCount === 0
      ? 'No clips selected — select clips, or drag an item onto a clip'
      : `Selected: ${selectedVisualCount} video/title · ${selectedAudioCount} audio`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-[11px]">
      {/* Search + filters */}
      <div className="space-y-1 border-b border-[#2b2b2b] bg-[#212121] p-1.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#7a7a7a]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                moveFocus(1);
                listRef.current?.focus();
              } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                if (activeItem) applyItem(activeItem);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                if (query) setQuery('');
                else e.currentTarget.blur();
              }
            }}
            placeholder="Search: blur, warna, fade, echo…"
            aria-label="Search effects and transitions"
            className="w-full rounded-[2px] border border-[#363636] bg-[#141414] py-1 pr-6 pl-6 text-[10px] text-[#e0e0e0] outline-none placeholder:text-[#666666] focus:border-[#2680EB]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              title="Clear search (Esc)"
              className="absolute right-1 rounded p-0.5 text-[#8a8a8a] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              title={f.title}
              className={`inline-flex h-[18px] items-center rounded-[2px] px-1.5 text-[9px] font-medium ${
                filter === f.id
                  ? 'bg-[#2680EB] text-white'
                  : 'bg-[#2b2b2b] text-[#a8a8a8] hover:bg-[#353535] hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="truncate text-[9px] text-[#787878]">
          {searching ? `${resultCount} result${resultCount === 1 ? '' : 's'} · Enter applies the highlighted one` : selectionSummary}
        </div>
      </div>

      {/* Tree */}
      <div
        ref={listRef}
        tabIndex={0}
        role="listbox"
        aria-label="Effects"
        onKeyDown={onListKeyDown}
        className="flex-1 overflow-y-auto p-1 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#2680EB]/60"
      >
        {sections.length === 0 && (
          <div className="flex flex-col items-center gap-1 px-3 py-6 text-center text-[10px] text-[#7a7a7a]">
            <SearchX className="h-4 w-4" />
            {filter === 'favorites' && !searching ? (
              <span>No favorites yet — click the ☆ next to an effect to pin it here.</span>
            ) : (
              <span>
                Nothing matches “{query.trim()}”. Try <em>blur</em>, <em>warna</em>, <em>fade</em> or <em>echo</em>.
              </span>
            )}
          </div>
        )}
        {sections.map((s) => {
          const open = isSectionOpen(s.id);
          return (
            <div key={s.id} className="mb-0.5">
              <button
                type="button"
                onClick={() => setOpenSections((prev) => ({ ...prev, [s.id]: !(prev[s.id] ?? true) }))}
                disabled={forceOpen}
                className="flex w-full items-center gap-1.5 rounded-[2px] px-1.5 py-1 text-left font-medium text-[#d4d4d4] hover:bg-[#2a2a2a] disabled:hover:bg-transparent"
              >
                {open ? (
                  <ChevronDown className="h-3 w-3 text-[#8c8c8c]" />
                ) : (
                  <ChevronRight className="h-3 w-3 text-[#8c8c8c]" />
                )}
                {s.icon}
                <span className="text-[10px]">{s.label}</span>
                <span className="ml-auto text-[9px] text-[#6f6f6f]">{s.count}</span>
              </button>
              {open && (
                <div className="py-0.5">
                  {s.folders.map((f) => {
                    if (!f.folder) return <div key={f.id}>{f.items.map((item) => renderRow(s.id, item))}</div>;
                    const folderOpen = isFolderOpen(f.id);
                    return (
                      <div key={f.id} className="pl-2">
                        <button
                          type="button"
                          onClick={() =>
                            setClosedFolders((prev) => {
                              const next = new Set(prev);
                              if (next.has(f.id)) next.delete(f.id);
                              else next.add(f.id);
                              return next;
                            })
                          }
                          className="flex w-full items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-left text-[9px] font-semibold text-[#8c8c8c] hover:bg-[#262626] hover:text-[#bcbcbc]"
                        >
                          {folderOpen ? <ChevronDown className="h-2.5 w-2.5" /> : <ChevronRight className="h-2.5 w-2.5" />}
                          <Folder className="h-2.5 w-2.5 text-[#6f8ab0]" />
                          <span>{f.folder}</span>
                          <span className="ml-auto font-normal text-[#666]">{f.items.length}</span>
                        </button>
                        {folderOpen && f.items.map((item) => renderRow(s.id, item))}
                      </div>
                    );
                  })}
                  {s.hint && <div className="px-4 py-1 text-[9px] text-[#666666]">{s.hint}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Info + actions for the highlighted item */}
      <div className="border-t border-[#2b2b2b] bg-[#1b1b1b] px-2 py-1.5">
        {activeItem ? (
          <InfoFooter
            item={activeItem}
            favorite={favoriteSet.has(activeItem.key)}
            compatible={compatibleCount(activeItem)}
            disabled={disabled}
            unavailableReason={unavailableReason(activeItem)}
            defaultTransitions={defaultTransitions}
            transEdge={transEdge}
            duration={activeItem.transition ? durationOf(activeItem.transition) : 0}
            onToggleFavorite={() => toggleFavorite(activeItem.key)}
            onApply={() => applyItem(activeItem)}
            onEdgeChange={setTransEdge}
            onDurationChange={(d) =>
              activeItem.transition &&
              setTransDurations((prev) => ({ ...prev, [activeItem.transition!.type]: d }))
            }
            onSetDefault={() =>
              activeItem.transition &&
              onSetDefaultTransition(activeItem.transition.category, activeItem.transition.type)
            }
            onDeletePreset={() => activeItem.preset && onDeletePreset(activeItem.preset.id)}
          />
        ) : (
          <div className="flex items-start gap-1.5 text-[9.5px] leading-snug text-[#8a8a8a]">
            <Info className="mt-[1px] h-3 w-3 shrink-0 text-[#6f8ab0]" />
            <span>
              Click an item to see what it does. Double-click, press Enter or drag it onto a Timeline clip to apply.
              ☆ pins it to Favorites.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function ItemBadge({ item, isDefault }: { item: BrowserItem; isDefault: boolean }) {
  if (item.kind === 'effect') {
    const video = item.category === 'video';
    return (
      <span
        className={`shrink-0 rounded-[2px] px-1 font-serif text-[8px] font-bold italic ${
          video ? 'bg-[#2680EB]/20 text-[#7ec2ff]' : 'bg-[#2F8F6B]/25 text-emerald-300'
        }`}
      >
        fx
      </span>
    );
  }
  if (item.kind === 'look') {
    return (
      <span
        className="h-2.5 w-3.5 shrink-0 rounded-[2px]"
        style={{ background: 'linear-gradient(135deg, #1fb5c9, #6c6c6c 50%, #f2913d)' }}
      />
    );
  }
  if (item.kind === 'eq') return <AudioLines className="h-3 w-3 shrink-0 text-emerald-400" />;
  if (item.kind === 'preset') return <Bookmark className="h-3 w-3 shrink-0 text-amber-400" />;
  const video = item.category === 'video';
  return (
    <span
      className={`flex h-3 w-4 shrink-0 items-center justify-center rounded-[2px] ${
        video ? 'bg-violet-500/25 text-violet-300' : 'bg-teal-500/25 text-teal-300'
      } ${isDefault ? 'ring-1 ring-[#2680EB]' : ''}`}
    >
      <Blend className="h-2.5 w-2.5" />
    </span>
  );
}

/** Highlights the first search word found in `text`. */
function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  const lower = text.toLowerCase();
  const hit = tokens.find((t) => lower.includes(t));
  if (!hit) return <>{text}</>;
  const i = lower.indexOf(hit);
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[1px] bg-[#2680EB]/45 text-white">{text.slice(i, i + hit.length)}</mark>
      {text.slice(i + hit.length)}
    </>
  );
}

function InfoFooter({
  item,
  favorite,
  compatible,
  disabled,
  unavailableReason,
  defaultTransitions,
  transEdge,
  duration,
  onToggleFavorite,
  onApply,
  onEdgeChange,
  onDurationChange,
  onSetDefault,
  onDeletePreset,
}: {
  item: BrowserItem;
  favorite: boolean;
  compatible: number;
  disabled: boolean;
  unavailableReason: string;
  defaultTransitions: DefaultTransitions;
  transEdge: Edge;
  duration: number;
  onToggleFavorite: () => void;
  onApply: () => void;
  onEdgeChange: (edge: Edge) => void;
  onDurationChange: (seconds: number) => void;
  onSetDefault: () => void;
  onDeletePreset: () => void;
}) {
  const canApply = !disabled && compatible > 0;
  const tr = item.transition;
  const isDefault = Boolean(tr && defaultTransitions[tr.category] === tr.type);
  const durationOptions = tr
    ? Array.from(new Set([...DURATION_CHOICES, tr.defaultDuration, duration])).sort((a, b) => a - b)
    : [];
  return (
    <div className="space-y-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#e6e6e6]">
            <ItemBadge item={item} isDefault={isDefault} />
            <span className="truncate">{item.name}</span>
          </div>
          <div className="text-[9px] text-[#8a8a8a]">
            {kindLabel(item)} · {item.folder}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleFavorite}
          title={favorite ? 'Remove from Favorites' : 'Add to Favorites'}
          className={`rounded p-0.5 ${favorite ? 'text-amber-400' : 'text-[#8a8a8a] hover:text-amber-300'}`}
        >
          <Star className={`h-3.5 w-3.5 ${favorite ? 'fill-amber-400' : ''}`} />
        </button>
      </div>

      <p className="text-[10px] leading-snug text-[#b4b4b4]">{item.description}</p>

      {item.effect && (
        <div className="flex flex-wrap gap-1">
          {item.effect.params.length === 0 ? (
            <span className="text-[9px] text-[#7a7a7a]">No settings — it works as soon as it is applied.</span>
          ) : (
            item.effect.params.map((p) => (
              <span
                key={p.key}
                title={p.keyframeable ? 'Can be animated with keyframes' : undefined}
                className="rounded-[2px] bg-[#262626] px-1 py-[1px] text-[8.5px] text-[#a9a9a9]"
              >
                {p.label}
                {p.keyframeable && <span className="ml-0.5 text-[#4EA1FF]">◆</span>}
              </span>
            ))
          )}
        </div>
      )}

      {tr && (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="w-12 shrink-0 text-[9px] text-[#8a8a8a]">Apply at</span>
            <div className="flex overflow-hidden rounded-[2px] border border-[#3a3a3a]">
              {(['in', 'both', 'out'] as const).map((edge) => (
                <button
                  key={edge}
                  type="button"
                  onClick={() => onEdgeChange(edge)}
                  className={`px-1.5 py-[1px] text-[9px] ${
                    transEdge === edge ? 'bg-[#2680EB] text-white' : 'bg-[#141414] text-[#b0b0b0] hover:bg-[#262626]'
                  }`}
                >
                  {edge === 'in' ? 'Start' : edge === 'out' ? 'End' : 'Both'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-12 shrink-0 text-[9px] text-[#8a8a8a]">Duration</span>
            <select
              value={String(duration)}
              onChange={(e) => onDurationChange(Number(e.target.value))}
              className="rounded-[2px] border border-[#3a3a3a] bg-[#141414] px-1 py-[1px] text-[10px] text-[#dcdcdc]"
            >
              {durationOptions.map((d) => (
                <option key={d} value={String(d)}>
                  {d} s
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={isDefault}
              onClick={onSetDefault}
              title={`Ctrl+${tr.category === 'audio' ? 'Shift+' : ''}D applies the default ${tr.category} transition`}
              className="ml-auto rounded-[2px] border border-[#3a3a3a] px-1.5 py-[1px] text-[9px] text-[#cfcfcf] hover:border-[#2680EB] hover:text-white disabled:border-[#2680EB]/60 disabled:text-[#7ec2ff]"
            >
              {isDefault ? '✓ Default' : 'Set as Default'}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={!canApply}
          onClick={onApply}
          className="inline-flex items-center gap-1 rounded-[2px] bg-[#2680EB] px-2 py-[3px] text-[10px] font-medium text-white hover:bg-[#3b8ff0] disabled:bg-[#2b2b2b] disabled:text-[#6f6f6f]"
        >
          <Plus className="h-3 w-3" />
          {canApply ? `Apply to ${clipCount(compatible)}` : 'Apply'}
        </button>
        {item.kind === 'preset' && (
          <button
            type="button"
            onClick={onDeletePreset}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#3a3a3a] px-1.5 py-[3px] text-[9px] text-[#b0b0b0] hover:border-rose-500/60 hover:text-rose-300"
          >
            <Trash2 className="h-2.5 w-2.5" /> Delete
          </button>
        )}
      </div>
      {!canApply && <div className="text-[9px] leading-snug text-[#8a8a8a]">{unavailableReason}</div>}
    </div>
  );
}
