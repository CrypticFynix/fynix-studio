import { describe, expect, it } from 'vitest'
import { frameFromFace, projectUv } from '../src/core/drawPlane.ts'
import { markerUsesDepthTest, nextViewMode, showCommittedDrawEdges } from '../src/core/drawVisibility.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { faceCenter } from '../src/core/mesh.ts'
import {
  applyRebind,
  conflictFor,
  defaultKeymap,
  matchAction,
  resetAction,
  resetAllKeymap,
} from '../src/core/keymap.ts'
import { loadKeymap, saveKeymap } from '../src/lib/keybindings.ts'
import { readViewMode, writeViewMode } from '../src/lib/viewModePrefs.ts'

const bare = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }

describe('committed drawings stay while Draw mode is active', () => {
  it('keeps two face imprints and a plane sketch without leaving Draw mode', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const front = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].z > 0.2))
    const frame = frameFromFace(mesh, front)!
    const center = projectUv(faceCenter(mesh, front), frame)
    engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: front })
    const circle = engine.execute('draw_circle', { center, radius: 0.12, segments: 10 })
    expect(circle.ok).toBe(true)
    expect(engine.getView().editorMode).toBe('draw')
    const afterCircle = engine.getScene().objects.cube_1.mesh!.faces.length
    expect(afterCircle).toBeGreaterThan(mesh.faces.length)
    const rectangle = engine.execute('draw_rectangle', {
      a: { u: center.u + 0.22, v: center.v - 0.08 },
      b: { u: center.u + 0.38, v: center.v + 0.08 },
    })
    expect(rectangle.ok).toBe(true)
    expect(engine.getView().editorMode).toBe('draw')
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBeGreaterThan(afterCircle)
    engine.execute('set_draw_plane', { plane: 'XZ', origin: { x: 2, y: 0, z: 0 } })
    const sketch = engine.execute('draw_rectangle', { a: { u: -0.4, v: -0.3 }, b: { u: 0.4, v: 0.3 } })
    expect(sketch.ok).toBe(true)
    expect(engine.getView().editorMode).toBe('draw')
    const drawn = Object.values(engine.getScene().objects).find((object) => object.id !== 'cube_1')
    expect(drawn?.mesh?.faces.length).toBeGreaterThan(0)
    expect(showCommittedDrawEdges('draw')).toBe(true)
  })
})

describe('view modes', () => {
  it('switches shading and remembers the choice', () => {
    const engine = new CommandEngine()
    expect(engine.getView().viewMode).toBe('rendered')
    const solid = engine.execute('set_view_mode', { mode: 'solid' })
    expect(solid.ok).toBe(true)
    expect(engine.getView().viewMode).toBe('solid')
    expect(engine.getSceneSummary().viewMode).toBe('solid')
    expect(engine.getToolsSchema().some((tool) => tool.name === 'set_view_mode')).toBe(true)
    const same = engine.execute('set_view_mode', { mode: 'solid' })
    expect(same.ok).toBe(true)
    expect(engine.execute('set_view_mode', { mode: 'clay' }).ok).toBe(false)
    expect(nextViewMode('rendered')).toBe('wireframe')
    expect(nextViewMode('wireframe')).toBe('solid')
    expect(markerUsesDepthTest('solid')).toBe(true)
    expect(markerUsesDepthTest('rendered')).toBe(true)
    expect(markerUsesDepthTest('wireframe')).toBe(false)
    const storage = memoryStore()
    writeViewMode(storage, 'wireframe')
    expect(readViewMode(storage)).toBe('wireframe')
    expect(readViewMode(memoryStore())).toBeNull()
  })
})

describe('keybindings', () => {
  it('puts Fill on F, frames with Home, and rebinds with conflicts and reset', () => {
    const defaults = defaultKeymap()
    expect(matchAction({ key: 'f', ...bare }, defaults)).toBe('fill')
    expect(matchAction({ key: 'F', ...bare }, defaults)).toBe('fill')
    expect(matchAction({ key: 'Home', ...bare }, defaults)).toBe('frameSelection')
    expect(matchAction({ key: 'z', ...bare }, defaults)).toBe('viewMode')
    expect(matchAction({ key: 'z', ...bare, ctrlKey: true }, defaults)).toBe('undo')
    expect(matchAction({ key: ',', ...bare, metaKey: true }, defaults)).toBe('preferences')

    const drawChord = defaults.drawMode!
    expect(conflictFor(defaults, 'fill', drawChord)).toBe('drawMode')
    const swapped = applyRebind(defaults, 'fill', drawChord, 'swap')
    expect(swapped.fill).toEqual(drawChord)
    expect(swapped.drawMode).toEqual(defaults.fill)
    const replaced = applyRebind(defaults, 'fill', drawChord, 'replace')
    expect(replaced.fill).toEqual(drawChord)
    expect(replaced.drawMode).toBeNull()
    expect(matchAction({ key: 'd', ...bare }, replaced)).toBe('fill')
    expect(resetAction(replaced, 'drawMode').drawMode).toEqual(defaults.drawMode)
    expect(resetAllKeymap()).toEqual(defaults)

    const storage = memoryStore()
    saveKeymap(storage, swapped)
    expect(loadKeymap(storage).fill).toEqual(drawChord)
    expect(loadKeymap(storage).drawMode).toEqual(defaults.fill)
  })
})

function memoryStore() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}
