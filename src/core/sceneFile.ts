import { fail } from './errors.ts'
import { applyGeometryPatch, defaultGeometry, PRIMITIVE_TYPES } from './geometry.ts'
import { buildEditableMesh } from './mesh.ts'
import { isValidId } from './ids.ts'
import { refreshEditOwners } from './editGeometry.ts'
import { parseEditStack } from './editStack.ts'
import { resolveMaterial } from './materials.ts'
import { isAncestor } from './graph.ts'
import { defaultImageParams, imageDimensionsFromDataUrl, parseImageDataUrl } from './referenceImage.ts'
import { isVec3 } from './read.ts'
import {
  SCENE_FORMAT,
  SCENE_VERSION,
  createEmptyScene,
  type GeometryParams,
  type PrimitiveType,
  type SceneFile,
  type SceneObject,
  type SceneState,
  type SubSelection,
  type Transform,
} from './types.ts'

export function toSceneFile(scene: SceneState): SceneFile {
  return {
    format: SCENE_FORMAT,
    version: SCENE_VERSION,
    selection: scene.selection.filter((id) => scene.objects[id]),
    subSelection: scene.subSelection && scene.objects[scene.subSelection.objectId] ? scene.subSelection : null,
    objects: Object.values(scene.objects)
      .sort((a, b) => a.createdIndex - b.createdIndex)
      .map((obj) => {
        const copy = structuredClone(obj)
        delete copy.editOwners
        return copy
      }),
  }
}

export function sceneToJson(scene: SceneState): string {
  return JSON.stringify(toSceneFile(scene), null, 2)
}

export function sceneFromUnknown(input: unknown): SceneState {
  const file = parseFile(input)
  const scene = createEmptyScene()
  const ordered = [...file.objects].sort((a, b) => a.createdIndex - b.createdIndex)
  ordered.forEach((obj, index) => {
    obj.createdIndex = index + 1
    scene.objects[obj.id] = obj
  })
  scene.nextIndex = ordered.length + 1
  scene.selection = file.selection.filter((id) => scene.objects[id])
  scene.subSelection = file.subSelection && scene.objects[file.subSelection.objectId] ? file.subSelection : null
  scene.subSelections = scene.subSelection ? [scene.subSelection] : []
  for (const obj of Object.values(scene.objects)) {
    if (obj.parentId && isAncestor(scene, obj.id, obj.parentId)) {
      fail(`Object "${obj.id}" has a cyclic parent chain.`)
    }
  }
  return scene
}

export function mergeScene(target: SceneState, incoming: SceneState) {
  const reserved = new Set(Object.keys(target.objects))
  const map = new Map<string, string>()
  const ordered = Object.values(incoming.objects).sort((a, b) => a.createdIndex - b.createdIndex)
  for (const obj of ordered) {
    let id = obj.id
    if (reserved.has(id)) {
      let n = 2
      while (reserved.has(`${obj.id}_${n}`)) n += 1
      id = `${obj.id}_${n}`
    }
    reserved.add(id)
    map.set(obj.id, id)
  }
  for (const obj of ordered) {
    const copy = structuredClone(obj)
    copy.id = map.get(obj.id) ?? obj.id
    copy.parentId = obj.parentId ? map.get(obj.parentId) ?? null : null
    copy.createdIndex = target.nextIndex
    target.nextIndex += 1
    target.objects[copy.id] = copy
  }
  target.selection = incoming.selection.map((id) => map.get(id)).filter((id): id is string => Boolean(id))
}

function parseFile(input: unknown): SceneFile {
  let value = input
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input)
    } catch {
      fail('Scene JSON could not be parsed.')
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Scene file must be an object.')
  const record = value as Record<string, unknown>
  if (record.format !== SCENE_FORMAT) fail(`Scene format must be "${SCENE_FORMAT}".`)
  if (record.version !== SCENE_VERSION) fail(`Unsupported scene version "${String(record.version)}".`)
  if (!Array.isArray(record.objects)) fail('Scene file is missing an objects array.')
  const objects: SceneObject[] = record.objects.map((entry, index) => parseObject(entry, index))
  const ids = new Set<string>()
  for (const obj of objects) {
    if (ids.has(obj.id)) fail(`Duplicate id "${obj.id}" in scene file.`)
    ids.add(obj.id)
  }
  for (const obj of objects) {
    if (obj.parentId && !ids.has(obj.parentId)) fail(`"${obj.id}" points at missing parent "${obj.parentId}".`)
  }
  const selection = Array.isArray(record.selection)
    ? record.selection.filter((id): id is string => typeof id === 'string' && ids.has(id))
    : []
  const subSelection = parseSubSelection(record.subSelection, ids)
  return { format: SCENE_FORMAT, version: SCENE_VERSION, objects, selection, subSelection }
}

function parseSubSelection(value: unknown, ids: Set<string>): SubSelection | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as { objectId?: unknown; kind?: unknown; index?: unknown }
  const kind = record.kind
  if (typeof record.objectId !== 'string' || !ids.has(record.objectId)) return null
  if (kind !== 'vertex' && kind !== 'edge' && kind !== 'face') return null
  if (typeof record.index !== 'number' || !Number.isInteger(record.index) || record.index < 0) return null
  return { objectId: record.objectId, kind, index: record.index }
}

function parseObject(entry: unknown, index: number): SceneObject {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`Object ${index + 1} is not an object.`)
  const record = entry as Record<string, unknown>
  if (typeof record.id !== 'string' || !isValidId(record.id)) fail(`Object ${index + 1} has an invalid id.`)
  if (typeof record.name !== 'string' || !record.name.trim()) fail(`Object "${record.id}" needs a name.`)
  if (record.kind !== 'mesh' && record.kind !== 'group' && record.kind !== 'image') fail(`Object "${record.id}" has an unknown kind.`)
  const transform = parseTransform(record.transform, record.id)
  const parentId = record.parentId == null ? null : record.parentId
  if (parentId != null && typeof parentId !== 'string') fail(`Object "${record.id}" has an invalid parent.`)
  const createdIndex = typeof record.createdIndex === 'number' ? record.createdIndex : index + 1
  const base: SceneObject = {
    id: record.id,
    name: record.name.trim(),
    kind: record.kind,
    parentId,
    visible: record.visible !== false,
    locked: record.locked === true,
    transform,
    createdIndex,
  }
  if (record.kind === 'group') return base
  if (record.kind === 'image') {
    base.image = parseReferenceImage(record.image, record.id)
    return base
  }
  if (record.revolve && typeof record.revolve === 'object') {
    base.revolve = record.revolve as SceneObject['revolve']
  }
  if ((typeof record.primitive !== 'string' || !PRIMITIVE_TYPES.includes(record.primitive as PrimitiveType)) && record.mesh) {
    const materialInput = record.material
    if (!materialInput || typeof materialInput !== 'object' || Array.isArray(materialInput)) {
      fail(`Mesh "${record.id}" is missing a material.`)
    }
    base.material = resolveMaterial(materialInput as Record<string, unknown>)
    base.mesh = parseMesh(record.mesh, record.id) ?? undefined
    if (isVec3(record.pivot)) base.pivot = { x: record.pivot.x, y: record.pivot.y, z: record.pivot.z }
    return base
  }
  if (typeof record.primitive !== 'string' || !PRIMITIVE_TYPES.includes(record.primitive as PrimitiveType)) {
    fail(`Mesh "${record.id}" has an unknown primitive.`)
  }
  const primitive = record.primitive as PrimitiveType
  const geometryInput = record.geometry
  if (!geometryInput || typeof geometryInput !== 'object' || Array.isArray(geometryInput)) {
    fail(`Mesh "${record.id}" is missing geometry.`)
  }
  const geometry = applyGeometryPatch(defaultGeometry(primitive), geometryInput as Record<string, unknown>) as GeometryParams
  if (geometry.type !== primitive) fail(`Mesh "${record.id}" geometry does not match its primitive.`)
  const materialInput = record.material
  if (!materialInput || typeof materialInput !== 'object' || Array.isArray(materialInput)) {
    fail(`Mesh "${record.id}" is missing a material.`)
  }
  base.primitive = primitive
  base.geometry = geometry
  base.material = resolveMaterial(materialInput as Record<string, unknown>)
  base.mesh = parseMesh(record.mesh, record.id) ?? buildEditableMesh(geometry)
  if (isVec3(record.pivot)) base.pivot = { x: record.pivot.x, y: record.pivot.y, z: record.pivot.z }
  const stack = parseEditStack(record.editStack, (mesh) => parseMesh(mesh, base.id))
  if (stack) base.editStack = stack
  refreshEditOwners(base)
  return base
}

function parseReferenceImage(value: unknown, id: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`Reference image "${id}" is missing its image data.`)
  const record = value as Record<string, unknown>
  const parsed = parseImageDataUrl(record.dataUrl)
  const dims = imageDimensionsFromDataUrl(parsed.dataUrl)
  const width = typeof record.width === 'number' && record.width > 0 ? record.width : dims?.width ?? 1
  const height = typeof record.height === 'number' && record.height > 0 ? record.height : dims?.height ?? 1
  const image = defaultImageParams({
    name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'image',
    mime: typeof record.mime === 'string' && record.mime ? record.mime : parsed.mime,
    dataUrl: parsed.dataUrl,
    width,
    height,
  })
  if (typeof record.opacity === 'number' && Number.isFinite(record.opacity)) image.opacity = Math.min(1, Math.max(0, record.opacity))
  image.inFront = record.inFront === true
  image.flipped = record.flipped === true
  return image
}

function parseMesh(value: unknown, id: string) {
  if (value == null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`Mesh "${id}" has an invalid editable mesh.`)
  const record = value as { positions?: unknown; faces?: unknown; edited?: unknown; faceMaterials?: unknown }
  if (!Array.isArray(record.positions) || !Array.isArray(record.faces)) fail(`Mesh "${id}" is missing positions or faces.`)
  const positions = record.positions.map((point) => {
    if (!isVec3(point)) fail(`Mesh "${id}" has a bad vertex.`)
    return { x: point.x, y: point.y, z: point.z }
  })
  const faces = record.faces.map((face) => {
    if (!Array.isArray(face) || face.length < 3 || face.some((index) => typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= positions.length)) {
      fail(`Mesh "${id}" has a bad face.`)
    }
    return [...face]
  })
  const faceMaterials = parseFaceMaterials(record.faceMaterials, faces.length, id)
  return { positions, faces, ...(faceMaterials ? { faceMaterials } : {}), edited: record.edited === true }
}

function parseFaceMaterials(value: unknown, faceCount: number, id: string) {
  if (value == null) return undefined
  if (!Array.isArray(value) || value.length !== faceCount) fail(`Mesh "${id}" face materials do not match its faces.`)
  return value.map((entry) => {
    if (entry == null) return null
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`Mesh "${id}" has a bad face material.`)
    return resolveMaterial(entry as Record<string, unknown>)
  })
}

function parseTransform(value: unknown, id: string): Transform {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`Object "${id}" is missing a transform.`)
  const record = value as Record<string, unknown>
  if (!isVec3(record.position) || !isVec3(record.rotation) || !isVec3(record.scale)) {
    fail(`Object "${id}" transform needs position, rotation, and scale.`)
  }
  if (record.scale.x === 0 || record.scale.y === 0 || record.scale.z === 0) {
    fail(`Object "${id}" has a zero scale.`)
  }
  return {
    position: { ...record.position },
    rotation: { ...record.rotation },
    scale: { ...record.scale },
  }
}
