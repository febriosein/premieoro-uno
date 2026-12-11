/**
 * Premiere Pro keyboard map used by the app (the Keyboard Shortcuts panel, menus and tooltips).
 * Keys are written the way Premiere shows them on Windows.
 */

export type EditCommandId =
  | 'add_edit'
  | 'add_edit_all'
  | 'lift'
  | 'extract'
  | 'ripple_trim_prev'
  | 'ripple_trim_next'
  | 'go_prev_edit'
  | 'go_next_edit'
  | 'go_prev_edit_any'
  | 'go_next_edit_any'
  | 'go_start'
  | 'go_end'
  | 'go_in'
  | 'go_out'
  | 'next_marker'
  | 'prev_marker'
  | 'select_at_playhead'
  | 'select_all'
  | 'deselect_all'
  | 'mark_clip'
  | 'nudge_left'
  | 'nudge_right'
  | 'nudge_left_5'
  | 'nudge_right_5'
  | 'speed_duration'
  | 'toggle_link'
  | 'expand_tracks'
  | 'minimize_tracks'
  | 'paste_insert'
  | 'shortcuts';

export interface ShortcutEntry {
  keys: string;
  label: string;
  /** Extra help shown under the label in the Keyboard Shortcuts panel. */
  hint?: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

export const EDIT_COMMAND_KEYS: Record<EditCommandId, string> = {
  add_edit: 'Ctrl+K',
  add_edit_all: 'Ctrl+Shift+K',
  lift: ';',
  extract: "'",
  ripple_trim_prev: 'Q',
  ripple_trim_next: 'W',
  go_prev_edit: '↑',
  go_next_edit: '↓',
  go_prev_edit_any: 'Shift+↑',
  go_next_edit_any: 'Shift+↓',
  go_start: 'Home',
  go_end: 'End',
  go_in: 'Shift+I',
  go_out: 'Shift+O',
  next_marker: 'Shift+M',
  prev_marker: 'Ctrl+Shift+M',
  select_at_playhead: 'D',
  select_all: 'Ctrl+A',
  deselect_all: 'Ctrl+Shift+A',
  mark_clip: 'X',
  nudge_left: 'Alt+←',
  nudge_right: 'Alt+→',
  nudge_left_5: 'Alt+Shift+←',
  nudge_right_5: 'Alt+Shift+→',
  speed_duration: 'Ctrl+R',
  toggle_link: 'Ctrl+L',
  expand_tracks: 'Shift+=',
  minimize_tracks: 'Shift+-',
  paste_insert: 'Ctrl+Shift+V',
  shortcuts: '?',
};

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Tools',
    items: [
      { keys: 'V', label: 'Selection Tool' },
      { keys: 'A / Shift+A', label: 'Track Select Forward / Backward' },
      { keys: 'B', label: 'Ripple Edit Tool' },
      { keys: 'N', label: 'Rolling Edit Tool' },
      { keys: 'R', label: 'Rate Stretch Tool' },
      { keys: 'C', label: 'Razor Tool', hint: 'Shift+click cuts every unlocked track' },
      { keys: 'Y / U', label: 'Slip / Slide Tool' },
      { keys: 'P', label: 'Pen Tool', hint: 'Shift+P cycles Pen → Rectangle → Ellipse' },
      { keys: 'H / Z', label: 'Hand / Zoom Tool' },
      { keys: 'T', label: 'Type Tool' },
    ],
  },
  {
    title: 'Playback & Navigation',
    items: [
      { keys: 'Space', label: 'Play / Stop' },
      { keys: 'J / K / L', label: 'Shuttle reverse / stop / forward', hint: 'Press J or L again to go faster' },
      { keys: '← / →', label: 'Step back / forward one frame', hint: 'Shift = one second' },
      { keys: '↑ / ↓', label: 'Previous / next edit point (targeted tracks)' },
      { keys: 'Shift+↑ / Shift+↓', label: 'Previous / next edit point (any track)' },
      { keys: 'Home / End', label: 'Go to sequence start / end' },
      { keys: 'Shift+I / Shift+O', label: 'Go to In / Out point' },
      { keys: 'Shift+M / Ctrl+Shift+M', label: 'Next / previous marker' },
    ],
  },
  {
    title: 'Marking',
    items: [
      { keys: 'I / O', label: 'Mark In / Out' },
      { keys: 'X', label: 'Mark Clip', hint: 'In/Out around the clip under the playhead' },
      { keys: 'Alt+X', label: 'Clear In and Out' },
      { keys: 'M', label: 'Add Marker' },
    ],
  },
  {
    title: 'Editing',
    items: [
      { keys: 'Ctrl+K', label: 'Add Edit', hint: 'Cuts selected clips, else the targeted tracks' },
      { keys: 'Ctrl+Shift+K', label: 'Add Edit to All Tracks' },
      { keys: 'Q / W', label: 'Ripple Trim Previous / Next Edit to Playhead' },
      { keys: ';', label: 'Lift', hint: 'Removes In→Out from targeted tracks, leaves a gap' },
      { keys: "'", label: 'Extract', hint: 'Removes In→Out and closes the gap' },
      { keys: 'Delete', label: 'Clear (lift) selected clips' },
      { keys: 'Shift+Delete', label: 'Ripple Delete selected clips' },
      { keys: 'Alt+← / Alt+→', label: 'Nudge clip one frame', hint: 'Alt+Shift = five frames' },
      { keys: 'Ctrl+R', label: 'Speed / Duration…' },
      { keys: 'Shift+E', label: 'Enable / Disable clip' },
      { keys: 'Ctrl+L', label: 'Link / Unlink' },
      {
        keys: 'Ctrl+D / Ctrl+Shift+D',
        label: 'Apply default video / audio transition',
        hint: 'Pick the defaults in Effects → Set as Default',
      },
      { keys: 'Delete (Effect Controls)', label: 'Remove the selected effect', hint: 'Click an effect name first' },
    ],
  },
  {
    title: 'Selection & Clipboard',
    items: [
      { keys: 'D', label: 'Select clip at playhead' },
      { keys: 'Ctrl+A / Ctrl+Shift+A', label: 'Select all / Deselect all' },
      { keys: 'Ctrl+C / Ctrl+X', label: 'Copy / Cut' },
      { keys: 'Ctrl+V', label: 'Paste (overwrite)' },
      { keys: 'Ctrl+Shift+V', label: 'Paste Insert', hint: 'Pushes later clips to the right' },
      { keys: 'Ctrl+Alt+V', label: 'Paste Attributes…' },
      { keys: 'Ctrl+Z / Ctrl+Y', label: 'Undo / Redo' },
    ],
  },
  {
    title: 'Timeline Mouse',
    items: [
      { keys: 'Drag', label: 'Move clip — overwrites what it lands on' },
      { keys: 'Ctrl+Drag', label: 'Insert — pushes clips to the right' },
      { keys: 'Alt+Drag', label: 'Duplicate clip' },
      { keys: 'Shift+Click', label: 'Add / remove clip from selection' },
      { keys: 'Alt+Wheel / Ctrl+Wheel', label: 'Zoom timeline' },
      { keys: 'Double-click track name', label: 'Rename track' },
    ],
  },
  {
    title: 'View',
    items: [
      { keys: '= / -', label: 'Zoom timeline in / out' },
      { keys: '\\', label: 'Zoom to sequence' },
      { keys: 'Shift+= / Shift+-', label: 'Expand / minimize all tracks' },
      { keys: 'S', label: 'Snap in Timeline' },
      { keys: '?', label: 'Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Project & Export',
    items: [
      { keys: 'Ctrl+I', label: 'Import media' },
      { keys: 'Ctrl+M', label: 'Export media' },
    ],
  },
];
