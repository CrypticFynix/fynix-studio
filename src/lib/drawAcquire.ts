import { emptyAcquire, nextAcquire, type AcquireState, type DrawRef } from '../core/drawSnap.ts'

let acquire: AcquireState = emptyAcquire()

export function acquiredRefs(): DrawRef[] {
  return acquire.points
}

export function trackAcquire(hover: DrawRef | null, now = performance.now()) {
  acquire = nextAcquire(acquire, hover, now)
  return acquire
}

export function clearAcquired() {
  acquire = emptyAcquire()
}
