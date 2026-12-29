import type { AppState, SceneState } from './types.ts'

/** Reuse image payload strings so undo snapshots do not keep extra copies. */
export function shareImagePayloads(from: SceneState, to: SceneState) {
  for (const id of Object.keys(to.objects)) {
    const source = from.objects[id]?.image
    const target = to.objects[id]?.image
    if (source && target) target.dataUrl = source.dataUrl
  }
}

export function cloneAppState(app: AppState): AppState {
  const copy = structuredClone(app)
  shareImagePayloads(app.scene, copy.scene)
  return copy
}

export function cloneSceneState(scene: SceneState): SceneState {
  const copy = structuredClone(scene)
  shareImagePayloads(scene, copy)
  return copy
}
