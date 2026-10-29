import type { Uv } from './drawPlane.ts'

export function rectanglePoints(a: Uv, b: Uv): Uv[] {
  return [
    { u: a.u, v: a.v },
    { u: b.u, v: a.v },
    { u: b.u, v: b.v },
    { u: a.u, v: b.v },
  ]
}

export function circlePoints(center: Uv, radius: number, segments = 32): Uv[] {
  const count = Math.max(3, Math.round(segments))
  const points: Uv[] = []
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2
    points.push({ u: center.u + Math.cos(angle) * radius, v: center.v + Math.sin(angle) * radius })
  }
  return points
}

export function regularPolygonPoints(center: Uv, radius: number, sides = 6): Uv[] {
  return circlePoints(center, radius, Math.max(3, Math.round(sides)))
}

/** Arc from `start` through `through` to `end`, or null when the three points are colinear. */
export function arcPoints(start: Uv, through: Uv, end: Uv, segments = 24): Uv[] | null {
  const circle = circleThrough(start, through, end)
  if (!circle) return null
  const startAngle = Math.atan2(start.v - circle.v, start.u - circle.u)
  const throughAngle = Math.atan2(through.v - circle.v, through.u - circle.u)
  const endAngle = Math.atan2(end.v - circle.v, end.u - circle.u)
  const ccwThrough = wrapAngle(throughAngle - startAngle)
  const ccwEnd = wrapAngle(endAngle - startAngle)
  const sweep = ccwThrough <= ccwEnd + 1e-6 ? ccwEnd : ccwEnd - Math.PI * 2
  const count = Math.max(2, Math.round(segments * Math.min(1, Math.abs(sweep) / (Math.PI * 2))))
  const points: Uv[] = []
  for (let index = 0; index <= count; index += 1) {
    const angle = startAngle + sweep * (index / count)
    points.push({ u: circle.u + Math.cos(angle) * circle.radius, v: circle.v + Math.sin(angle) * circle.radius })
  }
  return points
}

export function simplifyPolyline(points: Uv[], epsilon: number): Uv[] {
  if (points.length < 3) return points.map((point) => ({ ...point }))
  const keep = new Array<boolean>(points.length).fill(false)
  keep[0] = true
  keep[points.length - 1] = true
  const stack: Array<[number, number]> = [[0, points.length - 1]]
  while (stack.length) {
    const [start, end] = stack.pop()!
    let farthest = -1
    let distance = 0
    for (let index = start + 1; index < end; index += 1) {
      const current = pointSegmentDistance(points[index], points[start], points[end])
      if (current > distance) {
        distance = current
        farthest = index
      }
    }
    if (farthest >= 0 && distance > epsilon) {
      keep[farthest] = true
      stack.push([start, farthest], [farthest, end])
    }
  }
  return points.filter((_, index) => keep[index]).map((point) => ({ ...point }))
}

export function polygonArea(points: Uv[]) {
  let area = 0
  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length]
    area += points[index].u * next.v - next.u * points[index].v
  }
  return area / 2
}

export function ensurePositive(points: Uv[]) {
  return polygonArea(points) < 0 ? [...points].reverse() : points
}

function circleThrough(a: Uv, b: Uv, c: Uv) {
  const d = 2 * (a.u * (b.v - c.v) + b.u * (c.v - a.v) + c.u * (a.v - b.v))
  if (Math.abs(d) < 1e-8) return null
  const a2 = a.u * a.u + a.v * a.v
  const b2 = b.u * b.u + b.v * b.v
  const c2 = c.u * c.u + c.v * c.v
  const u = (a2 * (b.v - c.v) + b2 * (c.v - a.v) + c2 * (a.v - b.v)) / d
  const v = (a2 * (c.u - b.u) + b2 * (a.u - c.u) + c2 * (b.u - a.u)) / d
  return { u, v, radius: Math.hypot(a.u - u, a.v - v) }
}

function wrapAngle(angle: number) {
  let value = angle
  while (value < 0) value += Math.PI * 2
  while (value >= Math.PI * 2) value -= Math.PI * 2
  return value
}

function pointSegmentDistance(point: Uv, a: Uv, b: Uv) {
  const abu = b.u - a.u
  const abv = b.v - a.v
  const length = abu * abu + abv * abv
  const t = length < 1e-12 ? 0 : Math.max(0, Math.min(1, ((point.u - a.u) * abu + (point.v - a.v) * abv) / length))
  return Math.hypot(point.u - (a.u + abu * t), point.v - (a.v + abv * t))
}
