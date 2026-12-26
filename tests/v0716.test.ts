import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { studioMenus } from '../src/core/menuModel.ts'
import { defaultKeymap } from '../src/core/keymap.ts'
import { createUpdateController, reduceUpdateState, initialUpdateState } from '../electron/updateState.js'

describe('v0.7.16 updates and packaging', () => {
  it('walks the update controller through check, download, and install states', () => {
    const controller = createUpdateController('0.7.16')
    expect(controller.getState()).toEqual({ status: 'idle', currentVersion: '0.7.16' })

    expect(controller.apply({ type: 'checking' }).status).toBe('checking')
    const available = controller.apply({ type: 'available', version: '0.7.17' })
    expect(available).toMatchObject({ status: 'available', availableVersion: '0.7.17', currentVersion: '0.7.16' })

    const downloading = controller.apply({ type: 'downloading', percent: 42.4 })
    expect(downloading.status).toBe('downloading')
    expect(downloading.percent).toBeCloseTo(42.4)
    expect(downloading.message).toContain('42%')

    const downloaded = controller.apply({ type: 'downloaded', version: '0.7.17' })
    expect(downloaded).toMatchObject({ status: 'downloaded', availableVersion: '0.7.17', percent: 100 })
  })

  it('reports not-available, error, and dev-mode without throwing', () => {
    const idle = initialUpdateState('0.7.16')
    expect(reduceUpdateState(idle, { type: 'not-available' })).toMatchObject({
      status: 'not-available',
      message: 'Fynix Studio is up to date.',
    })
    expect(reduceUpdateState(idle, { type: 'error', message: 'offline' })).toMatchObject({
      status: 'error',
      message: 'offline',
    })
    expect(reduceUpdateState(idle, { type: 'dev-mode' })).toMatchObject({
      status: 'dev-mode',
      message: 'Auto-updates are active in installed builds.',
    })
  })

  it('adds Check for Updates to the Help menu', () => {
    const menus = studioMenus({
      canUndo: false,
      canRedo: false,
      hasSelection: false,
      canExtrude: false,
      viewMode: 'solid',
      keymap: defaultKeymap(),
    })
    const help = menus.find((menu) => menu.id === 'help')
    const item = help?.items.find((entry) => entry.id === 'check-updates')
    expect(item).toMatchObject({
      label: 'Check for Updates…',
      command: 'check_for_updates',
      disabled: false,
    })
  })

  it('keeps a valid electron-builder config for Windows releases', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string
      build: {
        appId: string
        productName: string
        directories: { output: string }
        files: string[]
        publish: { provider: string; owner: string; repo: string; releaseType: string }
        win: { target: string[] }
        nsis: {
          oneClick: boolean
          allowToChangeInstallationDirectory: boolean
          createDesktopShortcut: boolean
          createStartMenuShortcut: boolean
        }
        mac: { target: string[] }
      }
    }
    expect(pkg.version).toBe('0.7.16')
    expect(pkg.build.appId).toBe('com.fynix.studio')
    expect(pkg.build.productName).toBe('Fynix Studio')
    expect(pkg.build.directories.output).toBe('release')
    expect(pkg.build.files).toEqual(expect.arrayContaining(['dist/**/*', 'electron/**/*', 'server/aiBridge.js']))
    expect(pkg.build.publish).toEqual({
      provider: 'github',
      owner: 'CrypticFynix',
      repo: 'fynix-studio',
      releaseType: 'release',
    })
    expect(pkg.build.win.target).toContain('nsis')
    expect(pkg.build.nsis).toMatchObject({
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
    })
    expect(pkg.build.mac.target).toEqual(expect.arrayContaining(['dmg', 'zip']))
  })
})
