import type { AxisLock } from '../core/transformGesture.ts'

export type TransformGesture = {
  active: boolean
  kind: 'translate' | 'rotate'
  lock: AxisLock
  typed: string
  value: number
  label: string
}

const idle = (): TransformGesture => ({ active: false, kind: 'translate', lock: null, typed: '', value: 0, label: '' })

let state = idle()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function transformGesture() {
  return state
}

export function subscribeTransformGesture(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function armTransformGesture(kind: 'translate' | 'rotate') {
  state = { active: true, kind, lock: null, typed: '', value: 0, label: kind === 'rotate' ? 'Rotate' : 'Move' }
  emit()
}

export function updateTransformGesture(patch: Partial<TransformGesture>) {
  if (!state.active) return
  state = { ...state, ...patch }
  emit()
}

export function cancelTransformGesture() {
  if (!state.active) return false
  state = idle()
  emit()
  return true
}

export function isTransformGestureActive() {
  return state.active
}
