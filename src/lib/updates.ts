import { useEffect, useState } from 'react'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'dev-mode'

export type UpdateState = {
  status: UpdateStatus
  currentVersion: string
  availableVersion?: string
  percent?: number
  message?: string
}

export const APP_VERSION = '0.7.18'
export const DEV_MODE_MESSAGE = 'Auto-updates are active in installed builds.'

type DesktopUpdates = {
  checkForUpdates?: () => Promise<UpdateState>
  downloadUpdate?: () => Promise<UpdateState>
  installUpdate?: () => Promise<UpdateState>
  getUpdateState?: () => Promise<UpdateState>
  onUpdateState?: (callback: (state: UpdateState) => void) => () => void
}

const listeners = new Set<(state: UpdateState) => void>()
let current: UpdateState = { status: 'idle', currentVersion: APP_VERSION }
let wired = false

function desktop(): DesktopUpdates | undefined {
  return window.fynixDesktop
}

function publish(state: UpdateState) {
  current = state
  for (const listener of listeners) listener(state)
}

function fallback(status: UpdateState['status'], message?: string): UpdateState {
  return { status, currentVersion: APP_VERSION, message }
}

function wireDesktop() {
  if (wired || typeof window === 'undefined') return
  wired = true
  const api = desktop()
  if (!api?.getUpdateState) return
  void api.getUpdateState().then(publish).catch(() => undefined)
  api.onUpdateState?.(publish)
}

export function getUpdateState() {
  return current
}

export function subscribeUpdates(listener: (state: UpdateState) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function checkForUpdates() {
  wireDesktop()
  const api = desktop()
  publish(fallback('checking', 'Checking for updates…'))
  if (!api?.checkForUpdates) {
    const state = fallback('dev-mode', DEV_MODE_MESSAGE)
    publish(state)
    return state
  }
  try {
    const state = await api.checkForUpdates()
    publish(state)
    return state
  } catch (error) {
    const state = fallback('error', error instanceof Error ? error.message : 'Could not check for updates.')
    publish(state)
    return state
  }
}

export async function downloadUpdate() {
  wireDesktop()
  const api = desktop()
  if (!api?.downloadUpdate) {
    const state = fallback('dev-mode', DEV_MODE_MESSAGE)
    publish(state)
    return state
  }
  const state = await api.downloadUpdate()
  publish(state)
  return state
}

export async function installUpdate() {
  wireDesktop()
  const api = desktop()
  if (!api?.installUpdate) {
    const state = fallback('dev-mode', DEV_MODE_MESSAGE)
    publish(state)
    return state
  }
  const state = await api.installUpdate()
  publish(state)
  return state
}

export function updateBannerVisible(status: UpdateStatus) {
  return status === 'available' || status === 'downloading' || status === 'downloaded'
}

export function useUpdateState() {
  const [state, setState] = useState(current)
  useEffect(() => {
    wireDesktop()
    setState(current)
    return subscribeUpdates(setState)
  }, [])
  return state
}
