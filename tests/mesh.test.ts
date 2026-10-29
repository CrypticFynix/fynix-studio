import { describe, expect, it } from 'vitest'
import { createAiApi } from '../src/core/api.ts'
import { CommandEngine } from '../src/core/engine.ts'
import {
  buildEditableMesh,
  extrudeFace,
  faceNormal,
  meshEdges,
  pickSubElement,
  transformSubElement,
} from '../src/core/mesh.ts'
import { middleDragAction, selectionModeForKey, transformModeForKey } from '../src/core/shortcuts.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

function screenOf(point: Vec3) {
  return { x: point.x * 100, y: point.y * 100 }
}

function identity<T>(value: T) {
  return value
}

describe('transform shortcuts', () => {
  it('maps T, R, and S to translate, rotate, and scale', () => {
    expect(transformModeForKey('t')).toBe('translate')
    expect(transformModeForKey('r')).toBe('rotate')
    expect(transformModeForKey('s')).toBe('scale')
    expect(transformModeForKey('w')).toBeNull()
    expect(transformModeForKey('e')).toBeNull()
    expect(selectionModeForKey('1')).toBe('auto')
    expect(selectionModeForKey('2')).toBe('vertex')
    expect(selectionModeForKey('3')).toBe('edge')
    expect(selectionModeForKey('4')).toBe('face')
    expect(selectionModeForKey('5')).toBeNull()
    expect(middleDragAction(false)).toBe('rotate')
    expect(middleDragAction(true)).toBe('pan')
  })
})

describe('editable mesh topology', () => {
  it('welds a default box into 8 vertices and 6 quad faces with outward normals', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    expect(mesh.positions).toHaveLength(8)
    expect(mesh.faces).toHaveLength(6)
    expect(mesh.faces.every((face) => face.length === 4)).toBe(true)
    for (const [index] of mesh.faces.entries()) {
      const normal = faceNormal(mesh, index)
      const center = mesh.faces[index].reduce(
        (sum, vertex) => ({
          x: sum.x + mesh.positions[vertex].x,
          y: sum.y + mesh.positions[vertex].y,
          z: sum.z + mesh.positions[vertex].z,
        }),
        { x: 0, y: 0, z: 0 },
      )
      const dot = normal.x * center.x + normal.y * center.y + normal.z * center.z
      expect(dot).toBeGreaterThan(0)
    }
  })

  it('auto-picks a vertex, an edge, or a face from screen distance', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const face = pick(mesh, { x: 0, y: 0, z: 5 }, { x: 0, y: 0 })
    expect(face?.kind).toBe('face')

    const vertex = pick(mesh, { x: 0.48, y: 0.48, z: 5 }, { x: 48, y: 48 })
    expect(vertex?.kind).toBe('vertex')
    const corner = mesh.positions[vertex?.index ?? -1]
    expect(corner.x).toBeCloseTo(0.5, 4)
    expect(corner.y).toBeCloseTo(0.5, 4)

    const edge = pick(mesh, { x: 0, y: 0.5, z: 5 }, { x: 0, y: 50 })
    expect(edge?.kind).toBe('edge')
    const ends = meshEdges(mesh)[edge?.index ?? -1]
    const ys = [mesh.positions[ends.a].y, mesh.positions[ends.b].y]
    expect(ys.every((value) => Math.abs(value - 0.5) < 1e-4)).toBe(true)
  })

  it('points every extruded side wall outward from the original face', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const front = mesh.faces.findIndex((_, index) => faceNormal(mesh, index).z > 0.9)
    const center = mesh.faces[front].reduce(
      (sum, vertex) => ({
        x: sum.x + mesh.positions[vertex].x / mesh.faces[front].length,
        y: sum.y + mesh.positions[vertex].y / mesh.faces[front].length,
        z: sum.z + mesh.positions[vertex].z / mesh.faces[front].length,
      }),
      { x: 0, y: 0, z: 0 },
    )
    const extruded = extrudeFace(mesh, front, 0.5)
    expect(extruded.faces.length).toBe(mesh.faces.length + mesh.faces[front].length)
    for (let index = mesh.faces.length; index < extruded.faces.length; index += 1) {
      const normal = faceNormal(extruded, index)
      const base = extruded.faces[index].filter((vertex) => vertex < mesh.positions.length)
      const midpoint = base.reduce(
        (sum, vertex) => ({
          x: sum.x + extruded.positions[vertex].x / base.length,
          y: sum.y + extruded.positions[vertex].y / base.length,
          z: sum.z + extruded.positions[vertex].z / base.length,
        }),
        { x: 0, y: 0, z: 0 },
      )
      const outward = { x: midpoint.x - center.x, y: midpoint.y - center.y, z: midpoint.z - center.z }
      const dot = normal.x * outward.x + normal.y * outward.y + normal.z * outward.z
      expect(dot).toBeGreaterThan(0)
    }
  })

  it('keeps the vertex or edge selected after a move', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'vertex', index: 3 })
    engine.execute('move_vertex', { id: 'cube_1', index: 3, delta: { x: 0, y: 0.2, z: 0 } })
    expect(engine.getScene().subSelection).toEqual({ objectId: 'cube_1', kind: 'vertex', index: 3 })
    engine.execute('transform_sub_element', { id: 'cube_1', kind: 'vertex', index: 3, translate: { x: 0.1, y: 0, z: 0 } })
    expect(engine.getScene().subSelection).toEqual({ objectId: 'cube_1', kind: 'vertex', index: 3 })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'edge', index: 2 })
    engine.execute('move_edge', { id: 'cube_1', index: 2, delta: { x: 0, y: 0, z: 0.15 } })
    expect(engine.getScene().subSelection).toEqual({ objectId: 'cube_1', kind: 'edge', index: 2 })
  })

  it('moves a vertex and restores it', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const before = mesh.positions[0].y
    const moved = transformSubElement(mesh, 'vertex', 0, { translate: { x: 0, y: 0.4, z: 0 } })
    expect(moved.positions[0].y).toBeCloseTo(before + 0.4, 5)
    expect(moved.edited).toBe(true)
    expect(mesh.positions[0].y).toBeCloseTo(before, 5)
  })
})

describe('extrude_face command', () => {
  it('builds side walls, offsets the cap along its normal, and undoes in one step', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 0, y: 0, z: 0 } },
    })
    const before = structuredClone(engine.getScene().objects.cube_1.mesh) as EditableMesh
    const front = before.faces.findIndex((_, index) => faceNormal(before, index).z > 0.9)
    expect(front).toBeGreaterThanOrEqual(0)
    const result = engine.execute('extrude_face', { id: 'cube_1', faceIndex: front, distance: 0.5 })
    expect(result.ok).toBe(true)
    const after = engine.getScene().objects.cube_1.mesh as EditableMesh
    expect(after.positions).toHaveLength(before.positions.length + 4)
    expect(after.faces).toHaveLength(before.faces.length + 4)
    expect(after.edited).toBe(true)
    const cap = after.faces[front].map((index) => after.positions[index])
    expect(cap.every((position) => position.z > 0.9)).toBe(true)
    expect(engine.getScene().subSelection).toEqual({ objectId: 'cube_1', kind: 'face', index: front })
    const summary = engine.getSceneSummary()
    expect(summary.subSelection?.label).toBe(`face #${front}`)
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh?.positions).toHaveLength(8)
    expect(engine.getScene().objects.cube_1.mesh?.edited).toBe(false)
    engine.redo()
    expect(engine.getScene().objects.cube_1.mesh?.positions).toHaveLength(12)
  })

  it('lets an agent extrude and move a face through the command api', () => {
    const engine = new CommandEngine()
    const api = createAiApi(engine)
    api.executeCommand('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const names = api.getToolsSchema().map((tool) => tool.name)
    for (const name of ['select_sub_element', 'transform_sub_element', 'move_vertex', 'move_edge', 'move_face', 'extrude_face', 'set_selection_mode']) {
      expect(names).toContain(name)
    }
    const mesh = engine.getScene().objects.cube_1.mesh as EditableMesh
    const top = mesh.faces.findIndex((_, index) => faceNormal(mesh, index).y > 0.9)
    const extruded = api.executeCommand('extrude_face', { id: 'cube_1', faceIndex: top, distance: 0.3 })
    expect(extruded.ok).toBe(true)
    const moved = api.executeCommand('move_face', { id: 'cube_1', index: top, delta: { x: 0, y: 0.2, z: 0 } })
    expect(moved.ok).toBe(true)
    const cap = (engine.getScene().objects.cube_1.mesh as EditableMesh).faces[top]
    const highest = Math.max(...cap.map((index) => (engine.getScene().objects.cube_1.mesh as EditableMesh).positions[index].y))
    expect(highest).toBeGreaterThan(0.9)
  })
})

function pick(mesh: EditableMesh, origin: Vec3, pointer: { x: number; y: number }) {
  return pickSubElement({
    mesh,
    localToWorld: identity,
    worldToScreen: screenOf,
    rayOrigin: origin,
    rayDirection: { x: 0, y: 0, z: -1 },
    pointer,
    mode: 'auto',
  })
}
