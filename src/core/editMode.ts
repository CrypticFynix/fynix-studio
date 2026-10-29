import type { EditorMode, SelectionMode } from './types.ts'

/** Sub-object tools and Extrude are visible only while Edit mode is active. */
export function subObjectToolsVisible(editorMode: EditorMode) {
  return editorMode === 'edit'
}

/**
 * Candidate markers are independent of whether a vertex, edge, or face is selected.
 * Auto shows both. Face keeps edge markers so polygon boundaries stay visible.
 */
export function markerVisibility(editorMode: EditorMode, selectionMode: SelectionMode) {
  if (editorMode !== 'edit') return { vertices: false, edges: false }
  return {
    vertices: selectionMode === 'vertex' || selectionMode === 'auto',
    edges: selectionMode === 'edge' || selectionMode === 'auto' || selectionMode === 'face',
  }
}
