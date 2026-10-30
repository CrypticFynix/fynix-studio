import type { AppState, EditorMode } from './types.ts'

/** Remember Object or Edit, then enter Draw without touching the camera. */
export function enterDrawMode(state: AppState) {
  if (state.view.editorMode !== 'draw') {
    state.view.drawReturnMode = state.view.editorMode === 'edit' ? 'edit' : 'object'
  }
  state.view.editorMode = 'draw'
}

/**
 * Middle-drag orbits. Shift, Ctrl, and Meta turn that button into a pan in OrbitControls,
 * and a pan stays in Draw mode.
 */
export function orbitGestureExitsDraw(
  editorMode: EditorMode,
  modifiers: { shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean },
) {
  if (editorMode !== 'draw') return false
  return !(modifiers.shiftKey || modifiers.ctrlKey || modifiers.metaKey)
}

/** Orbit leaves Draw for the mode that was active before it. Callers must not move the camera back. */
export function drawModeAfterOrbit(state: AppState): 'object' | 'edit' {
  if (state.view.drawReturnMode === 'edit' && state.view.editTargetId && state.scene.objects[state.view.editTargetId]?.mesh) {
    return 'edit'
  }
  return 'object'
}
