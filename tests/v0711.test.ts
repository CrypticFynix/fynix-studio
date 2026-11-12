import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { measureConstraint } from '../src/core/constraint.ts'
import { drawGridSpec, latticePhase, snapToLattice } from '../src/core/gridLayout.ts'
import { resolveDrawSnap } from '../src/core/drawSnap.ts'
import { facePlanarity } from '../src/core/meshEdit.ts'
import { planarNormal, scalePoint } from '../src/core/scaleSelection.ts'
import { worldMatrix } from '../src/core/spatial.ts'

describe('v0.7.11 grid, constraint, scale, and creases', () => {
  it('snaps onto the same lattice the visible grid draws', () => {
    const step = 0.5
    const spec = drawGridSpec(3.2, step)
    expect(spec.cell).toBe(step)
    expect(spec.size % step).toBeCloseTo(0, 8)
    expect(spec.divisions % 2).toBe(0)
    const phase = latticePhase(0.2, step)
    const snapped = snapToLattice(0.1, step, phase)
    const world = 0.2 + snapped
    expect(Math.abs(world / step - Math.round(world / step))).toBeLessThan(1e-8)

    const first = resolveDrawSnap({
      cursor: { u: 0.3, v: 0.8 },
      radius: 0.05,
      tool: 'line',
      alt: false,
      anchor: null,
      refs: [],
      acquired: [],
      gridStep: step,
      gridPhase: { u: phase, v: 0 },
      closeTo: null,
    })
    expect(first.kind).toBe('grid')
    expect(first.uv.u).toBeCloseTo(snapToLattice(0.3, step, phase), 6)
    expect(first.uv.v).toBeCloseTo(1, 6)
  })

  it('sets the distance between two vertices and two parallel faces', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const top = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].y > 0))
    const bottom = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].y < 0))
    const before = measureConstraint(engine.getScene(), { objectId: 'cube_1', kind: 'face', index: bottom }, { objectId: 'cube_1', kind: 'face', index: top }, 1).distance
    expect(before).toBeCloseTo(1, 4)
    const moved = engine.execute('set_constraint_distance', {
      first: { objectId: 'cube_1', kind: 'face', index: bottom },
      second: { objectId: 'cube_1', kind: 'face', index: top },
      distance: 2,
    })
    expect(moved.ok).toBe(true)
    const after = engine.getScene().objects.cube_1.mesh!
    const topY = Math.min(...after.faces[top].map((index) => after.positions[index].y))
    const bottomY = Math.max(...after.faces[bottom].map((index) => after.positions[index].y))
    expect(topY - bottomY).toBeCloseTo(2, 3)
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.positions[after.faces[top][0]].y).toBeCloseTo(mesh.positions[mesh.faces[top][0]].y, 4)

    const vertex = engine.execute('set_constraint_distance', {
      first: { objectId: 'cube_1', kind: 'vertex', index: 0 },
      second: { objectId: 'cube_1', kind: 'vertex', index: 1 },
      distance: 2,
    })
    expect(vertex.ok).toBe(true)
    const points = engine.getScene().objects.cube_1.mesh!.positions
    const span = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y, points[1].z - points[0].z)
    expect(span).toBeCloseTo(2, 3)
    expect(engine.execute('set_constraint_distance', {
      first: { objectId: 'cube_1', kind: 'vertex', index: 0 },
      second: { objectId: 'cube_1', kind: 'vertex', index: 1 },
      distance: 0,
    }).ok).toBe(false)
  })

  it('scales a planar selection inside its plane and a volume uniformly', () => {
    const flat = [
      { x: -1, y: 0, z: -1 },
      { x: 1, y: 0, z: -1 },
      { x: 1, y: 0, z: 1 },
      { x: -1, y: 0, z: 1 },
    ]
    const normal = planarNormal(flat, 1e-4)
    expect(Math.abs(normal?.y ?? 0)).toBeCloseTo(1, 4)
    const scaled = scalePoint(flat[2], { x: 0, y: 0, z: 0 }, 2, 'planar', normal)
    expect(scaled).toEqual({ x: 2, y: 0, z: 2 })
    const locked = scalePoint(flat[2], { x: 0, y: 0, z: 0 }, 3, 'x', normal)
    expect(locked).toEqual({ x: 3, y: 0, z: 1 })
    expect(planarNormal([{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 1 }], 1e-4)).toBeNull()
  })

  it('splits a quad after a vertex move, not only after delete', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'plane', id: 'plane_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    expect(engine.getScene().objects.plane_1.mesh!.faces).toHaveLength(1)
    const moved = engine.execute('move_vertex', { id: 'plane_1', index: 2, delta: { x: 0, y: 0, z: 0.5 } })
    expect(moved.ok).toBe(true)
    const mesh = engine.getScene().objects.plane_1.mesh!
    expect(mesh.faces.length).toBeGreaterThan(1)
    for (const face of mesh.faces) expect(facePlanarity(mesh.positions, face)).toBeLessThan(1e-4)
    const shared = countSharedEdges(mesh.faces)
    expect(shared).toBeGreaterThan(0)
    engine.undo()
    expect(engine.getScene().objects.plane_1.mesh!.faces).toHaveLength(1)
    expect(worldMatrix(engine.getScene(), 'plane_1')).toBeTruthy()
  })
})

function countSharedEdges(faces: number[][]) {
  const seen = new Map<string, number>()
  for (const face of faces) {
    for (let index = 0; index < face.length; index += 1) {
      const a = face[index]
      const b = face[(index + 1) % face.length]
      const key = `${Math.min(a, b)}:${Math.max(a, b)}`
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  return [...seen.values()].filter((count) => count > 1).length
}
