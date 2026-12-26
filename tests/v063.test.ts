import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { buildEditableMesh, meshEdges } from '../src/core/mesh.ts'
import { transformModeForKey } from '../src/core/shortcuts.ts'
import { gizmoHandlePolicy, isHiddenGizmoHandle, isUniformScaleHandle } from '../src/lib/gizmoHandles.ts'
import { markerSplit } from '../src/lib/selectionMarkers.ts'
import { VIEW_AXIS_CANVAS, VIEW_AXIS_HIT_RADIUS, VIEW_AXIS_LABEL_RADIUS, VIEW_AXIS_LENGTH, VIEW_AXIS_LINE_WIDTH, axisScreenVector } from '../src/lib/viewAxis.ts'

describe('selected markers', () => {
  const mesh = buildEditableMesh(defaultGeometry('box'))

  it('replaces one selected vertex and leaves the other vertices idle', () => {
    const split = markerSplit(mesh, { kind: 'vertex', index: 2 })
    expect(split.selectedVertexIndices).toEqual([2])
    expect(split.idleVertexIndices).not.toContain(2)
    expect(split.idleVertexIndices.length + split.selectedVertexIndices.length).toBe(mesh.positions.length)
    expect(split.selectedEdgeIndices).toEqual([])
  })

  it('replaces one selected edge and turns every boundary edge of a selected face blue', () => {
    const edge = markerSplit(mesh, { kind: 'edge', index: 1 })
    expect(edge.selectedEdgeIndices).toEqual([1])
    expect(edge.idleEdgeIndices).not.toContain(1)
    expect(edge.selectedVertexIndices).toEqual([])

    const face = markerSplit(mesh, { kind: 'face', index: 0 })
    const boundary = meshEdges(mesh).filter((item) => item.faceIndices.includes(0)).map((item) => item.index)
    expect(face.selectedEdgeIndices).toEqual(boundary)
    expect(face.selectedEdgeIndices.length).toBeGreaterThan(1)
    expect(face.idleEdgeIndices.some((index) => boundary.includes(index))).toBe(false)
    expect(face.selectedVertexIndices).toEqual([])
  })
})

describe('gizmo handles', () => {
  it('keeps axis handles and drops plane and trackball handles', () => {
    expect(gizmoHandlePolicy('translate')).toEqual({ hidden: ['XY', 'YZ', 'XZ'], kept: ['X', 'Y', 'Z', 'XYZ'] })
    expect(gizmoHandlePolicy('rotate')).toEqual({ hidden: ['E', 'XYZE'], kept: ['X', 'Y', 'Z'] })
    expect(gizmoHandlePolicy('scale').hidden).toEqual(['XY', 'YZ', 'XZ'])
    expect(gizmoHandlePolicy('scale').kept).toEqual(['X', 'Y', 'Z', 'XYZX', 'XYZY', 'XYZZ'])
    for (const name of ['XYZX', 'XYZY', 'XYZZ']) {
      expect(isUniformScaleHandle(name)).toBe(true)
      expect(name.includes('XYZ')).toBe(true)
      expect(isHiddenGizmoHandle('scale', name)).toBe(false)
    }
    expect(isHiddenGizmoHandle('rotate', 'E')).toBe(true)
    expect(isHiddenGizmoHandle('translate', 'XYZ')).toBe(false)
  })

  it('exposes set_transform_mode and keeps the T, R, and S keys in sync', () => {
    expect(transformModeForKey('t')).toBe('translate')
    expect(transformModeForKey('r')).toBe('rotate')
    expect(transformModeForKey('s')).toBe('scale')
    const engine = new CommandEngine()
    expect(engine.getProtocol().version).toBe('0.7.18')
    expect(engine.getToolsSchema().some((tool) => tool.name === 'set_transform_mode')).toBe(true)
    engine.execute('set_transform_mode', { mode: 'scale' })
    expect(engine.getView().transformMode).toBe('scale')
    engine.execute('set_transform_mode', { mode: 'rotate' })
    expect(engine.getView().transformMode).toBe('rotate')
  })
})

describe('view axis widget', () => {
  it('scales the axis widget with the camera and does not snap a short axis to a stub', () => {
    expect(VIEW_AXIS_CANVAS).toBe(192)
    expect(VIEW_AXIS_LINE_WIDTH).toBeGreaterThanOrEqual(5)
    expect(VIEW_AXIS_LABEL_RADIUS).toBeGreaterThanOrEqual(14)
    expect(VIEW_AXIS_HIT_RADIUS).toBeGreaterThan(16)
    expect(VIEW_AXIS_LENGTH).toBeGreaterThan(34)
    const diagonal = axisScreenVector(0.2, 0.2, 1)
    expect(diagonal.x).toBeCloseTo(0.2 * VIEW_AXIS_LENGTH, 5)
    expect(diagonal.y).toBeCloseTo(-0.2 * VIEW_AXIS_LENGTH, 5)
    const facing = axisScreenVector(0.001, 0, -1)
    const nearer = axisScreenVector(0.002, 0, -1)
    expect(Math.hypot(facing.x, facing.y)).toBeCloseTo(0.001 * VIEW_AXIS_LENGTH, 5)
    expect(Math.hypot(nearer.x, nearer.y)).toBeCloseTo(2 * Math.hypot(facing.x, facing.y), 5)
  })
})
