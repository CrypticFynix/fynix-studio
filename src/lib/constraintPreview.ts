import * as THREE from 'three'
import { measureConstraint } from '../core/constraint.ts'
import { elementVertexIndices } from '../core/mesh.ts'
import { worldMatrix } from '../core/spatial.ts'
import { engine } from '../studio.ts'
import { constraintState } from './constraintSession.ts'
import { pushLiveMesh, restoreLiveMesh } from './liveMesh.ts'
import { getNode, setDragging } from './nodes.ts'

let active = false
let objectId: string | null = null
let kind: 'object' | 'mesh' = 'object'
let basePosition: THREE.Vector3 | null = null

export function previewConstraintDistance(distance: number) {
  const current = constraintState()
  if (!current.first || !current.second || !(distance > 0)) return
  clearConstraintPreview()
  const scene = engine.getScene()
  let delta: { x: number; y: number; z: number }
  try {
    delta = measureConstraint(scene, current.first, current.second, distance).delta
  } catch {
    return
  }
  const second = current.second
  if (second.kind === 'object') {
    const node = getNode(second.objectId)
    if (!node) return
    objectId = second.objectId
    kind = 'object'
    basePosition = node.position.clone()
    setDragging(second.objectId, true)
    const parent = node.parent
    parent?.updateWorldMatrix(true, false)
    const world = new THREE.Vector3()
    node.getWorldPosition(world)
    world.add(new THREE.Vector3(delta.x, delta.y, delta.z))
    if (parent) world.applyMatrix4(parent.matrixWorld.clone().invert())
    node.position.copy(world)
    active = true
    return
  }
  const object = scene.objects[second.objectId]
  if (!object?.mesh) return
  const anchor = new Set(current.first.objectId === second.objectId && current.first.kind !== 'object'
    ? elementVertexIndices(object.mesh, current.first.kind, current.first.index)
    : [])
  const moving = elementVertexIndices(object.mesh, second.kind, second.index).filter((index) => !anchor.has(index))
  if (moving.length === 0) return
  const matrix = worldMatrix(scene, second.objectId)
  const inverse = matrix.clone().invert()
  const shift = new THREE.Vector3(delta.x, delta.y, delta.z)
  const positions = object.mesh.positions.map((position) => ({ ...position }))
  for (const index of moving) {
    const point = positions[index]
    if (!point) continue
    const moved = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix).add(shift).applyMatrix4(inverse)
    positions[index] = { x: moved.x, y: moved.y, z: moved.z }
  }
  pushLiveMesh(second.objectId, { ...object.mesh, positions, edited: true })
  setDragging(second.objectId, true)
  objectId = second.objectId
  kind = 'mesh'
  active = true
}

export function clearConstraintPreview() {
  if (!active || !objectId) {
    active = false
    return
  }
  if (kind === 'object') {
    const node = getNode(objectId)
    if (node && basePosition) node.position.copy(basePosition)
  } else {
    restoreLiveMesh(objectId)
  }
  setDragging(objectId, false)
  active = false
  objectId = null
  basePosition = null
}
