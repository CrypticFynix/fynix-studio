import { app, BrowserWindow, dialog, ipcMain, Menu, screen } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startBridgeServer } from '../server/aiBridge.js'
import { choiceFromButtonIndex, closeDecision, UNSAVED_DIALOG } from './closeGuard.js'
import { registerUpdater } from './updater.js'
import {
  loadResolvedWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  snapshotFromWindow,
  windowStatePath,
  writeWindowStateFile,
} from './windowState.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const devArg = process.argv.find((arg) => arg.startsWith('--dev='))
const devUrl = devArg ? devArg.slice('--dev='.length) : ''

let mainWindow = null
let documentDirty = false
let allowQuit = false
let promptOpen = false
let pendingSave = null
let saveTimer = null

function resolveAppIcon() {
  const root = path.join(__dirname, '..')
  const candidates = process.platform === 'win32'
    ? [
        path.join(root, 'build', 'icon.ico'),
        path.join(root, 'dist', 'icon.png'),
        path.join(root, 'build', 'icon.png'),
      ]
    : [
        path.join(root, 'dist', 'icon.png'),
        path.join(root, 'build', 'icon.png'),
        path.join(root, 'build', 'icon.ico'),
      ]
  return candidates.find((candidate) => existsSync(candidate))
}

function stateFile() {
  return windowStatePath(app.getPath('userData'))
}

function persistWindowState(window) {
  if (!window || window.isDestroyed()) return
  try {
    writeWindowStateFile(stateFile(), snapshotFromWindow(window))
  } catch {
    // A failed write should never block quit.
  }
}

function schedulePersist(window) {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => persistWindowState(window), 400)
}

function applySavedWindowMode(window, state) {
  if (state.isMaximized) window.maximize()
  if (state.isFullScreen) window.setFullScreen(true)
}

async function askRendererToSave(window) {
  if (!window || window.isDestroyed()) return false
  return new Promise((resolve) => {
    pendingSave = resolve
    window.webContents.send('document:request-save')
    setTimeout(() => {
      if (pendingSave === resolve) {
        pendingSave = null
        resolve(false)
      }
    }, 120000)
  })
}

async function confirmUnsaved(window) {
  if (!documentDirty) return true
  if (promptOpen) return false
  promptOpen = true
  try {
    const result = await dialog.showMessageBox(window ?? undefined, UNSAVED_DIALOG)
    const choice = choiceFromButtonIndex(result.response)
    let saveSucceeded = false
    if (choice === 'save') saveSucceeded = await askRendererToSave(window)
    return closeDecision({ dirty: true, choice, saveSucceeded }) === 'close'
  } finally {
    promptOpen = false
  }
}

async function handleCloseAttempt(window, event) {
  persistWindowState(window)
  if (allowQuit || !documentDirty) {
    allowQuit = true
    return
  }
  event.preventDefault()
  const proceed = await confirmUnsaved(window)
  if (!proceed) return
  allowQuit = true
  if (!window.isDestroyed()) window.close()
}

function registerDocumentIpc() {
  ipcMain.on('document:state', (_event, state) => {
    documentDirty = Boolean(state?.dirty)
    if (mainWindow && !mainWindow.isDestroyed() && typeof state?.title === 'string') {
      mainWindow.setTitle(state.title)
    }
  })
  ipcMain.on('document:save-result', (_event, ok) => {
    if (!pendingSave) return
    const resolve = pendingSave
    pendingSave = null
    resolve(Boolean(ok))
  })
  ipcMain.handle('document:confirm-unsaved', async () => {
    if (!documentDirty) return 'dont-save'
    if (promptOpen) return 'cancel'
    promptOpen = true
    try {
      const result = await dialog.showMessageBox(mainWindow ?? undefined, UNSAVED_DIALOG)
      return choiceFromButtonIndex(result.response)
    } finally {
      promptOpen = false
    }
  })
  ipcMain.handle('document:save', async (_event, payload) => {
    const json = typeof payload?.json === 'string' ? payload.json : ''
    let filePath = typeof payload?.path === 'string' && payload.path ? payload.path : ''
    if (!filePath) {
      const picked = await dialog.showSaveDialog(mainWindow ?? undefined, {
        defaultPath: payload?.defaultName || 'untitled.fynix',
        filters: [
          { name: 'Fynix Scene', extensions: ['fynix', 'json'] },
        ],
      })
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
      filePath = picked.filePath
    }
    writeFileSync(filePath, json)
    return { ok: true, path: filePath, name: path.basename(filePath) }
  })
  ipcMain.handle('document:open', async () => {
    const picked = await dialog.showOpenDialog(mainWindow ?? undefined, {
      properties: ['openFile'],
      filters: [
        { name: 'Fynix Scene', extensions: ['fynix', 'json'] },
      ],
    })
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true }
    const filePath = picked.filePaths[0]
    return { ok: true, path: filePath, name: path.basename(filePath), json: readFileSync(filePath, 'utf8') }
  })
}

function installApplicationMenu() {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]))
    return
  }
  Menu.setApplicationMenu(null)
}

function bindWindowKeys(window) {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') {
      event.preventDefault()
      window.setFullScreen(!window.isFullScreen())
      return
    }
    const reload = (input.control || input.meta) && String(input.key).toLowerCase() === 'r'
    if (reload && !devUrl) event.preventDefault()
  })
}

async function createWindow() {
  if (!devUrl) await startBridgeServer(4731)
  const icon = resolveAppIcon()
  const displays = screen.getAllDisplays()
  const state = loadResolvedWindowState(stateFile(), displays, screen.getPrimaryDisplay())
  const window = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    backgroundColor: '#10141b',
    title: 'Fynix Studio',
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  mainWindow = window
  bindWindowKeys(window)
  window.once('ready-to-show', () => {
    applySavedWindowMode(window, state)
    window.show()
  })
  window.on('resize', () => schedulePersist(window))
  window.on('move', () => schedulePersist(window))
  window.on('close', (event) => {
    void handleCloseAttempt(window, event)
  })
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  if (devUrl) await window.loadURL(devUrl)
  else await window.loadFile(path.join(__dirname, '../dist/index.html'))
}

export function allowAppQuit() {
  allowQuit = true
}

export function isDocumentDirty() {
  return documentDirty
}

export async function confirmQuitForUpdate() {
  return confirmUnsaved(mainWindow)
}

app.whenReady().then(() => {
  installApplicationMenu()
  registerDocumentIpc()
  registerUpdater({
    confirmQuit: confirmQuitForUpdate,
    allowQuit: allowAppQuit,
  })
  void createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('before-quit', (event) => {
  if (allowQuit || !documentDirty) {
    if (mainWindow) persistWindowState(mainWindow)
    allowQuit = true
    return
  }
  event.preventDefault()
  void confirmUnsaved(mainWindow).then((proceed) => {
    if (!proceed) return
    allowQuit = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
