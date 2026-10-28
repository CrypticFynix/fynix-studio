import { useSyncExternalStore } from 'react'
import { engine } from '../studio.ts'

export function useEngine() {
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot)
}
