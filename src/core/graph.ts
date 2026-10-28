import type { SceneObject, SceneState } from './types.ts'

export function childrenOf(scene: SceneState, parentId: string | null): SceneObject[] {
  return Object.values(scene.objects)
    .filter((obj) => obj.parentId === parentId)
    .sort((a, b) => a.createdIndex - b.createdIndex)
}

export function isAncestor(scene: SceneState, maybeAncestor: string, nodeId: string): boolean {
  const seen = new Set<string>()
  let current = scene.objects[nodeId]?.parentId ?? null
  while (current) {
    if (current === maybeAncestor) return true
    if (seen.has(current)) return false
    seen.add(current)
    current = scene.objects[current]?.parentId ?? null
  }
  return false
}

export function topmost(scene: SceneState, ids: string[]): string[] {
  const selected = new Set(ids)
  return ids.filter((id) => {
    let parent = scene.objects[id]?.parentId ?? null
    const seen = new Set<string>()
    while (parent) {
      if (selected.has(parent)) return false
      if (seen.has(parent)) return true
      seen.add(parent)
      parent = scene.objects[parent]?.parentId ?? null
    }
    return true
  })
}

export function subtreeIds(scene: SceneState, roots: string[]): string[] {
  const out: string[] = []
  const walk = (id: string) => {
    out.push(id)
    for (const child of childrenOf(scene, id)) walk(child.id)
  }
  for (const id of roots) walk(id)
  return out
}
