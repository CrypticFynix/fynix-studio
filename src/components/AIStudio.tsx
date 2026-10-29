import { ChevronDown, ChevronUp, Copy, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { interpretInput } from '../core/parser.ts'
import { useBridgeConnected } from '../bridge/status.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { browserStorage, readAiStudioTab, writeAiStudioTab, type AiStudioTab } from '../lib/aiStudioPrefs.ts'
import { cn } from '../lib/utils.ts'
import { engine } from '../studio.ts'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { ScrollArea } from './ui/scroll-area.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx'

const EXAMPLES = [
  'create a table',
  'make a circle of 8 pillars',
  'stack a red sphere on top of cube_1',
  'color selected gold',
]

const LLM_KEY = 'fynix-studio.llm'
const LLM_DEFAULTS: LlmSettings = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' }

function loadLlmSettings(): LlmSettings {
  try {
    const stored = localStorage.getItem(LLM_KEY)
    if (!stored) return LLM_DEFAULTS
    return { ...LLM_DEFAULTS, ...JSON.parse(stored) as LlmSettings }
  } catch {
    return LLM_DEFAULTS
  }
}

function summarizeScene(revision: number) {
  void revision
  return engine.getSceneSummary()
}

type LlmSettings = { baseUrl: string; model: string; apiKey: string }

export function AIStudio({ open, height, onToggle }: { open: boolean; height: number; onToggle: () => void }) {
  const snap = useEngine()
  const connected = useBridgeConnected()
  const [prompt, setPrompt] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<AiStudioTab>(() => readAiStudioTab(browserStorage()))
  const [settings, setSettings] = useState<LlmSettings>(() => loadLlmSettings())
  const summary = useMemo(() => (open ? summarizeScene(snap.revision) : null), [open, snap.revision])
  const tools = useMemo(() => engine.getToolsSchema(), [])

  function saveSettings(next: LlmSettings) {
    setSettings(next)
    localStorage.setItem(LLM_KEY, JSON.stringify(next))
  }

  function runLocal(text = prompt) {
    const interpreted = interpretInput(text, engine.getScene())
    if (!interpreted.ok) {
      setNote(interpreted.error)
      return
    }
    const result = engine.executeBatch(interpreted.commands, { source: 'ai', undoAsOne: true })
    setNote(result.ok ? null : result.error ?? 'The command did not run.')
  }

  async function askModel() {
    if (!settings.apiKey.trim()) {
      setNote('Add an API key in the Bridge tab. Local phrases still run without one.')
      return
    }
    setBusy(true)
    setNote(null)
    const conversation: Array<Record<string, unknown>> = [{ role: 'user', content: prompt }]
    try {
      engine.beginTransaction(`Model · ${prompt.slice(0, 72)}`)
      for (let round = 0; round < 4; round += 1) {
        const response = await fetch('/api/ai/llm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            messages: [
              {
                role: 'system',
                content: `You edit the Fynix Studio 3D scene by calling tools. Units are meters. Rotations are degrees. Y is up and +Z faces the default camera. Prefer ids from the scene summary. Use place_on_ground and stack_on instead of guessing heights. Scene:\n${JSON.stringify(engine.getSceneSummary())}`,
              },
              ...conversation,
            ],
            tools: tools.map((tool) => ({
              type: 'function',
              function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
            })),
          }),
        })
        const payload = await response.json() as { ok?: boolean; error?: string; message?: { content?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } }
        if (!response.ok || payload.ok === false) throw new Error(payload.error || 'The model request failed.')
        const message = payload.message
        if (!message) throw new Error('The model returned an empty message.')
        conversation.push(message)
        const calls = message.tool_calls ?? []
        if (calls.length === 0) {
          setNote(message.content || 'The model finished without changing the scene.')
          break
        }
        for (const call of calls) {
          const args = call.function.arguments ? JSON.parse(call.function.arguments) as Record<string, unknown> : {}
          const result = engine.execute(call.function.name, args, { source: 'ai' })
          conversation.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) })
          if (!result.ok) {
            engine.abortTransaction()
            setNote(result.error || 'A tool call failed, so the scene was restored.')
            return
          }
        }
      }
      engine.endTransaction()
    } catch (error) {
      engine.abortTransaction()
      setNote(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={cn('flex shrink-0 flex-col border-t border-border bg-[#10141b]', open ? 'min-h-0' : 'h-10')} style={open ? { height } : undefined}>
      <div className="flex h-10 items-center gap-2 px-3">
        <Sparkles className="size-4 text-[#e3a15a]" />
        <span className="text-sm font-medium">AI Studio</span>
        <span className={cn('rounded-full px-2 py-0.5 text-[10px] tracking-wide', connected ? 'bg-[#16362c] text-[#8ee0c6]' : 'bg-secondary text-muted-foreground')}>
          {connected ? 'Bridge live' : 'Bridge waiting'}
        </span>
        <button type="button" className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground" aria-expanded={open} aria-label={open ? 'Collapse AI studio' : 'Expand AI studio'} onClick={onToggle}>
          {open ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </div>
      {open && (
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-2 px-3 pb-3">
          <div className="space-y-2">
            <div className="flex gap-2">
              <textarea
                id="prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder='Try “create a table” or paste create_primitive {"type":"box"}'
                className="min-h-14 flex-1 resize-none rounded-md border border-input bg-[#0c1016] px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    runLocal()
                  }
                }}
              />
              <div className="flex flex-col gap-1">
                <Button size="sm" onClick={() => runLocal()} disabled={busy || !prompt.trim()}>Run</Button>
                <Button size="sm" variant="secondary" onClick={() => void askModel()} disabled={busy || !prompt.trim()}>
                  {busy ? 'Thinking' : 'Ask model'}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:border-[#e3a15a] hover:text-foreground"
                  onClick={() => {
                    setPrompt(example)
                    runLocal(example)
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
            {note && <p className="text-xs text-[#f0b4a8]">{note}</p>}
          </div>
          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value as AiStudioTab)
              writeAiStudioTab(browserStorage(), value)
            }}
            className="min-h-0"
          >
            <TabsList>
              <TabsTrigger value="log">Command log</TabsTrigger>
              <TabsTrigger value="scene">Scene context</TabsTrigger>
              <TabsTrigger value="tools">Tool schema</TabsTrigger>
              <TabsTrigger value="bridge">Bridge</TabsTrigger>
            </TabsList>
            <TabsContent value="log" className="min-h-0">
              <ScrollArea className="h-[92px]">
                <div className="space-y-1 pr-3">
                  {snap.log.length === 0 && <p className="text-xs text-muted-foreground">Actions from the mouse and from agents land here as JSON calls.</p>}
                  {[...snap.log].reverse().map((entry) => (
                    <div key={entry.id} className={cn('rounded-md border border-border/70 px-2 py-1', entry.batchId && 'border-l-2 border-l-[#e3a15a]')}>
                      <div className="flex items-center gap-2 text-[10px] tracking-wide text-muted-foreground uppercase">
                        <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                        <span className={entry.source === 'ai' ? 'text-[#e3a15a]' : entry.source === 'human' ? 'text-[#8ee0c6]' : ''}>{entry.source}</span>
                        <span className="font-medium text-foreground normal-case">{entry.label}</span>
                        {!entry.ok && <span className="text-destructive">failed</span>}
                        <button type="button" className="ml-auto" aria-label="Copy command" onClick={() => void navigator.clipboard?.writeText(JSON.stringify({ name: entry.command, args: entry.args }))}>
                          <Copy className="size-3" />
                        </button>
                      </div>
                      <pre className="overflow-x-auto font-mono text-[11px] text-[#d5dbe6]">{entry.command} {JSON.stringify(entry.args)}</pre>
                      {entry.error && <p className="text-[11px] text-destructive">{entry.error}</p>}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </TabsContent>
            <TabsContent value="scene">
              {summary && <JsonBlock value={summary} />}
            </TabsContent>
            <TabsContent value="tools">
              <ScrollArea className="h-[92px]">
                <div className="space-y-1 pr-3">
                  {tools.map((tool) => (
                    <details key={tool.name} className="rounded-md border border-border/70 px-2 py-1">
                      <summary className="cursor-pointer text-xs">
                        <span className="font-mono">{tool.name}</span>
                        <span className="ml-2 text-[10px] text-muted-foreground">{tool.undoable ? 'undoable' : 'view'}</span>
                      </summary>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{tool.description}</p>
                    </details>
                  ))}
                </div>
              </ScrollArea>
            </TabsContent>
            <TabsContent value="bridge">
              <div className="grid gap-2 text-[11px] text-muted-foreground md:grid-cols-2">
                <div className="space-y-1">
                  <p><code className="text-foreground">window.aiModeler</code> is installed on this page.</p>
                  <p>HTTP on this dev server: <code className="text-foreground">/api/ai/scene</code>, <code className="text-foreground">/api/ai/tools</code>, <code className="text-foreground">/api/ai/command</code></p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const response = await fetch('/api/ai/scene')
                      const payload = await response.json() as { ok?: boolean; error?: string; data?: { objectCount?: number } }
                      setNote(payload.ok ? `Bridge returned ${payload.data?.objectCount ?? 0} objects.` : payload.error ?? 'Bridge request failed.')
                    }}
                  >
                    Test local bridge
                  </Button>
                </div>
                <div className="grid gap-1">
                  <Input aria-label="Model base URL" value={settings.baseUrl} onChange={(event) => saveSettings({ ...settings, baseUrl: event.target.value })} placeholder="https://api.openai.com/v1" />
                  <Input aria-label="Model name" value={settings.model} onChange={(event) => saveSettings({ ...settings, model: event.target.value })} placeholder="gpt-4o-mini" />
                  <Input aria-label="API key" type="password" value={settings.apiKey} onChange={(event) => saveSettings({ ...settings, apiKey: event.target.value })} placeholder="API key, stored only in this browser" />
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      )}
    </section>
  )
}

function JsonBlock({ value }: { value: unknown }) {
  const text = JSON.stringify(value, null, 2)
  return (
    <div className="relative">
      <button type="button" className="absolute top-1 right-3 text-muted-foreground" aria-label="Copy JSON" onClick={() => void navigator.clipboard?.writeText(text)}>
        <Copy className="size-3" />
      </button>
      <ScrollArea className="h-[92px]">
        <pre className="pr-6 font-mono text-[11px] leading-relaxed text-[#d5dbe6]">{text}</pre>
      </ScrollArea>
    </div>
  )
}
