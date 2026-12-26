import { app, BrowserWindow, ipcMain } from 'electron'
import electronUpdater from 'electron-updater'
import { createUpdateController, quitAndInstallSilent, UPDATE_READY_MESSAGE } from './updateState.js'

const { autoUpdater } = electronUpdater
const STARTUP_CHECK_DELAY_MS = 4000
let backgroundCheck = false

export function registerUpdater(hooks = {}) {
  const controller = createUpdateController(app.getVersion())

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  const publish = (state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('updates:state', state)
    }
  }
  controller.subscribe(publish)

  autoUpdater.on('checking-for-update', () => {
    controller.apply({ type: 'checking' })
  })
  autoUpdater.on('update-available', (info) => {
    controller.apply({ type: 'available', version: info?.version })
  })
  autoUpdater.on('update-not-available', () => {
    controller.apply({ type: 'not-available' })
  })
  autoUpdater.on('download-progress', (progress) => {
    controller.apply({ type: 'downloading', percent: progress?.percent ?? 0 })
  })
  autoUpdater.on('update-downloaded', (info) => {
    controller.apply({ type: 'downloaded', version: info?.version })
  })
  autoUpdater.on('error', (error) => {
    if (backgroundCheck) {
      controller.apply({ type: 'idle' })
      return
    }
    controller.apply({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  })

  ipcMain.handle('updates:get-state', () => controller.getState())
  ipcMain.handle('updates:check', async () => checkForUpdates(controller, false))
  ipcMain.handle('updates:download', async () => downloadUpdate(controller))
  ipcMain.handle('updates:install', () => installUpdate(controller, hooks))

  if (app.isPackaged) {
    setTimeout(() => {
      void checkForUpdates(controller, true)
    }, STARTUP_CHECK_DELAY_MS)
  }

  return controller
}

async function checkForUpdates(controller, background) {
  if (!app.isPackaged) return controller.apply({ type: 'dev-mode' })
  backgroundCheck = background
  try {
    controller.apply({ type: 'checking' })
    const result = await withTimeout(autoUpdater.checkForUpdates(), 20000)
    return settleCheck(controller, result, background)
  } catch (error) {
    if (background) return controller.apply({ type: 'idle' })
    return controller.apply({
      type: 'error',
      message: error instanceof Error ? error.message : 'Could not check for updates.',
    })
  } finally {
    backgroundCheck = false
  }
}

function settleCheck(controller, result, background) {
  const state = controller.getState()
  if (state.status !== 'checking') return state
  if (result?.isUpdateAvailable && result.updateInfo?.version) {
    return controller.apply({ type: 'available', version: result.updateInfo.version })
  }
  if (result == null) {
    if (background) return controller.apply({ type: 'idle' })
    return controller.apply({
      type: 'error',
      message: 'This build cannot check GitHub Releases. Install the Windows package to receive updates.',
    })
  }
  return controller.apply({ type: 'not-available' })
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The update check timed out.')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function downloadUpdate(controller) {
  if (!app.isPackaged) return controller.apply({ type: 'dev-mode' })
  try {
    controller.apply({ type: 'downloading', percent: controller.getState().percent ?? 0 })
    await autoUpdater.downloadUpdate()
    return controller.getState()
  } catch (error) {
    return controller.apply({
      type: 'error',
      message: error instanceof Error ? error.message : 'Could not download the update.',
    })
  }
}

async function installUpdate(controller, hooks) {
  if (!app.isPackaged) return controller.apply({ type: 'dev-mode' })
  if (controller.getState().status !== 'downloaded') {
    return controller.apply({ type: 'error', message: 'Download the update before restarting.' })
  }
  if (hooks.confirmQuit) {
    const proceed = await hooks.confirmQuit()
    if (!proceed) return controller.getState()
  }
  hooks.allowQuit?.()
  quitAndInstallSilent(autoUpdater)
  return controller.getState()
}

export { UPDATE_READY_MESSAGE }
