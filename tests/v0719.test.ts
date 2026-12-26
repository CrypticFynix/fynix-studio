import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { choiceFromButtonIndex, closeDecision, UNSAVED_BUTTONS, UNSAVED_DIALOG } from '../electron/closeGuard.js'
import { quitAndInstallSilent, SILENT_INSTALL_ARGS, UPDATE_READY_MESSAGE, reduceUpdateState, initialUpdateState } from '../electron/updateState.js'
import {
  boundsVisibleOnDisplays,
  loadResolvedWindowState,
  parseWindowState,
  readWindowStateFile,
  resolveWindowState,
  writeWindowStateFile,
} from '../electron/windowState.js'
import { createDocumentState, formatWindowTitle } from '../src/core/documentState.ts'
import { CommandEngine } from '../src/core/engine.ts'

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } }
const displays = [primary]

describe('v0.7.19 window state, dirty documents, and silent updates', () => {
  it('loads, saves, and validates window bounds, including off-screen and corrupt files', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fynix-window-'))
    const file = path.join(dir, 'window-state.json')
    const saved = { x: 120, y: 80, width: 1400, height: 900, isMaximized: true, isFullScreen: false }
    expect(writeWindowStateFile(file, saved)).toBe(true)
    expect(readWindowStateFile(file)).toMatchObject(saved)
    expect(loadResolvedWindowState(file, displays, primary)).toMatchObject({
      x: 120,
      y: 80,
      width: 1400,
      height: 900,
      isMaximized: true,
    })

    const offscreen = resolveWindowState(
      { x: 8000, y: 8000, width: 1400, height: 900, isMaximized: false, isFullScreen: false },
      displays,
      primary,
    )
    expect(boundsVisibleOnDisplays(offscreen, displays)).toBe(true)
    expect(offscreen.x).toBeGreaterThanOrEqual(0)
    expect(offscreen.width).toBe(1480)
    expect(offscreen.height).toBe(940)

    writeFileSync(file, '{not json')
    expect(readWindowStateFile(file)).toBeNull()
    expect(loadResolvedWindowState(file, displays, primary)).toMatchObject({ width: 1480, height: 940, isMaximized: false })
    expect(parseWindowState({ x: 1, y: 2 })).toBeNull()
    expect(resolveWindowState({ x: 10, y: 10, width: 200, height: 100 }, displays, primary)).toMatchObject({
      width: 1024,
      height: 680,
    })
  })

  it('tracks dirty state across edit, save, undo to the save point, and redo', () => {
    const engine = new CommandEngine()
    const document = createDocumentState(engine.historyToken())
    expect(document.isDirty(engine.historyToken())).toBe(false)

    expect(engine.execute('create_primitive', { type: 'box', id: 'cube_1' }).ok).toBe(true)
    expect(document.isDirty(engine.historyToken())).toBe(true)

    document.markSaved(engine.historyToken(), { path: '/tmp/cottage.fynix', name: 'cottage.fynix' })
    expect(document.isDirty(engine.historyToken())).toBe(false)
    expect(formatWindowTitle({ dirty: false, documentName: 'cottage.fynix' })).toBe('Fynix Studio — cottage.fynix')

    expect(engine.undo()).toBe(true)
    expect(document.isDirty(engine.historyToken())).toBe(true)
    expect(formatWindowTitle({ dirty: true, documentName: 'cottage.fynix' })).toBe('Fynix Studio — cottage.fynix •')

    expect(engine.redo()).toBe(true)
    expect(document.isDirty(engine.historyToken())).toBe(false)

    expect(engine.undo()).toBe(true)
    expect(engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1' }).ok).toBe(true)
    expect(document.isDirty(engine.historyToken())).toBe(true)
  })

  it('decides close, save, and cancel without looping', () => {
    expect(UNSAVED_BUTTONS).toEqual(['Save', "Don't Save", 'Cancel'])
    expect(UNSAVED_DIALOG.defaultId).toBe(2)
    expect(UNSAVED_DIALOG.cancelId).toBe(2)
    expect(choiceFromButtonIndex(0)).toBe('save')
    expect(choiceFromButtonIndex(1)).toBe('dont-save')
    expect(choiceFromButtonIndex(2)).toBe('cancel')
    expect(closeDecision({ dirty: false })).toBe('close')
    expect(closeDecision({ dirty: true, choice: 'cancel' })).toBe('stay')
    expect(closeDecision({ dirty: true, choice: 'dont-save' })).toBe('close')
    expect(closeDecision({ dirty: true, choice: 'save', saveSucceeded: false })).toBe('save-then-close')
    expect(closeDecision({ dirty: true, choice: 'save', saveSucceeded: true })).toBe('close')
  })

  it('installs a downloaded update with quitAndInstall(true, true)', () => {
    const calls: unknown[][] = []
    quitAndInstallSilent({
      quitAndInstall: (...args: unknown[]) => {
        calls.push(args)
      },
    })
    expect(SILENT_INSTALL_ARGS).toEqual([true, true])
    expect(calls).toEqual([[true, true]])
    const updater = readFileSync(new URL('../electron/updater.js', import.meta.url), 'utf8')
    expect(updater).toContain('quitAndInstallSilent(autoUpdater)')
    expect(updater).toContain('autoInstallOnAppQuit = true')
    expect(reduceUpdateState(initialUpdateState('0.7.19'), { type: 'downloaded', version: '0.7.20' }).message).toBe(UPDATE_READY_MESSAGE)
  })

  it('names the Windows installer without spaces so latest.yml matches the uploaded asset', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string
      build: {
        win: { artifactName?: string }
        nsis: { artifactName?: string; oneClick: boolean; perMachine?: boolean; allowToChangeInstallationDirectory: boolean }
      }
    }
    expect(pkg.version).toBe('0.7.20')
    const artifactName = pkg.build.nsis.artifactName ?? pkg.build.win.artifactName ?? ''
    expect(artifactName).toBe('Fynix-Studio-Setup-${version}.${ext}')
    expect(artifactName.includes(' ')).toBe(false)
    expect(pkg.build.nsis.oneClick).toBe(false)
    expect(pkg.build.nsis.allowToChangeInstallationDirectory).toBe(true)
    expect(pkg.build.nsis.perMachine).toBe(false)
  })
})
