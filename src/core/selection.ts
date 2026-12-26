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

export function addSubSelection(scene: SceneState, item: SubSelection) {
  const current = scene.subSelections ?? []
  const sameSet = current.length > 0 && current.every((entry) => entry.objectId === item.objectId && entry.kind === item.kind)
  if (!sameSet) {
    replaceSubSelection(scene, item)
    return
  }
  if (current.some((entry) => entry.index === item.index)) {
    scene.subSelection = item
    return
  }
  scene.subSelections = [...current, item]
  scene.subSelection = item
}

export function removeSubSelection(scene: SceneState, item: SubSelection) {
  const next = (scene.subSelections ?? []).filter((entry) => !(entry.objectId === item.objectId && entry.kind === item.kind && entry.index === item.index))
  scene.subSelections = next
  scene.subSelection = next[next.length - 1] ?? null
}

export function applySubSelectionList(
  scene: SceneState,
  objectId: string,
  kind: SubSelection['kind'],
  indices: number[],
  mode: unknown,
) {
  const items = [...new Set(indices)].map((index) => ({ objectId, kind, index }))
  if (mode === 'add' || mode === 'toggle') {
    for (const item of items) {
      if (mode === 'toggle') toggleSubSelection(scene, item)
      else addSubSelection(scene, item)
    }
    return
  }
  if (mode === 'remove') {
    for (const item of items) removeSubSelection(scene, item)
    return
  }
  scene.subSelections = items
  scene.subSelection = items[items.length - 1] ?? null
}

export function listedSubSelections(scene: SceneState): SubSelection[] {
  if (scene.subSelections && scene.subSelections.length > 0) return scene.subSelections
  return scene.subSelection ? [scene.subSelection] : []
}
