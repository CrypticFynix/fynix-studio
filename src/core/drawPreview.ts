import type { Uv } from './drawPlane.ts'
import { arcPoints, circlePoints, rectanglePoints, regularPolygonPoints } from './drawShapes.ts'
import type { DrawTool } from './types.ts'

/** The shape the cursor is currently defining, closed back to the start when the tool is a loop. */
export function previewPoints(tool: DrawTool | string, points: Uv[], hover: Uv | null): Uv[] {
  if (tool === 'rectangle' && points[0] && hover) {
    const loop = rectanglePoints(points[0], hover)
    return [...loop, loop[0]]
  }
  if (tool === 'circle' && points[0] && hover) {
    const radius = Math.hypot(hover.u - points[0].u, hover.v - points[0].v)
    if (radius <= 0.001) return [points[0], hover]
    const loop = circlePoints(points[0], radius, 32)
    return [...loop, loop[0]]
  }
  if (tool === 'polygon' && points[0] && hover) {
    const radius = Math.hypot(hover.u - points[0].u, hover.v - points[0].v)
    if (radius <= 0.001) return [points[0], hover]
    const loop = regularPolygonPoints(points[0], radius, 6)
    return [...loop, loop[0]]
  }
  if (tool === 'arc' && points.length >= 2 && hover) {
    const arc = arcPoints(points[0], points[1], hover, 24)
    return arc ?? [...points, hover]
  }
  if (tool === 'arc' && points.length === 1 && hover) return [points[0], hover]
  if (tool === 'line' && points.length > 0 && hover) return [...points, hover]
  if (tool === 'freehand') return hover && points.length > 0 ? [...points, hover] : points
  if (hover && points.length === 0) return [hover]
  return points
}
