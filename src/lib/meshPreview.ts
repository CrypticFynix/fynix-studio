import { useSyncExternalStore } from 'react'
import type { EditableMesh } from '../core/types.ts'

type Preview = { id: string; mesh: EditableMesh } | null

let preview: Preview = null
const listeners = new Set<() => void>()

export function setMeshPreview(value: Preview) {
  preview = value
  for (const listener of listeners) listener()
}

export function useMeshPreview() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => preview,
    () => null,
  )
}
