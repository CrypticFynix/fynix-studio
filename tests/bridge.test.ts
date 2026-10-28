import { describe, expect, it } from 'vitest'
import { createBridgeHub, startBridgeServer } from '../server/aiBridge.js'

describe('ai bridge', () => {
  it('rejects commands until a viewport host connects', async () => {
    const hub = createBridgeHub()
    await expect(hub.request({ op: 'scene' })).rejects.toThrow(/Fynix Studio viewport is not connected/)
  })

  it('forwards a command to the host and returns its result', async () => {
    const hub = createBridgeHub()
    const handlers = new Map<string, (data: unknown) => void>()
    const socket = {
      readyState: 1,
      last: null as unknown,
      send(data: string) {
        socket.last = JSON.parse(data)
      },
      on(event: string, callback: (data: unknown) => void) {
        handlers.set(event, callback)
      },
      close() {
        handlers.get('close')?.(undefined)
      },
    }
    hub.attachSocket(socket)
    const pending = hub.request({ op: 'command', name: 'create_primitive', args: { type: 'box' } })
    const sent = socket.last as { id: number; op: string; name: string }
    expect(sent.op).toBe('command')
    expect(sent.name).toBe('create_primitive')
    handlers.get('message')?.(JSON.stringify({ type: 'result', id: sent.id, ok: true, data: { id: 'cube_1' } }))
    await expect(pending).resolves.toEqual({ id: 'cube_1' })
  })

  it('serves health and proxies a command over HTTP', async () => {
    const server = await startBridgeServer(0)
    try {
      const health = await fetch(`http://127.0.0.1:${server.port}/api/ai/health`)
      expect(await health.json()).toMatchObject({ ok: true, hostConnected: false })
      const missing = await fetch(`http://127.0.0.1:${server.port}/api/ai/llm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(missing.status).toBe(400)
    } finally {
      await server.close()
    }
  })
})
