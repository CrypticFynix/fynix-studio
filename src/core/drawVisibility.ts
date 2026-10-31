import type { EditorMode, ViewMode } from './types.ts'

/** Committed strokes stay on screen in Draw mode, drawn as edges over the shaded mesh. */
export function showCommittedDrawEdges(editorMode: EditorMode) {
  return editorMode === 'draw'
}

/** Object mode in Solid shading still draws mesh edges, depth-tested so hidden ones stay hidden. */
export function showSolidObjectEdges(editorMode: EditorMode, viewMode: ViewMode) {
  return editorMode === 'object' && viewMode === 'solid'
}

/** Solid and Rendered hide markers that sit behind faces. Wireframe stays see-through. */
export function markerUsesDepthTest(viewMode: ViewMode) {
  return viewMode !== 'wireframe'
}

export const VIEW_MODES = ['wireframe', 'solid', 'rendered'] as const

export function nextViewMode(mode: ViewMode): ViewMode {
  const index = VIEW_MODES.indexOf(mode)
  return VIEW_MODES[(index + 1) % VIEW_MODES.length]
}
