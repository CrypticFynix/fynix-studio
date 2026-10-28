import { useSyncExternalStore } from 'react'

let connected = false
const listeners = new Set<() => void>()

export function setBridgeConnected(value: boolean) {
  if (connected === value) return
  connected = value
  for (const listener of listeners) listener()
}

export function useBridgeConnected() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => connected,
    () => false,
  )
}
