export const DOCK_WIDTH_KEY = 'fynix.dockWidth'
export const OUTLINER_HEIGHT_KEY = 'fynix.outlinerHeight'
export const AI_STUDIO_HEIGHT_KEY = 'fynix.aiStudioHeight'

export const DOCK_WIDTH = { fallback: 320, min: 240, max: 640 }
export const OUTLINER_HEIGHT = { fallback: 280, min: 140, max: 640 }
export const AI_STUDIO_HEIGHT = { fallback: 220, min: 140, max: 520 }

type KeyValueStore = {
  getItem: (key: string) => string | null
  setItem?: (key: string, value: string) => void
}

export function clampPanelSize(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function readPanelSize(storage: KeyValueStore | null | undefined, key: string, fallback: number, min: number, max: number) {
  if (!storage) return fallback
  const raw = storage.getItem(key)
  if (raw == null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return clampPanelSize(value, min, max)
}

export function writePanelSize(storage: KeyValueStore | null | undefined, key: string, value: number) {
  storage?.setItem?.(key, String(Math.round(value)))
}
