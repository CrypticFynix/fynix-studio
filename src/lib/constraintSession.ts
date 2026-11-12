import type { ConstraintTarget } from '../core/constraint.ts'

export type ConstraintPhase = 'idle' | 'pick' | 'input'

type Session = {
  phase: ConstraintPhase
  first: ConstraintTarget | null
  second: ConstraintTarget | null
  distance: number
}

let session: Session = { phase: 'idle', first: null, second: null, distance: 0 }
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function constraintState() {
  return session
}

export function subscribeConstraint(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function armConstraint(preset?: { first: ConstraintTarget; second: ConstraintTarget; distance: number }) {
  session = preset
    ? { phase: 'input', first: preset.first, second: preset.second, distance: preset.distance }
    : { phase: 'pick', first: null, second: null, distance: 0 }
  emit()
}

export function setConstraintAnchor(target: ConstraintTarget) {
  session = { phase: 'pick', first: target, second: null, distance: 0 }
  emit()
}

export function setConstraintPair(first: ConstraintTarget, second: ConstraintTarget, distance: number) {
  session = { phase: 'input', first, second, distance }
  emit()
}

export function cancelConstraint() {
  if (session.phase === 'idle') return false
  session = { phase: 'idle', first: null, second: null, distance: 0 }
  emit()
  return true
}

export function isConstraining() {
  return session.phase !== 'idle'
}
