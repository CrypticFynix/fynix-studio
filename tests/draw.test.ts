import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { imprintFace } from '../src/core/imprint.ts'
import { buildEditableMesh, extrudeFace, faceNormal, meshEdges } from '../src/core/mesh.ts'
import { projectPointToPlane, axisPlaneFrame } from '../src/core/drawPlane.ts'
import { setCameraFocus } from '../src/lib/cameraFocus.ts'

describe('drawing plane', () => {
  it('keeps XY strokes at the plane Z and maps X and Y to u and v', () => {
    const frame = axisPlaneFrame('XY', { x: 1, y: 2, z: 3 })
    const projected = projectPointToPlane({ x: 4, y: 8, z: 40 }, frame)
    expect(projected.z).toBeCloseTo(3, 6)
    expect(projected.x).toBeCloseTo(4, 6)
    expect(projected.y).toBeCloseTo(8, 6)
  })
})

describe('draw commands', () => {
  it('turns a closed polyline into a face and undoes it', () => {
    const engine = new CommandEngine()
    engine.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 0, z: 0 } })
    const drawn = engine.execute('draw_polyline', {
      closed: true,
      points: [
        { u: -0.5, v: -0.4 },
        { u: 0.5, v: -0.4 },
        { u: 0.5, v: 0.4 },
        { u: -0.5, v: 0.4 },
      ],
    })
    expect(drawn.ok).toBe(true)
    const sketch = Object.values(engine.getScene().objects)[0]
    expect(sketch.mesh?.faces).toHaveLength(1)
    expect(sketch.mesh?.faces[0]).toHaveLength(4)
    expect(sketch.mesh?.positions.every((position) => Math.abs(position.z) < 1e-6)).toBe(true)
    engine.undo()
    expect(Object.keys(engine.getScene().objects)).toHaveLength(0)
    engine.redo()
    expect(Object.keys(engine.getScene().objects)).toHaveLength(1)
  })

  it('extrudes a drawn circle and a drawn rectangle into solids', () => {
    const engine = new CommandEngine()
    engine.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 1, z: 0 } })
    engine.execute('draw_circle', { center: { u: 0, v: 0 }, radius: 0.4, segments: 12 })
    const circleId = Object.values(engine.getScene().objects)[0].id
    expect(engine.getScene().objects[circleId].mesh?.faces).toHaveLength(1)
    const before = engine.getScene().objects[circleId].mesh!.positions.length
    const extruded = engine.execute('extrude_face', { id: circleId, faceIndex: 0, distance: 0.3 })
    expect(extruded.ok).toBe(true)
    const circle = engine.getScene().objects[circleId]
    expect(circle.mesh!.positions.length).toBeGreaterThan(before)
    expect(circle.mesh!.faces.length).toBeGreaterThan(2)
    const cap = circle.mesh!.faces[0].map((index) => circle.mesh!.positions[index])
    expect(cap.every((position) => position.z > 0.2)).toBe(true)
    for (const face of circle.mesh!.faces.slice(1)) {
      if (face.length < 3) continue
      const normal = faceNormal(circle.mesh!, circle.mesh!.faces.indexOf(face))
      const center = face.reduce(
        (sum, index) => {
          const position = circle.mesh!.positions[index]
          return { x: sum.x + position.x, y: sum.y + position.y, z: sum.z + position.z }
        },
        { x: 0, y: 0, z: 0 },
      )
      center.x /= face.length
      center.y /= face.length
      center.z /= face.length
      const radialX = center.x
      const radialY = center.y - 1
      if (Math.hypot(radialX, radialY) < 0.05) continue
      expect(normal.x * radialX + normal.y * radialY).toBeGreaterThan(0)
    }

    engine.execute('draw_rectangle', { a: { u: 1, v: 0 }, b: { u: 1.8, v: 0.6 } })
    const rectangleId = engine.getScene().selection[0]
    const lifted = engine.execute('extrude_face', { id: rectangleId, faceIndex: 0, distance: 0.25 })
    expect(lifted.ok).toBe(true)
    expect(engine.getScene().objects[rectangleId].mesh!.faces.length).toBe(6)
  })

  it('rests a new primitive on the ground under the camera focus unless a position is given', () => {
    setCameraFocus({ x: 2, y: 3, z: -1 })
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    expect(engine.getScene().objects.cube_1.transform.position).toEqual({ x: 2, y: 0.5, z: -1 })
    engine.execute('create_primitive', { type: 'box', id: 'cube_2', transform: { position: { x: 0, y: 0.5, z: 4 } } })
    expect(engine.getScene().objects.cube_2.transform.position).toEqual({ x: 0, y: 0.5, z: 4 })
    expect(engine.getToolsSchema().some((tool) => tool.name === 'set_draw_plane')).toBe(true)
    expect(engine.getToolsSchema().some((tool) => tool.name === 'draw_circle')).toBe(true)
    expect(engine.getProtocol().version).toBe('0.7.16')
    setCameraFocus({ x: 0, y: 1.15, z: 0 })
  })
})

describe('face imprint', () => {
  const box = () => buildEditableMesh(defaultGeometry('box'))

  it('splits a cube face on its diagonal into two triangles that share the new edge', () => {
    const mesh = box()
    const faceIndex = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].z > 0))
    const face = mesh.faces[faceIndex]
    const next = imprintFace(mesh, faceIndex, [[mesh.positions[face[0]], mesh.positions[face[2]]]])
    expect(next.faces.length).toBe(mesh.faces.length + 1)
    const triangles = next.faces.filter((loop) => loop.length === 3)
    expect(triangles).toHaveLength(2)
    const edges = meshEdges(next)
    const shared = edges.find((edge) => {
      const endpoints = new Set([edge.a, edge.b])
      return edge.faceIndices.length === 2 && endpoints.has(face[0]) && endpoints.has(face[2])
    })
    expect(shared).toBeTruthy()
  })

  it('imprints an inner loop as a new face that can be extruded', () => {
    const mesh = box()
    const faceIndex = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].z > 0))
    const loop = [
      { x: -0.15, y: -0.1, z: 0.5 },
      { x: 0.15, y: -0.1, z: 0.5 },
      { x: 0, y: 0.18, z: 0.5 },
    ]
    const next = imprintFace(mesh, faceIndex, [[...loop, loop[0]]])
    expect(next.faces.length).toBe(mesh.faces.length + 1)
    const inner = next.faces.findIndex((face) => face.length === 3 && face.every((index) => Math.abs(next.positions[index].z - 0.5) < 1e-4 && Math.hypot(next.positions[index].x, next.positions[index].y) < 0.4))
    expect(inner).toBeGreaterThanOrEqual(0)
    expect(next.holes?.some((holes) => holes && holes.length > 0)).toBe(true)
    const extruded = extrudeFace(next, inner, 0.2)
    expect(extruded.positions.length).toBeGreaterThan(next.positions.length)
    const cap = extruded.faces[inner].map((index) => extruded.positions[index])
    expect(cap.every((position) => position.z > 0.6)).toBe(true)
  })
})
