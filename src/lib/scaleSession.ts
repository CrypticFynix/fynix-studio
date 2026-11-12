import type { ScaleMode } from '../core/scaleSelection.ts'
import type { Vec3 } from '../core/types.ts'

export type ScaleLock = 'x' | 'y' | 'z' | null

type Session = {
  active: boolean
  dragging: boolean
  factor: number
  lock: ScaleLock
  mode: ScaleMode
  label: string
  pivot: Vec3 | null
}

let session: Session = { active: false, dragging: false, factor: 1, lock: null, mode: 'uniform', label: 'Scale', pivot: null }
const listeners = new Set<() => void>()
let armNonce = 0

function emit() {
  for (const listener of listeners) listener()
}

export function scaleState() {
  return session
}

export function subscribeScale(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function scaleArmNonce() {
  return armNonce
}

export function armScale() {
  armNonce += 1
  session = { active: true, dragging: false, factor: 1, lock: null, mode: 'uniform', label: 'Scale', pivot: null }
  emit()
  return armNonce
}

export function noteScaleDrag(next: Partial<Session>) {
  session = { ...session, ...next, active: true, dragging: next.dragging ?? true }
  emit()
}

export function toggleScaleLock(axis: 'x' | 'y' | 'z') {
  if (!session.active) return
  session = { ...session, lock: session.lock === axis ? null : axis }
  emit()
}

export function cancelScale() {
  if (!session.active) return false
  session = { active: false, dragging: false, factor: 1, lock: null, mode: 'uniform', label: 'Scale', pivot: null }
  emit()
  return true
}

export function finishScale() {
  session = { active: false, dragging: false, factor: 1, lock: null, mode: 'uniform', label: 'Scale', pivot: null }
  emit()
}

export function isScaling() {
  return session.active
}
