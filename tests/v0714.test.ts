import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { sceneFromUnknown, sceneToJson } from '../src/core/sceneFile.ts'
import type { EditableMesh } from '../src/core/types.ts'

function started() {
  const engine = new CommandEngine()
  engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
  engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
  return engine
}

function meshOf(engine: CommandEngine): EditableMesh {
  return engine.getScene().objects.cube_1.mesh!
}

describe('v0.7.14 edit stack', () => {
  it('retunes bevel, chamfer, loop cut, inset, subdivide, and merge after later edits', () => {
    const engine = started()
    engine.execute('set_material', { id: 'cube_1', faces: [0], color: '#e24b4b' })
    expect(engine.execute('bevel', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.08, segments: 2, profile: 0.4 }).ok).toBe(true)
    expect(engine.execute('loop_cut', { id: 'cube_1', edge: 0, cuts: 1, slide: 0.5 }).ok).toBe(true)
    const stack = engine.getScene().objects.cube_1.editStack
    expect(stack?.ops.map((op) => op.tool)).toEqual(['bevel', 'loopCut'])
    const bevelId = stack!.ops[0].id
    const before = meshOf(engine).positions.length
    expect(engine.execute('set_edit_op', { id: 'cube_1', opId: bevelId, width: 0.14, segments: 4, profile: 0.9 }).ok).toBe(true)
    expect(meshOf(engine).positions.length).not.toBe(before)
    expect(engine.getScene().objects.cube_1.editStack?.ops[0].args).toMatchObject({ width: 0.14, segments: 4 })
    expect(meshOf(engine).faceMaterials?.some((item) => item?.color === '#e24b4b')).toBe(true)

    const chamfer = started()
    chamfer.execute('chamfer', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.06 })
    const chamferId = chamfer.getScene().objects.cube_1.editStack!.ops[0].id
    const chamferFaces = meshOf(chamfer).faces.length
    chamfer.execute('set_edit_op', { id: 'cube_1', opId: chamferId, width: 0.12 })
    expect(meshOf(chamfer).faces.length).toBe(chamferFaces)
    expect(chamfer.getScene().objects.cube_1.editStack!.ops[0].args.width).toBe(0.12)

    const cut = started()
    cut.execute('loop_cut', { id: 'cube_1', edge: 0, cuts: 1, slide: 0.5 })
    const cutId = cut.getScene().objects.cube_1.editStack!.ops[0].id
    cut.execute('set_edit_op', { id: 'cube_1', opId: cutId, cuts: 3, slide: 0.35 })
    expect(meshOf(cut).faces.length).toBeGreaterThan(10)

    const inset = started()
    inset.execute('inset_faces', { id: 'cube_1', faces: [0], thickness: 0.1, depth: 0 })
    const insetId = inset.getScene().objects.cube_1.editStack!.ops[0].id
    inset.execute('set_edit_op', { id: 'cube_1', opId: insetId, thickness: 0.18, depth: 0.04, outset: false, individual: true })
    expect(inset.getScene().objects.cube_1.editStack!.ops[0].args).toMatchObject({ thickness: 0.18, depth: 0.04 })
    inset.execute('set_edit_op', { id: 'cube_1', opId: insetId, outset: true, thickness: 0.08 })
    expect(Number(inset.getScene().objects.cube_1.editStack!.ops[0].args.thickness)).toBeLessThan(0)

    const divided = started()
    divided.execute('subdivide', { id: 'cube_1', kind: 'face', indices: [0], cuts: 1 })
    const subId = divided.getScene().objects.cube_1.editStack!.ops[0].id
    const once = meshOf(divided).faces.length
    divided.execute('set_edit_op', { id: 'cube_1', opId: subId, cuts: 2 })
    expect(meshOf(divided).faces.length).toBeGreaterThan(once)

    const merged = started()
    merged.execute('merge_vertices', { id: 'cube_1', indices: [0, 1], mode: 'center' })
    const mergeId = merged.getScene().objects.cube_1.editStack!.ops[0].id
    merged.execute('set_edit_op', { id: 'cube_1', opId: mergeId, mergeMode: 'first' })
    expect(merged.getScene().objects.cube_1.editStack!.ops[0].args.mode).toBe('first')
    merged.execute('set_edit_op', { id: 'cube_1', opId: mergeId, mergeMode: 'distance', threshold: 0.02 })
    expect(merged.getScene().objects.cube_1.editStack!.ops[0].args).toMatchObject({ mode: 'distance', threshold: 0.02 })
  })

  it('toggles, removes, bakes, undoes, and survives save and load', () => {
    const engine = started()
    const original = structuredClone(meshOf(engine))
    engine.execute('bevel', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.1, segments: 3, profile: 0.7 })
    engine.execute('inset_faces', { id: 'cube_1', faces: [0], thickness: 0.08 })
    const bevelId = engine.getScene().objects.cube_1.editStack!.ops[0].id
    const withBoth = meshOf(engine).faces.length
    engine.execute('set_edit_op_enabled', { id: 'cube_1', opId: bevelId, enabled: false })
    expect(engine.getScene().objects.cube_1.editStack!.ops[0].enabled).toBe(false)
    expect(meshOf(engine).faces.length).not.toBe(withBoth)
    engine.execute('set_edit_op_enabled', { id: 'cube_1', opId: bevelId, enabled: true })
    expect(meshOf(engine).faces.length).toBe(withBoth)

    const saved = sceneFromUnknown(sceneToJson(engine.getScene()))
    expect(saved.objects.cube_1.editStack?.ops).toHaveLength(2)
    expect(saved.objects.cube_1.editStack?.baseMesh.faces).toHaveLength(6)

    engine.execute('remove_edit_op', { id: 'cube_1', opId: engine.getScene().objects.cube_1.editStack!.ops[1].id })
    expect(engine.getScene().objects.cube_1.editStack?.ops).toHaveLength(1)

    const bakedFaces = meshOf(engine).faces.length
    engine.execute('bake_edit_stack', { id: 'cube_1' })
    expect(engine.getScene().objects.cube_1.editStack).toBeUndefined()
    expect(meshOf(engine).faces.length).toBe(bakedFaces)
    engine.undo()
    expect(engine.getScene().objects.cube_1.editStack?.ops.length).toBe(1)
    engine.undo()
    expect(engine.getScene().objects.cube_1.editStack?.ops.length).toBe(2)
    expect(original.faces).toHaveLength(6)
    expect(engine.getProtocol().version).toBe('0.7.15')
  })
})
