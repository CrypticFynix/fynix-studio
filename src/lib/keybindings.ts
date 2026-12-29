import { useSyncExternalStore } from 'react'
import {
  chordsEqual,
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
    const migrated = migrateSelectAll(next)
    if (!chordsEqual(migrated.selectAll, next.selectAll)) saveKeymap(storage, migrated)
    return migrated
  } catch {
    return defaults
  }
}

const OLD_SELECT_ALL = { key: 'a', mod: true, shift: false, alt: false }
const NEW_SELECT_ALL = { key: 'a', mod: false, shift: false, alt: false }

/** Move a saved Ctrl+A default onto A, unless A is already bound to something else. */
export function migrateSelectAll(map: Keymap): Keymap {
  if (!chordsEqual(map.selectAll, OLD_SELECT_ALL)) return map
  const taken = (Object.keys(map) as ActionId[]).some((id) => id !== 'selectAll' && chordsEqual(map[id], NEW_SELECT_ALL))
  if (taken) return map
  return { ...map, selectAll: { ...NEW_SELECT_ALL } }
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
