import type { TransformMode, Vec3 } from './types.ts'

export function pivotMarkerVisible(input: {
  selected: boolean
  transformMode: TransformMode
  editingPivot: boolean
  pivot?: Vec3
}) {
  if (!input.selected) return false
  if (input.transformMode === 'rotate' || input.editingPivot) return true
  return false
}
