import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { buildEditableMesh, meshEdges } from '../src/core/mesh.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { marqueeObjectIds, marqueeSubElements, normalizeRect } from '../src/core/marquee.ts'
import { faceLoopFromDrag, walkEdgeRing, walkEdgeLoop } from '../src/core/loopSelect.ts'
import { expectedSphereVertexCount, halfCircleProfile, revolveProfile, axisFromName } from '../src/core/revolve.ts'
import { meshRendersDoubleSided } from '../src/core/mesh.ts'
import { createEmptyScene } from '../src/core/types.ts'

function projectXY(point: { x: number; y: number; z: number }) {
  return { x: (point.x + point.z * 0.65) * 100 + 200, y: (-point.y + point.z * 0.25) * 100 + 200 }
}

describe('v0.7.19 tools: marquee, loop select, revolve, primitive params', () => {
  it('hit-tests a marquee with visible-only and select-through', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'front', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    engine.execute('create_primitive', { type: 'box', id: 'back', transform: { position: { x: 0, y: 0.5, z: -2 } } })
    const scene = engine.getScene()
    const rect = normalizeRect({ x: 0, y: 0 }, { x: 400, y: 400 })
    const visible = (_point: unknown, objectId: string) => objectId === 'front'
    const through = marqueeObjectIds(scene, rect, projectXY, visible, true)
    const occluded = marqueeObjectIds(scene, rect, projectXY, visible, false)
    expect(through.sort()).toEqual(['back', 'front'])
    expect(occluded).toEqual(['front'])

    engine.execute('set_editor_mode', { mode: 'edit', id: 'front' })
    engine.execute('set_selection_mode', { mode: 'face' })
    const facesThrough = marqueeSubElements(engine.getScene(), 'front', 'face', rect, projectXY, () => true, true)
    const facesVisible = marqueeSubElements(engine.getScene(), 'front', 'face', rect, projectXY, (_p, _id, _k, index) => index === 0, false)
    expect(facesThrough.length).toBeGreaterThan(1)
    expect(facesVisible).toEqual([0])
  })

  it('walks UV sphere face loops by drag direction and stops at a grid boundary', () => {
    const sphere = buildEditableMesh(defaultGeometry('sphere'))
    const mid = sphere.faces.findIndex((face) => face.length === 4)
    expect(mid).toBeGreaterThanOrEqual(0)
    const vertical = faceLoopFromDrag(sphere, mid, { x: 0, y: -40 }, projectXY)
    const horizontal = faceLoopFromDrag(sphere, mid, { x: 40, y: 0 }, projectXY)
    expect(vertical.length).toBeGreaterThan(2)
    expect(horizontal.length).toBeGreaterThan(2)
    expect(vertical.join(',')).not.toBe(horizontal.join(','))

    const plane = buildEditableMesh({ type: 'plane', width: 2, height: 2, widthSegments: 2, heightSegments: 2 })
    const corner = plane.faces.findIndex((face) => face.length === 4)
    const walked = faceLoopFromDrag(plane, corner, { x: 30, y: 0 }, projectXY)
    expect(walked.length).toBeLessThan(plane.faces.length + 1)
    expect(walked.length).toBeGreaterThanOrEqual(1)
    const midEdge = sphere.faces[mid].flatMap((vertex, index, face) => {
      const next = face[(index + 1) % face.length]
      return [{ a: Math.min(vertex, next), b: Math.max(vertex, next) }]
    })
    const ringEdge = meshEdges(sphere).findIndex((edge) => midEdge.some((item) => item.a === edge.a && item.b === edge.b))
    expect(walkEdgeRing(sphere, ringEdge).length).toBeGreaterThan(1)
    expect(walkEdgeLoop(sphere, ringEdge).length).toBeGreaterThan(1)
  })

  it('revolves a half circle into a closed sphere and caps a partial angle', () => {
    const profile = halfCircleProfile(0.5, 16)
    const sphere = revolveProfile(profile, axisFromName('y'), { angle: 360, steps: 32, mergeAxis: true })
    expect(sphere.positions.length).toBe(expectedSphereVertexCount(profile.length, 32, true))
    expect(meshRendersDoubleSided(sphere)).toBe(false)
    const poles = sphere.positions.filter((point) => Math.hypot(point.x, point.z) < 1e-5)
    expect(poles.length).toBe(2)

    const partial = revolveProfile(profile, axisFromName('y'), { angle: 180, steps: 16, capEnds: true, mergeAxis: true })
    expect(partial.faces.length).toBeGreaterThan(sphere.faces.length / 3)
    expect(partial.faces.some((face) => face.length >= 3)).toBe(true)

    const engine = new CommandEngine()
    const created = engine.execute('revolve', { profile, axis: 'y', steps: 32, angle: 360 })
    expect(created.ok).toBe(true)
    const id = (created.data as { id: string }).id
    expect(engine.getScene().objects[id].revolve?.steps).toBe(32)
    expect(engine.execute('set_revolve_params', { id, steps: 24 }).ok).toBe(true)
    expect(engine.getScene().objects[id].mesh!.positions.length).toBe(expectedSphereVertexCount(profile.length, 24, true))
  })

  it('keeps primitive parameters editable after creation and after a stacked edit', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1' })
    expect(engine.getScene().objects.sphere_1.geometry).toMatchObject({ type: 'sphere', radius: 0.5, widthSegments: 32, heightSegments: 16 })
    expect(engine.execute('set_geometry_params', { id: 'sphere_1', radius: 0.8, widthSegments: 24 }).ok).toBe(true)
    expect(engine.getScene().objects.sphere_1.geometry).toMatchObject({ radius: 0.8, widthSegments: 24 })

    engine.execute('set_editor_mode', { mode: 'edit', id: 'sphere_1' })
    engine.execute('select_sub_element', { id: 'sphere_1', kind: 'face', index: 20 })
    expect(engine.execute('inset_faces', { id: 'sphere_1', faces: [20], thickness: 0.05, depth: 0 }).ok).toBe(true)
    expect(engine.getScene().objects.sphere_1.editStack?.ops.length).toBe(1)
    expect(engine.execute('set_geometry_params', { id: 'sphere_1', radius: 0.6 }).ok).toBe(true)
    expect(engine.getScene().objects.sphere_1.geometry).toMatchObject({ radius: 0.6 })
    expect(engine.getScene().objects.sphere_1.editStack?.ops.length).toBe(1)
    void createEmptyScene
  })
})
