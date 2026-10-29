import type { TransformMode } from '../core/types.ts'

const HIDDEN: Record<TransformMode, readonly string[]> = {
  translate: ['XY', 'YZ', 'XZ'],
  rotate: ['E', 'XYZE'],
  scale: ['XY', 'YZ', 'XZ'],
}

const KEPT: Record<TransformMode, readonly string[]> = {
  translate: ['X', 'Y', 'Z', 'XYZ'],
  rotate: ['X', 'Y', 'Z'],
  scale: ['X', 'Y', 'Z', 'XYZX', 'XYZY', 'XYZZ'],
}

/** Handles removed from the viewport gizmo, and the handles that stay. */
export function gizmoHandlePolicy(mode: TransformMode) {
  return { hidden: HIDDEN[mode], kept: KEPT[mode] }
}

export function isHiddenGizmoHandle(mode: TransformMode, name: string) {
  return HIDDEN[mode].includes(name)
}

/** White end boxes whose axis name contains XYZ. TransformControls scales all three axes for those. */
export function isUniformScaleHandle(name: string) {
  return name === 'XYZX' || name === 'XYZY' || name === 'XYZZ'
}
