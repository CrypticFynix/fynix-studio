import type { Plugin } from 'vite'
import { attachUpgrade, createBridgeHub, handleAiHttp } from './aiBridge.js'

export function aiBridgePlugin(): Plugin {
  return {
    name: 'fynix-studio-ai-bridge',
    configureServer(server) {
      const hub = createBridgeHub()
      if (server.httpServer) attachUpgrade(server.httpServer, hub)
      server.middlewares.use('/api/ai', (request, response, next) => {
        void handleAiHttp(hub, request, response).catch((error: unknown) => next(error))
      })
    },
  }
}
