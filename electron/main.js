import { app, BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startBridgeServer } from '../server/aiBridge.js'
import { registerUpdater } from './updater.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const devArg = process.argv.find((arg) => arg.startsWith('--dev='))
const devUrl = devArg ? devArg.slice('--dev='.length) : ''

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

async function createWindow() {
  if (!devUrl) await startBridgeServer(4731)
  const icon = resolveAppIcon()
  const window = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1024,
    minHeight: 680,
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
  if (devUrl) await window.loadURL(devUrl)
  else await window.loadFile(path.join(__dirname, '../dist/index.html'))
}

app.whenReady().then(() => {
  registerUpdater()
  void createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
