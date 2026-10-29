import * as THREE from 'three'
import { canonical } from './canonical.ts'
import { fail } from './errors.ts'
import type { GeometryParams, PrimitiveType } from './types.ts'

export type GeometryField = {
  key: string
  label: string
  min: number
  max: number
  step: number
  integer?: boolean
}

export const GEOMETRY_FIELDS: Record<PrimitiveType, GeometryField[]> = {
  box: [
    { key: 'width', label: 'Width', min: 0.01, max: 200, step: 0.05 },
    { key: 'height', label: 'Height', min: 0.01, max: 200, step: 0.05 },
    { key: 'depth', label: 'Depth', min: 0.01, max: 200, step: 0.05 },
    { key: 'widthSegments', label: 'Width segments', min: 1, max: 64, step: 1, integer: true },
    { key: 'heightSegments', label: 'Height segments', min: 1, max: 64, step: 1, integer: true },
    { key: 'depthSegments', label: 'Depth segments', min: 1, max: 64, step: 1, integer: true },
  ],
  sphere: [
    { key: 'radius', label: 'Radius', min: 0.01, max: 200, step: 0.05 },
    { key: 'widthSegments', label: 'Width segments', min: 3, max: 128, step: 1, integer: true },
    { key: 'heightSegments', label: 'Height segments', min: 2, max: 128, step: 1, integer: true },
  ],
  cylinder: [
    { key: 'radiusTop', label: 'Radius top', min: 0, max: 200, step: 0.02 },
    { key: 'radiusBottom', label: 'Radius bottom', min: 0, max: 200, step: 0.02 },
    { key: 'height', label: 'Height', min: 0.01, max: 200, step: 0.05 },
    { key: 'radialSegments', label: 'Radial segments', min: 3, max: 128, step: 1, integer: true },
  ],
  cone: [
    { key: 'radius', label: 'Radius', min: 0.01, max: 200, step: 0.05 },
    { key: 'height', label: 'Height', min: 0.01, max: 200, step: 0.05 },
    { key: 'radialSegments', label: 'Radial segments', min: 3, max: 128, step: 1, integer: true },
  ],
  torus: [
    { key: 'radius', label: 'Radius', min: 0.02, max: 200, step: 0.02 },
    { key: 'tube', label: 'Tube', min: 0.005, max: 100, step: 0.01 },
    { key: 'radialSegments', label: 'Radial segments', min: 3, max: 64, step: 1, integer: true },
    { key: 'tubularSegments', label: 'Tubular segments', min: 3, max: 128, step: 1, integer: true },
  ],
  plane: [
    { key: 'width', label: 'Width', min: 0.01, max: 400, step: 0.1 },
    { key: 'height', label: 'Height', min: 0.01, max: 400, step: 0.1 },
    { key: 'widthSegments', label: 'Width segments', min: 1, max: 64, step: 1, integer: true },
    { key: 'heightSegments', label: 'Height segments', min: 1, max: 64, step: 1, integer: true },
  ],
  pyramid: [
    { key: 'width', label: 'Width', min: 0.01, max: 200, step: 0.05 },
    { key: 'depth', label: 'Depth', min: 0.01, max: 200, step: 0.05 },
    { key: 'height', label: 'Height', min: 0.01, max: 200, step: 0.05 },
  ],
}

export const PRIMITIVE_TYPES: PrimitiveType[] = ['box', 'sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'plane']

export function defaultGeometry(type: PrimitiveType): GeometryParams {
  switch (type) {
    case 'box':
      return { type: 'box', width: 1, height: 1, depth: 1, widthSegments: 1, heightSegments: 1, depthSegments: 1 }
    case 'sphere':
      return { type: 'sphere', radius: 0.5, widthSegments: 32, heightSegments: 16 }
    case 'cylinder':
      return { type: 'cylinder', radiusTop: 0.5, radiusBottom: 0.5, height: 1, radialSegments: 24 }
    case 'cone':
      return { type: 'cone', radius: 0.5, height: 1, radialSegments: 24 }
    case 'torus':
      return { type: 'torus', radius: 0.4, tube: 0.15, radialSegments: 16, tubularSegments: 28 }
    case 'plane':
      return { type: 'plane', width: 2, height: 2, widthSegments: 1, heightSegments: 1 }
    case 'pyramid':
      return { type: 'pyramid', width: 1, depth: 1, height: 1 }
  }
}

export function applyGeometryPatch(current: GeometryParams, patch: Record<string, unknown>): GeometryParams {
  const fields = GEOMETRY_FIELDS[current.type]
  const next: Record<string, unknown> = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'type') {
      if (value !== current.type) {
        fail(`This object is a ${current.type}. Create a new primitive to change its kind.`)
      }
      continue
    }
    const field = fields.find((item) => item.key === key)
    if (!field) fail(`${current.type} has no geometry parameter "${key}".`)
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field.label} must be a finite number.`)
    const number = field.integer ? Math.round(value) : value
    if (number < field.min || number > field.max) {
      fail(`${field.label} must be between ${field.min} and ${field.max}.`)
    }
    next[key] = number
  }
  return next as GeometryParams
}

export function buildGeometry(params: GeometryParams): THREE.BufferGeometry {
  switch (params.type) {
    case 'box':
      return new THREE.BoxGeometry(
        params.width,
        params.height,
        params.depth,
        params.widthSegments,
        params.heightSegments,
        params.depthSegments,
      )
    case 'sphere':
      return new THREE.SphereGeometry(params.radius, params.widthSegments, params.heightSegments)
    case 'cylinder':
      return new THREE.CylinderGeometry(params.radiusTop, params.radiusBottom, params.height, params.radialSegments)
    case 'cone':
      return new THREE.ConeGeometry(params.radius, params.height, params.radialSegments)
    case 'torus':
      return new THREE.TorusGeometry(params.radius, params.tube, params.radialSegments, params.tubularSegments)
    case 'plane':
      return new THREE.PlaneGeometry(params.width, params.height, params.widthSegments, params.heightSegments)
    case 'pyramid':
      return pyramidBuffer(params.width, params.depth, params.height)
  }
}

function pyramidBuffer(width: number, depth: number, height: number) {
  const hw = width / 2
  const hd = depth / 2
  const y0 = -height / 2
  const y1 = height / 2
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-hw, y0, hd, hw, y0, hd, hw, y0, -hd, -hw, y0, -hd, 0, y1, 0], 3),
  )
  geometry.setIndex([0, 2, 1, 0, 3, 2, 0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4])
  geometry.computeVertexNormals()
  return geometry
}

const statsCache = new Map<string, { vertices: number; triangles: number }>()
const boundsCache = new Map<string, { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }>()

export function geometryStats(params: GeometryParams): { vertices: number; triangles: number } {
  const key = canonical(params)
  const cached = statsCache.get(key)
  if (cached) return cached
  const geometry = buildGeometry(params)
  const vertices = geometry.getAttribute('position')?.count ?? 0
  const triangles = geometry.index ? geometry.index.count / 3 : vertices / 3
  geometry.dispose()
  const stats = { vertices, triangles }
  statsCache.set(key, stats)
  return stats
}

export function localBounds(params: GeometryParams): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } {
  const key = canonical(params)
  const cached = boundsCache.get(key)
  if (cached) return cached
  const geometry = buildGeometry(params)
  geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) {
    geometry.dispose()
    fail('Geometry has no bounds.')
  }
  const bounds = {
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
  }
  geometry.dispose()
  boundsCache.set(key, bounds)
  return bounds
}
