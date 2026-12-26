import type { EditorMode } from './types.ts'

export type MarqueeGateInput = {
  editorMode: EditorMode
  selectTool: 'click' | 'box' | 'loop'
  selectArmed: boolean
  modelToolActive: boolean
  extruding: boolean
  scaling: boolean
  transforming: boolean
  revolving: boolean
  constraining: boolean
}

/** Marquee starts from a background drag only for Select or Box Select. */
export function marqueeAllowed(input: MarqueeGateInput) {
  if (input.editorMode === 'draw') return false
  if (input.modelToolActive || input.extruding || input.scaling || input.transforming || input.revolving || input.constraining) return false
  return input.selectTool === 'box' || input.selectArmed
}
