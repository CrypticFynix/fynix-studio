import { describe, expect, it } from 'vitest'
import { sceneToObj, sceneToStl } from '../src/core/exportMesh.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { faceCenter, faceNormal, faceTriangleCorners, extrudeFace, pickSubElement } from '../src/core/mesh.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

describe('extruded sheet winding', () => {
  it('points caps, bases, and walls outward for both windings and both pull directions', () => {
    for (const winding of ['ccw', 'cw'] as const) {
      for (const distance of [0.4, -0.35]) {
        const extruded = extrudeFace(sheet(winding), 0, distance)
        expect(extruded.faces.length).toBe(6)
        assertOutward(extruded)
      }
    }
  })

  it('extrudes a drawn rectangle and circle either way, and undoes back to the sheet', () => {
    const engine = new CommandEngine()
    engine.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 0, z: 0 } })
    const rectangle = engine.execute('draw_rectangle', { a: { u: 0.2, v: 0.1 }, b: { u: -0.4, v: -0.3 } })
    expect(rectangle.ok).toBe(true)
    const rectangleId = (rectangle.data as { id: string }).id
    const sunk = engine.execute('extrude_face', { id: rectangleId, faceIndex: 0, distance: -0.25 })
    expect(sunk.ok).toBe(true)
    assertOutward(engine.getScene().objects[rectangleId].mesh!)
    engine.undo()
    expect(engine.getScene().objects[rectangleId].mesh!.faces).toHaveLength(1)

    engine.execute('draw_circle', { center: { u: 1.2, v: 0 }, radius: 0.3, segments: 10 })
    const circleId = engine.getScene().selection[0]
    const raised = engine.execute('extrude_face', { id: circleId, faceIndex: 0, distance: 0.2 })
    expect(raised.ok).toBe(true)
    assertOutward(engine.getScene().objects[circleId].mesh!)

    const solid = new CommandEngine()
    solid.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 0, z: 0 } })
    solid.execute('draw_circle', { center: { u: 0, v: 0 }, radius: 0.35, segments: 12 })
    const solidId = solid.getScene().selection[0]
    solid.execute('extrude_face', { id: solidId, faceIndex: 0, distance: -0.3 })
    expect(stlNormalsPointOutward(sceneToStl(solid.getScene()))).toBe(true)
    expect(sceneToObj(solid.getScene())).toMatch(/^o /m)
  })

  it('draws an XZ shape facing up and extrudes it into an outward solid', () => {
    const engine = new CommandEngine()
    engine.execute('set_draw_plane', { plane: 'XZ', origin: { x: 0, y: 0, z: 0 } })
    const drawn = engine.execute('draw_rectangle', { a: { u: -0.3, v: -0.2 }, b: { u: 0.4, v: 0.25 } })
    expect(drawn.ok).toBe(true)
    const id = (drawn.data as { id: string }).id
    expect(faceNormal(engine.getScene().objects[id].mesh!, 0).y).toBeGreaterThan(0.9)
    const extruded = engine.execute('extrude_face', { id, faceIndex: 0, distance: 0.3 })
    expect(extruded.ok).toBe(true)
    const mesh = engine.getScene().objects[id].mesh!
    assertOutward(mesh)
    const cap = mesh.faces[0].map((index) => mesh.positions[index])
    expect(cap.every((position) => position.y > 0.2)).toBe(true)
  })
})

describe('face picking from both sides', () => {
  it('hits a sheet from the front and from the back', () => {
    const mesh = sheet('ccw')
    const front = pickFace(mesh, { x: 0, y: 0, z: 2 }, { x: 0, y: 0, z: -1 })
    const back = pickFace(mesh, { x: 0, y: 0, z: -2 }, { x: 0, y: 0, z: 1 })
    expect(front?.kind).toBe('face')
    expect(back?.kind).toBe('face')
    expect(front?.index).toBe(0)
    expect(back?.index).toBe(0)
  })
})

function sheet(winding: 'ccw' | 'cw'): EditableMesh {
  const positions = [
    { x: -0.5, y: -0.4, z: 0 },
    { x: 0.5, y: -0.4, z: 0 },
    { x: 0.5, y: 0.4, z: 0 },
    { x: -0.5, y: 0.4, z: 0 },
  ]
  return { positions, faces: [winding === 'ccw' ? [0, 1, 2, 3] : [0, 3, 2, 1]], edited: true }
}

function assertOutward(mesh: EditableMesh) {
  const center = average(mesh.positions)
  mesh.faces.forEach((face, index) => {
    if (face.length < 3) return
    const normal = faceNormal(mesh, index)
    const mid = faceCenter(mesh, index)
    const outward = { x: mid.x - center.x, y: mid.y - center.y, z: mid.z - center.z }
    expect(dot(normal, outward)).toBeGreaterThan(1e-4)
    for (const [a, b, c] of faceTriangleCorners(mesh, index)) {
      const geometric = cross(sub(b, a), sub(c, a))
      expect(dot(geometric, normal)).toBeGreaterThan(0)
    }
  })
}

function stlNormalsPointOutward(stl: string) {
  const facets: Array<{ normal: Vec3; center: Vec3 }> = []
  const blocks = stl.split('facet normal ').slice(1)
  for (const block of blocks) {
    const [nx, ny, nz] = block.trim().split(/\s+/).slice(0, 3).map(Number)
    const vertices = [...block.matchAll(/vertex\s+([-\d.eE]+)\s+([-\d.eE]+)\s+([-\d.eE]+)/g)].map((match) => ({
      x: Number(match[1]),
      y: Number(match[2]),
      z: Number(match[3]),
    }))
    if (vertices.length < 3) continue
    facets.push({ normal: { x: nx, y: ny, z: nz }, center: average(vertices) })
  }
  const center = average(facets.map((facet) => facet.center))
  return facets.every((facet) => dot(facet.normal, { x: facet.center.x - center.x, y: facet.center.y - center.y, z: facet.center.z - center.z }) > 1e-4)
}

function pickFace(mesh: EditableMesh, origin: Vec3, direction: Vec3) {
  return pickSubElement({
    mesh,
    localToWorld: (point) => point,
    worldToScreen: (point) => ({ x: point.x, y: point.y }),
    rayOrigin: origin,
    rayDirection: direction,
    pointer: { x: 0, y: 0 },
    mode: 'face',
  })
}

function average(points: Vec3[]): Vec3 {
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    z: points.reduce((sum, point) => sum + point.z, 0) / points.length,
  }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}
