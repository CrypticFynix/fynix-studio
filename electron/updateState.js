/**
 * @typedef {'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'dev-mode'} UpdateStatus
 * @typedef {{ status: UpdateStatus, currentVersion: string, availableVersion?: string, percent?: number, message?: string }} UpdateState
 * @typedef {{ type: string, version?: string, percent?: number, message?: string }} UpdateEvent
 */

export const UPDATE_STATUSES = [
  'idle',
  'checking',
  'available',
  'not-available',
  'downloading',
  'downloaded',
  'error',
  'dev-mode',
]

export const DEV_MODE_MESSAGE = 'Auto-updates are active in installed builds.'
export const UPDATE_READY_MESSAGE = 'Update ready, installs when you close Fynix Studio, or Restart now'
export const SILENT_INSTALL_ARGS = [true, true]

/** @param {{ quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void }} updater */
export function quitAndInstallSilent(updater) {
  updater.quitAndInstall(true, true)
}

/** @param {string} currentVersion @returns {UpdateState} */
export function initialUpdateState(currentVersion) {
  return { status: 'idle', currentVersion }
}

/** @param {UpdateState} state @param {UpdateEvent} event @returns {UpdateState} */
export function reduceUpdateState(state, event) {
  switch (event.type) {
    case 'checking':
      return {
        status: 'checking',
        currentVersion: state.currentVersion,
        message: 'Checking for updates…',
      }
    case 'available':
      return {
        status: 'available',
        currentVersion: state.currentVersion,
        availableVersion: event.version,
        message: event.version ? `Update ${event.version} is available.` : 'An update is available.',
      }
    case 'not-available':
      return {
        status: 'not-available',
        currentVersion: state.currentVersion,
        message: 'Fynix Studio is up to date.',
      }
    case 'downloading': {
      const percent = Number.isFinite(event.percent) ? Math.max(0, Math.min(100, event.percent)) : (state.percent ?? 0)
      return {
        status: 'downloading',
        currentVersion: state.currentVersion,
        availableVersion: state.availableVersion,
        percent,
        message: `Downloading update… ${Math.round(percent)}%`,
      }
    }
    case 'downloaded':
      return {
        status: 'downloaded',
        currentVersion: state.currentVersion,
        availableVersion: event.version ?? state.availableVersion,
        percent: 100,
        message: UPDATE_READY_MESSAGE,
      }
    case 'error':
      return {
        status: 'error',
        currentVersion: state.currentVersion,
        availableVersion: state.availableVersion,
        message: event.message || 'Could not check for updates.',
      }
    case 'dev-mode':
      return {
        status: 'dev-mode',
        currentVersion: state.currentVersion,
        message: DEV_MODE_MESSAGE,
      }
    case 'idle':
      return initialUpdateState(state.currentVersion)
    default:
      return state
  }
}

/** @param {string} currentVersion */
export function createUpdateController(currentVersion) {
  let state = initialUpdateState(currentVersion)
  const listeners = new Set()
  return {
    getState() {
      return state
    },
    apply(event) {
      state = reduceUpdateState(state, event)
      for (const listener of listeners) listener(state)
      return state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
