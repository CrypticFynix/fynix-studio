import type { Uv } from './drawPlane.ts'

export const GRID_SIZE_PRESETS = [0.25, 0.5, 1, 2, 5, 10] as const

/** Snap `value` onto the lattice `phase + k * step`. */
export function snapToLattice(value: number, step: number, phase = 0) {
  if (!(step > 0)) return value
  return phase + Math.round((value - phase) / step) * step
}

/**
 * Phase of the lattice line nearest the coordinate origin, given a plane origin
 * that sits `offset` away from a world-grid zero. Lines stay on the visible grid.
 */
export function latticePhase(offset: number, step: number) {
  if (!(step > 0)) return 0
  let mod = ((-offset % step) + step) % step
  if (mod > step / 2) mod -= step
  return mod
}

/** GridHelper size and division count whose cells are exactly `step` and whose center is a crossing. */
export function drawGridSpec(extent: number, step: number) {
  const safe = Math.max(step, 0.01)
  const minSize = Math.max(extent * 2, safe * 8)
  let divisions = Math.ceil(minSize / safe)
  if (divisions % 2 === 1) divisions += 1
  divisions = Math.max(2, divisions)
  return { size: divisions * safe, divisions, cell: safe }
}

export function xzSnapPhase(origin: { x: number; z: number }, step: number): Uv {
  return { u: latticePhase(origin.x, step), v: latticePhase(origin.z, step) }
}
