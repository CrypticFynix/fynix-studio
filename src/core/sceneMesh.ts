import * as THREE from 'three'
import { frameFromFace, projectUv } from './drawPlane.ts'
import { buildGeometry } from './geometry.ts'
import { faceNormal, faceTriangleCorners } from './mesh.ts'
import type { EditableMesh, MaterialProps, SceneState, Transform } from './types.ts'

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
    side: THREE.DoubleSide,
    shadowSide: THREE.FrontSide,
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
    if (obj.kind === 'mesh' && obj.material && (obj.mesh || obj.geometry)) {
      const material = obj.material
      const geometry = obj.mesh ? geometryFromMesh(obj.mesh) : buildGeometry(obj.geometry!)
      const slots = materialSlotsOf(obj.mesh ? geometry : null)
      const materials = (slots.length > 0 ? slots : [null]).map((slot) => buildStandardMaterial(slot ?? material))
      const mesh = new THREE.Mesh(geometry, materials.length > 1 ? materials : materials[0])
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

export function geometryFromMesh(mesh: EditableMesh) {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const spans: Array<{ slot: number; start: number; count: number }> = []
  const slots: Array<MaterialProps | null> = []
  const slotOf = new Map<string, number>()
  const slotFor = (material: MaterialProps | null) => {
    const key = material ? JSON.stringify(material) : 'inherit'
    const existing = slotOf.get(key)
    if (existing != null) return existing
    const index = slots.length
    slots.push(material ? structuredClone(material) : null)
    slotOf.set(key, index)
    return index
  }
  mesh.faces.forEach((_, faceIndex) => {
    const normal = faceNormal(mesh, faceIndex)
    const corners = faceTriangleCorners(mesh, faceIndex)
    if (corners.length === 0) return
    const frame = frameFromFace(mesh, faceIndex)
    const projected = frame
      ? mesh.faces[faceIndex].map((index) => projectUv(mesh.positions[index], frame))
      : []
    let minU = Infinity
    let minV = Infinity
    let maxU = -Infinity
    let maxV = -Infinity
    for (const point of projected) {
      minU = Math.min(minU, point.u)
      minV = Math.min(minV, point.v)
      maxU = Math.max(maxU, point.u)
      maxV = Math.max(maxV, point.v)
    }
    const spanU = Math.max(maxU - minU, 1e-6)
    const spanV = Math.max(maxV - minV, 1e-6)
    const start = positions.length / 3
    for (const [a, b, c] of corners) {
      for (const point of [a, b, c]) {
        positions.push(point.x, point.y, point.z)
        normals.push(normal.x, normal.y, normal.z)
        if (!frame) uvs.push(0, 0)
        else {
          const uv = projectUv(point, frame)
          uvs.push((uv.u - minU) / spanU, (uv.v - minV) / spanV)
        }
      }
    }
    const count = positions.length / 3 - start
    const slot = slotFor(mesh.faceMaterials?.[faceIndex] ?? null)
    const previous = spans[spans.length - 1]
    if (previous && previous.slot === slot && previous.start + previous.count === start) previous.count += count
    else spans.push({ slot, start, count })
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('uv2', new THREE.Float32BufferAttribute(uvs, 2))
  if (slots.length > 1) {
    for (const span of spans) geometry.addGroup(span.start, span.count, span.slot)
  }
  geometry.userData.materialSlots = slots
  return geometry
}

export function materialSlotsOf(geometry: THREE.BufferGeometry | null | undefined): Array<MaterialProps | null> {
  const slots = geometry?.userData?.materialSlots
  return Array.isArray(slots) ? slots as Array<MaterialProps | null> : [null]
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
