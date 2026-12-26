import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { marqueeAllowed } from '../src/core/marqueeGate.ts'
import { marqueeObjectIds, marqueeSubElements, normalizeRect } from '../src/core/marquee.ts'
import { faceFrontFacing, sampleVisible } from '../src/core/occlusion.ts'
import { clickSelectMode, marqueeSelectMode, selectThrough } from '../src/lib/selectMode.ts'
import { extrudeFaceScaled } from '../src/core/extrudeScale.ts'
import { lockedRotation, parseTypedNumber, snapAngle } from '../src/core/transformGesture.ts'
import { gridFadeRatio } from '../src/core/gridFade.ts'
import { buildEditableMesh } from '../src/core/mesh.ts'
import { defaultGeometry } from '../src/core/geometry.ts'

const idleGate = {
  editorMode: 'object' as const,
  selectTool: 'click' as const,
  selectArmed: true,
  modelToolActive: false,
  extruding: false,
  scaling: false,
  transforming: false,
  revolving: false,
  constraining: false,
}

describe('v0.7.20 selection, draw axis, extrude scale, rotate, and grid', () => {
  it('allows a marquee only for Select or Box Select', () => {
    expect(marqueeAllowed(idleGate)).toBe(true)
    expect(marqueeAllowed({ ...idleGate, selectTool: 'box', selectArmed: false })).toBe(true)
    expect(marqueeAllowed({ ...idleGate, selectArmed: false })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, modelToolActive: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, extruding: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, editorMode: 'draw' })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, scaling: true })).toBe(false)
  })

  it('uses the real occlusion path for a cube behind a cube and a sphere back face', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'front', transform: { position: { x: 0, y: 0.5, z: 1.2 } } })
    engine.execute('create_primitive', { type: 'box', id: 'back', transform: { position: { x: 0, y: 0.5, z: -1.2 } } })
    const scene = engine.getScene()
    const camera = { x: 0, y: 0.5, z: 6 }
    const frontPoint = { x: 0, y: 0.5, z: 1.7 }
    const backPoint = { x: 0, y: 0.5, z: -0.7 }
    expect(sampleVisible(scene, camera, frontPoint, 'front')).toBe(true)
    expect(sampleVisible(scene, camera, backPoint, 'back')).toBe(false)

    const project = (point: { x: number; y: number; z: number }) => ({ x: point.x * 40 + 200, y: -point.y * 40 + 200 })
    const rect = normalizeRect({ x: 0, y: 0 }, { x: 400, y: 400 })
    const visible = (point: { x: number; y: number; z: number }, objectId: string) => sampleVisible(scene, camera, point, objectId)
    expect(marqueeObjectIds(scene, rect, project, visible, false)).toEqual(['front'])
    expect(marqueeObjectIds(scene, rect, project, visible, true).sort()).toEqual(['back', 'front'])

    engine.execute('clear_scene')
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1' })
    const sphere = engine.getScene()
    const mesh = sphere.objects.sphere_1.mesh!
    const front = mesh.faces.findIndex((_, index) => faceFrontFacing(sphere, 'sphere_1', index, camera))
    const back = mesh.faces.findIndex((_, index) => !faceFrontFacing(sphere, 'sphere_1', index, camera))
    expect(front).toBeGreaterThanOrEqual(0)
    expect(back).toBeGreaterThanOrEqual(0)
    const faces = marqueeSubElements(sphere, 'sphere_1', 'face', rect, project, (point, objectId, _kind, index) => {
      return sampleVisible(sphere, camera, point, objectId) && faceFrontFacing(sphere, objectId, index, camera)
    }, false)
    expect(faces).toContain(front)
    expect(faces).not.toContain(back)
  })

  it('treats Shift-click as toggle and Shift-drag as select-through', () => {
    expect(clickSelectMode({ shiftKey: true })).toBe('toggle')
    expect(clickSelectMode({ ctrlKey: true })).toBe('toggle')
    expect(clickSelectMode({})).toBe('replace')
    expect(selectThrough({ shiftKey: true })).toBe(true)
    expect(selectThrough({ shiftKey: false })).toBe(false)
    expect(marqueeSelectMode({ shiftKey: true })).toBe('add')
    expect(marqueeSelectMode({ ctrlKey: true })).toBe('add')
    expect(marqueeSelectMode({ ctrlKey: true, altKey: true })).toBe('remove')
  })

  it('chooses a draw axis on an empty scene', () => {
    const engine = new CommandEngine()
    expect(Object.keys(engine.getScene().objects)).toHaveLength(0)
    expect(engine.execute('set_draw_plane', { axis: 'z' }).ok).toBe(true)
    expect(engine.getView().editorMode).toBe('draw')
    expect(engine.getView().drawAxis).toBe('z')
    expect(engine.getView().drawPlane).toMatchObject({ kind: 'axis', plane: 'XY' })
    expect(engine.execute('set_draw_plane', { axis: 'x' }).ok).toBe(true)
    expect(engine.getView().drawPlane).toMatchObject({ kind: 'axis', plane: 'YZ' })
  })

  it('extrudes then scales the cap as one undoable operation', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const top = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].y > 0.4))
    const scaled = extrudeFaceScaled(mesh, top, 0.4, 0.5)
    expect(scaled.faces.length).toBeGreaterThan(mesh.faces.length)
    const cap = scaled.faces[top]
    const width = Math.max(...cap.map((index) => scaled.positions[index].x)) - Math.min(...cap.map((index) => scaled.positions[index].x))
    expect(width).toBeLessThan(0.6)

    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
    const face = engine.getScene().objects.cube_1.mesh!.faces.findIndex((item) => item.every((index) => engine.getScene().objects.cube_1.mesh!.positions[index].y > 0.4))
    expect(engine.execute('extrude_face', { id: 'cube_1', faceIndex: face, distance: 0.4, scale: 0.5 }).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.editStack?.ops).toHaveLength(1)
    expect(engine.getScene().objects.cube_1.editStack?.ops[0].args).toMatchObject({ distance: 0.4, scale: 0.5 })
    expect(engine.undo()).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(6)
  })

  it('applies typed rotation degrees and axis locks', () => {
    expect(parseTypedNumber('45')).toBe(45)
    expect(parseTypedNumber('-12.5')).toBe(-12.5)
    expect(snapAngle(22, 15)).toBe(15)
    expect(lockedRotation(30, 'y')).toEqual({ x: 0, y: 30, z: 0 })
    expect(lockedRotation(30, null)).toEqual({ x: 30, y: 30, z: 30 })
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    expect(engine.execute('rotate_object', { id: 'cube_1', y: 45 }).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.transform.rotation.y).toBeCloseTo(45)
  })

  it('keeps the grid fade ratio constant across zoom levels', () => {
    expect(gridFadeRatio(4)).toBeCloseTo(gridFadeRatio(28))
    expect(gridFadeRatio(2)).toBeCloseTo(3.4)
  })
})
