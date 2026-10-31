import type { ViewMode } from '../core/types.ts'
import { browserStorage } from './aiStudioPrefs.ts'

export const VIEW_MODE_KEY = 'fynix.viewMode'

const MODES: ViewMode[] = ['wireframe', 'solid', 'rendered']

type Store = {
  getItem: (key: string) => string | null
  setItem?: (key: string, value: string) => void
}

export function readViewMode(storage: Store | null | undefined): ViewMode | null {
  if (!storage) return null
  const value = storage.getItem(VIEW_MODE_KEY)
  return MODES.includes(value as ViewMode) ? (value as ViewMode) : null
}

export function writeViewMode(storage: Store | null | undefined, mode: ViewMode) {
  storage?.setItem?.(VIEW_MODE_KEY, mode)
}

export function persistViewMode(mode: ViewMode) {
  writeViewMode(browserStorage(), mode)
}
