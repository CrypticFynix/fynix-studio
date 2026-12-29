import { canonical } from './canonical.ts'
import { COMMAND_MAP, toolDefinitions, type HandlerResult } from './commands.ts'
import { refreshEditOwners } from './editGeometry.ts'
import { recordEditCommand } from './editStack.ts'
import { listedSubSelections } from './selection.ts'
import { CommandError } from './errors.ts'
import { summarize } from './summary.ts'
import { cloneAppState, shareImagePayloads } from './imageStore.ts'
import { sceneToJson, toSceneFile } from './sceneFile.ts'
import {
  createInitialAppState,
  type AppState,
  type BatchResult,
  type CommandCall,
  type CommandResult,
  type LogEntry,
  type ProtocolInfo,
  type SceneState,
  type Source,
} from './types.ts'

export type PublicSnapshot = {
  scene: SceneState
  view: AppState['view']
  log: LogEntry[]
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  historyToken: string
  revision: number
}

type UndoEntry = {
  id: string
  label: string
  before: SceneState
  after: SceneState
  coalesceKey?: string
  timestamp: number
}

export type ExecuteOptions = {
  source?: Source
  recordHistory?: boolean
  coalesceKey?: string
  coalesceMs?: number
}

export type BatchOptions = ExecuteOptions & {
  undoAsOne?: boolean
}

const PROTOCOL: ProtocolInfo = {
  name: 'fynix-studio',
  version: '0.7.21',
  units: { length: 'meters', rotation: 'degrees', upAxis: 'Y', front: '+Z', handedness: 'right-handed' },
  batchTokens: {
    $last: 'Id returned by the previous command in this batch (data.id or data.ids[0]).',
    $selection: 'The current selection id list. Use it as an ids value.',
  },
  notes: [
    'Every mutation goes through executeCommand or executeBatch. The viewport gizmo commits set_transform on drag end.',
    'Undo restores the scene graph. Camera and gizmo mode are view state and are not undone.',
    'Ids are stable. Names are display labels and can change.',
    'Get a semantic snapshot with getSceneSummary() instead of reading triangles.',
  ],
}

export class CommandEngine {
  private app: AppState
  private snapshot: PublicSnapshot
  private log: LogEntry[] = []
  private undoStack: UndoEntry[] = []
  private redoStack: UndoEntry[] = []
  private listeners = new Set<() => void>()
  private revision = 0
  private logSeq = 0
  private undoSeq = 0
  private transaction: { before: SceneState; label: string } | null = null

  constructor(initial?: AppState) {
    this.app = initial ? cloneAppState(initial) : createInitialAppState()
    this.snapshot = this.buildSnapshot()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  getScene() {
    return this.app.scene
  }

  getView() {
    return this.app.view
  }

  getHistory(): LogEntry[] {
    return this.log.map((entry) => ({ ...entry, args: structuredClone(entry.args) }))
  }

  getToolsSchema() {
    return toolDefinitions()
  }

  getProtocol(): ProtocolInfo {
    return PROTOCOL
  }

  getSceneSummary() {
    return summarize(this.app.scene, this.app.view)
  }

  exportScene() {
    return toSceneFile(this.app.scene)
  }

  exportJson() {
    return sceneToJson(this.app.scene)
  }

  canUndo() {
    return this.undoStack.length > 0
  }

  canRedo() {
    return this.redoStack.length > 0
  }

  historyToken() {
    return this.undoStack[this.undoStack.length - 1]?.id ?? 'root'
  }

  beginTransaction(label: string) {
    if (this.transaction) throw new CommandError('A transaction is already open.')
    this.transaction = { before: this.app.scene, label }
  }

  endTransaction() {
    if (!this.transaction) return false
    const { before, label } = this.transaction
    this.transaction = null
    if (canonical(before) === canonical(this.app.scene)) return false
    this.pushUndo({
      id: `u${this.undoSeq += 1}`,
      label,
      before,
      after: this.app.scene,
      timestamp: Date.now(),
    })
    this.redoStack = []
    this.publish()
    return true
  }

  abortTransaction() {
    if (!this.transaction) return
    this.app = { ...this.app, scene: this.transaction.before }
    this.transaction = null
    this.publish()
  }

  execute(name: string, args: unknown = {}, options: ExecuteOptions = {}): CommandResult {
    const batch = this.executeBatch([{ name, args: args && typeof args === 'object' ? args as Record<string, unknown> : {} }], options)
    const result = batch.results[0] ?? { ok: false, command: name, error: batch.error ?? 'Command failed.' }
    if (!batch.ok && result.ok) return { ok: false, command: name, error: batch.error }
    return result
  }

  executeBatch(commands: CommandCall[], options: BatchOptions = {}): BatchResult {
    const source = options.source ?? 'human'
    const beforeScene = this.app.scene
    const beforeView = this.app.view
    const logBefore = this.log.length
    const draft = cloneAppState(this.app)
    const results: CommandResult[] = []
    const pending: Array<{ name: string; args: Record<string, unknown>; outcome: HandlerResult; undoable: boolean }> = []
    let lastId: string | undefined
    let failure: { result: CommandResult; args: Record<string, unknown> } | null = null
    const batchId = commands.length > 1 ? `b${this.logSeq + 1}` : undefined

    for (const call of commands) {
      const name = call?.name
      if (!name || typeof name !== 'string') {
        failure = { result: { ok: false, command: String(name), error: 'Each command needs a name.' }, args: {} }
        break
      }
      const rawArgs = asArgs(call.args ?? {})
      if ('error' in rawArgs) {
        failure = { result: { ok: false, command: name, error: rawArgs.error }, args: {} }
        break
      }
      const args = resolveTokens(rawArgs.args, { lastId, selection: draft.scene.selection })
      if (args.unresolved) {
        failure = { result: { ok: false, command: name, error: 'Nothing to substitute for $last yet. Create an object first.' }, args: args.value }
        break
      }
      const def = COMMAND_MAP[name]
      if (!def) {
        failure = { result: { ok: false, command: name, error: `Unknown command "${name}". Call getToolsSchema() for the registry.` }, args: args.value }
        break
      }
      try {
        const selectionBefore = structuredClone(listedSubSelections(draft.scene))
        const meshesBefore = new Map<string, NonNullable<AppState['scene']['objects'][string]['mesh']>>()
        for (const object of Object.values(draft.scene.objects)) {
          if (object.mesh) meshesBefore.set(object.id, structuredClone(object.mesh))
        }
        const outcome = def.run(draft, args.value)
        const editedId = outcome.data && typeof outcome.data === 'object' && 'id' in outcome.data && typeof outcome.data.id === 'string'
          ? outcome.data.id
          : typeof args.value.id === 'string' ? args.value.id : selectionBefore[0]?.objectId
        const edited = editedId ? draft.scene.objects[editedId] : undefined
        const beforeMesh = editedId ? meshesBefore.get(editedId) : undefined
        if (edited && beforeMesh) {
          recordEditCommand(edited, beforeMesh, name, args.value, selectionBefore)
          refreshEditOwners(edited)
        }
        results.push({ ok: true, command: name, data: outcome.data, label: outcome.label })
        lastId = extractLastId(outcome.data) ?? lastId
        pending.push({ name, args: args.value, outcome, undoable: def.undoable })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        failure = { result: { ok: false, command: name, error: message }, args: args.value }
        break
      }
    }

    if (failure) {
      results.push(failure.result)
      this.remember(failure.result.command, failure.args, source, { label: failure.result.command }, false, false, batchId, failure.result.error)
      this.publish()
      return { ok: false, results, error: failure.result.error, rolledBack: true }
    }

    const sceneChanged = canonical(beforeScene) !== canonical(draft.scene)
    const viewChanged = canonical(beforeView) !== canonical(draft.view)
    if (sceneChanged || viewChanged) {
      shareImagePayloads(beforeScene, draft.scene)
      this.app = draft
    }
    const undoable = pending.some((entry) => entry.undoable)
    if (sceneChanged && undoable && options.recordHistory !== false && !this.transaction) {
      const label = results.map((result) => result.label || result.command).filter(Boolean).slice(0, 3).join(', ')
      this.commitUndo(beforeScene, this.app.scene, label || 'Edit', options)
    }
    for (const entry of pending) this.remember(entry.name, entry.args, source, entry.outcome, true, entry.undoable, batchId)
    if (sceneChanged || viewChanged || this.log.length !== logBefore) this.publish()
    return { ok: true, results }
  }

  undo(source: Source = 'human') {
    if (this.transaction) return false
    const entry = this.undoStack.pop()
    if (!entry) return false
    this.app = { ...this.app, scene: entry.before }
    this.redoStack.push(entry)
    this.remember('undo', { label: entry.label }, source, { label: `Undo ${entry.label}` }, true, false)
    this.publish()
    return true
  }

  redo(source: Source = 'human') {
    if (this.transaction) return false
    const entry = this.redoStack.pop()
    if (!entry) return false
    this.app = { ...this.app, scene: entry.after }
    this.undoStack.push(entry)
    this.remember('redo', { label: entry.label }, source, { label: `Redo ${entry.label}` }, true, false)
    this.publish()
    return true
  }

  private commitUndo(before: SceneState, after: SceneState, label: string, options: ExecuteOptions) {
    const now = Date.now()
    const top = this.undoStack[this.undoStack.length - 1]
    if (
      options.coalesceKey &&
      top?.coalesceKey === options.coalesceKey &&
      now - top.timestamp < (options.coalesceMs ?? 900)
    ) {
      top.after = after
      top.label = label
      top.timestamp = now
      return
    }
    this.pushUndo({
      id: `u${this.undoSeq += 1}`,
      label,
      before,
      after,
      coalesceKey: options.coalesceKey,
      timestamp: now,
    })
    this.redoStack = []
  }

  private pushUndo(entry: UndoEntry) {
    this.undoStack.push(entry)
    if (this.undoStack.length > 100) this.undoStack.shift()
  }

  private remember(
    command: string,
    args: Record<string, unknown>,
    source: Source,
    outcome: HandlerResult,
    ok: boolean,
    undoable: boolean,
    batchId?: string,
    error?: string,
  ) {
    if (outcome.silent && ok) return
    this.logSeq += 1
    const entry: LogEntry = {
      id: `log_${this.logSeq}`,
      command,
      args: structuredClone(args),
      source,
      timestamp: Date.now(),
      ok,
      label: outcome.label ?? command,
      undoable,
      batchId,
    }
    if (error) entry.error = error
    this.log = [...this.log, entry].slice(-400)
  }

  private publish() {
    this.revision += 1
    this.snapshot = this.buildSnapshot()
    for (const listener of this.listeners) listener()
  }

  private buildSnapshot(): PublicSnapshot {
    const undo = this.undoStack[this.undoStack.length - 1]
    const redo = this.redoStack[this.redoStack.length - 1]
    return {
      scene: this.app.scene,
      view: this.app.view,
      log: this.log,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: undo?.label ?? null,
      redoLabel: redo?.label ?? null,
      historyToken: this.historyToken(),
      revision: this.revision,
    }
  }
}

function asArgs(value: unknown): { args: Record<string, unknown> } | { error: string } {
  if (value == null) return { args: {} }
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'Command arguments must be an object.' }
  return { args: value as Record<string, unknown> }
}

function resolveTokens(value: Record<string, unknown>, ctx: { lastId?: string; selection: string[] }): { value: Record<string, unknown>; unresolved?: boolean } {
  let unresolved = false
  const walk = (input: unknown): unknown => {
    if (input === '$last') {
      if (!ctx.lastId) {
        unresolved = true
        return input
      }
      return ctx.lastId
    }
    if (input === '$selection') return [...ctx.selection]
    if (Array.isArray(input)) return input.map((item) => walk(item))
    if (input && typeof input === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(input as Record<string, unknown>)) out[key] = walk(child)
      return out
    }
    return input
  }
  return { value: walk(value) as Record<string, unknown>, unresolved }
}

function extractLastId(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const record = data as { id?: unknown; ids?: unknown }
  if (typeof record.id === 'string') return record.id
  if (Array.isArray(record.ids) && typeof record.ids[0] === 'string') return record.ids[0]
  return undefined
}
