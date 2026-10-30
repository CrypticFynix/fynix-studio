import type { SceneState, SubSelection } from './types.ts'

export function replaceSubSelection(scene: SceneState, item: SubSelection | null) {
  scene.subSelection = item
  scene.subSelections = item ? [item] : []
}

/** Shift-click. A different kind or object starts a new set. The same element toggles off. */
export function toggleSubSelection(scene: SceneState, item: SubSelection) {
  const current = scene.subSelections ?? []
  const sameSet = current.length > 0 && current.every((entry) => entry.objectId === item.objectId && entry.kind === item.kind)
  if (!sameSet) {
    replaceSubSelection(scene, item)
    return
  }
  const exists = current.findIndex((entry) => entry.index === item.index)
  const next = exists >= 0 ? current.filter((_, index) => index !== exists) : [...current, item]
  scene.subSelections = next
  scene.subSelection = next[next.length - 1] ?? null
}

export function listedSubSelections(scene: SceneState): SubSelection[] {
  if (scene.subSelections && scene.subSelections.length > 0) return scene.subSelections
  return scene.subSelection ? [scene.subSelection] : []
}
