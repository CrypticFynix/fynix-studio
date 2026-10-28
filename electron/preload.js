import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('tandemDesktop', {
  isDesktop: true,
  bridgeUrl: 'ws://127.0.0.1:4731/ai-bridge',
})
