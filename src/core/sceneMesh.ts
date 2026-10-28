import * as THREE from 'three'
import { buildGeometry } from './geometry.ts'
import type { MaterialProps, SceneState, Transform } from './types.ts'

export function applyObjectTransform(object: THREE.Object3D, transform: Transform) {
  object.position.set(transform.position.x, transform.position.y, transform.position.z)
  object.rotation.set(
    THREE.MathUtils.degToRad(transform.rotation.x),
    THREE.MathUtils.degToRad(transform.rotation.y),
    THREE.MathUtils.degToRad(transform.rotation.z),
  )
  object.scale.set(transform.scale.x, transform.scale.y, transform.scale.z)
}

export function buildStandardMaterial(material: MaterialProps) {
  return new THREE.MeshStandardMaterial({
    color: material.color,
    roughness: material.roughness,
    metalness: material.metalness,
    opacity: material.opacity,
    transparent: material.opacity < 0.999,
    wireframe: material.wireframe,
    emissive: material.emissive,
    emissiveIntensity: material.emissiveIntensity,
    depthWrite: material.opacity >= 0.999,
  })
}

export function buildThreeTree(scene: SceneState): THREE.Group {
  const root = new THREE.Group()
  root.name = 'Fynix Studio'
  const nodes = new Map<string, THREE.Group>()
  const objects = Object.values(scene.objects).sort((a, b) => a.createdIndex - b.createdIndex)
  for (const obj of objects) {
    const node = new THREE.Group()
    node.name = obj.name
    node.visible = obj.visible
    applyObjectTransform(node, obj.transform)
    if (obj.kind === 'mesh' && obj.geometry && obj.material) {
      const mesh = new THREE.Mesh(buildGeometry(obj.geometry), buildStandardMaterial(obj.material))
      mesh.name = obj.name
      mesh.castShadow = true
      mesh.receiveShadow = true
      node.add(mesh)
    }
    nodes.set(obj.id, node)
  }
  for (const obj of objects) {
    const node = nodes.get(obj.id)
    if (!node) continue
    const parent = obj.parentId ? nodes.get(obj.parentId) ?? root : root
    parent.add(node)
  }
  return root
}

export function disposeThreeTree(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.geometry?.dispose()
    const material = mesh.material
    if (Array.isArray(material)) material.forEach((item) => item.dispose())
    else material?.dispose()
  })
}
