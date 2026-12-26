import { createDocumentState, formatWindowTitle, type UnsavedChoice } from '../core/documentState.ts'
import { engine } from '../studio.ts'
import { downloadText } from './utils.ts'

type DesktopDocument = {
  setDocumentState?: (state: { dirty: boolean; title: string }) => void
  confirmUnsaved?: () => Promise<UnsavedChoice>
  saveSceneFile?: (payload: { json: string; path?: string | null; defaultName?: string }) => Promise<{ ok: boolean; canceled?: boolean; path?: string; name?: string }>
  openSceneFile?: () => Promise<{ ok: boolean; canceled?: boolean; path?: string; name?: string; json?: string }>
  onRequestSave?: (callback: () => void) => () => void
  reportSaveResult?: (ok: boolean) => void
}

const documentState = createDocumentState(engine.historyToken())
const listeners = new Set<() => void>()
let revision = 0

function desktop(): DesktopDocument | undefined {
  return typeof window === 'undefined' ? undefined : window.fynixDesktop
}

function publish() {
  revision += 1
  const dirty = isDocumentDirty()
  const title = currentWindowTitle()
  if (typeof document !== 'undefined') document.title = title
  desktop()?.setDocumentState?.({ dirty, title })
  for (const listener of listeners) listener()
}

export function subscribeDocument(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function documentRevision() {
  return revision
}

export function isDocumentDirty() {
  return documentState.isDirty(engine.historyToken())
}

export function documentMeta() {
  return documentState.meta()
}

export function documentName() {
  return documentState.meta().name
}

export function currentWindowTitle() {
  return formatWindowTitle({ dirty: isDocumentDirty(), documentName: documentState.meta().name })
}

export function markDocumentSaved(next?: { path?: string | null; name?: string | null }) {
  documentState.markSaved(engine.historyToken(), next)
  publish()
}

export function syncDocumentFromEngine() {
  publish()
}

export async function saveDocument(saveAs = false): Promise<boolean> {
  const json = engine.exportJson()
  const meta = documentState.meta()
  const api = desktop()
  if (api?.saveSceneFile) {
    const result = await api.saveSceneFile({
      json,
      path: saveAs ? null : meta.path,
      defaultName: meta.name ?? 'untitled.fynix',
    })
    if (!result?.ok) return false
    markDocumentSaved({ path: result.path ?? meta.path, name: result.name ?? meta.name ?? 'untitled.fynix' })
    return true
  }
  const filename = meta.name ?? 'fynix-studio.scene.json'
  downloadText(filename, json, 'application/json')
  markDocumentSaved({ path: meta.path, name: filename })
  return true
}

export async function openDocumentFromDesktop(): Promise<boolean> {
  const api = desktop()
  if (!api?.openSceneFile) return false
  const result = await api.openSceneFile()
  if (!result?.ok || !result.json) return false
  const imported = engine.execute('import_scene_json', { json: result.json, mode: 'replace' }, { source: 'human' })
  if (!imported.ok) return false
  markDocumentSaved({ path: result.path ?? null, name: result.name ?? null })
  return true
}

export function openDocumentJson(json: string, name?: string | null) {
  const imported = engine.execute('import_scene_json', { json, mode: 'replace' }, { source: 'human' })
  if (!imported.ok) return false
  markDocumentSaved({ path: null, name: name ?? null })
  return true
}

export function newDocument() {
  engine.execute('clear_scene', {}, { source: 'human' })
  markDocumentSaved({ path: null, name: null })
}

export function replaceWithPreset(name: string) {
  const result = engine.execute('load_preset', { name }, { source: 'human' })
  if (!result.ok) return false
  markDocumentSaved({ path: null, name: `${name}.fynix` })
  return true
}

type PromptListener = (open: boolean) => void
const promptListeners = new Set<PromptListener>()
let promptOpen = false
let promptResolver: ((choice: UnsavedChoice) => void) | null = null

function notifyPrompt() {
  for (const listener of promptListeners) listener(promptOpen)
}

export function subscribeUnsavedPrompt(listener: PromptListener) {
  promptListeners.add(listener)
  listener(promptOpen)
  return () => {
    promptListeners.delete(listener)
  }
}

export function unsavedPromptOpen() {
  return promptOpen
}

export function resolveUnsavedPrompt(choice: UnsavedChoice) {
  promptOpen = false
  const resolve = promptResolver
  promptResolver = null
  notifyPrompt()
  resolve?.(choice)
}

export async function promptUnsavedChoice(): Promise<UnsavedChoice> {
  const api = desktop()
  if (api?.confirmUnsaved) return api.confirmUnsaved()
  if (promptResolver) return 'cancel'
  promptOpen = true
  notifyPrompt()
  return new Promise((resolve) => {
    promptResolver = resolve
  })
}

export async function confirmDiscardUnsaved(): Promise<boolean> {
  if (!isDocumentDirty()) return true
  const choice = await promptUnsavedChoice()
  if (choice === 'dont-save') return true
  if (choice === 'save') return saveDocument(false)
  return false
}

let wired = false

export function wireDocumentBridge() {
  if (wired) return
  wired = true
  const api = desktop()
  api?.onRequestSave?.(() => {
    void saveDocument(false).then((ok) => api.reportSaveResult?.(ok))
  })
  engine.subscribe(() => publish())
  publish()
}
