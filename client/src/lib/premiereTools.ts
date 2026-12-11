import type { PremiereToolId } from '../types/sequence';

export interface PremiereToolInfo {
  id: PremiereToolId;
  label: string;
  /** Keyboard shortcut as shown in Premiere ('' when the tool has none of its own). */
  shortcut: string;
  /** One line for the tool tip. */
  description: string;
  /** Short how-to shown in the timeline hint bar while the tool is active. */
  hint: string;
}

export const PREMIERE_TOOL_INFO: Record<PremiereToolId, PremiereToolInfo> = {
  select: {
    id: 'select',
    label: 'Selection Tool',
    shortcut: 'V',
    description: 'Select, move and trim clips',
    hint: 'Drag a clip to move it (overwrites what it lands on) · Ctrl+drag = insert · Alt+drag = duplicate · drag an edge to trim · drag empty space to marquee-select',
  },
  track_forward: {
    id: 'track_forward',
    label: 'Track Select Forward Tool',
    shortcut: 'A',
    description: 'Select a clip and everything after it',
    hint: 'Click a clip to select it and every clip after it, then drag to shift them together · Shift+click = this track only',
  },
  track_backward: {
    id: 'track_backward',
    label: 'Track Select Backward Tool',
    shortcut: 'Shift+A',
    description: 'Select a clip and everything before it',
    hint: 'Click a clip to select it and every clip before it, then drag to shift them together · Shift+click = this track only',
  },
  ripple: {
    id: 'ripple',
    label: 'Ripple Edit Tool',
    shortcut: 'B',
    description: 'Trim an edge and close or push the gap',
    hint: 'Drag a clip edge: later clips follow so no gap is left (Q / W ripple-trim to the playhead)',
  },
  rolling: {
    id: 'rolling',
    label: 'Rolling Edit Tool',
    shortcut: 'N',
    description: 'Move a cut between two clips',
    hint: 'Drag the cut between two touching clips: one gets longer, the other shorter, total length stays the same',
  },
  rate_stretch: {
    id: 'rate_stretch',
    label: 'Rate Stretch Tool',
    shortcut: 'R',
    description: 'Change speed by stretching a clip',
    hint: 'Drag a clip edge to make it longer (slower) or shorter (faster), 25%–400% · Ctrl+R opens Speed/Duration',
  },
  razor: {
    id: 'razor',
    label: 'Razor Tool',
    shortcut: 'C',
    description: 'Cut a clip in two',
    hint: 'Click a clip to cut it at that point · Shift+click cuts every unlocked track · Ctrl+K cuts at the playhead',
  },
  slip: {
    id: 'slip',
    label: 'Slip Tool',
    shortcut: 'Y',
    description: 'Change which part of the source a clip shows',
    hint: 'Drag a clip left/right to change its In and Out in the source without moving it on the timeline',
  },
  slide: {
    id: 'slide',
    label: 'Slide Tool',
    shortcut: 'U',
    description: 'Move a clip between its neighbours',
    hint: 'Drag a clip: it moves while the clips on either side are trimmed to keep the total length',
  },
  pen: {
    id: 'pen',
    label: 'Pen Tool',
    shortcut: 'P',
    description: 'Add and move keyframes on clips',
    hint: 'Click the line on a clip to add an Opacity (video) or Volume (audio) keyframe · drag a keyframe to change it · Alt+click deletes',
  },
  rectangle: {
    id: 'rectangle',
    label: 'Rectangle Tool',
    shortcut: '',
    description: 'Draw a rectangle shape graphic',
    hint: 'Drag in the Program Monitor to draw a rectangle (or click a video track) — it is added as a graphic clip at the playhead',
  },
  ellipse: {
    id: 'ellipse',
    label: 'Ellipse Tool',
    shortcut: '',
    description: 'Draw an ellipse shape graphic',
    hint: 'Drag in the Program Monitor to draw an ellipse (or click a video track) — it is added as a graphic clip at the playhead',
  },
  hand: {
    id: 'hand',
    label: 'Hand Tool',
    shortcut: 'H',
    description: 'Scroll the timeline',
    hint: 'Drag anywhere in the timeline to scroll it',
  },
  zoom: {
    id: 'zoom',
    label: 'Zoom Tool',
    shortcut: 'Z',
    description: 'Zoom the timeline',
    hint: 'Click to zoom in · Alt+click to zoom out · drag a box to zoom to that range (= / - and \\ also zoom)',
  },
  type: {
    id: 'type',
    label: 'Type Tool',
    shortcut: 'T',
    description: 'Add a text graphic',
    hint: 'Click the timeline or the Program Monitor to add a title, then edit it in Effect Controls',
  },
};

/** Premiere's toolbar groups: one button per group, the other tools sit in its flyout. */
export const PREMIERE_TOOL_GROUPS: PremiereToolId[][] = [
  ['select'],
  ['track_forward', 'track_backward'],
  ['ripple', 'rolling', 'rate_stretch'],
  ['razor'],
  ['slip', 'slide'],
  ['pen', 'rectangle', 'ellipse'],
  ['hand', 'zoom'],
  ['type'],
];

export function getToolGroup(tool: PremiereToolId): PremiereToolId[] {
  return PREMIERE_TOOL_GROUPS.find((g) => g.includes(tool)) ?? [tool];
}
