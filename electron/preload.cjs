const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('fynixDesktop', {
  isDesktop: true,
  bridgeUrl: 'ws://127.0.0.1:4731/ai-bridge',
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  getUpdateState: () => ipcRenderer.invoke('updates:get-state'),
  onUpdateState: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('updates:state', listener)
    return () => ipcRenderer.removeListener('updates:state', listener)
  },
  setDocumentState: (state) => ipcRenderer.send('document:state', state),
  confirmUnsaved: () => ipcRenderer.invoke('document:confirm-unsaved'),
  saveSceneFile: (payload) => ipcRenderer.invoke('document:save', payload),
  openSceneFile: () => ipcRenderer.invoke('document:open'),
  onRequestSave: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('document:request-save', listener)
    return () => ipcRenderer.removeListener('document:request-save', listener)
  },
  reportSaveResult: (ok) => ipcRenderer.send('document:save-result', Boolean(ok)),
})
