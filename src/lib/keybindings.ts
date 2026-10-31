import { useSyncExternalStore } from 'react'
import {
  defaultKeymap,
  type ActionId,
  type Chord,
  type Keymap,
} from '../core/keymap.ts'
import { browserStorage } from './aiStudioPrefs.ts'

export const KEYBINDINGS_KEY = 'fynix.keybindings'

type Store = {
  getItem: (key: string) => string | null
  setItem?: (key: string, value: string) => void
}

const listeners = new Set<() => void>()
let keymap = loadKeymap(browserStorage())

function emit() {
  for (const listener of listeners) listener()
}

export function loadKeymap(storage: Store | null | undefined): Keymap {
  const defaults = defaultKeymap()
  if (!storage) return defaults
  const raw = storage.getItem(KEYBINDINGS_KEY)
  if (!raw) return defaults
  try {
    const parsed = JSON.parse(raw) as Partial<Keymap>
    const next = { ...defaults }
    for (const id of Object.keys(defaults) as ActionId[]) {
      if (!(id in parsed)) continue
      const chord = parsed[id]
      if (chord == null) {
        next[id] = null
        continue
      }
      if (!chord || typeof chord.key !== 'string') continue
      next[id] = {
        key: chord.key,
        mod: Boolean(chord.mod),
        shift: Boolean(chord.shift),
        alt: Boolean(chord.alt),
      }
    }
    return next
  } catch {
    return defaults
  }
}

export function saveKeymap(storage: Store | null | undefined, next: Keymap) {
  storage?.setItem?.(KEYBINDINGS_KEY, JSON.stringify(next))
}

export function getKeymap() {
  return keymap
}

export function replaceKeymap(next: Keymap) {
  keymap = next
  saveKeymap(browserStorage(), next)
  emit()
}

export function subscribeKeymap(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useKeymap() {
  return useSyncExternalStore(subscribeKeymap, getKeymap, getKeymap)
}

export function bindingOf(id: ActionId, map: Keymap = keymap): Chord | null {
  return map[id]
}
