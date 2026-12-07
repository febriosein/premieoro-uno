import {
  ArrowLeftToLine,
  ArrowRightToLine,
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
  Type,
} from 'lucide-react';
import type { PremiereToolId } from '../../types/sequence';

interface PremiereToolsPanelProps {
  activeTool: PremiereToolId;
  disabled?: boolean;
  onSelectTool: (tool: PremiereToolId) => void;
}

interface ToolDef {
  id: PremiereToolId;
  altId?: PremiereToolId;
  label: string;
  shortcut: string;
  description: string;
  icon: React.ReactNode;
}

const PREMIERE_TOOLS: ToolDef[] = [
  {
    id: 'select',
    label: 'Selection Tool',
    shortcut: 'V',
    description: 'Select, drag clips across tracks, marquee select, and standard trim',
    icon: <MousePointer2 className="h-3.5 w-3.5" />,
  },
  {
    id: 'track_forward',
    altId: 'track_backward',
    label: 'Track Select Forward / Backward',
    shortcut: 'A / Shift+A',
    description: 'Select and shift all clips forward (A) or backward (Shift+A)',
    icon: <ArrowRightToLine className="h-3.5 w-3.5" />,
  },
  {
    id: 'ripple',
    label: 'Ripple Edit Tool',
    shortcut: 'B',
    description: 'Trim clip edge and automatically close or push downstream gaps',
    icon: <SplitSquareHorizontal className="h-3.5 w-3.5" />,
  },
  {
    id: 'rolling',
    label: 'Rolling Edit Tool',
    shortcut: 'N',
    description: 'Shift shared cut boundary between two adjacent clips',
    icon: <Columns2 className="h-3.5 w-3.5" />,
  },
  {
    id: 'rate_stretch',
    label: 'Rate Stretch Tool',
    shortcut: 'R',
    description: 'Drag clip edge to stretch/compress duration by changing speed',
    icon: <Gauge className="h-3.5 w-3.5" />,
  },
  {
    id: 'razor',
    label: 'Razor Tool',
    shortcut: 'C',
    description: 'Click clip to split (hold Shift to cut across all unlocked tracks)',
    icon: <Scissors className="h-3.5 w-3.5" />,
  },
  {
    id: 'slip',
    label: 'Slip Tool',
    shortcut: 'Y',
    description: 'Shift clip source In/Out points without changing timeline position',
    icon: <MoveHorizontal className="h-3.5 w-3.5" />,
  },
  {
    id: 'slide',
    label: 'Slide Tool',
    shortcut: 'U',
    description: 'Slide middle clip while trimming neighboring clip edges',
    icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
  },
  {
    id: 'pen',
    label: 'Pen Tool',
    shortcut: 'P',
    description: 'Add and drag Volume (dB) and Opacity (%) keyframes on clips',
    icon: <PenTool className="h-3.5 w-3.5" />,
  },
  {
    id: 'hand',
    label: 'Hand Tool',
    shortcut: 'H',
    description: 'Drag to pan timeline view horizontally and vertically',
    icon: <Hand className="h-3.5 w-3.5" />,
  },
  {
    id: 'zoom',
    label: 'Zoom Tool',
    shortcut: 'Z',
    description: 'Click to zoom in, Alt+Click to zoom out, drag box to zoom range',
    icon: <Search className="h-3.5 w-3.5" />,
  },
  {
    id: 'type',
    label: 'Type Tool',
    shortcut: 'T',
    description: 'Click timeline or monitor to add movable Title Graphic on V3',
    icon: <Type className="h-3.5 w-3.5" />,
  },
];

export function PremiereToolsPanel({
  activeTool,
  disabled = false,
  onSelectTool,
}: PremiereToolsPanelProps) {
  return (
    <aside
      aria-label="Premiere Tools Panel"
      className="flex w-[34px] shrink-0 flex-col items-center gap-[2px] overflow-y-auto border-r border-[#2b2b2b] bg-[#212121] py-1"
    >
      {PREMIERE_TOOLS.map((tool) => {
        const isTrackTool = tool.id === 'track_forward';
        const isBackwardActive = isTrackTool && activeTool === 'track_backward';
        const isActive =
          activeTool === tool.id || (tool.altId ? activeTool === tool.altId : false);

        const handleClick = (e: React.MouseEvent) => {
          if (isTrackTool) {
            if (e.shiftKey || activeTool === 'track_forward') {
              onSelectTool(activeTool === 'track_backward' ? 'track_forward' : 'track_backward');
              return;
            }
          }
          onSelectTool(tool.id);
        };

        const handleContextMenu = (e: React.MouseEvent) => {
          if (!isTrackTool) return;
          e.preventDefault();
          onSelectTool(activeTool === 'track_backward' ? 'track_forward' : 'track_backward');
        };

        const renderedIcon = isBackwardActive ? (
          <ArrowLeftToLine className="h-3.5 w-3.5" />
        ) : (
          tool.icon
        );

        const activeLabel = isBackwardActive
          ? 'Track Select Backward Tool (Shift+A)'
          : `${tool.label} (${tool.shortcut})`;

        return (
          <button
            key={tool.id}
            type="button"
            disabled={disabled && tool.id !== 'select' && tool.id !== 'hand' && tool.id !== 'zoom'}
            onClick={handleClick}
            onContextMenu={handleContextMenu}
            title={`${activeLabel}\n${tool.description}`}
            data-tool-id={isBackwardActive ? 'track_backward' : tool.id}
            className={`group relative flex h-[21px] w-[24px] shrink-0 items-center justify-center rounded-[2px] transition ${
              isActive
                ? 'bg-[#2680EB] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]'
                : 'text-[#a8a8a8] hover:bg-[#323232] hover:text-white'
            } disabled:opacity-30`}
          >
            {renderedIcon}
            {/* Subtle corner triangle on Track Select indicating Forward/Backward alternate mode */}
            {isTrackTool && (
              <span
                className={`pointer-events-none absolute right-[2px] bottom-[2px] h-0 w-0 border-r-[4px] border-b-[4px] border-l-0 border-t-0 border-r-transparent ${
                  isActive ? 'border-b-white/90' : 'border-b-[#787878]'
                }`}
                style={{ transform: 'rotate(90deg)' }}
              />
            )}
          </button>
        );
      })}
    </aside>
  );
}
