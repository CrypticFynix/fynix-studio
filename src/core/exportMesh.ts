import * as THREE from 'three'
import { buildGeometry } from './geometry.ts'
import { faceTriangleCorners } from './mesh.ts'
import { buildThreeTree, disposeThreeTree } from './sceneMesh.ts'
import { eulerFromDegrees, worldMatrix } from './spatial.ts'
import type { MaterialProps, SceneObject, SceneState, Vec3 } from './types.ts'

export function sceneToObj(scene: SceneState): string {
  const { obj } = sceneToObjWithMtl(scene)
  return obj
}

export function sceneToMtl(scene: SceneState): string {
  return sceneToObjWithMtl(scene).mtl
}

function sceneToObjWithMtl(scene: SceneState): { obj: string; mtl: string } {
  const lines = ['# Fynix Studio', '# units: meters', 'mtllib fynix-studio.mtl']
  const mtl: string[] = ['# Fynix Studio materials']
  const names = new Map<string, string>()
  let offset = 0
  const objects = Object.values(scene.objects).sort((a, b) => a.createdIndex - b.createdIndex)
  for (const obj of objects) {
    if (!obj.mesh || !obj.material) continue
    const matrix = worldMatrix(scene, obj.id)
    const positions: Vec3[] = []
    const groups = new Map<string, number[]>()
    obj.mesh.faces.forEach((_, faceIndex) => {
      const material = obj.mesh?.faceMaterials?.[faceIndex] ?? obj.material!
      const name = mtlName(names, mtl, material)
      const corners = faceTriangleCorners(obj.mesh!, faceIndex)
      const indices = groups.get(name) ?? []
      for (const [a, b, c] of corners) {
        for (const point of [a, b, c]) {
          const world = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
          indices.push(positions.length)
          positions.push({ x: world.x, y: world.y, z: world.z })
        }
      }
      groups.set(name, indices)
    })
    if (positions.length === 0) continue
    lines.push(`o ${safeName(obj.name)}`)
    for (const point of positions) lines.push(`v ${fmt(point.x)} ${fmt(point.y)} ${fmt(point.z)}`)
    for (const [name, indices] of groups) {
      lines.push(`usemtl ${name}`)
      for (let index = 0; index < indices.length; index += 3) {
        const a = indices[index] + 1 + offset
        const b = indices[index + 1] + 1 + offset
        const c = indices[index + 2] + 1 + offset
        lines.push(`f ${a} ${b} ${c}`)
      }
    }
    offset += positions.length
  }
  return { obj: `${lines.join('\n')}\n`, mtl: `${mtl.join('\n')}\n` }
}

function mtlName(names: Map<string, string>, lines: string[], material: MaterialProps) {
  const key = JSON.stringify({ color: material.color, roughness: material.roughness, metalness: material.metalness, opacity: material.opacity })
  const existing = names.get(key)
  if (existing) return existing
  const name = `mat_${names.size}`
  names.set(key, name)
  const kd = hexToRgb(material.color)
  lines.push(`newmtl ${name}`)
  lines.push(`Kd ${fmt(kd[0])} ${fmt(kd[1])} ${fmt(kd[2])}`)
  lines.push(`Ns ${fmt((1 - material.roughness) * 100)}`)
  lines.push(`d ${fmt(material.opacity)}`)
  if (material.maps?.albedo) lines.push(`map_Kd ${safeName(material.maps.albedo.name)}`)
  return name
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

export function sceneToStl(scene: SceneState): string {
  const root = buildThreeTree(scene)
  root.updateMatrixWorld(true)
  const lines = ['solid FynixStudio']
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const geometry = mesh.geometry.clone()
    geometry.applyMatrix4(mesh.matrixWorld)
    const position = geometry.getAttribute('position')
    const index = geometry.getIndex()
    const count = index ? index.count : position.count
    const at = (vertex: number) => new THREE.Vector3(position.getX(vertex), position.getY(vertex), position.getZ(vertex))
    for (let i = 0; i < count; i += 3) {
      const a = at(index ? index.getX(i) : i)
      const b = at(index ? index.getX(i + 1) : i + 1)
      const c = at(index ? index.getX(i + 2) : i + 2)
      const normal = b.clone().sub(a).cross(c.clone().sub(a))
      if (normal.lengthSq() < 1e-12) normal.set(0, 1, 0)
      else normal.normalize()
      lines.push(`  facet normal ${fmt(normal.x)} ${fmt(normal.y)} ${fmt(normal.z)}`)
      lines.push('    outer loop')
      lines.push(`      vertex ${fmt(a.x)} ${fmt(a.y)} ${fmt(a.z)}`)
      lines.push(`      vertex ${fmt(b.x)} ${fmt(b.y)} ${fmt(b.z)}`)
      lines.push(`      vertex ${fmt(c.x)} ${fmt(c.y)} ${fmt(c.z)}`)
      lines.push('    endloop')
      lines.push('  endfacet')
    }
    geometry.dispose()
  })
  lines.push('endsolid FynixStudio')
  disposeThreeTree(root)
  return `${lines.join('\n')}\n`
}

export function sceneToGltf(scene: SceneState): string {
  const objects = Object.values(scene.objects).sort((a, b) => a.createdIndex - b.createdIndex)
  const nodeIndex = new Map<string, number>()
  objects.forEach((obj, index) => nodeIndex.set(obj.id, index))
  const bin: Uint8Array[] = []
  const bufferViews: Record<string, unknown>[] = []
  const accessors: Record<string, unknown>[] = []
  const materials: Record<string, unknown>[] = []
  const materialIndex = new Map<string, number>()
  const meshes: Record<string, unknown>[] = []
  const nodes: Record<string, unknown>[] = objects.map((obj) => nodeFor(obj))

  for (const obj of objects) {
    if (obj.kind !== 'mesh' || !obj.geometry || !obj.material) continue
    const geometry = buildGeometry(obj.geometry)
    geometry.computeVertexNormals()
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const index = geometry.getIndex()
    const positionAccessor = pushAccessor(bin, bufferViews, accessors, position.array, 'VEC3', 5126, true)
    const normalAccessor = normal
      ? pushAccessor(bin, bufferViews, accessors, normal.array, 'VEC3', 5126, false)
      : null
    const indexAccessor = index
      ? pushAccessor(
          bin,
          bufferViews,
          accessors,
          index.array,
          'SCALAR',
          index.array instanceof Uint32Array ? 5125 : 5123,
          false,
        )
      : null
    const matIndex = materialFor(materialIndex, materials, obj.material, true)
    const attributes: Record<string, number> = { POSITION: positionAccessor.index }
    if (normalAccessor) attributes.NORMAL = normalAccessor.index
    const primitive: Record<string, unknown> = { attributes, material: matIndex, mode: 4 }
    if (indexAccessor) primitive.indices = indexAccessor.index
    meshes.push({ name: obj.name, primitives: [primitive] })
    const node = nodes[nodeIndex.get(obj.id) ?? 0]
    node.mesh = meshes.length - 1
    geometry.dispose()
  }

  for (const obj of objects) {
    const kids = objects.filter((child) => child.parentId === obj.id).map((child) => nodeIndex.get(child.id) ?? 0)
    if (kids.length) nodes[nodeIndex.get(obj.id) ?? 0].children = kids
  }
  const roots = objects.filter((obj) => obj.parentId == null).map((obj) => nodeIndex.get(obj.id) ?? 0)
  const bytes = concat(bin)
  const gltf = {
    asset: { version: '2.0', generator: 'Fynix Studio 0.1' },
    scene: 0,
    scenes: [{ name: 'Fynix Studio', nodes: roots }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [
      {
        uri: `data:application/octet-stream;base64,${bytesToBase64(bytes)}`,
        byteLength: bytes.byteLength,
      },
    ],
  }
  return JSON.stringify(gltf)
}

function nodeFor(obj: SceneObject): Record<string, unknown> {
  const node: Record<string, unknown> = { name: obj.name }
  const { position, rotation, scale } = obj.transform
  if (position.x || position.y || position.z) node.translation = [position.x, position.y, position.z]
  const quaternion = new THREE.Quaternion().setFromEuler(eulerFromDegrees(rotation))
  if (Math.abs(quaternion.x) > 1e-6 || Math.abs(quaternion.y) > 1e-6 || Math.abs(quaternion.z) > 1e-6) {
    node.rotation = [quaternion.x, quaternion.y, quaternion.z, quaternion.w]
  }
  if (Math.abs(scale.x - 1) > 1e-6 || Math.abs(scale.y - 1) > 1e-6 || Math.abs(scale.z - 1) > 1e-6) {
    node.scale = [scale.x, scale.y, scale.z]
  }
  return node
}

function materialFor(
  cache: Map<string, number>,
  materials: Record<string, unknown>[],
  material: MaterialProps,
  doubleSided: boolean,
) {
  const key = JSON.stringify({ ...material, doubleSided })
  const existing = cache.get(key)
  if (existing != null) return existing
  const [red, green, blue] = hexToLinear(material.color)
  const factor = [red, green, blue, material.opacity]
  const pbr: Record<string, unknown> = {
    name: material.color,
    pbrMetallicRoughness: {
      baseColorFactor: factor,
      metallicFactor: material.metalness,
      roughnessFactor: material.roughness,
    },
    doubleSided,
  }
  if (material.opacity < 0.999) {
    pbr.alphaMode = 'BLEND'
  }
  if (material.emissiveIntensity > 0) {
    const [er, eg, eb] = hexToLinear(material.emissive)
    pbr.emissiveFactor = [er, eg, eb].map((channel) => channel * material.emissiveIntensity)
  }
  const index = materials.push(pbr) - 1
  cache.set(key, index)
  return index
}

function pushAccessor(
  bin: Uint8Array[],
  bufferViews: Record<string, unknown>[],
  accessors: Record<string, unknown>[],
  source: ArrayLike<number>,
  type: 'VEC3' | 'SCALAR',
  componentType: number,
  withMinMax: boolean,
) {
  const array = typedCopy(source, componentType)
  const pad = (4 - (currentLength(bin) % 4)) % 4
  if (pad) bin.push(new Uint8Array(pad))
  const byteOffset = currentLength(bin)
  bin.push(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))
  const viewIndex = bufferViews.push({
    buffer: 0,
    byteOffset,
    byteLength: array.byteLength,
    target: type === 'SCALAR' ? 34963 : 34962,
  }) - 1
  const count = type === 'VEC3' ? array.length / 3 : array.length
  const accessor: Record<string, unknown> = { bufferView: viewIndex, componentType, count, type }
  if (withMinMax && type === 'VEC3') {
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < array.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = Number(array[i + axis])
        min[axis] = Math.min(min[axis], value)
        max[axis] = Math.max(max[axis], value)
      }
    }
    accessor.min = min
    accessor.max = max
  }
  const index = accessors.push(accessor) - 1
  return { index, byteLength: currentLength(bin) }
}

function typedCopy(source: ArrayLike<number>, componentType: number) {
  if (componentType === 5126) return Float32Array.from(source)
  if (componentType === 5125) return Uint32Array.from(source)
  return Uint16Array.from(source)
}

function currentLength(chunks: Uint8Array[]) {
  return chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
}

function concat(chunks: Uint8Array[]) {
  const out = new Uint8Array(currentLength(chunks))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function srgbToLinear(channel: number) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function hexToLinear(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '')
  const value = Number.parseInt(normalized.length === 3
    ? normalized.split('').map((char) => char + char).join('')
    : normalized, 16)
  const red = ((value >> 16) & 255) / 255
  const green = ((value >> 8) & 255) / 255
  const blue = (value & 255) / 255
  return [srgbToLinear(red), srgbToLinear(green), srgbToLinear(blue)]
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function fmt(value: number) {
  if (!Number.isFinite(value)) return '0.000000'
  return value.toFixed(6)
}

function safeName(name: string) {
  return name.replace(/[\r\n]+/g, ' ').trim() || 'mesh'
}
