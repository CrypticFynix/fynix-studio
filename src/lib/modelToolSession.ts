import type { Vec3 } from '../core/types.ts'

export type ModelToolName = 'bevel' | 'chamfer' | 'loopCut' | 'inset' | 'knife' | 'subdivide' | 'merge'

export type ModelToolState = {
  tool: ModelToolName | null
  width: number
  segments: number
  profile: number
  cuts: number
  slide: number
  thickness: number
  depth: number
  outset: boolean
  individual: boolean
  edge: number | null
  sliding: boolean
  points: Vec3[]
  mergeMode: 'center' | 'first' | 'last' | 'distance'
  threshold: number
}

const idle = (): ModelToolState => ({
  tool: null,
  width: 0.1,
  segments: 3,
  profile: 0.65,
  cuts: 1,
  slide: 0.5,
  thickness: 0.12,
  depth: 0,
  outset: false,
  individual: true,
  edge: null,
  sliding: false,
  points: [],
  mergeMode: 'center',
  threshold: 0.01,
})

let state = idle()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function modelToolState() {
  return state
}

export function subscribeModelTool(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function armModelTool(tool: ModelToolName) {
  if (state.tool === tool) {
    state = idle()
    emit()
    return
  }
  state = { ...idle(), tool, segments: tool === 'chamfer' ? 1 : 3, profile: tool === 'chamfer' ? 0 : 0.65 }
  emit()
}

export function updateModelTool(patch: Partial<ModelToolState>) {
  if (!state.tool) return
  state = { ...state, ...patch }
  emit()
}

export function cancelModelTool() {
  if (!state.tool) return false
  state = idle()
  emit()
  return true
}

export function isModelToolActive() {
  return state.tool != null
}
