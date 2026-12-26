import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { editOpIdForSelection } from '../src/core/editGeometry.ts'
import { meshEdges } from '../src/core/mesh.ts'
import { flipBevelProfile } from '../src/core/modelTools.ts'
import { pivotMarkerVisible } from '../src/core/pivotMarker.ts'
import { updateBannerVisible } from '../src/lib/updates.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

function started() {
  const engine = new CommandEngine()
  engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
  engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
  return engine
}

function meshOf(engine: CommandEngine): EditableMesh {
  return engine.getScene().objects.cube_1.mesh!
}

function dist(a: Vec3, b: Vec3) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function bevelSample(profile: number) {
  const engine = started()
  const before = structuredClone(meshOf(engine))
  const edge = meshEdges(before)[0]
  expect(engine.execute('bevel', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.1, segments: 3, profile }).ok).toBe(true)
  const mesh = meshOf(engine)
  const corner = before.positions[edge.a]
  const atCorner = mesh.positions.filter((point) => Math.abs(point.x - corner.x) < 1e-4 && dist(point, corner) < 0.2)
  const rails = atCorner.filter((point) => dist(point, corner) > 1e-4 && (Math.abs(point.y - corner.y) < 1e-4 || Math.abs(point.z - corner.z) < 1e-4))
  const profilePoint = atCorner.find((point) => rails.every((rail) => dist(point, rail) > 1e-4) && dist(point, corner) > 1e-4)
  expect(rails.length).toBeGreaterThanOrEqual(2)
  expect(profilePoint).toBeTruthy()
  const chord = {
    x: (rails[0].x + rails[1].x) / 2,
    y: (rails[0].y + rails[1].y) / 2,
    z: (rails[0].z + rails[1].z) / 2,
  }
  return {
    cornerDistance: dist(profilePoint!, corner),
    chordDistance: dist(chord, corner),
    onChord: Math.abs(dist(rails[0], profilePoint!) + dist(profilePoint!, rails[1]) - dist(rails[0], rails[1])) < 1e-3,
  }
}

describe('v0.7.18 viewport edits and bevel', () => {
  it('rounds a positive bevel outward, keeps profile 0 flat, and scoops a negative profile inward', () => {
    const convex = bevelSample(0.65)
    const flat = bevelSample(0)
    const concave = bevelSample(-0.65)
    expect(convex.cornerDistance).toBeLessThan(convex.chordDistance - 1e-4)
    expect(flat.onChord).toBe(true)
    expect(convex.onChord).toBe(false)
    expect(concave.onChord).toBe(false)
    expect(concave.cornerDistance).toBeGreaterThan(concave.chordDistance + 1e-4)
    expect(flipBevelProfile(0.65)).toBe(-0.65)
    expect(flipBevelProfile(-0.65)).toBe(0.65)
    expect(flipBevelProfile(0)).toBe(-0.65)
  })

  it('maps selected bevel and inset geometry back to the recorded edit and retunes it live', () => {
    const bevel = started()
    expect(bevel.execute('bevel', { id: 'cube_1', kind: 'edge', indices: [0], width: 0.08, segments: 3, profile: 0.65 }).ok).toBe(true)
    const bevelObject = bevel.getScene().objects.cube_1
    const bevelFace = bevelObject.editOwners!.faces.findIndex((owner) => owner === bevelObject.editStack!.ops[0].id)
    expect(bevelFace).toBeGreaterThanOrEqual(0)
    expect(editOpIdForSelection(bevelObject, { objectId: 'cube_1', kind: 'face', index: bevelFace })).toBe(bevelObject.editStack!.ops[0].id)
    const before = meshOf(bevel).positions.map((point) => ({ ...point }))
    expect(bevel.execute('set_edit_op', { id: 'cube_1', opId: bevelObject.editStack!.ops[0].id, width: 0.14 }).ok).toBe(true)
    expect(meshOf(bevel).positions.some((point, index) => dist(point, before[index] ?? point) > 1e-4)).toBe(true)

    const inset = started()
    expect(inset.execute('inset_faces', { id: 'cube_1', faces: [0], thickness: 0.1, depth: 0 }).ok).toBe(true)
    const insetObject = inset.getScene().objects.cube_1
    const insetFace = insetObject.editOwners!.faces.findIndex((owner) => owner === insetObject.editStack!.ops[0].id)
    expect(insetFace).toBeGreaterThanOrEqual(0)
    expect(editOpIdForSelection(insetObject, { objectId: 'cube_1', kind: 'face', index: insetFace })).toBe(insetObject.editStack!.ops[0].id)
    expect(inset.execute('set_edit_op', { id: 'cube_1', opId: insetObject.editStack!.ops[0].id, thickness: 0.18 }).ok).toBe(true)
    expect(inset.getScene().objects.cube_1.editStack!.ops[0].args.thickness).toBe(0.18)
  })

  it('keeps the edit highlight layer off until it is toggled', () => {
    const engine = new CommandEngine()
    expect(engine.getView().showEditHighlights).toBe(false)
    expect(engine.execute('set_edit_highlights', {}).ok).toBe(true)
    expect(engine.getView().showEditHighlights).toBe(true)
    expect(engine.execute('set_edit_highlights', { enabled: false }).ok).toBe(true)
    expect(engine.getView().showEditHighlights).toBe(false)
  })

  it('never shows an update banner for a silent up-to-date result', () => {
    expect(updateBannerVisible('not-available')).toBe(false)
    expect(updateBannerVisible('checking')).toBe(false)
    expect(updateBannerVisible('idle')).toBe(false)
    expect(updateBannerVisible('dev-mode')).toBe(false)
    expect(updateBannerVisible('available')).toBe(true)
    expect(updateBannerVisible('downloading')).toBe(true)
    expect(updateBannerVisible('downloaded')).toBe(true)
  })

  it('hides the rotation pivot marker unless rotate or pivot editing is active', () => {
    expect(pivotMarkerVisible({ selected: true, transformMode: 'translate', editingPivot: false })).toBe(false)
    expect(pivotMarkerVisible({ selected: true, transformMode: 'scale', editingPivot: false })).toBe(false)
    expect(pivotMarkerVisible({ selected: true, transformMode: 'rotate', editingPivot: false })).toBe(true)
    expect(pivotMarkerVisible({ selected: true, transformMode: 'translate', editingPivot: true })).toBe(true)
    expect(pivotMarkerVisible({ selected: false, transformMode: 'rotate', editingPivot: true })).toBe(false)
  })

  it('publishes tagged releases without electron-builder creating the GitHub release', () => {
    const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
    expect(workflow).toContain('electron-builder --win --publish never')
    expect(workflow).toContain('gh release create')
    expect(workflow).not.toContain('--publish always')
  })
})
