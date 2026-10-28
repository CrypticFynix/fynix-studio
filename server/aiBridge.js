import http from 'node:http'
import { WebSocketServer } from 'ws'

export function createBridgeHub() {
  let host = null
  let seq = 0
  /** @type {Map<number, { resolve: (value: unknown) => void, reject: (reason: Error) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map()

  function hasHost() {
    return Boolean(host && host.readyState === 1)
  }

  function failPending(message) {
    for (const [id, waiter] of pending) {
      clearTimeout(waiter.timer)
      waiter.reject(Object.assign(new Error(message), { status: 503 }))
      pending.delete(id)
    }
  }

  function request(payload, timeout = 8000) {
    if (!hasHost()) {
      return Promise.reject(Object.assign(new Error('Fynix Studio viewport is not connected. Open the app and try again.'), { status: 503 }))
    }
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Object.assign(new Error('The viewport did not answer in time.'), { status: 504 }))
      }, timeout)
      pending.set(id, { resolve, reject, timer })
      host.send(JSON.stringify({ ...payload, id }))
    })
  }

  function handleHostMessage(raw) {
    let message = raw
    if (typeof raw !== 'object' || raw == null || typeof raw.type !== 'string') {
      try {
        message = JSON.parse(typeof raw === 'string' ? raw : raw.toString())
      } catch {
        return
      }
    }
    if (message?.type !== 'result' || !pending.has(message.id)) return
    const waiter = pending.get(message.id)
    clearTimeout(waiter.timer)
    pending.delete(message.id)
    if (message.ok === false) {
      waiter.reject(Object.assign(new Error(message.error || 'Command failed.'), { status: 400, data: message.data }))
      return
    }
    waiter.resolve(message.data)
  }

  function claimHost(ws) {
    if (host && host !== ws) {
      try { host.close() } catch { /* the previous viewport already left */ }
    }
    host = ws
  }

  function releaseHost(ws) {
    if (host !== ws) return
    host = null
    failPending('Viewport disconnected.')
  }

  function attachSocket(ws) {
    claimHost(ws)
    ws.on('message', (data) => handleHostMessage(data))
    ws.on('close', () => releaseHost(ws))
  }

  return { request, attachSocket, claimHost, releaseHost, hasHost, handleHostMessage }
}

export function bindSocket(hub, ws) {
  ws.on('message', (data) => {
    let message
    try {
      message = JSON.parse(typeof data === 'string' ? data : data.toString())
    } catch {
      return
    }
    if (message?.type === 'host-hello') {
      hub.claimHost(ws)
      return
    }
    if (message?.type === 'result') {
      hub.handleHostMessage(message)
      return
    }
    if (message?.op) {
      hub.request(message).then(
        (result) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'result', id: message.id, ok: true, data: result })),
        (error) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'result', id: message.id, ok: false, error: error.message })),
      )
    }
  })
  ws.on('close', () => hub.releaseHost(ws))
}

export function attachUpgrade(httpServer, hub) {
  const wss = new WebSocketServer({ noServer: true })
  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0]
    if (pathname !== '/ai-bridge') return
    wss.handleUpgrade(request, socket, head, (ws) => bindSocket(hub, ws))
  })
  return wss
}

export async function handleAiHttp(hub, request, response) {
  setCors(response)
  if (request.method === 'OPTIONS') {
    response.statusCode = 204
    response.end()
    return true
  }
  const pathname = normalizePath(request.url || '/')
  try {
    if (request.method === 'GET' && pathname === '/health') {
      sendJson(response, 200, { ok: true, hostConnected: hub.hasHost(), service: 'fynix-studio-ai-bridge' })
      return true
    }
    if (request.method === 'POST' && pathname === '/llm') {
      await proxyModel(request, response)
      return true
    }
    const op = routeOp(request.method || 'GET', pathname)
    if (!op) {
      sendJson(response, 404, { ok: false, error: `Unknown AI route ${pathname}.` })
      return true
    }
    if (request.method === 'POST') {
      const body = await readJson(request)
      Object.assign(op, body)
    }
    const data = await hub.request(op)
    sendJson(response, 200, { ok: true, data })
    return true
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500
    sendJson(response, status || 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
    return true
  }
}

export function startBridgeServer(port = 0) {
  const hub = createBridgeHub()
  const server = http.createServer((request, response) => {
    void handleAiHttp(hub, request, response)
  })
  attachUpgrade(server, hub)
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address()
      resolve({
        hub,
        port: address && typeof address === 'object' ? address.port : port,
        close() {
          return new Promise((done) => server.close(() => done()))
        },
      })
    })
  })
}

function routeOp(method, pathname) {
  if (method === 'GET' && pathname === '/scene') return { op: 'scene' }
  if (method === 'GET' && pathname === '/tools') return { op: 'tools' }
  if (method === 'GET' && pathname === '/history') return { op: 'history' }
  if (method === 'GET' && pathname === '/state') return { op: 'state' }
  if (method === 'GET' && pathname === '/protocol') return { op: 'protocol' }
  if (method === 'POST' && pathname === '/command') return { op: 'command' }
  if (method === 'POST' && pathname === '/batch') return { op: 'batch' }
  if (method === 'POST' && pathname === '/undo') return { op: 'undo' }
  if (method === 'POST' && pathname === '/redo') return { op: 'redo' }
  return null
}

function normalizePath(url) {
  const raw = url.split('?')[0]
  if (raw.startsWith('/api/ai')) return raw.slice('/api/ai'.length) || '/'
  return raw
}

async function proxyModel(request, response) {
  const body = await readJson(request)
  if (!body.apiKey || typeof body.apiKey !== 'string') {
    sendJson(response, 400, { ok: false, error: 'Add an API key before asking a model.' })
    return
  }
  const base = String(body.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
  const upstream = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${body.apiKey}`,
    },
    body: JSON.stringify({
      model: body.model || 'gpt-4o-mini',
      messages: body.messages,
      tools: body.tools,
      tool_choice: 'auto',
    }),
    signal: AbortSignal.timeout(60000),
  })
  const text = await upstream.text()
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    payload = { error: { message: text.slice(0, 400) } }
  }
  if (!upstream.ok) {
    const message = payload?.error?.message || payload?.error || `Model request failed (${upstream.status}).`
    sendJson(response, upstream.status, { ok: false, error: String(message) })
    return
  }
  sendJson(response, 200, { ok: true, message: payload.choices?.[0]?.message ?? null })
}

function readJson(request) {
  return readBody(request).then((text) => {
    if (!text) return {}
    try {
      return JSON.parse(text)
    } catch {
      throw Object.assign(new Error('Request body must be JSON.'), { status: 400 })
    }
  })
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > 20_000_000) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sendJson(response, status, body) {
  const text = JSON.stringify(body)
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Content-Length', Buffer.byteLength(text))
  response.end(text)
}

function setCors(response) {
  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
}
