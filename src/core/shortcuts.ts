import type { SelectionMode, TransformMode } from './types.ts'

export function transformModeForKey(key: string): TransformMode | null {
  if (key === 't') return 'translate'
  if (key === 'r') return 'rotate'
  if (key === 's') return 'scale'
  return null
}

export function selectionModeForKey(key: string): SelectionMode | null {
  if (key === '1') return 'object'
  if (key === '2') return 'auto'
  if (key === '3') return 'vertex'
  if (key === '4') return 'edge'
  if (key === '5') return 'face'
  return null
}

/** Middle drag orbits. Shift is handled by OrbitControls, which turns a rotate-drag into a pan. */
export function middleDragAction(shiftKey: boolean): 'rotate' | 'pan' {
  return shiftKey ? 'pan' : 'rotate'
}
