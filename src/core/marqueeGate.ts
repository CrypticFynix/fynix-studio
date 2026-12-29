import type { EditorMode } from './types.ts'

export type MarqueeGateInput = {
  editorMode: EditorMode
  selectTool: 'click' | 'loop'
  selectArmed: boolean
  hasSelection: boolean
  modelToolActive: boolean
  extruding: boolean
  scaling: boolean
  transforming: boolean
  revolving: boolean
  constraining: boolean
}

/** Marquee starts from a background drag only in the neutral Select tool with an empty selection. */
export function marqueeAllowed(input: MarqueeGateInput) {
  if (input.editorMode === 'draw') return false
  if (input.selectTool !== 'click' || !input.selectArmed) return false
  if (input.hasSelection) return false
  if (input.modelToolActive || input.extruding || input.scaling || input.transforming || input.revolving || input.constraining) return false
  return true
}

export function selectionBlocksMarquee(editorMode: EditorMode, selectionCount: number, subSelectionCount: number) {
  if (editorMode === 'edit') return subSelectionCount > 0
  return selectionCount > 0
}
