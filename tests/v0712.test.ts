import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { sceneToMtl, sceneToObj } from '../src/core/exportMesh.ts'
import { extrudeFace } from '../src/core/mesh.ts'
import { imprintFace } from '../src/core/imprint.ts'
import { sceneFromUnknown, sceneToJson } from '../src/core/sceneFile.ts'
import type { MaterialProps, Vec3 } from '../src/core/types.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function worldPoint(engine: CommandEngine, id: string, local: Vec3) {
  const object = engine.getScene().objects[id]
  const pivot = object.pivot ?? { x: 0, y: 0, z: 0 }
  return {
    x: object.transform.position.x + local.x - pivot.x,
    y: object.transform.position.y + local.y - pivot.y,
    z: object.transform.position.z + local.z - pivot.z,
  }
}

describe('v0.7.12 inspector, pivot, and materials', () => {
  it('moves the rotation point without moving geometry, and resets one axis', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const before = worldPoint(engine, 'cube_1', { x: 0.5, y: -0.5, z: 0.5 })
    const originX = engine.getScene().objects.cube_1.transform.position.x
    engine.execute('set_rotation_point', { id: 'cube_1', x: 0.5 })
    const object = engine.getScene().objects.cube_1
    expect(object.pivot).toEqual({ x: 0.5, y: 0, z: 0 })
    expect(worldPoint(engine, 'cube_1', { x: 0.5, y: -0.5, z: 0.5 })).toEqual(before)
    expect(object.transform.position.x).toBeCloseTo(originX + 0.5)
    engine.execute('set_rotation_point', { id: 'cube_1', reset: 'x' })
    expect(engine.getScene().objects.cube_1.pivot).toBeUndefined()
    expect(worldPoint(engine, 'cube_1', { x: 0.5, y: -0.5, z: 0.5 })).toEqual(before)
    engine.undo()
    expect(engine.getScene().objects.cube_1.pivot?.x).toBeCloseTo(0.5)
  })

  it('resets one dimension to the primitive default', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_geometry_params', { id: 'cube_1', width: 3, widthSegments: 4 })
    engine.execute('set_geometry_params', { id: 'cube_1', width: 1 })
    expect(engine.getScene().objects.cube_1.geometry).toMatchObject({ width: 1, widthSegments: 4 })
    engine.undo()
    expect(engine.getScene().objects.cube_1.geometry).toMatchObject({ width: 3, widthSegments: 4 })
  })

  it('paints selected faces, and split pieces plus an extrusion keep that color', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const painted = engine.execute('set_material', { id: 'cube_1', faces: [0], color: '#ff0000' })
    expect(painted.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.material?.color).not.toBe('#ff0000')
    expect(engine.getScene().objects.cube_1.mesh?.faceMaterials?.[0]?.color).toBe('#ff0000')
    expect(engine.getScene().objects.cube_1.mesh?.faceMaterials?.[1]).toBeNull()

    const face = mesh.faces[0]
    const split = imprintFace(engine.getScene().objects.cube_1.mesh!, 0, [[mesh.positions[face[0]], mesh.positions[face[2]]]])
    expect(split.faceMaterials?.[0]?.color).toBe('#ff0000')
    expect(split.faceMaterials?.[1]?.color).toBe('#ff0000')

    const extruded = extrudeFace({ ...mesh, faceMaterials: engine.getScene().objects.cube_1.mesh!.faceMaterials }, 0, 0.4)
    expect(extruded.faceMaterials?.[0]?.color).toBe('#ff0000')
    expect(extruded.faceMaterials?.[extruded.faces.length - 1]?.color).toBe('#ff0000')
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh?.faceMaterials).toBeUndefined()
  })

  it('saves a face texture and writes OBJ material groups', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const image = { name: 'swatch.png', mime: 'image/png', dataUrl: PNG }
    engine.execute('set_material', {
      id: 'cube_1',
      faces: [2],
      color: '#2244aa',
      maps: { albedo: image, normal: image },
      uv: { repeat: 2, offsetU: 0.1, offsetV: 0, rotation: 0 },
      normalScale: 0.4,
    })
    const loaded = sceneFromUnknown(sceneToJson(engine.getScene()))
    const face = loaded.objects.cube_1.mesh?.faceMaterials?.[2] as MaterialProps
    expect(face.color).toBe('#2244aa')
    expect(face.maps?.albedo?.dataUrl).toBe(PNG)
    expect(face.maps?.normal?.name).toBe('swatch.png')
    expect(face.uv?.repeat).toBe(2)
    expect(face.normalScale).toBeCloseTo(0.4)
    const obj = sceneToObj(loaded)
    const mtl = sceneToMtl(loaded)
    expect(obj).toContain('usemtl')
    expect(obj).toContain('mtllib fynix-studio.mtl')
    expect(mtl).toContain('newmtl')
    expect(mtl).toContain('map_Kd swatch.png')
    const names = new Set([...obj.matchAll(/usemtl (\S+)/g)].map((match) => match[1]))
    expect(names.size).toBeGreaterThan(1)
  })

  it('toggles the constraint tool off when it is already running', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box' })
    const started = engine.execute('begin_constraint', {})
    expect(started.ok).toBe(true)
    expect(started.data).toMatchObject({ ready: false })
    const stopped = engine.execute('begin_constraint', {})
    expect(stopped.ok).toBe(true)
    expect(stopped.data).toMatchObject({ active: false })
  })
})
