import type { GuideSegment } from '../core/drawSnap.ts'
import type { Uv } from '../core/drawPlane.ts'
import type { DrawTool } from '../core/types.ts'
import { simplifyPolyline } from '../core/drawShapes.ts'

export type SnapKind = 'endpoint' | 'midpoint' | 'center' | 'guide' | 'intersection' | 'axis' | 'grid' | null

export type StrokeCommit = {
  tool: DrawTool
  points: Uv[]
  closed: boolean
  radius?: number
}

type Stroke = {
  tool: DrawTool
  points: Uv[]
  hover: Uv | null
  snap: SnapKind
  axis: 'horizontal' | 'vertical' | null
  dragging: boolean
  closeable: boolean
  guides: GuideSegment[]
  showGuides: boolean
}

const empty = (tool: DrawTool): Stroke => ({
  tool,
  points: [],
  hover: null,
  snap: null,
  axis: null,
  dragging: false,
  closeable: false,
  guides: [],
  showGuides: false,
})

let stroke: Stroke = empty('line')

export function strokeState(): Stroke {
  return stroke
}

export function resetStroke(tool: DrawTool = stroke.tool) {
  stroke = empty(tool)
}

export function noteStrokeHover(
  hover: Uv | null,
  snap: SnapKind,
  closeable: boolean,
  axis: 'horizontal' | 'vertical' | null = null,
  guides: GuideSegment[] = [],
  showGuides = false,
) {
  stroke = { ...stroke, hover, snap, closeable, axis, guides, showGuides }
}

export function strokePointerDown(uv: Uv, tool: DrawTool): StrokeCommit | null {
  if (stroke.tool !== tool || (tool !== 'line' && tool !== 'arc' && stroke.points.length === 0)) stroke = empty(tool)
  stroke = { ...stroke, tool, dragging: true, hover: uv }
  if (tool === 'freehand') stroke = { ...stroke, points: [uv] }
  if (tool === 'rectangle' || tool === 'polygon') stroke = { ...stroke, points: [uv], showGuides: false, guides: [] }
  return null
}

export function strokePointerMove(uv: Uv, tool: DrawTool) {
  if (tool === 'freehand' && stroke.dragging) {
    const last = stroke.points[stroke.points.length - 1]
    if (!last || Math.hypot(last.u - uv.u, last.v - uv.v) >= 0.03) {
      stroke = { ...stroke, hover: uv, points: [...stroke.points, uv] }
      return
    }
  }
  stroke = { ...stroke, hover: uv, tool }
}

export function strokePointerUp(uv: Uv, tool: DrawTool): StrokeCommit | null {
  if (tool === 'freehand' && stroke.dragging) {
    const points = simplifyPolyline(stroke.points.length > 1 ? stroke.points : [stroke.points[0] ?? uv, uv], 0.025)
    stroke = empty(tool)
    return points.length >= 2 ? { tool, points, closed: false } : null
  }
  if ((tool === 'rectangle' || tool === 'polygon') && stroke.dragging && stroke.points[0]) {
    const start = stroke.points[0]
    const radius = Math.hypot(uv.u - start.u, uv.v - start.v)
    stroke = empty(tool)
    if (radius < 0.02) return null
    return { tool, points: [start, uv], closed: true, radius }
  }
  stroke = { ...stroke, dragging: false, hover: uv }
  return null
}

/** Click-style tools. Returns a commit when the gesture is complete. */
export function strokeClick(uv: Uv, tool: DrawTool, closeable: boolean): StrokeCommit | null {
  if (tool === 'circle') return circleClick(uv)
  if (tool === 'freehand' || tool === 'rectangle' || tool === 'polygon') return null
  if (stroke.tool !== tool) stroke = empty(tool)
  if (tool === 'line' && closeable && stroke.points.length >= 3) {
    const points = stroke.points.map((point) => ({ ...point }))
    stroke = empty(tool)
    return { tool, points, closed: true }
  }
  stroke = { ...stroke, tool, points: [...stroke.points, uv], hover: uv, closeable: false, showGuides: false, guides: [] }
  if (tool === 'arc' && stroke.points.length >= 3) {
    const points = stroke.points.slice(0, 3)
    stroke = empty(tool)
    return { tool, points, closed: false }
  }
  return null
}

export function finishStroke(): StrokeCommit | null {
  const tool = stroke.tool
  if (tool === 'line' && stroke.points.length >= 2) {
    const points = stroke.points.map((point) => ({ ...point }))
    const closed = stroke.closeable && points.length >= 3
    stroke = empty(tool)
    return { tool, points, closed }
  }
  stroke = empty(tool)
  return null
}

export function cancelStroke() {
  const had = stroke.points.length > 0 || stroke.dragging
  stroke = empty(stroke.tool)
  return had
}

/**
 * Orbit leaves Draw mode. A stroke that already has a real shape is committed.
 * A click with no second point, or an unfinished arc, is cancelled.
 */
function circleClick(uv: Uv): StrokeCommit | null {
  if (stroke.tool !== 'circle') stroke = empty('circle')
  if (stroke.points.length === 0) {
    stroke = { ...empty('circle'), points: [{ ...uv }], hover: { ...uv } }
    return null
  }
  const start = stroke.points[0]
  const radius = Math.hypot(uv.u - start.u, uv.v - start.v)
  stroke = empty('circle')
  if (radius < 0.02) return null
  return { tool: 'circle', points: [start, { ...uv }], closed: true, radius }
}

export function settleStrokeForInterrupt(): StrokeCommit | null {
  const tool = stroke.tool
  const hover = stroke.hover
  if (tool === 'line') return finishStroke()
  if ((tool === 'rectangle' || tool === 'polygon') && stroke.dragging && stroke.points[0] && hover) {
    return strokePointerUp(hover, tool)
  }
  if (tool === 'freehand' && stroke.dragging && stroke.points.length >= 2) {
    return strokePointerUp(stroke.points[stroke.points.length - 1], tool)
  }
  cancelStroke()
  return null
}
