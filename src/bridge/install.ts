import { createAiApi, type AiModelerApi } from '../core/api.ts'
import type { CommandEngine } from '../core/engine.ts'
import type { CommandCall } from '../core/types.ts'
import { setBridgeConnected } from './status.ts'

type BridgeMessage = {
  id: number
  op: string
  name?: string
  args?: Record<string, unknown>
  commands?: CommandCall[]
  undoAsOne?: boolean
}

declare global {
  interface Window {
    aiModeler?: AiModelerApi
    fynixStudio?: AiModelerApi
    fynixDesktop?: {
      isDesktop: boolean
      bridgeUrl?: string
      checkForUpdates?: () => Promise<import('../lib/updates.ts').UpdateState>
      downloadUpdate?: () => Promise<import('../lib/updates.ts').UpdateState>
      installUpdate?: () => Promise<import('../lib/updates.ts').UpdateState>
      getUpdateState?: () => Promise<import('../lib/updates.ts').UpdateState>
      onUpdateState?: (callback: (state: import('../lib/updates.ts').UpdateState) => void) => () => void
      setDocumentState?: (state: { dirty: boolean; title: string }) => void
      confirmUnsaved?: () => Promise<'save' | 'dont-save' | 'cancel'>
      saveSceneFile?: (payload: { json: string; path?: string | null; defaultName?: string }) => Promise<{ ok: boolean; canceled?: boolean; path?: string; name?: string }>
      openSceneFile?: () => Promise<{ ok: boolean; canceled?: boolean; path?: string; name?: string; json?: string }>
      onRequestSave?: (callback: () => void) => () => void
      reportSaveResult?: (ok: boolean) => void
    }
  }
}

let installed = false

export function installAiBridge(commandEngine: CommandEngine) {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.aiModeler = createAiApi(commandEngine)
  window.fynixStudio = window.aiModeler
  let socket: WebSocket | null = null
  let stopped = false

  const connect = () => {
    if (stopped) return
    const desktop = window.fynixDesktop
    const url = desktop?.bridgeUrl && location.protocol === 'file:'
      ? desktop.bridgeUrl
      : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ai-bridge`
    socket = new WebSocket(url)
    socket.onopen = () => {
      setBridgeConnected(true)
      socket?.send(JSON.stringify({ type: 'host-hello' }))
    }
    socket.onclose = () => {
      setBridgeConnected(false)
      if (!stopped) window.setTimeout(connect, 1200)
    }
    socket.onerror = () => socket?.close()
    socket.onmessage = (event) => {
      let message: BridgeMessage
      try {
        message = JSON.parse(String(event.data)) as BridgeMessage
      } catch {
        return
      }
      if (!message.op) return
      let data: unknown
      let ok = true
      let error: string | undefined
      try {
        data = runOp(commandEngine, message)
        if (data && typeof data === 'object' && 'ok' in data && (data as { ok?: boolean }).ok === false) {
          ok = false
          error = (data as { error?: string }).error
        }
      } catch (err) {
        ok = false
        error = err instanceof Error ? err.message : String(err)
      }
      socket?.send(JSON.stringify({ type: 'result', id: message.id, ok, data, error }))
    }
  }

  connect()
}

function runOp(commandEngine: CommandEngine, message: BridgeMessage) {
  switch (message.op) {
    case 'scene':
      return commandEngine.getSceneSummary()
    case 'tools':
      return commandEngine.getToolsSchema()
    case 'protocol':
      return commandEngine.getProtocol()
    case 'history':
      return commandEngine.getHistory()
    case 'state':
      return commandEngine.exportScene()
    case 'command':
      return commandEngine.execute(message.name ?? '', message.args ?? {}, { source: 'ai' })
    case 'batch':
      return commandEngine.executeBatch(message.commands ?? [], { source: 'ai', undoAsOne: message.undoAsOne !== false })
    case 'undo':
      return { ok: commandEngine.undo('ai') }
    case 'redo':
      return { ok: commandEngine.redo('ai') }
    default:
      throw new Error(`Unknown bridge operation "${message.op}".`)
  }
}
