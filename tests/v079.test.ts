import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { buildEditableMesh } from '../src/core/mesh.ts'
import { deleteSubElements } from '../src/core/meshEdit.ts'
import { gridVisibility } from '../src/core/studioGrid.ts'
import { worldBounds } from '../src/core/spatial.ts'
import { setCameraFocus } from '../src/lib/cameraFocus.ts'

describe('v0.7.9 grids, floor, delete, and multi-select', () => {
  it('shows one grid: the draw plane replaces the ground, except when the plane is the ground', () => {
    expect(gridVisibility('object', null)).toEqual({ world: true, draw: false })
    expect(gridVisibility('draw', null)).toEqual({ world: true, draw: false })
    expect(gridVisibility('draw', { kind: 'face', objectId: 'cube_1', faceIndex: 0 })).toEqual({ world: false, draw: true })
    expect(gridVisibility('draw', { kind: 'axis', plane: 'XY', origin: { x: 0, y: 0, z: 0 } })).toEqual({ world: false, draw: true })
    expect(gridVisibility('draw', { kind: 'axis', plane: 'XZ', origin: { x: 1, y: 0, z: 2 } })).toEqual({ world: true, draw: false })
    expect(gridVisibility('edit', { kind: 'face', objectId: 'cube_1', faceIndex: 0 })).toEqual({ world: true, draw: false })
  })

  it('rests a newly added cube, cylinder, and plane on the ground without moving an explicit position', () => {
    setCameraFocus({ x: 2, y: 4, z: -1 })
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    expect(worldBounds(engine.getScene(), 'cube_1').min.y).toBeCloseTo(0, 4)
    expect(engine.getScene().objects.cube_1.transform.position).toMatchObject({ x: 2, z: -1 })

    engine.execute('create_primitive', { type: 'cylinder', id: 'cylinder_1' })
    expect(worldBounds(engine.getScene(), 'cylinder_1').min.y).toBeCloseTo(0, 4)

    engine.execute('create_primitive', { type: 'plane', id: 'plane_1' })
    expect(worldBounds(engine.getScene(), 'plane_1').min.y).toBeCloseTo(0, 4)

    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', transform: { position: { x: 0, y: 2, z: 0 } } })
    expect(engine.getScene().objects.sphere_1.transform.position.y).toBe(2)
    engine.undo()
    expect(engine.getScene().objects.sphere_1).toBeUndefined()
    expect(engine.getScene().objects.plane_1).toBeTruthy()
    setCameraFocus({ x: 0, y: 1.15, z: 0 })
  })

  it('deletes one face, one edge, or one vertex and leaves the cube', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    expect(mesh.faces).toHaveLength(6)
    const face = deleteSubElements(mesh, 'face', [0])
    expect(face.faces).toHaveLength(5)
    expect(face.positions.length).toBeGreaterThan(0)

    const edge = deleteSubElements(mesh, 'edge', [0])
    expect(edge.faces.length).toBeGreaterThan(0)
    expect(edge.faces.length).toBeLessThan(mesh.faces.length)
    expect(edge.positions.length).toBe(mesh.positions.length)

    const vertex = deleteSubElements(mesh, 'vertex', [0])
    expect(vertex.positions).toHaveLength(mesh.positions.length - 1)
    expect(vertex.faces.length).toBeGreaterThan(0)

    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    engine.execute('set_selection_mode', { mode: 'face' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: 0 })
    const removed = engine.execute('delete_object', {})
    expect(removed.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(5)
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(6)

    engine.execute('set_selection_mode', { mode: 'edge' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'edge', index: 0 })
    expect(engine.execute('delete_object', {}).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBeGreaterThan(0)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBeLessThan(6)

    engine.undo()
    engine.execute('set_selection_mode', { mode: 'vertex' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'vertex', index: 0 })
    expect(engine.execute('delete_object', {}).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.positions.length).toBeLessThan(8)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBeGreaterThan(0)

    engine.execute('set_editor_mode', { mode: 'object' })
    expect(engine.execute('delete_object', {}).ok).toBe(true)
    expect(engine.getScene().objects.cube_1).toBeUndefined()
  })

  it('moves every selected face together and leaves the rest of the cube', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    const before = engine.getScene().objects.cube_1.mesh!.positions.map((position) => ({ ...position }))
    engine.execute('set_selection_mode', { mode: 'face' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: 0 })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: 4, mode: 'toggle' })
    const moved = engine.execute('transform_sub_element', {
      id: 'cube_1',
      kind: 'face',
      indices: [0, 4],
      translate: { x: 0, y: 0.4, z: 0 },
    })
    expect(moved.ok).toBe(true)
    const mesh = engine.getScene().objects.cube_1.mesh!
    const selected = new Set([...mesh.faces[0], ...mesh.faces[4]])
    for (const index of selected) {
      expect(mesh.positions[index].y - before[index].y).toBeCloseTo(0.4, 5)
    }
    const untouched = before.findIndex((_, index) => !selected.has(index))
    expect(untouched).toBeGreaterThanOrEqual(0)
    expect(mesh.positions[untouched].y).toBeCloseTo(before[untouched].y, 5)
    expect(engine.getScene().subSelections.map((item) => item.index)).toEqual([0, 4])
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.positions[mesh.faces[0][0]].y).toBeCloseTo(before[mesh.faces[0][0]].y, 5)
  })

  it('deletes every selected face, not only the last one', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    engine.execute('set_selection_mode', { mode: 'face' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: 0 })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: 2, mode: 'toggle' })
    expect(engine.execute('delete_object', {}).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(4)
    expect(engine.getView().editorMode).toBe('edit')
  })
})
