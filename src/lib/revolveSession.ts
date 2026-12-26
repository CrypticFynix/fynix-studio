import type { Vec3 } from '../core/types.ts'

export type RevolveSession = {
  active: boolean
  profile: Vec3[]
  axisA: Vec3 | null
  axisB: Vec3 | null
  axis: 'x' | 'y' | 'z' | 'edge'
  angle: number
  steps: number
  capEnds: boolean
  flipNormals: boolean
  mergeAxis: boolean
}

const idle = (): RevolveSession => ({
  active: false,
  profile: [],
  axisA: null,
  axisB: null,
  axis: 'y',
  angle: 360,
  steps: 32,
  capEnds: true,
  flipNormals: false,
  mergeAxis: true,
})

let state = idle()
const listeners = new Set<() => void>()

function publish() {
  for (const listener of listeners) listener()
}

export function revolveSession() {
  return state
}

export function subscribeRevolve(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function beginRevolve(profile: Vec3[] = []) {
  state = { ...idle(), active: true, profile }
  publish()
}

export function updateRevolve(patch: Partial<RevolveSession>) {
  state = { ...state, ...patch }
  publish()
}

export function cancelRevolve() {
  state = idle()
  publish()
}

export function isRevolveActive() {
  return state.active
}
