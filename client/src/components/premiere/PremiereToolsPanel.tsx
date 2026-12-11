import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Circle,
  Columns2,
  Gauge,
  Hand,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Scissors,
  Search,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Square,
  Type,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PREMIERE_TOOL_GROUPS, PREMIERE_TOOL_INFO } from '../../lib/premiereTools';
import type { PremiereToolId } from '../../types/sequence';

interface PremiereToolsPanelProps {
  activeTool: PremiereToolId;
  disabled?: boolean;
  onSelectTool: (tool: PremiereToolId) => void;
}

const TOOL_ICONS: Record<PremiereToolId, React.ReactNode> = {
  select: <MousePointer2 className="h-3.5 w-3.5" />,
  track_forward: <ArrowRightToLine className="h-3.5 w-3.5" />,
  track_backward: <ArrowLeftToLine className="h-3.5 w-3.5" />,
  ripple: <SplitSquareHorizontal className="h-3.5 w-3.5" />,
  rolling: <Columns2 className="h-3.5 w-3.5" />,
  rate_stretch: <Gauge className="h-3.5 w-3.5" />,
  razor: <Scissors className="h-3.5 w-3.5" />,
  slip: <MoveHorizontal className="h-3.5 w-3.5" />,
  slide: <SlidersHorizontal className="h-3.5 w-3.5" />,
  pen: <PenTool className="h-3.5 w-3.5" />,
  rectangle: <Square className="h-3.5 w-3.5" />,
  ellipse: <Circle className="h-3.5 w-3.5" />,
  hand: <Hand className="h-3.5 w-3.5" />,
  zoom: <Search className="h-3.5 w-3.5" />,
  type: <Type className="h-3.5 w-3.5" />,
};

/** Tools that still work while an export is running (they don't edit the sequence). */
const ALWAYS_ENABLED = new Set<PremiereToolId>(['select', 'hand', 'zoom']);
const LONG_PRESS_MS = 350;

interface Popup {
  kind: 'flyout' | 'tip';
  groupIdx: number;
  tool: PremiereToolId;
  x: number;
  y: number;
}

/**
 * Premiere's Tools panel: one button per tool group; groups with more tools show a corner
 * triangle — press and hold, right-click or click the triangle to open the flyout.
 * Each group remembers the tool last used in it.
 */
export function PremiereToolsPanel({ activeTool, disabled = false, onSelectTool }: PremiereToolsPanelProps) {
  const [lastInGroup, setLastInGroup] = useState<PremiereToolId[]>(() => PREMIERE_TOOL_GROUPS.map((g) => g[0]));
  const [popup, setPopup] = useState<Popup | null>(null);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const tipTimer = useRef<number | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);

  // Remember the active tool as its group's face (also when picked with a keyboard shortcut).
  useEffect(() => {
    const idx = PREMIERE_TOOL_GROUPS.findIndex((g) => g.includes(activeTool));
    if (idx < 0) return;
    setLastInGroup((prev) => (prev[idx] === activeTool ? prev : prev.map((t, i) => (i === idx ? activeTool : t))));
  }, [activeTool]);

  // Close an open flyout on outside click / Escape.
  useEffect(() => {
    if (popup?.kind !== 'flyout') return;
    const onDown = (e: MouseEvent) => {
      if (!flyoutRef.current?.contains(e.target as Node)) setPopup(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopup(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [popup?.kind]);

  useEffect(
    () => () => {
      if (pressTimer.current) window.clearTimeout(pressTimer.current);
      if (tipTimer.current) window.clearTimeout(tipTimer.current);
    },
    []
  );

  const openFlyout = (groupIdx: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (tipTimer.current) window.clearTimeout(tipTimer.current);
    setPopup({ kind: 'flyout', groupIdx, tool: lastInGroup[groupIdx], x: r.right + 4, y: r.top });
  };

  const isToolDisabled = (tool: PremiereToolId) => disabled && !ALWAYS_ENABLED.has(tool);

  return (
    <aside
      aria-label="Premiere Tools Panel"
      className="flex w-[34px] shrink-0 flex-col items-center gap-[2px] overflow-y-auto border-r border-[#2b2b2b] bg-[#212121] py-1"
    >
      {PREMIERE_TOOL_GROUPS.map((group, groupIdx) => {
        const face = group.includes(activeTool) ? activeTool : lastInGroup[groupIdx];
        const isActive = group.includes(activeTool);
        const hasFlyout = group.length > 1;
        const info = PREMIERE_TOOL_INFO[face];

        return (
          <button
            key={group.join('|')}
            type="button"
            disabled={isToolDisabled(face)}
            aria-label={`${info.label}${info.shortcut ? ` (${info.shortcut})` : ''}`}
            aria-haspopup={hasFlyout ? 'menu' : undefined}
            data-tool-id={face}
            onPointerDown={(e) => {
              if (!hasFlyout || e.button !== 0) return;
              longPressed.current = false;
              const el = e.currentTarget;
              pressTimer.current = window.setTimeout(() => {
                longPressed.current = true;
                openFlyout(groupIdx, el);
              }, LONG_PRESS_MS);
            }}
            onPointerUp={() => {
              if (pressTimer.current) window.clearTimeout(pressTimer.current);
            }}
            onPointerLeave={() => {
              if (pressTimer.current) window.clearTimeout(pressTimer.current);
              if (tipTimer.current) window.clearTimeout(tipTimer.current);
              setPopup((p) => (p?.kind === 'tip' ? null : p));
            }}
            onMouseEnter={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              if (tipTimer.current) window.clearTimeout(tipTimer.current);
              tipTimer.current = window.setTimeout(() => {
                setPopup((p) => (p?.kind === 'flyout' ? p : { kind: 'tip', groupIdx, tool: face, x: r.right + 6, y: r.top - 2 }));
              }, 450);
            }}
            onClick={(e) => {
              if (longPressed.current) {
                longPressed.current = false;
                return;
              }
              // Clicking the corner triangle opens the flyout
              const r = e.currentTarget.getBoundingClientRect();
              if (hasFlyout && e.clientX > r.right - 8 && e.clientY > r.bottom - 8) {
                openFlyout(groupIdx, e.currentTarget);
                return;
              }
              setPopup(null);
              // Track Select: clicking the active tool again flips Forward / Backward (as before)
              if (face === 'track_forward' && activeTool === 'track_forward' && e.shiftKey === false) {
                onSelectTool('track_backward');
                return;
              }
              if (face === 'track_backward' && activeTool === 'track_backward') {
                onSelectTool('track_forward');
                return;
              }
              onSelectTool(face);
            }}
            onContextMenu={(e) => {
              if (!hasFlyout) return;
              e.preventDefault();
              openFlyout(groupIdx, e.currentTarget);
            }}
            className={`group relative flex h-[21px] w-[24px] shrink-0 items-center justify-center rounded-[2px] transition ${
              isActive
                ? 'bg-[#2680EB] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]'
                : 'text-[#a8a8a8] hover:bg-[#323232] hover:text-white'
            } disabled:opacity-30`}
          >
            {TOOL_ICONS[face]}
            {hasFlyout && (
              <span
                aria-hidden
                className={`pointer-events-none absolute right-[1px] bottom-[1px] h-0 w-0 border-b-[4px] border-l-[4px] border-l-transparent ${
                  isActive ? 'border-b-white/90' : 'border-b-[#8a8a8a]'
                }`}
              />
            )}
          </button>
        );
      })}

      {popup?.kind === 'tip' && (
        <div
          role="tooltip"
          style={{ left: popup.x, top: popup.y }}
          className="pointer-events-none fixed z-[80] w-[250px] rounded-[3px] border border-[#3d3d3d] bg-[#1d1d1d]/98 px-2.5 py-2 text-[11px] text-[#d8d8d8] shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">{PREMIERE_TOOL_INFO[popup.tool].label}</span>
            {PREMIERE_TOOL_INFO[popup.tool].shortcut && (
              <kbd className="rounded-[2px] border border-[#4a4a4a] bg-[#2a2a2a] px-1 font-mono text-[10px] text-[#e6e6e6]">
                {PREMIERE_TOOL_INFO[popup.tool].shortcut}
              </kbd>
            )}
          </div>
          <p className="mt-1 leading-snug text-[#a9a9a9]">{PREMIERE_TOOL_INFO[popup.tool].hint}</p>
          {PREMIERE_TOOL_GROUPS[popup.groupIdx].length > 1 && (
            <p className="mt-1.5 text-[10px] text-[#7f7f7f]">Hold, right-click or click ◢ for more tools in this group</p>
          )}
        </div>
      )}

      {popup?.kind === 'flyout' && (
        <div
          ref={flyoutRef}
          role="menu"
          aria-label="Tool group"
          style={{ left: popup.x, top: popup.y }}
          className="fixed z-[80] w-[230px] rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 text-[11px] text-[#dddddd] shadow-2xl"
        >
          {PREMIERE_TOOL_GROUPS[popup.groupIdx].map((tool) => {
            const info = PREMIERE_TOOL_INFO[tool];
            return (
              <button
                key={tool}
                type="button"
                role="menuitemradio"
                aria-checked={activeTool === tool}
                disabled={isToolDisabled(tool)}
                onClick={() => {
                  setPopup(null);
                  onSelectTool(tool);
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-[#2680EB] hover:text-white disabled:opacity-35"
              >
                <span className="w-2 text-[10px]">{activeTool === tool ? '●' : ''}</span>
                <span className="text-[#cfcfcf]">{TOOL_ICONS[tool]}</span>
                <span className="flex-1 truncate">{info.label}</span>
                {info.shortcut && <span className="font-mono text-[10px] opacity-65">{info.shortcut}</span>}
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
