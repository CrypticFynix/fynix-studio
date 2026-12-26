import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('v0.7.17 app icon', () => {
  it('ships the rounded icon assets for packaging and the favicon', () => {
    for (const file of ['build/icon.ico', 'build/icon.png', 'public/icon.png']) {
      expect(existsSync(file)).toBe(true)
      expect(statSync(file).size).toBeGreaterThan(1000)
    }
    expect(readFileSync('public/icon.png').equals(readFileSync('build/icon.png'))).toBe(true)
  })

  it('points electron-builder at the icon assets', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string
      build: {
        directories: { output: string; buildResources: string }
        files: string[]
        win: { icon: string }
        nsis: { installerIcon: string; uninstallerIcon: string }
        mac: { icon: string }
        linux: { icon: string }
      }
    }
    expect(pkg.version).toBe('0.7.18')
    expect(pkg.build.directories).toMatchObject({ output: 'release', buildResources: 'build' })
    expect(pkg.build.files).toEqual(expect.arrayContaining(['build/icon.png', 'build/icon.ico', 'dist/**/*']))
    expect(pkg.build.win.icon).toBe('build/icon.ico')
    expect(pkg.build.nsis.installerIcon).toBe('build/icon.ico')
    expect(pkg.build.nsis.uninstallerIcon).toBe('build/icon.ico')
    expect(pkg.build.mac.icon).toBe('build/icon.png')
    expect(pkg.build.linux.icon).toBe('build/icon.png')
  })
})
