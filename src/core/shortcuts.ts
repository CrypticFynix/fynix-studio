import type { SelectionMode, TransformMode } from './types.ts'

export function transformModeForKey(key: string): TransformMode | null {
  if (key === 't') return 'translate'
  if (key === 'r') return 'rotate'
  if (key === 's') return 'scale'
  return null
}

/** Edit-mode filters, in toolbar order. Object/Edit is Tab, not a number key. */
export function selectionModeForKey(key: string): SelectionMode | null {
  if (key === '1') return 'auto'
  if (key === '2') return 'vertex'
  if (key === '3') return 'edge'
  if (key === '4') return 'face'
  return null
}

/** Middle drag orbits. Shift is handled by OrbitControls, which turns a rotate-drag into a pan. */
export function middleDragAction(shiftKey: boolean): 'rotate' | 'pan' {
  return shiftKey ? 'pan' : 'rotate'
}
