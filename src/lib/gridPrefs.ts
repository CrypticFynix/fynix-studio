const KEY = 'fynix.gridSize'

type Store = { getItem(key: string): string | null; setItem?(key: string, value: string): void }

export function readGridSize(storage: Store | null | undefined, fallback = 0.5) {
  if (!storage) return fallback
  const value = Number(storage.getItem(KEY))
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export function writeGridSize(storage: Store | null | undefined, size: number) {
  if (!storage?.setItem || !(size > 0)) return
  storage.setItem(KEY, String(size))
}
