import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { meshEdges } from '../src/core/mesh.ts'
import {
  bridgeSelection,
  dissolveSelection,
  flipNormals,
  knifeCut,
  mergeVertices,
  subdivideMesh,
} from '../src/core/modelTools.ts'
import type { EditableMesh } from '../src/core/types.ts'

function cube() {
  const engine = new CommandEngine()
  engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
  return engine
}

function openEdges(mesh: EditableMesh) {
  return meshEdges(mesh).filter((edge) => edge.faceIndices.length !== 2).length
}

describe('v0.7.13 edit mode tools', () => {
  it('bevels and chamfers a cube edge, keeps the mesh closed, and undoes', () => {
    const engine = cube()
    engine.execute('set_material', { id: 'cube_1', faces: [0], color: '#e24b4b' })
    const beveled = engine.execute('bevel', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.1, segments: 3, profile: 0.7 })
    expect(beveled.ok).toBe(true)
    const mesh = engine.getScene().objects.cube_1.mesh!
    expect(mesh.faces.length).toBeGreaterThan(6)
    expect(openEdges(mesh)).toBe(0)
    expect(mesh.faceMaterials?.some((item) => item?.color === '#e24b4b')).toBe(true)
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(6)

    const chamfered = engine.execute('chamfer', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.08 })
    expect(chamfered.ok).toBe(true)
    expect(openEdges(engine.getScene().objects.cube_1.mesh!)).toBe(0)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBe(7)
  })

  it('loop-cuts a cube and subdivides a face', () => {
    const engine = cube()
    const cut = engine.execute('loop_cut', { id: 'cube_1', edge: 0, cuts: 2, slide: 0.5 })
    expect(cut.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBe(14)
    expect(openEdges(engine.getScene().objects.cube_1.mesh!)).toBe(0)
    engine.undo()
    const divided = engine.execute('subdivide', { id: 'cube_1', kind: 'face', indices: [0], cuts: 1 })
    expect(divided.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBe(9)
    expect(openEdges(engine.getScene().objects.cube_1.mesh!)).toBe(0)
  })

  it('insets a face with a quad border and inherited material', () => {
    const engine = cube()
    engine.execute('set_material', { id: 'cube_1', faces: [0], color: '#2244aa' })
    const result = engine.execute('inset_faces', { id: 'cube_1', faces: [0], thickness: 0.15, depth: 0.02 })
    expect(result.ok).toBe(true)
    const mesh = engine.getScene().objects.cube_1.mesh!
    expect(mesh.faces.length).toBe(10)
    expect(mesh.faces.filter((face) => face.length === 4).length).toBe(10)
    expect(openEdges(mesh)).toBe(0)
    expect(mesh.faceMaterials?.filter((item) => item?.color === '#2244aa').length).toBeGreaterThanOrEqual(5)
  })

  it('merges, dissolves, bridges, flips, and cuts with the knife', () => {
    const engine = cube()
    const mesh = engine.getScene().objects.cube_1.mesh!
    const merged = mergeVertices(mesh, [0, 1], 'center')
    expect(merged.positions.length).toBeLessThan(mesh.positions.length)

    const divided = subdivideMesh(mesh, 'face', [0], 1)
    const dissolved = dissolveSelection(divided, 'face', [0, 1])
    expect(dissolved.faces.length).toBeLessThan(divided.faces.length)
    expect(openEdges(dissolved)).toBe(0)

    const flipped = flipNormals(mesh, [0])
    expect(flipped.faces[0]).toEqual([...mesh.faces[0]].reverse())

    const face = mesh.faces[0]
    const cut = knifeCut(mesh, [mesh.positions[face[0]], mesh.positions[face[2]]])
    expect(cut.faces.length).toBeGreaterThan(mesh.faces.length)

    const left = mesh.faces[2]
    const right = mesh.faces[3]
    const bridged = bridgeSelection(mesh, 'face', [2, 3])
    expect(bridged.faces.length).toBe(mesh.faces.length + left.length)
    expect(right.length).toBe(left.length)

    const undo = cube()
    undo.execute('inset_faces', { id: 'cube_1', faces: [0], thickness: 0.1 })
    undo.undo()
    expect(undo.getScene().objects.cube_1.mesh!.faces).toHaveLength(6)
    undo.redo()
    expect(undo.getScene().objects.cube_1.mesh!.faces.length).toBe(10)
  })

  it('exposes the new tools on the protocol', () => {
    const engine = new CommandEngine()
    expect(engine.getProtocol().version).toBe('0.7.16')
    const names = engine.getToolsSchema().map((tool) => tool.name)
    for (const name of ['bevel', 'chamfer', 'loop_cut', 'inset_faces', 'subdivide', 'merge_vertices', 'dissolve', 'bridge', 'knife', 'flip_normals']) {
      expect(names).toContain(name)
    }
  })
})
