import { projectExtrudeDistance } from '../core/extrude.ts'
import { extrudeFace, faceNormal } from '../core/mesh.ts'
import type { EditableMesh, Vec3 } from '../core/types.ts'
import { pushLiveMesh, restoreLiveMesh } from './liveMesh.ts'

export type ExtrudeCommit = {
  objectId: string
  faceIndex: number
  distance: number
}

type Session = {
  objectId: string
  faceIndex: number
  baseMesh: EditableMesh
  distance: number
  normalPixels: { x: number; y: number }
  startPointer: { x: number; y: number }
  normal: Vec3
  capStart: number
}

type Request = { objectId: string; faceIndex: number }

let session: Session | null = null
let preview: EditableMesh | null = null
let request: Request | null = null
let structureVersion = 0
let distanceFrame = 0

const structureListeners = new Set<() => void>()
const distanceListeners = new Set<() => void>()
const requestListeners = new Set<() => void>()

function emitStructure() {
  structureVersion += 1
  for (const listener of structureListeners) listener()
}

function emitDistance() {
  if (distanceFrame) return
  const kick = () => {
    distanceFrame = 0
    for (const listener of distanceListeners) listener()
  }
  if (typeof requestAnimationFrame === 'function') distanceFrame = requestAnimationFrame(kick)
  else kick()
}

export function subscribeExtrudeStructure(listener: () => void) {
  structureListeners.add(listener)
  return () => {
    structureListeners.delete(listener)
  }
}

export function subscribeExtrudeDistance(listener: () => void) {
  distanceListeners.add(listener)
  return () => {
    distanceListeners.delete(listener)
  }
}

export function subscribeExtrudeRequest(listener: () => void) {
  requestListeners.add(listener)
  return () => {
    requestListeners.delete(listener)
  }
}

export function getExtrudeStructureVersion() {
  return structureVersion
}

export function isExtruding() {
  return session != null
}

export function getExtrudeSession() {
  return session
}

export function getExtrudeDistance() {
  return session?.distance ?? 0
}

export function requestModalExtrude(objectId: string, faceIndex: number) {
  if (session) return
  request = { objectId, faceIndex }
  for (const listener of requestListeners) listener()
}

export function consumeExtrudeRequest() {
  const current = request
  request = null
  return current
}

export function beginExtrudeSession(input: {
  objectId: string
  faceIndex: number
  baseMesh: EditableMesh
  normalPixels: { x: number; y: number }
  startPointer: { x: number; y: number }
}) {
  if (session) cancelExtrudeSession()
  const previewMesh = extrudeFace(input.baseMesh, input.faceIndex, 0)
  session = {
    objectId: input.objectId,
    faceIndex: input.faceIndex,
    baseMesh: input.baseMesh,
    distance: 0,
    normalPixels: input.normalPixels,
    startPointer: input.startPointer,
    normal: faceNormal(input.baseMesh, input.faceIndex),
    capStart: input.baseMesh.positions.length,
  }
  preview = previewMesh
  pushLiveMesh(input.objectId, previewMesh)
  emitStructure()
  emitDistance()
}

function placeCap(distance: number) {
  if (!session || !preview) return
  const face = session.baseMesh.faces[session.faceIndex]
  const normal = session.normal
  for (let i = 0; i < face.length; i += 1) {
    const src = session.baseMesh.positions[face[i]]
    const dst = preview.positions[session.capStart + i]
    dst.x = src.x + normal.x * distance
    dst.y = src.y + normal.y * distance
    dst.z = src.z + normal.z * distance
  }
}

export function updateExtrudeSession(pointer: { x: number; y: number }, snap: number | null) {
  if (!session || !preview) return
  const delta = { x: pointer.x - session.startPointer.x, y: pointer.y - session.startPointer.y }
  const distance = projectExtrudeDistance(delta, session.normalPixels, snap)
  if (Math.abs(distance - session.distance) < 1e-6) return
  session.distance = distance
  placeCap(distance)
  pushLiveMesh(session.objectId, preview)
  emitDistance()
}

export function cancelExtrudeSession() {
  if (!session) return false
  const id = session.objectId
  session = null
  preview = null
  restoreLiveMesh(id)
  emitStructure()
  emitDistance()
  return true
}

export function commitExtrudeSession(): ExtrudeCommit | null {
  if (!session) return null
  const payload = { objectId: session.objectId, faceIndex: session.faceIndex, distance: session.distance }
  session = null
  preview = null
  emitStructure()
  emitDistance()
  return payload
}
