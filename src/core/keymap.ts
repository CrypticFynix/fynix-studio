export type ActionId =
  | 'translate'
  | 'rotate'
  | 'scale'
  | 'toggleObjectEdit'
  | 'drawMode'
  | 'finishStroke'
  | 'selectAuto'
  | 'selectVertex'
  | 'selectEdge'
  | 'selectFace'
  | 'extrude'
  | 'fill'
  | 'frameSelection'
  | 'viewMode'
  | 'delete'
  | 'duplicate'
  | 'group'
  | 'selectAll'
  | 'undo'
  | 'redo'
  | 'focusPrompt'
  | 'showShortcuts'
  | 'preferences'
  | 'cancel'
  | 'constrain'
  | 'bevel'
  | 'chamfer'
  | 'loopCut'
  | 'inset'
  | 'knife'
  | 'subdivide'
  | 'merge'
  | 'dissolve'
  | 'bridge'
  | 'flipNormals'
  | 'revolve'

export type Chord = {
  key: string
  /** Ctrl on Windows and Linux, Command on macOS. */
  mod: boolean
  shift: boolean
  alt: boolean
}

export type Keymap = Record<ActionId, Chord | null>

export type KeyEventLike = {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export const ACTION_IDS: ActionId[] = [
  'translate',
  'rotate',
  'scale',
  'toggleObjectEdit',
  'drawMode',
  'finishStroke',
  'selectAuto',
  'selectVertex',
  'selectEdge',
  'selectFace',
  'extrude',
  'fill',
  'frameSelection',
  'viewMode',
  'delete',
  'duplicate',
  'group',
  'selectAll',
  'undo',
  'redo',
  'focusPrompt',
  'showShortcuts',
  'preferences',
  'cancel',
  'constrain',
  'bevel',
  'chamfer',
  'loopCut',
  'inset',
  'knife',
  'subdivide',
  'merge',
  'dissolve',
  'bridge',
  'flipNormals',
  'revolve',
]

export const ACTION_LABELS: Record<ActionId, string> = {
  translate: 'Move',
  rotate: 'Rotate',
  scale: 'Scale',
  toggleObjectEdit: 'Toggle Object and Edit',
  drawMode: 'Draw mode',
  finishStroke: 'Finish the stroke or confirm extrude',
  selectAuto: 'Edit: auto',
  selectVertex: 'Edit: vertex',
  selectEdge: 'Edit: edge',
  selectFace: 'Edit: face',
  extrude: 'Extrude the selected face',
  fill: 'Fill',
  frameSelection: 'Frame the selection',
  viewMode: 'Cycle view mode',
  delete: 'Delete',
  duplicate: 'Duplicate',
  group: 'Group',
  selectAll: 'Select all',
  undo: 'Undo',
  redo: 'Redo',
  focusPrompt: 'Focus the prompt',
  showShortcuts: 'Show shortcuts',
  preferences: 'Preferences',
  cancel: 'Cancel stroke, extrude, scale, or clear selection',
  constrain: 'Set distance',
  bevel: 'Bevel',
  chamfer: 'Chamfer',
  loopCut: 'Loop cut',
  inset: 'Inset or outset',
  knife: 'Knife',
  subdivide: 'Subdivide',
  merge: 'Merge vertices',
  dissolve: 'Dissolve',
  bridge: 'Bridge',
  flipNormals: 'Flip normals',
  revolve: 'Revolve a profile',
}

const chord = (key: string, mod = false, shift = false, alt = false): Chord => ({ key, mod, shift, alt })

export function defaultKeymap(): Keymap {
  return {
    translate: chord('t'),
    rotate: chord('r'),
    scale: chord('s'),
    toggleObjectEdit: chord('Tab'),
    drawMode: chord('d'),
    finishStroke: chord('Enter'),
    selectAuto: chord('1'),
    selectVertex: chord('2'),
    selectEdge: chord('3'),
    selectFace: chord('4'),
    extrude: chord('e'),
    fill: chord('f'),
    frameSelection: chord('Home'),
    viewMode: chord('z'),
    delete: chord('Delete'),
    duplicate: chord('d', true),
    group: chord('g', true),
    selectAll: chord('a'),
    undo: chord('z', true),
    redo: chord('z', true, true),
    focusPrompt: chord('/'),
    showShortcuts: chord('?', false, true),
    preferences: chord(',', true),
    cancel: chord('Escape'),
    constrain: chord('c'),
    bevel: chord('b'),
    chamfer: chord('n'),
    loopCut: chord('l'),
    inset: chord('i'),
    knife: chord('k'),
    subdivide: chord('u'),
    merge: chord('m'),
    dissolve: chord('x'),
    bridge: chord('j'),
    flipNormals: chord('q'),
    revolve: chord('v'),
  }
}

export function chordFromEvent(event: KeyEventLike): Chord | null {
  const raw = event.key
  if (raw === 'Control' || raw === 'Shift' || raw === 'Alt' || raw === 'Meta') return null
  const key = raw.length === 1 ? raw.toLowerCase() : raw
  return { key, mod: event.ctrlKey || event.metaKey, shift: event.shiftKey, alt: event.altKey }
}

export function chordsEqual(a: Chord | null, b: Chord | null) {
  if (!a || !b) return a === b
  return a.key === b.key && a.mod === b.mod && a.shift === b.shift && a.alt === b.alt
}

export function formatChord(chordValue: Chord | null) {
  if (!chordValue) return 'Unbound'
  const parts: string[] = []
  if (chordValue.mod) parts.push('Ctrl/Cmd')
  if (chordValue.alt) parts.push('Alt')
  if (chordValue.shift) parts.push('Shift')
  parts.push(chordValue.key.length === 1 ? chordValue.key.toUpperCase() : chordValue.key)
  return parts.join('+')
}

export const SELECT_ALL_ALTERNATE: Chord = chord('a', true)

export function matchAction(event: KeyEventLike, keymap: Keymap): ActionId | null {
  const pressed = chordFromEvent(event)
  if (!pressed) return null
  for (const id of ACTION_IDS) {
    if (chordsEqual(keymap[id], pressed)) return id
  }
  if (chordsEqual(SELECT_ALL_ALTERNATE, pressed) && keymap.selectAll) return 'selectAll'
  return null
}

export function conflictFor(keymap: Keymap, action: ActionId, next: Chord | null): ActionId | null {
  if (!next) return null
  for (const id of ACTION_IDS) {
    if (id !== action && chordsEqual(keymap[id], next)) return id
  }
  return null
}

export function applyRebind(keymap: Keymap, action: ActionId, next: Chord | null, resolution: 'replace' | 'swap'): Keymap {
  const updated: Keymap = { ...keymap, [action]: next }
  const other = conflictFor(keymap, action, next)
  if (!other) return updated
  updated[other] = resolution === 'swap' ? keymap[action] : null
  return updated
}

export function resetAction(keymap: Keymap, action: ActionId): Keymap {
  return { ...keymap, [action]: defaultKeymap()[action] }
}

export function resetAllKeymap(): Keymap {
  return defaultKeymap()
}
