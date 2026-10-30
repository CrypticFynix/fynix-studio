import { describe, expect, it } from 'vitest'
import { collectDrawReferences, nextAcquire, resolveDrawSnap, snapReferencePoint, snapStraightSegment, snapTrackingGuides, emptyAcquire } from '../src/core/drawSnap.ts'
import { drawModeAfterOrbit, orbitGestureExitsDraw } from '../src/core/drawSession.ts'
import { axisPlaneFrame } from '../src/core/drawPlane.ts'
import { fillMesh } from '../src/core/fill.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { buildEditableMesh, faceNormal, meshEdges } from '../src/core/mesh.ts'
import { activeCommandError, errorToastVisible } from '../src/lib/errorToast.ts'
import { resetStroke, settleStrokeForInterrupt, strokeClick, strokeState } from '../src/lib/drawStroke.ts'
import type { EditableMesh } from '../src/core/types.ts'

describe('draw snapping', () => {
  it('snaps straight segments within 5 degrees of horizontal or vertical and leaves steeper angles alone', () => {
    const anchor = { u: 0, v: 0 }
    const almostFlat = { u: 2 * Math.cos((3 * Math.PI) / 180), v: 2 * Math.sin((3 * Math.PI) / 180) }
    const flat = snapStraightSegment(anchor, almostFlat)
    expect(flat?.axis).toBe('horizontal')
    expect(flat?.uv.v).toBeCloseTo(0, 6)
    expect(flat?.uv.u).toBeCloseTo(almostFlat.u, 6)

    const almostUpright = { u: 2 * Math.sin((4 * Math.PI) / 180), v: 2 * Math.cos((4 * Math.PI) / 180) }
    const upright = snapStraightSegment(anchor, almostUpright)
    expect(upright?.axis).toBe('vertical')
    expect(upright?.uv.u).toBeCloseTo(0, 6)

    const steep = { u: 2 * Math.cos((10 * Math.PI) / 180), v: 2 * Math.sin((10 * Math.PI) / 180) }
    expect(snapStraightSegment(anchor, steep)).toBeNull()

    const resolved = resolveDrawSnap({
      cursor: almostFlat,
      radius: 0.05,
      tool: 'line',
      alt: false,
      anchor,
      refs: [],
      acquired: [],
      gridStep: null,
      closeTo: null,
    })
    expect(resolved.kind).toBe('axis')
    expect(resolved.axis).toBe('horizontal')
    const unsuspended = resolveDrawSnap({ ...resolvedInput(almostFlat, anchor), alt: true })
    expect(unsuspended.kind).toBeNull()
    expect(unsuspended.uv).toEqual(almostFlat)
  })

  it('snaps to tracking guides and to the intersection of two guides', () => {
    const acquired = [{ u: 0, v: 0 }, { u: 1, v: 1 }]
    const intersection = snapTrackingGuides({ u: 0.04, v: 0.96 }, acquired, 0.1)
    expect(intersection?.kind).toBe('intersection')
    expect(intersection?.uv).toEqual({ u: 0, v: 1 })
    const guide = snapTrackingGuides({ u: 0.04, v: 2 }, acquired, 0.1)
    expect(guide?.kind).toBe('guide')
    expect(guide?.uv.u).toBeCloseTo(0, 6)
    expect(guide?.uv.v).toBeCloseTo(2, 6)
    expect(snapTrackingGuides({ u: 0.4, v: 0.4 }, acquired, 0.1)).toBeNull()

    let state = emptyAcquire()
    const point = { id: 'endpoint:0.0000:0.0000', uv: { u: 0, v: 0 }, kind: 'endpoint' as const }
    state = nextAcquire(state, point, 0)
    state = nextAcquire(state, point, 200)
    expect(state.points).toHaveLength(1)
    const other = { id: 'midpoint:1.0000:0.0000', uv: { u: 1, v: 0 }, kind: 'midpoint' as const }
    state = nextAcquire(state, other, 200)
    state = nextAcquire(state, other, 400)
    expect(state.points.map((item) => item.id)).toEqual([point.id, other.id])
  })

  it('snaps to midpoints and centers ahead of a looser guide', () => {
    const refs = [
      { id: 'endpoint', uv: { u: 0, v: 0 }, kind: 'endpoint' as const },
      { id: 'midpoint', uv: { u: 1, v: 0 }, kind: 'midpoint' as const },
      { id: 'center', uv: { u: 0, v: 1 }, kind: 'center' as const },
    ]
    expect(snapReferencePoint({ u: 0.96, v: 0.02 }, refs, 0.12)?.kind).toBe('midpoint')
    expect(snapReferencePoint({ u: 0.02, v: 0.93 }, refs, 0.12)?.kind).toBe('center')
    const snapped = resolveDrawSnap({
      cursor: { u: 0.02, v: 0.93 },
      radius: 0.12,
      tool: 'line',
      alt: false,
      anchor: { u: -1, v: -1 },
      refs,
      acquired: [{ u: 0, v: 1 }],
      gridStep: 0.5,
      closeTo: null,
    })
    expect(snapped.kind).toBe('center')
    expect(snapped.uv).toEqual({ u: 0, v: 1 })

    const frame = axisPlaneFrame('XY', { x: 0, y: 0, z: 0 })
    const circle = circleSketch()
    const found = collectDrawReferences({ objects: { circle }, selection: [], subSelection: null, subSelections: [], nextIndex: 2 }, frame, [])
    expect(found.some((point) => point.kind === 'center')).toBe(true)
    expect(found.some((point) => point.kind === 'midpoint')).toBe(true)
    expect(found.some((point) => point.kind === 'endpoint')).toBe(true)
  })
})

describe('orbit leaves draw mode', () => {
  it('returns to the previous mode and does not request a camera restore', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
    engine.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 0, z: 0 } })
    expect(engine.getView().editorMode).toBe('draw')
    expect(engine.getView().drawReturnMode).toBe('edit')
    expect(engine.getView().editTargetId).toBe('cube_1')
    expect(orbitGestureExitsDraw('draw', { shiftKey: false })).toBe(true)
    expect(orbitGestureExitsDraw('draw', { shiftKey: true })).toBe(false)
    expect(orbitGestureExitsDraw('draw', { shiftKey: false, ctrlKey: true })).toBe(false)
    const camera = engine.getView().cameraRequest
    expect(drawModeAfterOrbit({ scene: engine.getScene(), view: engine.getView() })).toBe('edit')
    resetStroke('line')
    strokeClick({ u: 0, v: 0 }, 'line', false)
    strokeClick({ u: 1, v: 0 }, 'line', false)
    const commit = settleStrokeForInterrupt()
    expect(commit?.points).toHaveLength(2)
    expect(strokeState().points).toHaveLength(0)
    resetStroke('line')
    strokeClick({ u: 0, v: 0 }, 'line', false)
    expect(settleStrokeForInterrupt()).toBeNull()
    engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
    expect(engine.getView().editorMode).toBe('edit')
    expect(engine.getView().editTargetId).toBe('cube_1')
    expect(engine.getView().cameraRequest).toBe(camera)
  })
})

describe('fill', () => {
  it('splits a face when two vertices on that face are filled', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const face = mesh.faces.find((loop) => loop.every((index) => mesh.positions[index].z > 0))!
    const before = mesh.positions.length
    const filled = engine.execute('fill', { id: 'cube_1', vertices: [face[0], face[2]] })
    expect(filled.ok).toBe(true)
    if (!filled.ok) return
    const next = engine.getScene().objects.cube_1.mesh!
    expect(next.positions).toHaveLength(before)
    expect(next.faces.length).toBe(mesh.faces.length + 1)
    const shared = meshEdges(next).find((edge) => {
      const ends = new Set([edge.a, edge.b])
      return edge.faceIndices.length === 2 && ends.has(face[0]) && ends.has(face[2])
    })
    expect(shared).toBeTruthy()
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.faces).toHaveLength(mesh.faces.length)
  })

  it('gives a filled triangle a normal that matches the positive plane axis', () => {
    const mesh: EditableMesh = {
      positions: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
      ],
      faces: [],
      wires: [[0, 1, 2]],
      edited: true,
    }
    const clockwise = fillMesh(mesh, { vertices: [0, 2, 1] })
    expect(clockwise.mesh.positions).toHaveLength(3)
    expect(clockwise.mesh.faces).toHaveLength(1)
    const normal = faceNormal(clockwise.mesh, clockwise.faceIndex!)
    expect(normal.z).toBeGreaterThan(0.9)
    expect(clockwise.mesh.wires ?? []).toHaveLength(0)
  })

  it('fills an edge loop without adding vertices, and reports a bad selection', () => {
    const mesh: EditableMesh = {
      positions: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 1, y: 0, z: 1 },
        { x: 0, y: 0, z: 1 },
      ],
      faces: [],
      wires: [[0, 1], [1, 2], [2, 3], [3, 0]],
      edited: true,
    }
    const edges = meshEdges(mesh).map((edge) => edge.index)
    const filled = fillMesh(mesh, { edges })
    expect(filled.mesh.positions).toHaveLength(4)
    expect(filled.mesh.faces).toHaveLength(1)
    expect(faceNormal(filled.mesh, 0).y).toBeGreaterThan(0.9)

    const open = buildEditableMesh(defaultGeometry('box'))
    const top = open.faces.findIndex((face) => face.every((index) => open.positions[index].y > 0.2))
    const boundary = new Set(open.faces[top])
    const holed: EditableMesh = { ...open, faces: open.faces.filter((_, index) => index !== top), edited: true }
    const loop = meshEdges(holed).filter((edge) => edge.faceIndices.length === 1 && boundary.has(edge.a) && boundary.has(edge.b)).map((edge) => edge.index)
    const cap = fillMesh(holed, { edges: loop })
    expect(cap.mesh.positions).toHaveLength(open.positions.length)
    expect(faceNormal(cap.mesh, cap.faceIndex!).y).toBeGreaterThan(0.5)

    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const refused = engine.execute('fill', { id: 'cube_1', vertices: [0] })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/two vertices|closed loop/i)
    expect(activeCommandError(engine.getHistory())?.error).toBe(refused.error)
    expect(errorToastVisible(0, false)).toBe(true)
    expect(errorToastVisible(4000, false)).toBe(false)
    expect(engine.getToolsSchema().some((tool) => tool.name === 'fill')).toBe(true)
  })
})

function resolvedInput(cursor: { u: number; v: number }, anchor: { u: number; v: number }) {
  return {
    cursor,
    radius: 0.05,
    tool: 'line' as const,
    alt: false,
    anchor,
    refs: [],
    acquired: [],
    gridStep: null,
    closeTo: null,
  }
}

function circleSketch() {
  const positions = Array.from({ length: 12 }, (_, index) => {
    const angle = (index / 12) * Math.PI * 2
    return { x: Math.cos(angle) * 0.5, y: Math.sin(angle) * 0.5, z: 0 }
  })
  const mesh: EditableMesh = {
    positions,
    faces: [positions.map((_, index) => index)],
    edited: true,
  }
  return {
    id: 'circle',
    name: 'Circle',
    kind: 'mesh' as const,
    parentId: null,
    visible: true,
    locked: false,
    transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
    mesh,
    createdIndex: 1,
  }
}
