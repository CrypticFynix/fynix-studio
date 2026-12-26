import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const WINDOW_STATE_FILE = 'window-state.json'
export const DEFAULT_WIDTH = 1480
export const DEFAULT_HEIGHT = 940
export const MIN_WIDTH = 1024
export const MIN_HEIGHT = 680

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ x: number, y: number, width: number, height: number, isMaximized: boolean, isFullScreen: boolean }} WindowState */
/** @typedef {{ bounds?: Rect, workArea?: Rect }} DisplayLike */

export function clampSize(width, height) {
  return {
    width: Math.max(MIN_WIDTH, Math.round(Number(width) || DEFAULT_WIDTH)),
    height: Math.max(MIN_HEIGHT, Math.round(Number(height) || DEFAULT_HEIGHT)),
  }
}

export function rectsIntersect(a, b) {
  if (!a || !b) return false
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** @param {Rect} bounds @param {DisplayLike[]} displays */
export function boundsVisibleOnDisplays(bounds, displays) {
  if (!bounds || !Array.isArray(displays) || displays.length === 0) return false
  return displays.some((display) => rectsIntersect(bounds, display.workArea ?? display.bounds))
}

/** @param {Rect} workArea */
export function centeredBounds(workArea, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  const size = clampSize(width, height)
  const area = workArea ?? { x: 0, y: 0, width: 1920, height: 1080 }
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2),
    ...size,
  }
}

export function defaultWindowState(primaryDisplay) {
  const workArea = primaryDisplay?.workArea ?? primaryDisplay?.bounds ?? { x: 0, y: 0, width: 1920, height: 1080 }
  return {
    ...centeredBounds(workArea),
    isMaximized: false,
    isFullScreen: false,
  }
}

export function parseWindowState(raw) {
  if (!raw || typeof raw !== 'object') return null
  const x = Number(raw.x)
  const y = Number(raw.y)
  const width = Number(raw.width)
  const height = Number(raw.height)
  if (![x, y, width, height].every((value) => Number.isFinite(value))) return null
  if (width <= 0 || height <= 0) return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    isMaximized: Boolean(raw.isMaximized),
    isFullScreen: Boolean(raw.isFullScreen),
  }
}

/**
 * @param {unknown} saved
 * @param {DisplayLike[]} displays
 * @param {DisplayLike} [primaryDisplay]
 * @returns {WindowState}
 */
export function resolveWindowState(saved, displays, primaryDisplay) {
  const fallback = defaultWindowState(primaryDisplay ?? displays?.[0])
  const parsed = parseWindowState(saved)
  if (!parsed) return fallback
  const size = clampSize(parsed.width, parsed.height)
  const bounds = { x: parsed.x, y: parsed.y, ...size }
  if (!boundsVisibleOnDisplays(bounds, displays ?? [])) return fallback
  return {
    ...bounds,
    isMaximized: parsed.isMaximized,
    isFullScreen: parsed.isFullScreen,
  }
}

export function readWindowStateFile(filePath, fsApi = { existsSync, readFileSync }) {
  try {
    if (!fsApi.existsSync(filePath)) return null
    return JSON.parse(fsApi.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

export function writeWindowStateFile(filePath, state, fsApi = { mkdirSync, writeFileSync }) {
  const parsed = parseWindowState(state)
  if (!parsed) return false
  fsApi.mkdirSync(path.dirname(filePath), { recursive: true })
  fsApi.writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`)
  return true
}

export function loadResolvedWindowState(filePath, displays, primaryDisplay, fsApi) {
  return resolveWindowState(readWindowStateFile(filePath, fsApi), displays, primaryDisplay)
}

export function snapshotFromWindow(win) {
  const bounds = win.getNormalBounds()
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized: win.isMaximized(),
    isFullScreen: win.isFullScreen(),
  }
}

export function windowStatePath(userDataPath) {
  return path.join(userDataPath, WINDOW_STATE_FILE)
}
