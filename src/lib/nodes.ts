import type * as THREE from 'three'

const nodes = new Map<string, THREE.Object3D>()
const dragging = new Set<string>()

export function registerNode(id: string, node: THREE.Object3D) {
  nodes.set(id, node)
}

export function unregisterNode(id: string, node: THREE.Object3D) {
  if (nodes.get(id) === node) nodes.delete(id)
}

export function getNode(id: string) {
  return nodes.get(id)
}

export function setDragging(id: string, active: boolean) {
  if (active) dragging.add(id)
  else dragging.delete(id)
}

export function isDragging(id: string) {
  return dragging.has(id)
}

export function isAnyDragging() {
  return dragging.size > 0
}
