import * as THREE from 'three'
import { getCameraFocus } from '../lib/cameraFocus.ts'
import { DRAW_COMMANDS } from './drawCommands.ts'
import { armModelTool, modelToolState } from '../lib/modelToolSession.ts'
import { refreshEditOwners } from './editGeometry.ts'
import { bakeEditStack, replayEditStack } from './editStack.ts'
import {
  bevelCommand,
  bridgeCommand,
  chamferCommand,
  dissolveCommand,
  flipCommand,
  insetCommand,
  knifeCommand,
  loopCutCommand,
  mergeCommand,
  subdivideCommand,
} from './modelCommands.ts'
import { enterDrawMode } from './drawSession.ts'
import { addSubSelection, applySubSelectionList, listedSubSelections, removeSubSelection, replaceSubSelection, toggleSubSelection } from './selection.ts'
import { axisFromName, axisFromPoints, profileFromEdgeChain, revolveProfile } from './revolve.ts'
import { DEFAULT_MATERIAL } from './materials.ts'
import { sceneToFbx } from './exportFbx.ts'
import { sceneToGltf, sceneToMtl, sceneToObj, sceneToStl } from './exportMesh.ts'
import { buildEditableMesh, collectSelectionVertices, elementVertexIndices, faceCenter, faceNormal, meshEdges, moveVertices, transformSelection, transformSubElement } from './mesh.ts'
import { extrudeFaceScaled } from './extrudeScale.ts'
import { deleteSubElements, meshIsEmpty } from './meshEdit.ts'
import { finalizeEditedMesh } from './meshCommit.ts'
import { applyConstraint, measureConstraint, type ConstraintTarget } from './constraint.ts'
import { armConstraint, cancelConstraint, constraintState } from '../lib/constraintSession.ts'
import { armScale, cancelScale, isScaling } from '../lib/scaleSession.ts'
import { planarNormal, scalePoint, type ScaleMode } from './scaleSelection.ts'
import { fail } from './errors.ts'
import { applyGeometryPatch, defaultGeometry, GEOMETRY_FIELDS, PRIMITIVE_TYPES } from './geometry.ts'
import { isAncestor, subtreeIds, topmost } from './graph.ts'
import { claimId, isValidId, prettyName, resolveObject, slug, takeAutoId } from './ids.ts'
import { cloneMaterial } from './faceMaterials.ts'
import { patchMaterial, PRESET_NAMES, resolveMaterial } from './materials.ts'
import { applyStoredPivot, pivotOf, pivotParentDelta } from './pivot.ts'
import { presetCommands } from './presets.ts'
import type { EditableMesh } from './types.ts'
import {
  asRecord,
  mergeVec,
  readBoolean,
  readNumber,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalString,
  readPartialVec,
  readString,
  readStringList,
} from './read.ts'
import {
  defaultImageParams,
  facingRotation,
  imageDimensionsFromDataUrl,
  parseImageDataUrl,
  planeSize,
  uniformScaleValue,
  type ImageFacing,
} from './referenceImage.ts'
import { mergeScene, sceneFromUnknown, sceneToJson, toSceneFile } from './sceneFile.ts'
import { summarize } from './summary.ts'
import {
  placeOnGround,
  seatOnGround,
  rotateWorld,
  setLocalFromWorldMatrix,
  setWorldPosition,
  stackOn,
  translateLocal,
  translateWorld,
  worldMatrix,
  worldPosition,
} from './spatial.ts'
import {
  createInitialAppState,
  identityTransform,
  type AppState,
  type JsonSchema,
  type PrimitiveType,
  type SceneObject,
  type SceneState,
  type ToolDefinition,
  type TransformMode,
  type Vec3,
} from './types.ts'

export type HandlerResult = {
  data?: unknown
  label?: string
  silent?: boolean
}

export type CommandDef = {
  name: string
  description: string
  undoable: boolean
  inputSchema: JsonSchema
  outputSchema?: JsonSchema
  run: (state: AppState, args: Record<string, unknown>) => HandlerResult
}

const vec3: JsonSchema = {
  type: 'object',
  description: 'Vector of finite numbers.',
  properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
}

const idSchema: JsonSchema = {
  type: 'string',
  description: 'Object id, or a unique object name. "selection" means the primary selected object.',
}

function assertEditable(obj: SceneObject, action: string) {
  if (obj.locked) fail(`${obj.name} is locked. Unlock it before you ${action}.`)
}

function assertScale(scale: Vec3) {
  for (const [axis, value] of Object.entries(scale)) {
    if (value < 0.001 || value > 1000) fail(`Scale ${axis} must stay between 0.001 and 1000.`)
  }
}

function chooseId(scene: SceneState, requested: unknown, name: unknown, prefix: string): string {
  const reserved = new Set(Object.keys(scene.objects))
  if (typeof requested === 'string' && requested.trim()) return claimId(reserved, requested)
  if (typeof name === 'string') {
    const fromName = slug(name)
    if (isValidId(fromName) && !reserved.has(fromName)) return claimId(reserved, fromName)
  }
  return takeAutoId(reserved, prefix)
}

function targetIds(scene: SceneState, args: Record<string, unknown>): string[] {
  if (typeof args.id === 'string') return [resolveObject(scene, args.id).id]
  if (Array.isArray(args.ids)) return readStringList(args.ids, 'ids').map((token) => resolveObject(scene, token).id)
  if (scene.selection.length === 0) fail('Nothing is selected.')
  return [...scene.selection]
}

function meshTargets(scene: SceneState, ids: string[]): string[] {
  const meshes: string[] = []
  for (const id of ids) {
    const obj = scene.objects[id]
    if (!obj) continue
    if (obj.kind === 'mesh') meshes.push(id)
    else {
      for (const desc of subtreeIds(scene, [id])) {
        if (scene.objects[desc]?.kind === 'mesh') meshes.push(desc)
      }
    }
  }
  return [...new Set(meshes)]
}

function stamp(scene: SceneState): number {
  const index = scene.nextIndex
  scene.nextIndex += 1
  return index
}

function createPrimitive(state: AppState, args: Record<string, unknown>): HandlerResult {
  const type = args.type
  if (typeof type !== 'string' || !PRIMITIVE_TYPES.includes(type as PrimitiveType)) {
    fail(`Unknown primitive "${String(args.type)}". Use ${PRIMITIVE_TYPES.join(', ')}.`)
  }
  const primitive = type as PrimitiveType
  const id = chooseId(state.scene, args.id, args.name, primitive === 'box' ? 'cube' : primitive)
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : prettyName(id)
  if (name.length > 80) fail('Name must be 80 characters or fewer.')
  const parentId = args.parentId == null ? null : resolveObject(state.scene, readString(args.parentId, 'parentId')).id
  if (parentId && state.scene.objects[parentId].locked) fail(`${state.scene.objects[parentId].name} is locked.`)
  const geometry = applyGeometryPatch(defaultGeometry(primitive), asRecord(args.geometry ?? {}, 'geometry'))
  const material = resolveMaterial(asRecord(args.material ?? {}, 'material'))
  const transformInput = asRecord(args.transform ?? {}, 'transform')
  const rotation = mergeVec(
    primitive === 'plane' ? { x: -90, y: 0, z: 0 } : { x: 0, y: 0, z: 0 },
    transformInput.rotation ? readPartialVec(transformInput.rotation, 'rotation') : undefined,
  )
  const scale = mergeVec({ x: 1, y: 1, z: 1 }, transformInput.scale ? readPartialVec(transformInput.scale, 'scale') : undefined)
  assertScale(scale)
  let position: Vec3
  if (transformInput.position) {
    position = mergeVec({ x: 0, y: 0, z: 0 }, readPartialVec(transformInput.position, 'position'))
  } else {
    position = seatOnGround(geometry, rotation, scale, getCameraFocus())
  }
  const object: SceneObject = {
    id,
    name,
    kind: 'mesh',
    primitive,
    parentId,
    visible: true,
    locked: false,
    transform: { position, rotation, scale },
    geometry,
    material,
    mesh: buildEditableMesh(geometry),
    createdIndex: stamp(state.scene),
  }
  state.scene.objects[id] = object
  if (readOptionalBoolean(args.placeOnGround, 'placeOnGround')) placeOnGround(state.scene, id)
  state.scene.selection = [id]
  return { data: { id, name, primitive }, label: `Create ${name}` }
}

function duplicateObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = targetIds(state.scene, args)
  const roots = topmost(state.scene, ids)
  if (roots.length === 0) fail('Nothing to duplicate.')
  const offset = mergeVec({ x: 0.4, y: 0, z: 0.4 }, args.offset ? readPartialVec(args.offset, 'offset') : undefined)
  const ordered = subtreeIds(state.scene, roots)
  const reserved = new Set(Object.keys(state.scene.objects))
  const mapping = new Map<string, string>()
  for (const oldId of ordered) {
    let copyId = `${oldId}_copy`
    let n = 2
    while (reserved.has(copyId)) {
      copyId = `${oldId}_copy_${n}`
      n += 1
    }
    reserved.add(copyId)
    mapping.set(oldId, copyId)
  }
  const rootSet = new Set(roots)
  for (const oldId of ordered) {
    const source = state.scene.objects[oldId]
    const copy = structuredClone(source)
    copy.id = mapping.get(oldId) ?? oldId
    copy.name = `${source.name} copy`
    copy.locked = false
    copy.createdIndex = stamp(state.scene)
    copy.parentId = source.parentId && mapping.has(source.parentId) ? mapping.get(source.parentId) ?? null : source.parentId
    if (rootSet.has(oldId)) {
      copy.transform.position = {
        x: copy.transform.position.x + offset.x,
        y: copy.transform.position.y + offset.y,
        z: copy.transform.position.z + offset.z,
      }
    }
    state.scene.objects[copy.id] = copy
  }
  const newIds = roots.map((id) => mapping.get(id) ?? id)
  state.scene.selection = newIds
  return { data: { id: newIds[0], ids: newIds }, label: newIds.length === 1 ? `Duplicate ${state.scene.objects[newIds[0]].name}` : `Duplicate ${newIds.length} objects` }
}

function deleteObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const components = componentDeleteRequest(state, args)
  if (components) return deleteComponents(state, components)
  const ids = targetIds(state.scene, args)
  const roots = topmost(state.scene, ids)
  const all = subtreeIds(state.scene, roots)
  for (const id of all) assertEditable(state.scene.objects[id], 'delete it')
  const names = roots.map((id) => state.scene.objects[id].name)
  for (const id of all) delete state.scene.objects[id]
  state.scene.selection = state.scene.selection.filter((id) => state.scene.objects[id])
  if (state.scene.subSelection && !state.scene.objects[state.scene.subSelection.objectId]) replaceSubSelection(state.scene, null)
  releaseEditIfTargetGone(state)
  return { data: { ids: all }, label: names.length === 1 ? `Delete ${names[0]}` : `Delete ${all.length} objects` }
}

function selectObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  if (args.mode === 'clear' || args.target === 'none') {
    if (state.scene.selection.length === 0 && !state.scene.subSelection && state.view.editorMode === 'object') return { silent: true }
    state.scene.selection = []
    replaceSubSelection(state.scene, null)
    return { label: 'Clear selection', data: { ids: [] } }
  }
  if (args.target === 'all') {
    if (state.view.editorMode === 'edit' && state.view.editTargetId) {
      return selectAllEditGeometry(state)
    }
    const ids = Object.values(state.scene.objects)
      .filter((obj) => obj.visible && !obj.locked)
      .sort((a, b) => a.createdIndex - b.createdIndex)
      .map((obj) => obj.id)
    state.scene.selection = ids
    return { label: 'Select all', data: { ids: state.scene.selection } }
  }
  const tokens = typeof args.id === 'string'
    ? [args.id]
    : Array.isArray(args.ids)
      ? readStringList(args.ids, 'ids')
      : null
  if (!tokens) fail('Provide id, ids, or target "all" / "none".')
  const ids = tokens.map((token) => resolveObject(state.scene, token).id)
  const mode = typeof args.mode === 'string' ? args.mode : 'replace'
  let next: string[]
  if (mode === 'replace') {
    if (JSON.stringify(state.scene.selection) === JSON.stringify(ids)) return { silent: true, data: { ids } }
    next = ids
  } else if (mode === 'add') {
    next = [...state.scene.selection, ...ids.filter((id) => !state.scene.selection.includes(id))]
  } else if (mode === 'remove') {
    next = state.scene.selection.filter((id) => !ids.includes(id))
  } else if (mode === 'toggle') {
    const toggled = new Set(state.scene.selection)
    for (const id of ids) {
      if (toggled.has(id)) toggled.delete(id)
      else toggled.add(id)
    }
    next = [...toggled]
  } else fail('Selection mode must be replace, add, remove, toggle, or clear.')
  const foreign = foreignEditSelection(state, next)
  if (foreign) fail(foreign)
  state.scene.selection = next
  if (state.scene.subSelection && !state.scene.selection.includes(state.scene.subSelection.objectId)) replaceSubSelection(state.scene, null)
  return { label: 'Select', data: { ids: [...state.scene.selection] } }
}

function setTransform(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = resolveObject(state.scene, readString(args.id, 'id'))
  assertEditable(obj, 'transform it')
  const position = args.position == null ? undefined : readPartialVec(args.position, 'position')
  const rotation = args.rotation == null ? undefined : readPartialVec(args.rotation, 'rotation')
  const scale = args.scale == null ? undefined : readPartialVec(args.scale, 'scale')
  if (!position && !rotation && !scale) fail('Provide position, rotation, or scale. Rotation is in degrees.')
  if (args.space === 'world' && position) {
    setWorldPosition(state.scene, obj.id, mergeVec(worldPosition(state.scene, obj.id), position))
  } else if (position) {
    obj.transform.position = mergeVec(obj.transform.position, position)
  }
  if (rotation) obj.transform.rotation = mergeVec(obj.transform.rotation, rotation)
  if (scale) {
    const next = mergeVec(obj.transform.scale, scale)
    if (obj.kind === 'image') {
      const uniform = uniformScaleValue(obj.transform.scale, next)
      next.x = uniform
      next.y = uniform
      next.z = uniform
    }
    assertScale(next)
    obj.transform.scale = next
  }
  return { data: { id: obj.id, transform: obj.transform }, label: `Transform ${obj.name}` }
}

function translateObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = targetIds(state.scene, args)
  const delta = deltaFrom(args)
  const space = args.space === 'local' ? 'local' : 'world'
  for (const id of topmost(state.scene, ids)) {
    const obj = state.scene.objects[id]
    assertEditable(obj, 'move it')
    if (space === 'local') translateLocal(state.scene, id, delta)
    else translateWorld(state.scene, id, delta)
  }
  return { data: { ids, delta, space }, label: 'Move' }
}

function rotateObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = targetIds(state.scene, args)
  const delta = deltaFrom(args)
  const space = args.space === 'world' ? 'world' : 'local'
  for (const id of topmost(state.scene, ids)) {
    const obj = state.scene.objects[id]
    assertEditable(obj, 'rotate it')
    if (space === 'world') rotateWorld(state.scene, id, delta)
    else obj.transform.rotation = mergeVec(obj.transform.rotation, {
      x: obj.transform.rotation.x + delta.x,
      y: obj.transform.rotation.y + delta.y,
      z: obj.transform.rotation.z + delta.z,
    })
  }
  return { data: { ids, delta, space }, label: 'Rotate' }
}

function scaleObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = targetIds(state.scene, args)
  const absolute = args.absolute === true
  const factor = readOptionalNumber(args.factor, 'factor')
  const partial = {
    x: readOptionalNumber(args.x, 'x'),
    y: readOptionalNumber(args.y, 'y'),
    z: readOptionalNumber(args.z, 'z'),
  }
  if (factor == null && partial.x == null && partial.y == null && partial.z == null) {
    fail('Provide factor or x, y, z scale values.')
  }
  for (const id of ids) {
    const obj = state.scene.objects[id]
    if (obj.kind !== 'mesh' && obj.kind !== 'group' && obj.kind !== 'image') continue
    assertEditable(obj, 'scale it')
    const next = { ...obj.transform.scale }
    for (const axis of ['x', 'y', 'z'] as const) {
      if (absolute) {
        if (partial[axis] != null) next[axis] = partial[axis] as number
        else if (factor != null) next[axis] = factor
      } else {
        next[axis] *= (factor ?? 1) * (partial[axis] ?? 1)
      }
    }
    if (obj.kind === 'image') {
      const uniform = factor ?? partial.x ?? partial.y ?? partial.z ?? next.x
      const value = absolute ? uniform : obj.transform.scale.x * (factor ?? 1) * (partial.x ?? partial.y ?? partial.z ?? 1)
      next.x = value
      next.y = value
      next.z = value
    }
    assertScale(next)
    obj.transform.scale = next
  }
  return { data: { ids }, label: 'Scale' }
}

function deltaFrom(args: Record<string, unknown>): Vec3 {
  const offset = args.offset ? readPartialVec(args.offset, 'offset') : {}
  return {
    x: readOptionalNumber(args.x, 'x') ?? offset.x ?? 0,
    y: readOptionalNumber(args.y, 'y') ?? offset.y ?? 0,
    z: readOptionalNumber(args.z, 'z') ?? offset.z ?? 0,
  }
}

function setGeometry(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = meshTargets(state.scene, targetIds(state.scene, args))
  if (ids.length === 0) fail('Select a mesh to edit its dimensions.')
  const patch = { ...args }
  delete patch.id
  delete patch.ids
  delete patch.target
  for (const id of ids) {
    const obj = state.scene.objects[id]
    assertEditable(obj, 'edit its geometry')
    if (!obj.geometry) fail(`${obj.name} has no geometry.`)
    const previousFaces = obj.mesh?.faceMaterials
    obj.geometry = applyGeometryPatch(obj.geometry, patch)
    const rebuilt = applyStoredPivot(buildEditableMesh(obj.geometry), obj.pivot)
    if (previousFaces && previousFaces.length === rebuilt.faces.length) {
      rebuilt.faceMaterials = previousFaces.map((item) => (item ? cloneMaterial(item) : null))
    }
    if (obj.editStack) {
      obj.editStack.baseMesh = rebuilt
      replayEditStack(obj)
      refreshEditOwners(obj)
    } else {
      obj.mesh = rebuilt
      delete obj.editOwners
    }
    if (state.scene.subSelection?.objectId === id) replaceSubSelection(state.scene, null)
  }
  return { data: { ids }, label: 'Edit geometry' }
}

function setMaterial(state: AppState, args: Record<string, unknown>): HandlerResult {
  const faceList = readFaceList(args.faces)
  const patch = { ...args }
  delete patch.id
  delete patch.ids
  delete patch.target
  delete patch.faces
  if (faceList) {
    const id = targetIds(state.scene, args)[0]
    if (!id) fail('Name the object whose faces should be painted.')
    const obj = lookupMesh(state, id, true)
    if (!obj.material || !obj.mesh) fail(`${obj.name} has no material.`)
    for (const index of faceList) {
      if (!obj.mesh.faces[index]) fail(`Face #${index} does not exist on ${obj.name}.`)
    }
    const materials = obj.mesh.faces.map((_, index) => (obj.mesh?.faceMaterials?.[index] ? cloneMaterial(obj.mesh.faceMaterials[index]!) : null))
    for (const index of faceList) {
      materials[index] = patchMaterial(materials[index] ?? obj.material, patch)
    }
    obj.mesh.faceMaterials = materials.some((item) => item != null) ? materials : undefined
    return { data: { id: obj.id, faces: faceList }, label: `Paint ${faceList.length} face${faceList.length === 1 ? '' : 's'}` }
  }
  const ids = meshTargets(state.scene, targetIds(state.scene, args)).filter((id) => {
    const obj = state.scene.objects[id]
    return obj && !obj.locked
  })
  if (ids.length === 0) fail('No editable mesh to paint. Unlock a mesh or select one.')
  for (const id of ids) {
    const obj = state.scene.objects[id]
    if (!obj.material) continue
    obj.material = patchMaterial(obj.material, patch)
    if (obj.mesh?.faceMaterials) delete obj.mesh.faceMaterials
  }
  const label = typeof args.preset === 'string' ? `Paint ${args.preset}` : 'Edit material'
  return { data: { ids }, label }
}

function readFaceList(value: unknown): number[] | null {
  if (value == null) return null
  if (!Array.isArray(value) || value.length === 0) fail('faces must be a list of face indices.')
  return value.map((entry, index) => {
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0) fail(`faces[${index}] must be a face index.`)
    return entry
  })
}

function setRotationPoint(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = meshTargets(state.scene, targetIds(state.scene, args))
  if (ids.length === 0) fail('Select a mesh to move its rotation point.')
  const reset = args.reset === true || args.reset === 'all'
  const resetAxis = args.reset === 'x' || args.reset === 'y' || args.reset === 'z' ? args.reset : null
  for (const id of ids) {
    const obj = state.scene.objects[id]
    assertEditable(obj, 'move its rotation point')
    if (!obj.mesh) fail(`${obj.name} has no mesh.`)
    const current = pivotOf(obj.pivot)
    const next = { ...current }
    if (reset) next.x = next.y = next.z = 0
    if (resetAxis) next[resetAxis] = 0
    if (args.x != null && !reset && resetAxis !== 'x') next.x = readNumber(args.x, 'x')
    if (args.y != null && !reset && resetAxis !== 'y') next.y = readNumber(args.y, 'y')
    if (args.z != null && !reset && resetAxis !== 'z') next.z = readNumber(args.z, 'z')
    const delta = { x: next.x - current.x, y: next.y - current.y, z: next.z - current.z }
    if (Math.hypot(delta.x, delta.y, delta.z) < 1e-8) continue
    obj.mesh = shiftMeshPositions(obj.mesh, { x: -delta.x, y: -delta.y, z: -delta.z })
    if (obj.editStack) obj.editStack.baseMesh = shiftMeshPositions(obj.editStack.baseMesh, { x: -delta.x, y: -delta.y, z: -delta.z })
    refreshEditOwners(obj)
    const parentDelta = pivotParentDelta(obj.transform, delta)
    obj.transform.position = {
      x: obj.transform.position.x + parentDelta.x,
      y: obj.transform.position.y + parentDelta.y,
      z: obj.transform.position.z + parentDelta.z,
    }
    obj.pivot = Math.hypot(next.x, next.y, next.z) < 1e-8 ? undefined : next
  }
  return { data: { ids }, label: 'Rotation point' }
}

function shiftMeshPositions(mesh: EditableMesh, delta: { x: number; y: number; z: number }) {
  return {
    ...mesh,
    positions: mesh.positions.map((position) => ({
      x: position.x + delta.x,
      y: position.y + delta.y,
      z: position.z + delta.z,
    })),
  }
}

function groupObjects(state: AppState, args: Record<string, unknown>): HandlerResult {
  const rawIds = Array.isArray(args.ids) ? readStringList(args.ids, 'ids') : []
  const ids = rawIds.map((token) => resolveObject(state.scene, token).id)
  if (new Set(ids).size !== ids.length) fail('The same object is listed twice.')
  const requestedName = readOptionalString(args.name, 'name')
  if (ids.length === 0 && !requestedName && typeof args.id !== 'string') {
    fail('Provide ids to group, or a name for a new empty group.')
  }
  for (const id of ids) {
    for (const other of ids) {
      if (id !== other && isAncestor(state.scene, id, other)) fail('Cannot group an object together with its ancestor.')
    }
    assertEditable(state.scene.objects[id], 'group it')
  }
  const id = chooseId(state.scene, args.id, requestedName, 'group')
  const name = requestedName ?? prettyName(id)
  const group: SceneObject = {
    id,
    name,
    kind: 'group',
    parentId: null,
    visible: true,
    locked: false,
    transform: identityTransform(),
    createdIndex: stamp(state.scene),
  }
  if (ids.length === 0) {
    const position = args.position ? readPartialVec(args.position, 'position') : undefined
    group.transform.position = mergeVec(group.transform.position, position)
    state.scene.objects[id] = group
    state.scene.selection = [id]
    return { data: { id, childIds: [] }, label: `Create group ${name}` }
  }
  const sharedParent = ids.every((objectId) => state.scene.objects[objectId].parentId === state.scene.objects[ids[0]].parentId)
    ? state.scene.objects[ids[0]].parentId
    : null
  const worlds = new Map(ids.map((objectId) => [objectId, worldMatrix(state.scene, objectId).clone()]))
  const centroid = ids.reduce((sum, objectId) => {
    const position = worldPosition(state.scene, objectId)
    return { x: sum.x + position.x, y: sum.y + position.y, z: sum.z + position.z }
  }, { x: 0, y: 0, z: 0 })
  centroid.x /= ids.length
  centroid.y /= ids.length
  centroid.z /= ids.length
  group.parentId = sharedParent
  state.scene.objects[id] = group
  setLocalFromWorldMatrix(state.scene, id, new THREE.Matrix4().makeTranslation(centroid.x, centroid.y, centroid.z))
  for (const objectId of ids) {
    state.scene.objects[objectId].parentId = id
    const world = worlds.get(objectId)
    if (world) setLocalFromWorldMatrix(state.scene, objectId, world)
  }
  state.scene.selection = [id]
  return { data: { id, childIds: ids }, label: `Group ${name}` }
}

function renameObject(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = resolveObject(state.scene, readString(args.id, 'id'))
  const name = readString(args.name, 'name')
  if (name.length > 80) fail('Name must be 80 characters or fewer.')
  obj.name = name
  return { data: { id: obj.id, name }, label: `Rename ${name}` }
}

function clearScene(state: AppState): HandlerResult {
  state.scene.objects = {}
  state.scene.selection = []
  replaceSubSelection(state.scene, null)
  state.scene.nextIndex = 1
  releaseEditIfTargetGone(state)
  return { label: 'Clear scene', data: { objectCount: 0 } }
}

function setParent(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = resolveObject(state.scene, readString(args.id, 'id'))
  assertEditable(obj, 'reparent it')
  const parentToken = args.parentId
  const parentId = parentToken == null || parentToken === '' ? null : resolveObject(state.scene, readString(parentToken, 'parentId')).id
  if (parentId === obj.id) fail('An object cannot be its own parent.')
  if (parentId && isAncestor(state.scene, obj.id, parentId)) fail('That parent is a descendant of this object.')
  if (parentId && state.scene.objects[parentId].locked) fail(`${state.scene.objects[parentId].name} is locked.`)
  if (obj.parentId === parentId) return { silent: true, data: { id: obj.id, parentId } }
  const world = worldMatrix(state.scene, obj.id).clone()
  obj.parentId = parentId
  setLocalFromWorldMatrix(state.scene, obj.id, world)
  return { data: { id: obj.id, parentId }, label: parentId ? `Parent ${obj.name}` : `Unparent ${obj.name}` }
}

function setFlag(state: AppState, args: Record<string, unknown>, key: 'visible' | 'locked', label: string): HandlerResult {
  const ids = targetIds(state.scene, args)
  const value = readBoolean(args[key], key)
  for (const id of ids) state.scene.objects[id][key] = value
  return { data: { ids, [key]: value }, label }
}

function focusCamera(state: AppState, args: Record<string, unknown>): HandlerResult {
  const presets = ['perspective', 'top', 'front', 'right']
  state.view.cameraNonce += 1
  if (args.target === 'origin') {
    state.view.cameraRequest = { nonce: state.view.cameraNonce, kind: 'origin' }
    return { label: 'Go to origin', data: { target: 'origin' } }
  }
  if (typeof args.preset === 'string') {
    if (!presets.includes(args.preset)) fail(`Unknown camera preset "${args.preset}".`)
    state.view.cameraRequest = { nonce: state.view.cameraNonce, kind: 'preset', preset: args.preset as 'perspective' }
    return { label: `Camera ${args.preset}`, data: { preset: args.preset } }
  }
  let ids: string[] = []
  if (typeof args.id === 'string') ids = [resolveObject(state.scene, args.id).id]
  else if (Array.isArray(args.ids)) ids = readStringList(args.ids, 'ids').map((token) => resolveObject(state.scene, token).id)
  else if (args.target === 'all' || state.scene.selection.length === 0) ids = Object.keys(state.scene.objects)
  else ids = [...state.scene.selection]
  state.view.cameraRequest = { nonce: state.view.cameraNonce, kind: 'focus', ids }
  return { label: 'Frame camera', data: { ids } }
}

function placeGroundCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const ids = topmost(state.scene, targetIds(state.scene, args))
  for (const id of ids) {
    assertEditable(state.scene.objects[id], 'place it on the ground')
    placeOnGround(state.scene, id)
  }
  return { data: { ids }, label: 'Place on ground' }
}

function stackCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = resolveObject(state.scene, readString(args.id, 'id'))
  const target = resolveObject(state.scene, readString(args.targetId ?? args.target, 'targetId'))
  if (obj.id === target.id) fail('Choose a different object to stack onto.')
  if (isAncestor(state.scene, obj.id, target.id)) fail('Cannot stack an object onto its own descendant.')
  assertEditable(obj, 'stack it')
  const align = args.alignCenters !== false
  const gap = readOptionalNumber(args.gap, 'gap') ?? 0
  stackOn(state.scene, obj.id, target.id, align, gap)
  return { data: { id: obj.id, targetId: target.id }, label: `Stack ${obj.name} on ${target.name}` }
}

function loadPreset(state: AppState, args: Record<string, unknown>): HandlerResult {
  const name = readString(args.name, 'name').toLowerCase()
  let preset: { label: string; commands: { name: string; args?: Record<string, unknown> }[] }
  try {
    preset = presetCommands(name)
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Unknown preset.')
  }
  const temp = createInitialAppState()
  for (const command of preset.commands) {
    const def = COMMAND_MAP[command.name]
    if (!def) fail(`Preset called unknown command "${command.name}".`)
    def.run(temp, command.args ?? {})
  }
  state.scene = temp.scene
  releaseEditIfTargetGone(state)
  return {
    data: { name, objectCount: Object.keys(temp.scene.objects).length, selectedIds: temp.scene.selection },
    label: `Load ${preset.label}`,
  }
}

function readProfile(value: unknown): Vec3[] {
  if (!Array.isArray(value) || value.length < 2) fail('A revolve profile needs at least two points.')
  return value.map((point, index) => {
    if (!point || typeof point !== 'object') fail(`profile[${index}] must be a point.`)
    const record = point as Vec3
    if (![record.x, record.y, record.z].every((n) => typeof n === 'number' && Number.isFinite(n))) fail(`profile[${index}] must be a point.`)
    return { x: record.x, y: record.y, z: record.z }
  })
}

function revolveCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  let profile = Array.isArray(args.profile) ? readProfile(args.profile) : []
  if (profile.length < 2) {
    const id = typeof args.id === 'string' ? args.id : state.scene.selection[state.scene.selection.length - 1]
    const obj = id ? state.scene.objects[id] : undefined
    if (!obj?.mesh) fail('Select a profile curve or pass profile points.')
    const edges = listedSubSelections(state.scene).filter((item) => item.objectId === obj.id && item.kind === 'edge').map((item) => item.index)
    profile = edges.length > 0 ? profileFromEdgeChain(obj.mesh, edges) : (obj.mesh.wires?.[0] ?? []).map((index) => obj.mesh!.positions[index])
    if (profile.length < 2 && obj.mesh.faces[0]) profile = obj.mesh.faces[0].map((index) => obj.mesh!.positions[index])
  }
  if (profile.length < 2) fail('Select a profile curve or pass profile points.')
  const axis = args.axisA && args.axisB
    ? axisFromPoints(args.axisA as Vec3, args.axisB as Vec3)
    : axisFromName(args.axis === 'x' || args.axis === 'z' ? args.axis : 'y')
  const params = {
    profile,
    axisOrigin: axis.origin,
    axisDirection: axis.direction,
    angle: typeof args.angle === 'number' ? args.angle : 360,
    steps: typeof args.steps === 'number' ? Math.round(args.steps) : 32,
    capEnds: args.capEnds !== false,
    flipNormals: args.flipNormals === true,
    mergeAxis: args.mergeAxis !== false,
  }
  const mesh = revolveProfile(profile, axis, params)
  const reserved = new Set(Object.keys(state.scene.objects))
  const id = takeAutoId(reserved, 'revolve')
  const object: SceneObject = {
    id,
    name: prettyName(id),
    kind: 'mesh',
    parentId: null,
    visible: true,
    locked: false,
    transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
    material: { ...DEFAULT_MATERIAL },
    mesh,
    revolve: params,
    createdIndex: state.scene.nextIndex,
  }
  state.scene.nextIndex += 1
  state.scene.objects[id] = object
  state.scene.selection = [id]
  replaceSubSelection(state.scene, null)
  return { data: { id, vertexCount: mesh.positions.length, faceCount: mesh.faces.length }, label: `Revolve ${object.name}` }
}

function selectAllEditGeometry(state: AppState): HandlerResult {
  const id = state.view.editTargetId
  const obj = id ? state.scene.objects[id] : undefined
  if (!id || !obj?.mesh) fail('Edit mode needs a mesh. Select a mesh first.')
  const mode = state.view.selectionMode
  const kind = mode === 'vertex' || mode === 'edge' || mode === 'face' ? mode : 'face'
  const count = kind === 'vertex' ? obj.mesh.positions.length : kind === 'edge' ? meshEdges(obj.mesh).length : obj.mesh.faces.length
  const indices = Array.from({ length: count }, (_, index) => index)
  state.scene.selection = [id]
  applySubSelectionList(state.scene, id, kind, indices, 'replace')
  return { label: `Select all ${kind}s`, data: { id, kind, indices, autoFaces: mode === 'auto' || mode === 'object' } }
}

function imageCorners(width: number, height: number): Vec3[] {
  const size = planeSize(width, height)
  return [
    { x: -size.width / 2, y: -size.height / 2, z: 0 },
    { x: size.width / 2, y: -size.height / 2, z: 0 },
    { x: size.width / 2, y: size.height / 2, z: 0 },
    { x: -size.width / 2, y: size.height / 2, z: 0 },
  ]
}

function createReferenceImage(state: AppState, args: Record<string, unknown>): HandlerResult {
  const parsed = parseImageDataUrl(args.dataUrl)
  const dims = imageDimensionsFromDataUrl(parsed.dataUrl)
  const width = typeof args.width === 'number' && args.width > 0 ? args.width : dims?.width
  const height = typeof args.height === 'number' && args.height > 0 ? args.height : dims?.height
  if (!width || !height) fail('Reference image width and height are required.')
  const id = chooseId(state.scene, args.id, args.name, 'image')
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : prettyName(id)
  const facing = args.facing === 'top' || args.facing === 'right' || args.facing === 'front' || args.facing === 'perspective' ? args.facing as ImageFacing : 'front'
  const rotation = facingRotation(facing)
  const size = planeSize(width, height)
  const focus = getCameraFocus()
  const position = facing === 'top'
    ? { x: focus.x, y: 0.01, z: focus.z }
    : { x: focus.x, y: Math.max(size.height / 2, focus.y), z: focus.z }
  const transformInput = asRecord(args.transform ?? {}, 'transform')
  const object: SceneObject = {
    id,
    name,
    kind: 'image',
    parentId: args.parentId == null ? null : resolveObject(state.scene, readString(args.parentId, 'parentId')).id,
    visible: true,
    locked: false,
    transform: {
      position: transformInput.position ? mergeVec(position, readPartialVec(transformInput.position, 'position')) : position,
      rotation: transformInput.rotation ? mergeVec(rotation, readPartialVec(transformInput.rotation, 'rotation')) : rotation,
      scale: { x: 1, y: 1, z: 1 },
    },
    image: defaultImageParams({
      name: typeof args.imageName === 'string' ? args.imageName : name,
      mime: typeof args.mime === 'string' ? args.mime : parsed.mime,
      dataUrl: parsed.dataUrl,
      width,
      height,
    }),
    createdIndex: stamp(state.scene),
  }
  if (typeof args.opacity === 'number') object.image!.opacity = Math.min(1, Math.max(0, args.opacity))
  state.scene.objects[id] = object
  state.scene.selection = [id]
  if (state.view.editorMode === 'edit') {
    state.view.editorMode = 'object'
    state.view.selectionMode = 'object'
    state.view.editTargetId = null
    replaceSubSelection(state.scene, null)
  }
  return { data: { id, name }, label: `Add ${name}` }
}

function setReferenceImage(state: AppState, args: Record<string, unknown>): HandlerResult {
  const id = typeof args.id === 'string' ? resolveObject(state.scene, args.id).id : state.scene.selection[state.scene.selection.length - 1]
  const obj = id ? state.scene.objects[id] : undefined
  if (!obj || obj.kind !== 'image' || !obj.image) fail('Select a reference image.')
  if (typeof args.opacity === 'number') obj.image.opacity = Math.min(1, Math.max(0, args.opacity))
  if (typeof args.inFront === 'boolean') obj.image.inFront = args.inFront
  if (typeof args.flipped === 'boolean') obj.image.flipped = args.flipped
  if (args.dataUrl != null) {
    const parsed = parseImageDataUrl(args.dataUrl)
    const dims = imageDimensionsFromDataUrl(parsed.dataUrl)
    obj.image.dataUrl = parsed.dataUrl
    obj.image.mime = typeof args.mime === 'string' ? args.mime : parsed.mime
    obj.image.width = typeof args.width === 'number' && args.width > 0 ? args.width : dims?.width ?? obj.image.width
    obj.image.height = typeof args.height === 'number' && args.height > 0 ? args.height : dims?.height ?? obj.image.height
    if (typeof args.name === 'string' && args.name.trim()) obj.image.name = args.name.trim()
  }
  return { data: { id: obj.id }, label: `Edit ${obj.name}` }
}

function setRevolveParams(state: AppState, args: Record<string, unknown>): HandlerResult {
  const id = typeof args.id === 'string' ? args.id : state.scene.selection[state.scene.selection.length - 1]
  if (!id || !state.scene.objects[id]?.revolve) fail('Select a revolve object.')
  const obj = state.scene.objects[id]
  const current = obj.revolve!
  obj.revolve = {
    ...current,
    angle: typeof args.angle === 'number' ? args.angle : current.angle,
    steps: typeof args.steps === 'number' ? Math.round(args.steps) : current.steps,
    capEnds: typeof args.capEnds === 'boolean' ? args.capEnds : current.capEnds,
    flipNormals: typeof args.flipNormals === 'boolean' ? args.flipNormals : current.flipNormals,
    mergeAxis: typeof args.mergeAxis === 'boolean' ? args.mergeAxis : current.mergeAxis,
  }
  obj.mesh = revolveProfile(obj.revolve.profile, { origin: obj.revolve.axisOrigin, direction: obj.revolve.axisDirection }, obj.revolve)
  return { data: { id }, label: 'Edit revolve' }
}

function modeCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const mode = args.mode
  if (mode !== 'translate' && mode !== 'rotate' && mode !== 'scale') fail('Mode must be translate, rotate, or scale.')
  state.view.transformMode = mode as TransformMode
  state.view.selectArmed = false
  return { label: `Mode ${mode}`, data: { mode } }
}

function lookupMesh(state: AppState, id: string, editable: boolean) {
  const obj = resolveObject(state.scene, id)
  if (editable) assertEditable(obj, 'edit its mesh')
  if (!obj.mesh) fail(`${obj.name} has no editable mesh.`)
  return obj
}

function subLabel(kind: string, index: number) {
  return `${kind} #${index}`
}

function selectSubElement(state: AppState, args: Record<string, unknown>): HandlerResult {
  if (args.clear === true) {
    replaceSubSelection(state.scene, null)
    return { label: 'Clear sub-selection', data: { subSelection: null } }
  }
  const obj = lookupMesh(state, readString(args.id, 'id'), false)
  const kind = args.kind
  if (kind !== 'vertex' && kind !== 'edge' && kind !== 'face') fail('kind must be vertex, edge, or face.')
  const count = kind === 'vertex'
    ? obj.mesh!.positions.length
    : kind === 'edge'
      ? meshEdges(obj.mesh!).length
      : obj.mesh!.faces.length
  const indices = Array.isArray(args.indices) ? args.indices.map((value, i) => readNumber(value, `indices[${i}]`)) : null
  const index = indices ? indices[indices.length - 1] ?? 0 : readNumber(args.index ?? args.faceIndex, 'index')
  const check = indices ?? [index]
  for (const value of check) {
    if (!Number.isInteger(value) || value < 0 || value >= count) fail(`${kind} #${value} is outside 0..${count - 1}.`)
  }
  state.scene.selection = [obj.id]
  const item = { objectId: obj.id, kind, index } as const
  if (indices) {
    applySubSelectionList(state.scene, obj.id, kind, indices, args.mode)
  } else if (args.mode === 'toggle') toggleSubSelection(state.scene, item)
  else if (args.mode === 'add') addSubSelection(state.scene, item)
  else if (args.mode === 'remove') removeSubSelection(state.scene, item)
  else if (args.mode == null || args.mode === 'replace') replaceSubSelection(state.scene, item)
  else fail('mode must be replace, add, remove, or toggle.')
  state.view.editorMode = 'edit'
  state.view.editTargetId = obj.id
  if (state.view.selectionMode === 'object') state.view.selectionMode = kind
  return { label: `Select ${obj.name} ${subLabel(kind, index)}`, data: { id: obj.id, kind, index, count: state.scene.subSelections.length } }
}

function componentDeleteRequest(state: AppState, args: Record<string, unknown>): { id: string; kind: 'vertex' | 'edge' | 'face'; indices: number[] } | null {
  const kind = args.kind
  if (kind === 'vertex' || kind === 'edge' || kind === 'face') {
    const indices = Array.isArray(args.indices)
      ? args.indices.map((value, index) => readNumber(value, `indices[${index}]`))
      : [readNumber(args.index ?? args.faceIndex, 'index')]
    const id = typeof args.id === 'string'
      ? args.id
      : state.view.editTargetId ?? state.scene.selection[state.scene.selection.length - 1]
    if (!id) fail('Select a mesh before deleting part of it.')
    return { id, kind, indices }
  }
  if (typeof args.id === 'string' || Array.isArray(args.ids)) return null
  if (state.view.editorMode !== 'edit') return null
  const items = listedSubSelections(state.scene)
  if (items.length === 0) fail('Select a vertex, edge, or face to delete.')
  const first = items[0]
  if (items.some((item) => item.objectId !== first.objectId || item.kind !== first.kind)) {
    fail('Select components of one kind to delete them together.')
  }
  return { id: first.objectId, kind: first.kind, indices: items.map((item) => item.index) }
}

function deleteComponents(state: AppState, request: { id: string; kind: 'vertex' | 'edge' | 'face'; indices: number[] }): HandlerResult {
  const obj = lookupMesh(state, request.id, true)
  const mesh = obj.mesh!
  const count = request.kind === 'vertex' ? mesh.positions.length : request.kind === 'edge' ? meshEdges(mesh).length : mesh.faces.length
  const indices = [...new Set(request.indices)]
  if (indices.length === 0) fail('Nothing to delete.')
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= count) fail(`${request.kind} #${index} is outside 0..${Math.max(count - 1, 0)}.`)
  }
  const next = deleteSubElements(mesh, request.kind, indices)
  if (meshIsEmpty(next)) {
    delete state.scene.objects[obj.id]
    state.scene.selection = state.scene.selection.filter((id) => state.scene.objects[id])
    replaceSubSelection(state.scene, null)
    releaseEditIfTargetGone(state)
    return { data: { id: obj.id, kind: request.kind, indices, removedObject: true }, label: `Delete ${obj.name}` }
  }
  obj.mesh = finalizeEditedMesh(next)
  state.scene.selection = [obj.id]
  replaceSubSelection(state.scene, null)
  const noun = indices.length === 1 ? request.kind : `${request.kind}s`
  return { data: { id: obj.id, kind: request.kind, indices }, label: `Delete ${indices.length} ${noun}` }
}

function applySubTransform(state: AppState, id: string, kind: 'vertex' | 'edge' | 'face', index: number, change: { translate?: { x: number; y: number; z: number }; rotate?: { x: number; y: number; z: number }; scale?: { x: number; y: number; z: number } }) {
  const obj = lookupMesh(state, id, true)
  if (elementVertexIndices(obj.mesh!, kind, index).length === 0) fail(`No ${kind} #${index} on ${obj.name}.`)
  obj.mesh = finalizeEditedMesh(transformSubElement(obj.mesh!, kind, index, change))
  state.scene.selection = [obj.id]
  replaceSubSelection(state.scene, { objectId: obj.id, kind, index })
  return obj
}

function transformChange(args: Record<string, unknown>) {
  const translate = args.translate ? readPartialVec(args.translate, 'translate') : undefined
  const rotate = args.rotate ? readPartialVec(args.rotate, 'rotate') : undefined
  const scale = args.scale ? readPartialVec(args.scale, 'scale') : undefined
  if (!translate && !rotate && !scale) fail('Provide translate, rotate (degrees), or scale.')
  return {
    translate: translate ? { x: translate.x ?? 0, y: translate.y ?? 0, z: translate.z ?? 0 } : undefined,
    rotate: rotate ? { x: rotate.x ?? 0, y: rotate.y ?? 0, z: rotate.z ?? 0 } : undefined,
    scale: scale ? { x: scale.x ?? 1, y: scale.y ?? 1, z: scale.z ?? 1 } : undefined,
  }
}

function transformSubElementCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const kind = args.kind
  if (kind !== 'vertex' && kind !== 'edge' && kind !== 'face') fail('kind must be vertex, edge, or face.')
  const change = transformChange(args)
  const indices = Array.isArray(args.indices) ? args.indices.map((value, index) => readNumber(value, `indices[${index}]`)) : null
  if (indices && indices.length > 1) {
    const obj = lookupMesh(state, readString(args.id, 'id'), true)
    for (const index of indices) {
      if (!Number.isInteger(index) || elementVertexIndices(obj.mesh!, kind, index).length === 0) fail(`No ${kind} #${index} on ${obj.name}.`)
    }
    obj.mesh = finalizeEditedMesh(transformSelection(obj.mesh!, indices.map((index) => ({ kind, index })), change))
    state.scene.selection = [obj.id]
    state.scene.subSelections = indices.map((index) => ({ objectId: obj.id, kind, index }))
    state.scene.subSelection = state.scene.subSelections[state.scene.subSelections.length - 1] ?? null
    return { label: `Transform ${indices.length} ${kind}s`, data: { id: obj.id, kind, indices } }
  }
  const index = indices?.length === 1 ? indices[0] : readNumber(args.index ?? args.faceIndex, 'index')
  const obj = applySubTransform(state, readString(args.id, 'id'), kind, index, change)
  return { label: `Transform ${subLabel(kind, index)}`, data: { id: obj.id, kind, index } }
}

function moveElement(state: AppState, args: Record<string, unknown>, kind: 'vertex' | 'edge' | 'face'): HandlerResult {
  const index = readNumber(args.index, 'index')
  const delta = args.delta ? { x: 0, y: 0, z: 0, ...readPartialVec(args.delta, 'delta') } : null
  const position = args.position ? { x: 0, y: 0, z: 0, ...readPartialVec(args.position, 'position') } : null
  const obj = lookupMesh(state, readString(args.id, 'id'), true)
  if (kind === 'vertex' && position) {
    obj.mesh = finalizeEditedMesh(moveVertices(obj.mesh!, [{ index, position }]))
  } else if (delta) {
    obj.mesh = finalizeEditedMesh(transformSubElement(obj.mesh!, kind, index, { translate: delta }))
  } else fail('Provide delta or, for a vertex, position.')
  state.scene.selection = [obj.id]
  replaceSubSelection(state.scene, { objectId: obj.id, kind, index })
  return { label: `Move ${subLabel(kind, index)}`, data: { id: obj.id, kind, index } }
}

function extrudeFaceCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const faceIndex = readNumber(args.faceIndex ?? args.index, 'faceIndex')
  const distance = readNumber(args.distance, 'distance')
  const obj = lookupMesh(state, readString(args.id, 'id'), true)
  const origin = faceCenter(obj.mesh!, faceIndex)
  const normal = faceNormal(obj.mesh!, faceIndex)
  try {
    const scale = typeof args.scale === 'number' && Number.isFinite(args.scale) ? args.scale : 1
    obj.mesh = finalizeEditedMesh(extrudeFaceScaled(obj.mesh!, faceIndex, distance, scale))
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Could not extrude that face.')
  }
  state.scene.selection = [obj.id]
  const cap = obj.mesh?.faces[faceIndex]
  const moved = cap ? faceCenter(obj.mesh!, faceIndex) : null
  const shift = moved
    ? (moved.x - origin.x) * normal.x + (moved.y - origin.y) * normal.y + (moved.z - origin.z) * normal.z
    : 0
  const capStayed = Boolean(cap) && Math.abs(shift - distance) <= 1e-2
  if (capStayed) replaceSubSelection(state.scene, { objectId: obj.id, kind: 'face', index: faceIndex })
  else replaceSubSelection(state.scene, null)
  return { label: `Extrude face #${faceIndex}`, data: { id: obj.id, faceIndex: capStayed ? faceIndex : null, distance } }
}

function readConstraintTarget(value: unknown, label: string): ConstraintTarget {
  const record = asRecord(value, label)
  const objectId = readString(record.objectId ?? record.id, `${label}.objectId`)
  const kind = record.kind
  if (kind !== 'object' && kind !== 'vertex' && kind !== 'edge' && kind !== 'face') fail(`${label}.kind must be object, vertex, edge, or face.`)
  const index = kind === 'object' ? 0 : readNumber(record.index, `${label}.index`)
  return { objectId, kind, index }
}

function beginConstraintCommand(state: AppState): HandlerResult {
  if (constraintState().phase !== 'idle') {
    cancelConstraint()
    return { label: 'Exit constraint', data: { active: false } }
  }
  const subs = listedSubSelections(state.scene)
  if (subs.length >= 2) {
    const first = { objectId: subs[subs.length - 2].objectId, kind: subs[subs.length - 2].kind, index: subs[subs.length - 2].index }
    const second = { objectId: subs[subs.length - 1].objectId, kind: subs[subs.length - 1].kind, index: subs[subs.length - 1].index }
    const distance = measureConstraint(state.scene, first, second, 1).distance || 1
    armConstraint({ first, second, distance })
    return { label: 'Constraint', data: { ready: true } }
  }
  if (state.view.editorMode === 'object' && state.scene.selection.length >= 2) {
    const ids = state.scene.selection
    const first = { objectId: ids[ids.length - 2], kind: 'object' as const, index: 0 }
    const second = { objectId: ids[ids.length - 1], kind: 'object' as const, index: 0 }
    const distance = measureConstraint(state.scene, first, second, 1).distance || 1
    armConstraint({ first, second, distance })
    return { label: 'Constraint', data: { ready: true } }
  }
  armConstraint()
  return { label: 'Constraint', data: { ready: false } }
}

function beginScaleCommand(state: AppState): HandlerResult {
  if (isScaling()) {
    cancelScale()
    return { label: 'Exit scale', data: { active: false } }
  }
  state.view.transformMode = 'scale'
  state.view.selectArmed = false
  const editable = state.view.editorMode === 'edit'
    ? listedSubSelections(state.scene).length > 0
    : state.view.editorMode !== 'draw' && state.scene.selection.length > 0
  if (editable) armScale()
  return { label: 'Scale', data: { mode: 'scale' } }
}

function setConstraintDistance(state: AppState, args: Record<string, unknown>): HandlerResult {
  const first = readConstraintTarget(args.first, 'first')
  const second = readConstraintTarget(args.second, 'second')
  const distance = readNumber(args.distance, 'distance')
  if (first.objectId === second.objectId && first.kind === second.kind && first.index === second.index) {
    fail('Pick two different elements.')
  }
  let applied
  try {
    applied = applyConstraint(state.scene, first, second, distance)
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Could not set that distance.')
  }
  return { label: `Distance ${distance}`, data: { distance, previous: applied.distance } }
}

function centroidOf(points: Vec3Like[]) {
  const sum = points.reduce((total, point) => ({ x: total.x + point.x, y: total.y + point.y, z: total.z + point.z }), { x: 0, y: 0, z: 0 })
  return { x: sum.x / points.length, y: sum.y / points.length, z: sum.z / points.length }
}

type Vec3Like = { x: number; y: number; z: number }

function scaleSelectionCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const factor = readNumber(args.factor, 'factor')
  const requested = args.mode
  const mode: ScaleMode = requested === 'planar' || requested === 'x' || requested === 'y' || requested === 'z' || requested === 'uniform' ? requested : 'uniform'
  if (Math.abs(factor - 1) < 1e-6) return { silent: true, data: { factor } }
  const editing = state.view.editorMode === 'edit' && listedSubSelections(state.scene).length > 0
  if (editing) scaleEditedVertices(state, factor, mode)
  else scaleSelectedObjects(state, factor, mode)
  return { label: `Scale ${mode} ×${factor}`, data: { factor, mode } }
}

function scaleEditedVertices(state: AppState, factor: number, mode: ScaleMode) {
  const items = listedSubSelections(state.scene)
  const objectId = items[0]?.objectId
  if (!objectId || items.some((item) => item.objectId !== objectId)) fail('Scale one object at a time in Edit mode.')
  const obj = lookupMesh(state, objectId, true)
  const indices = collectSelectionVertices(obj.mesh!, items)
  if (indices.length === 0) fail('Nothing to scale.')
  const world = worldMatrix(state.scene, objectId)
  const inverse = world.clone().invert()
  const worldPoints = indices.map((index) => {
    const point = obj.mesh!.positions[index]
    const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(world)
    return { x: next.x, y: next.y, z: next.z }
  })
  const pivot = centroidOf(worldPoints)
  const normal = mode === 'planar' ? planarNormal(worldPoints, 1e-4) : null
  const applied = mode === 'planar' && !normal ? 'uniform' : mode
  const positions = obj.mesh!.positions.map((position) => ({ ...position }))
  indices.forEach((index, slot) => {
    const scaled = scalePoint(worldPoints[slot], pivot, factor, applied, normal)
    const local = new THREE.Vector3(scaled.x, scaled.y, scaled.z).applyMatrix4(inverse)
    positions[index] = { x: local.x, y: local.y, z: local.z }
  })
  obj.mesh = finalizeEditedMesh({ ...obj.mesh!, positions, faces: obj.mesh!.faces.map((face) => [...face]), edited: true })
}

function scaleSelectedObjects(state: AppState, factor: number, mode: ScaleMode) {
  const ids = topmost(state.scene, state.scene.selection).filter((id) => {
    const object = state.scene.objects[id]
    return Boolean(object && ((object.kind === 'mesh' && object.mesh) || object.kind === 'image'))
  })
  if (ids.length === 0) fail('Select a mesh to scale.')
  for (const id of ids) assertEditable(state.scene.objects[id], 'scale it')
  const samples: Vec3Like[] = []
  for (const id of ids) {
    const object = state.scene.objects[id]
    const world = worldMatrix(state.scene, id)
    const points = object.kind === 'image' && object.image
      ? imageCorners(object.image.width, object.image.height)
      : object.mesh!.positions
    for (const point of points) {
      const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(world)
      samples.push({ x: next.x, y: next.y, z: next.z })
    }
  }
  const pivot = centroidOf(samples)
  const normal = mode === 'planar' ? planarNormal(samples, 1e-4) : null
  const applied = mode === 'planar' && !normal ? 'uniform' : mode
  const linear = scaleLinear(applied, factor, normal)
  for (const id of ids) {
    const world = worldMatrix(state.scene, id)
    const moved = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(linear)
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
      .multiply(world)
    setLocalFromWorldMatrix(state.scene, id, moved)
  }
}

function scaleLinear(mode: ScaleMode, factor: number, normal: { x: number; y: number; z: number } | null) {
  if (mode === 'x') return new THREE.Matrix4().makeScale(factor, 1, 1)
  if (mode === 'y') return new THREE.Matrix4().makeScale(1, factor, 1)
  if (mode === 'z') return new THREE.Matrix4().makeScale(1, 1, factor)
  if (mode === 'planar' && normal) {
    const n = new THREE.Vector3(normal.x, normal.y, normal.z).normalize()
    const hint = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    const u = new THREE.Vector3().crossVectors(hint, n).normalize()
    const v = new THREE.Vector3().crossVectors(n, u).normalize()
    const basis = new THREE.Matrix4().makeBasis(u, v, n)
    const scale = new THREE.Matrix4().makeScale(factor, factor, 1)
    return basis.clone().multiply(scale).multiply(basis.clone().invert())
  }
  return new THREE.Matrix4().makeScale(factor, factor, factor)
}

function releaseEditIfTargetGone(state: AppState) {
  if (state.view.editorMode !== 'edit') return
  const obj = state.view.editTargetId ? state.scene.objects[state.view.editTargetId] : undefined
  if (obj?.kind === 'mesh' && obj.mesh) return
  state.view.editorMode = 'object'
  state.view.selectionMode = 'object'
  state.view.editTargetId = null
  replaceSubSelection(state.scene, null)
}

function foreignEditSelection(state: AppState, ids: string[]) {
  if (state.view.editorMode !== 'edit' || !state.view.editTargetId) return null
  if (ids.some((id) => id !== state.view.editTargetId)) {
    return 'Exit Edit mode before selecting a different object.'
  }
  return null
}

function editableMeshSelection(state: AppState, explicitId?: string) {
  const remembered = state.view.editorMode === 'edit' || state.view.editorMode === 'draw' ? state.view.editTargetId : null
  const token = explicitId || remembered || state.scene.selection[state.scene.selection.length - 1]
  if (!token) fail('Select an object before entering Edit mode.')
  const obj = resolveObject(state.scene, token)
  if (obj.kind !== 'mesh' || !obj.mesh) fail('Edit mode needs a mesh. Select a mesh first.')
  if (obj.locked) fail(`${obj.name} is locked. Unlock it before editing.`)
  return obj
}

function setEditorMode(state: AppState, args: Record<string, unknown>): HandlerResult {
  const mode = args.mode
  if (mode !== 'object' && mode !== 'edit' && mode !== 'draw') fail('mode must be object, edit, or draw.')
  if (mode === 'draw') {
    if (state.view.editorMode === 'draw') return { silent: true, data: { mode: 'draw', drawPlane: state.view.drawPlane } }
    enterDrawMode(state)
    state.view.selectArmed = false
    const sub = state.scene.subSelection
    if (sub?.kind === 'face') {
      const host = state.scene.objects[sub.objectId]
      if (host?.mesh?.faces[sub.index]) {
        state.view.drawPlane = { kind: 'face', objectId: host.id, faceIndex: sub.index }
      }
    }
    return { label: 'Draw mode', data: { mode: 'draw', drawPlane: state.view.drawPlane } }
  }
  if (mode === 'object') {
    if (state.view.editorMode === 'object' && state.view.selectionMode === 'object' && !state.scene.subSelection) {
      return { silent: true, data: { mode } }
    }
    state.view.editorMode = 'object'
    state.view.selectionMode = 'object'
    state.view.editTargetId = null
    state.view.selectArmed = true
    state.view.selectTool = 'click'
    replaceSubSelection(state.scene, null)
    return { label: 'Object mode', data: { mode } }
  }
  const obj = editableMeshSelection(state, typeof args.id === 'string' ? args.id : undefined)
  state.scene.selection = [obj.id]
  state.view.editorMode = 'edit'
  state.view.editTargetId = obj.id
  state.view.selectArmed = true
  state.view.selectTool = 'click'
  if (state.view.selectionMode === 'object') state.view.selectionMode = 'auto'
  if (state.scene.subSelection && state.scene.subSelection.objectId !== obj.id) replaceSubSelection(state.scene, null)
  return { label: `Edit ${obj.name}`, data: { mode: 'edit', id: obj.id } }
}

function setSelectionMode(state: AppState, args: Record<string, unknown>): HandlerResult {
  const mode = args.mode
  if (mode !== 'object' && mode !== 'auto' && mode !== 'vertex' && mode !== 'edge' && mode !== 'face') {
    fail('mode must be object, auto, vertex, edge, or face.')
  }
  if (mode === 'object') {
    if (state.view.editorMode === 'object' && state.view.selectionMode === 'object') return { silent: true, data: { mode } }
    state.view.editorMode = 'object'
    state.view.selectionMode = 'object'
    state.view.editTargetId = null
    replaceSubSelection(state.scene, null)
    return { label: 'Object mode', data: { mode } }
  }
  if (state.view.editorMode === 'edit' && state.view.selectionMode === mode) return { silent: true, data: { mode } }
  const obj = editableMeshSelection(state)
  state.scene.selection = [obj.id]
  state.view.editorMode = 'edit'
  state.view.editTargetId = obj.id
  state.view.selectionMode = mode
  if (state.scene.subSelection && state.scene.subSelection.objectId !== obj.id) replaceSubSelection(state.scene, null)
  return { label: `Select ${mode}`, data: { mode, id: obj.id } }
}

function stackObject(state: AppState, args: Record<string, unknown>) {
  const obj = lookupMesh(state, readString(args.id, 'id'), true)
  if (!obj.editStack) fail(`${obj.name} has no edit stack.`)
  return obj
}

function setEditOp(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = stackObject(state, args)
  const opId = readString(args.opId, 'opId')
  const op = obj.editStack!.ops.find((item) => item.id === opId)
  if (!op) fail(`No edit "${opId}".`)
  const patch = { ...args }
  delete patch.id
  delete patch.opId
  if (typeof patch.outset === 'boolean' || typeof patch.thickness === 'number') {
    const outset = typeof patch.outset === 'boolean' ? patch.outset : Number(op.args.thickness) < 0
    const thickness = typeof patch.thickness === 'number' ? Math.abs(patch.thickness) : Math.abs(Number(op.args.thickness) || 0.1)
    patch.thickness = outset ? -thickness : thickness
    delete patch.outset
  }
  if (patch.mergeMode != null) {
    patch.mode = patch.mergeMode
    delete patch.mergeMode
  }
  op.args = { ...op.args, ...patch }
  replayEditStack(obj)
  refreshEditOwners(obj)
  return { label: `Edit ${op.label}`, data: { id: obj.id, opId } }
}

function setEditOpEnabled(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = stackObject(state, args)
  const op = obj.editStack!.ops.find((item) => item.id === readString(args.opId, 'opId'))
  if (!op) fail('That edit is gone.')
  op.enabled = readBoolean(args.enabled, 'enabled')
  replayEditStack(obj)
  refreshEditOwners(obj)
  return { label: op.enabled ? `Enable ${op.label}` : `Disable ${op.label}`, data: { id: obj.id, opId: op.id, enabled: op.enabled } }
}

function removeEditOp(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = stackObject(state, args)
  const opId = readString(args.opId, 'opId')
  const next = obj.editStack!.ops.filter((item) => item.id !== opId)
  if (next.length === obj.editStack!.ops.length) fail('That edit is gone.')
  obj.editStack!.ops = next
  if (next.length === 0) {
    obj.mesh = obj.editStack!.baseMesh
    delete obj.editStack
    delete obj.editOwners
  } else {
    replayEditStack(obj)
    refreshEditOwners(obj)
  }
  return { label: 'Remove edit', data: { id: obj.id, opId } }
}

function bakeEditStackCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const obj = stackObject(state, args)
  bakeEditStack(obj)
  delete obj.editOwners
  return { label: 'Bake edits', data: { id: obj.id } }
}

export const COMMANDS: CommandDef[] = [
  {
    name: 'create_primitive',
    undoable: true,
    description: 'Create a parametric mesh: box, sphere, cylinder, cone, pyramid, torus, or plane. Boxes are id\'d cube_1, cube_2, … unless you pass id or name. A pyramid is a square base (width and depth) with an apex (height). Omit transform.position to rest the shape on the ground (lowest point at Y=0) under the camera focus. An explicit transform.position still wins and is not dropped onto the floor. Rotation is degrees, Y is up, units are meters. Planes lie flat (rotated -90° on X) unless you override rotation. Pass material.preset such as gold, clay, wood, or glass.',
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: PRIMITIVE_TYPES },
        id: { type: 'string' },
        name: { type: 'string' },
        parentId: { type: 'string' },
        transform: { type: 'object', properties: { position: vec3, rotation: { ...vec3, description: 'Degrees, XYZ euler.' }, scale: vec3 } },
        geometry: { type: 'object', description: `Partial dimensions. Fields depend on type: ${Object.entries(GEOMETRY_FIELDS).map(([type, fields]) => `${type}: ${fields.map((field) => field.key).join(', ')}`).join('; ')}.` },
        material: { type: 'object', properties: { preset: { type: 'string', enum: PRESET_NAMES }, color: { type: 'string' }, roughness: { type: 'number' }, metalness: { type: 'number' }, opacity: { type: 'number' }, wireframe: { type: 'boolean' }, emissive: { type: 'string' }, emissiveIntensity: { type: 'number' } } },
        placeOnGround: { type: 'boolean' },
      },
    },
    run: createPrimitive,
  },
  {
    name: 'duplicate_object',
    undoable: true,
    description: 'Duplicate an object and its descendants. Defaults to the selection. Copies are offset by 0.4 m on X and Z and become the selection. The first new id is returned as data.id.',
    inputSchema: { type: 'object', properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, offset: vec3 } },
    run: duplicateObject,
  },
  {
    name: 'delete_object',
    undoable: true,
    description: 'Delete the current selection. In Object mode, or when id/ids are passed, deletes those objects and their descendants. In Edit mode, Delete removes only the selected vertices, edges, or faces (pass kind plus index or indices to do that explicitly). A cube keeps the rest of its faces. Locked objects are refused. If the mesh would be left with nothing, the object is removed.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        ids: { type: 'array', items: { type: 'string' } },
        kind: { type: 'string', enum: ['vertex', 'edge', 'face'] },
        index: { type: 'number' },
        indices: { type: 'array', items: { type: 'number' } },
      },
    },
    run: deleteObject,
  },
  {
    name: 'select_object',
    undoable: false,
    description: 'Change the selection. mode is replace (default), add, remove, toggle, or clear. Ctrl-click and Shift-click toggle. Marquee replaces the selection; Shift on release selects through. target "all" selects every visible unlocked object, or every vertex, edge, or face of the mesh being edited. Auto edit mode selects every face. target "none" clears. Selection is not undoable.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        ids: { type: 'array', items: { type: 'string' } },
        mode: { type: 'string', enum: ['replace', 'add', 'remove', 'toggle', 'clear'] },
        target: { type: 'string', enum: ['all', 'none'] },
      },
    },
    run: selectObject,
  },
  {
    name: 'set_transform',
    undoable: true,
    description: 'Set absolute local position (meters), rotation (degrees), and/or scale. Pass space "world" to interpret position as a world-space coordinate. This is what the gizmo commits.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: idSchema, position: vec3, rotation: vec3, scale: vec3, space: { type: 'string', enum: ['local', 'world'] } },
    },
    run: setTransform,
  },
  {
    name: 'translate_object',
    undoable: true,
    description: 'Move by a delta in meters. space "world" (default) moves along world axes. space "local" moves along the object\'s axes. x, y, z default to 0. Defaults to the selection.',
    inputSchema: {
      type: 'object',
      properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, offset: vec3, space: { type: 'string', enum: ['world', 'local'] } },
    },
    run: translateObject,
  },
  {
    name: 'rotate_object',
    undoable: true,
    description: 'Rotate by a delta in degrees. Default space is local (added to the euler angles). space "world" rotates around world axes. Defaults to the selection.',
    inputSchema: {
      type: 'object',
      properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, space: { type: 'string', enum: ['local', 'world'] } },
    },
    run: rotateObject,
  },
  {
    name: 'scale_object',
    undoable: true,
    description: 'Multiply scale by factor and/or per-axis x, y, z. Set absolute true to assign scale instead of multiplying. Scale must stay between 0.001 and 1000.',
    inputSchema: {
      type: 'object',
      properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, factor: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, absolute: { type: 'boolean' } },
    },
    run: scaleObject,
  },
  {
    name: 'set_geometry_params',
    undoable: true,
    description: 'Update parametric dimensions without replacing the object. The primitive type stays the same, so edits are non-destructive. Example: {"id":"cube_1","width":2,"height":0.4}.',
    inputSchema: { type: 'object', properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } } }, additionalProperties: true },
    run: setGeometry,
  },
  {
    name: 'set_material',
    undoable: true,
    description: `Edit PBR material. preset replaces the look (${PRESET_NAMES.join(', ')}); explicit color, roughness, metalness, opacity, wireframe, emissive, and emissiveIntensity override the preset. Pass faces to paint those faces only; otherwise the whole object is painted and face overrides are cleared. maps accepts albedo, normal, roughness, metalness, ao, and height images as data URLs, or null to remove a map. uv sets repeat, offsetU, offsetV, and rotation. Groups paint their mesh descendants. Defaults to the selection.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        ids: { type: 'array', items: { type: 'string' } },
        faces: { type: 'array', items: { type: 'integer' } },
        preset: { type: 'string', enum: PRESET_NAMES },
        color: { type: 'string' },
        roughness: { type: 'number', minimum: 0, maximum: 1 },
        metalness: { type: 'number', minimum: 0, maximum: 1 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        wireframe: { type: 'boolean' },
        emissive: { type: 'string' },
        emissiveIntensity: { type: 'number' },
        normalScale: { type: 'number' },
        aoIntensity: { type: 'number' },
        bumpScale: { type: 'number' },
        uv: { type: 'object' },
        maps: { type: 'object' },
      },
    },
    run: setMaterial,
  },
  {
    name: 'set_rotation_point',
    undoable: true,
    description: 'Move the point an object rotates and scales around, without moving its geometry. x, y, and z are a local offset from the geometry center. The default is 0, 0, 0. Pass reset true, or reset "x", "y", or "z", to put that axis back at the center.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        ids: { type: 'array', items: { type: 'string' } },
        x: { type: 'number' },
        y: { type: 'number' },
        z: { type: 'number' },
        reset: { type: 'string' },
      },
    },
    run: setRotationPoint,
  },
  {
    name: 'group_objects',
    undoable: true,
    description: 'Parent objects under a new group without moving them in world space. Pass ids, plus optional id and name. An empty ids array with a name creates an empty group. The group is selected.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, id: { type: 'string' }, name: { type: 'string' }, position: vec3 } },
    run: groupObjects,
  },
  {
    name: 'rename_object',
    undoable: true,
    description: 'Change the display name. The id stays stable so scripts can keep referring to it.',
    inputSchema: { type: 'object', required: ['id', 'name'], properties: { id: idSchema, name: { type: 'string' } } },
    run: renameObject,
  },
  {
    name: 'clear_scene',
    undoable: true,
    description: 'Remove every object and clear the selection. Undo restores the previous scene.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => clearScene(state),
  },
  {
    name: 'export_scene_json',
    undoable: false,
    description: 'Return the semantic scene file (format fynix.scene, version 1) as JSON. This is the round-trip format for import_scene_json. It contains hierarchy, transforms, geometry parameters, and materials — not raw vertex buffers.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: { filename: 'fynix-studio.scene.json', mime: 'application/json', text: sceneToJson(state.scene), scene: toSceneFile(state.scene) }, label: 'Export JSON' }),
  },
  {
    name: 'import_scene_json',
    undoable: true,
    description: 'Load a fynix.scene JSON document. mode "replace" (default) swaps the scene. mode "merge" adds objects and renames ids that collide.',
    inputSchema: { type: 'object', required: ['json'], properties: { json: { description: 'A JSON string or scene object.' }, mode: { type: 'string', enum: ['replace', 'merge'] } } },
    run: (state, args) => {
      const incoming = sceneFromUnknown(args.json)
      const mode = args.mode === 'merge' ? 'merge' : 'replace'
      if (mode === 'merge') mergeScene(state.scene, incoming)
      else state.scene = incoming
      return { data: { mode, objectCount: Object.keys(state.scene.objects).length }, label: mode === 'merge' ? 'Merge scene' : 'Import scene' }
    },
  },
  {
    name: 'focus_camera',
    undoable: false,
    description: 'Frame the camera. Pass preset perspective, top, front, or right. Omit preset to frame id, ids, the selection, or the whole scene. +Z is the front the perspective camera looks toward.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['perspective', 'top', 'front', 'right'] },
        id: idSchema,
        ids: { type: 'array', items: { type: 'string' } },
        target: { type: 'string', enum: ['selection', 'all', 'origin'] },
      },
    },
    run: focusCamera,
  },
  {
    name: 'place_on_ground',
    undoable: true,
    description: 'Move objects along world Y so the bottom of their world bounds sits on y = 0. Defaults to the selection. Parents move as a whole so children keep their local arrangement.',
    inputSchema: { type: 'object', properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } } } },
    run: placeGroundCommand,
  },
  {
    name: 'stack_on',
    undoable: true,
    description: 'Rest an object on top of a target using world bounds. Centers X and Z on the target unless alignCenters is false. gap is extra meters between them. Example: {"id":"sphere_1","targetId":"cube_1"}.',
    inputSchema: {
      type: 'object',
      required: ['id', 'targetId'],
      properties: { id: idSchema, targetId: idSchema, target: idSchema, alignCenters: { type: 'boolean' }, gap: { type: 'number' } },
    },
    run: stackCommand,
  },
  {
    name: 'set_visibility',
    undoable: true,
    description: 'Show or hide objects. Hidden objects stay in the scene graph and summary.',
    inputSchema: { type: 'object', required: ['visible'], properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, visible: { type: 'boolean' } } },
    run: (state, args) => setFlag(state, args, 'visible', args.visible === false ? 'Hide' : 'Show'),
  },
  {
    name: 'set_locked',
    undoable: true,
    description: 'Lock or unlock objects. Locked objects refuse transforms, deletion, geometry edits, and reparenting until unlocked.',
    inputSchema: { type: 'object', required: ['locked'], properties: { id: idSchema, ids: { type: 'array', items: { type: 'string' } }, locked: { type: 'boolean' } } },
    run: (state, args) => setFlag(state, args, 'locked', args.locked ? 'Lock' : 'Unlock'),
  },
  {
    name: 'set_parent',
    undoable: true,
    description: 'Reparent an object. World position, rotation, and scale are preserved. Pass parentId null to move it to the scene root.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema, parentId: { description: 'Parent id, or null for the root.' } } },
    run: setParent,
  },
  {
    name: 'load_preset',
    undoable: true,
    description: 'Replace the scene with a starter preset: robot, cottage (alias house), or workshop (alias desk). One undo restores the previous scene.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', enum: ['robot', 'cottage', 'house', 'workshop', 'desk'] } } },
    run: loadPreset,
  },
  {
    name: 'export_obj',
    undoable: false,
    description: 'Bake the scene to Wavefront OBJ text with world-space vertices. data.text is the file contents.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: { filename: 'fynix-studio.obj', mime: 'text/plain', text: sceneToObj(state.scene), mtl: sceneToMtl(state.scene) }, label: 'Export OBJ' }),
  },
  {
    name: 'export_stl',
    undoable: false,
    description: 'Bake the scene to ASCII STL. data.text is the file contents.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: { filename: 'fynix-studio.stl', mime: 'model/stl', text: sceneToStl(state.scene) }, label: 'Export STL' }),
  },
  {
    name: 'export_scene_fbx',
    undoable: false,
    description: 'Export visible meshes as ASCII FBX 7.4.0. Hierarchy, local transforms, polygon vertices (last index bitwise-negated), normals, and Phong colors are included. One file unit is one meter. data.text is the file contents. Example filename: fynix-studio.fbx.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: { filename: 'fynix-studio.fbx', mime: 'application/x-fbx', text: sceneToFbx(state.scene) }, label: 'Export FBX' }),
  },
  {
    name: 'export_gltf',
    undoable: false,
    description: 'Export a glTF 2.0 JSON document with an embedded buffer. Hierarchy and PBR materials are preserved. data.text is the file contents.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: { filename: 'fynix-studio.gltf', mime: 'model/gltf+json', text: sceneToGltf(state.scene) }, label: 'Export glTF' }),
  },
  {
    name: 'set_transform_mode',
    undoable: false,
    description: 'Set the viewport gizmo to translate, rotate, or scale. Equivalent to the T, R, and S keys.',
    inputSchema: { type: 'object', required: ['mode'], properties: { mode: { type: 'string', enum: ['translate', 'rotate', 'scale'] } } },
    run: modeCommand,
  },
  {
    name: 'set_coordinate_space',
    undoable: false,
    description: 'Set gizmo orientation to world or local axes.',
    inputSchema: { type: 'object', required: ['space'], properties: { space: { type: 'string', enum: ['world', 'local'] } } },
    run: (state, args) => {
      const space = args.space === 'local' ? 'local' : args.space === 'world' ? 'world' : null
      if (!space) fail('Space must be world or local.')
      if (state.view.space === space) return { silent: true, data: { space } }
      state.view.space = space
      return { label: `${space} space`, data: { space } }
    },
  },
  {
    name: 'set_grid_snap',
    undoable: false,
    description: 'Toggle grid snap for the gizmo. Optional translation (meters), rotation (degrees), and scale increments.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        translation: { type: 'number' },
        rotation: { type: 'number' },
        scale: { type: 'number' },
      },
    },
    run: (state, args) => {
      if (args.enabled != null) state.view.gridSnap = readBoolean(args.enabled, 'enabled')
      else if (args.translation == null) state.view.gridSnap = !state.view.gridSnap
      const translation = readOptionalNumber(args.translation, 'translation')
      const rotation = readOptionalNumber(args.rotation, 'rotation')
      const scale = readOptionalNumber(args.scale, 'scale')
      if (translation != null) state.view.snapTranslation = Math.max(0.01, translation)
      if (rotation != null) state.view.snapRotation = Math.max(1, rotation)
      if (scale != null) state.view.snapScale = Math.max(0.01, scale)
      return { label: state.view.gridSnap ? 'Snap on' : 'Snap off', data: { enabled: state.view.gridSnap, translation: state.view.snapTranslation } }
    },
  },
  {
    name: 'begin_constraint',
    undoable: false,
    description: 'Start the distance tool. If two elements or two objects are already selected, the distance field opens immediately. Otherwise click the anchor, then the element that should move. View state, not undone.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => {
      const result = beginConstraintCommand(state)
      state.view.selectArmed = constraintState().phase === 'idle'
      return result
    },
  },
  {
    name: 'begin_scale',
    undoable: false,
    description: 'Start mouse scale. Movement scales the selection around its centroid. X, Y, or Z locks one world axis. Click or Enter confirms. A planar selection scales in its plane until an axis is locked.',
    inputSchema: { type: 'object', properties: {} },
    run: beginScaleCommand,
  },
  {
    name: 'set_constraint_distance',
    undoable: true,
    description: 'Set the distance between two elements. first stays put and second moves. kind is vertex, edge, face, or object. Distance is meters and must be greater than zero. Vertex pairs move along the line between them; faces move along the first face normal.',
    inputSchema: {
      type: 'object',
      required: ['first', 'second', 'distance'],
      properties: {
        first: { type: 'object' },
        second: { type: 'object' },
        distance: { type: 'number' },
      },
    },
    run: setConstraintDistance,
  },
  {
    name: 'scale_selection',
    undoable: true,
    description: 'Scale the current selection around its centroid. mode is uniform, planar (in the selection plane), or x, y, z for a single world axis. factor is the scale multiplier. This is what the mouse scale tool commits.',
    inputSchema: {
      type: 'object',
      required: ['factor'],
      properties: {
        factor: { type: 'number' },
        mode: { type: 'string', enum: ['uniform', 'planar', 'x', 'y', 'z'] },
      },
    },
    run: scaleSelectionCommand,
  },
  {
    name: 'get_scene_summary',
    undoable: false,
    description: 'Return the semantic scene summary: objects, hierarchy, world transforms, bounds, materials, editorMode, editTargetId, drawPlane, drawTool, and spatial relationships such as what sits on what. Prefer this over parsing geometry.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => ({ data: summarize(state.scene, state.view), label: 'Scene summary' }),
  },
  {
    name: 'open_panel',
    undoable: false,
    description: 'Open an application panel: preferences, shortcuts, or about. View state, not undone.',
    inputSchema: {
      type: 'object',
      required: ['panel'],
      properties: { panel: { type: 'string', enum: ['preferences', 'shortcuts', 'about'] } },
    },
    run: (state, args) => {
      const panel = args.panel
      if (panel !== 'preferences' && panel !== 'shortcuts' && panel !== 'about') fail('panel must be preferences, shortcuts, or about.')
      const nonce = (state.view.panelRequest?.nonce ?? 0) + 1
      state.view.panelRequest = { nonce, panel }
      return { label: `Open ${panel}`, data: { panel } }
    },
  },
  {
    name: 'arm_extrude',
    undoable: false,
    description: 'Start the modal extrude on the selected face. The distance is chosen with the mouse and committed as extrude_face. View state, not undone.',
    inputSchema: { type: 'object', properties: {} },
    run: (state) => {
      const sub = state.scene.subSelection
      if (!sub || sub.kind !== 'face') fail('Select a face before extruding.')
      const nonce = (state.view.extrudeArm?.nonce ?? 0) + 1
      state.view.extrudeArm = { nonce, objectId: sub.objectId, faceIndex: sub.index }
      state.view.selectArmed = false
      return { label: 'Extrude', data: { objectId: sub.objectId, faceIndex: sub.index } }
    },
  },
  {
    name: 'set_edit_highlights',
    undoable: false,
    description: 'Show or hide the Edits highlight layer. Omit enabled to toggle. Off by default. View state, not undone.',
    inputSchema: { type: 'object', properties: { enabled: { type: 'boolean' } } },
    run: (state, args) => {
      const enabled = typeof args.enabled === 'boolean' ? args.enabled : !state.view.showEditHighlights
      if (state.view.showEditHighlights === enabled) return { silent: true, data: { enabled } }
      state.view.showEditHighlights = enabled
      return { label: enabled ? 'Show edit highlights' : 'Hide edit highlights', data: { enabled } }
    },
  },
  {
    name: 'set_view_mode',
    undoable: false,
    description: 'Set the viewport shading mode. wireframe draws edges only and is see-through. solid uses each object color with flat shading and no scene lights or shadows. rendered uses the object color, scene lights, and shadows. Z cycles the three. View state, not undone. Example: {"mode":"solid"}.',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: { mode: { type: 'string', enum: ['wireframe', 'solid', 'rendered'] } },
    },
    run: (state, args) => {
      const mode = args.mode
      if (mode !== 'wireframe' && mode !== 'solid' && mode !== 'rendered') fail('mode must be wireframe, solid, or rendered.')
      if (state.view.viewMode === mode) return { silent: true, data: { mode } }
      state.view.viewMode = mode
      return { label: `View ${mode}`, data: { mode } }
    },
  },
  {
    name: 'set_editor_mode',
    undoable: false,
    description: 'Switch between object, edit, and draw mode. Edit mode requires a selected mesh (or pass id). Draw mode does not. The edit target stays locked after the selection is cleared, until you return to object mode or that mesh is deleted. Selecting a different object while editing is refused. Tab toggles object and edit only. D enters draw. This is view state and is not undone. Example: {"mode":"draw"}.',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: {
        mode: { type: 'string', enum: ['object', 'edit', 'draw'] },
        id: idSchema,
      },
    },
    run: setEditorMode,
  },
  {
    name: 'set_selection_mode',
    undoable: false,
    description: 'Choose how Edit mode picks elements. auto (key 1), vertex (2), edge (3), and face (4) enter Edit mode on the selected mesh, or change the filter for the object already being edited. object returns to Object mode. Refuses if no mesh is selected. Tab toggles Object and Edit.',
    inputSchema: { type: 'object', required: ['mode'], properties: { mode: { type: 'string', enum: ['object', 'auto', 'vertex', 'edge', 'face'] } } },
    run: setSelectionMode,
  },
  {
    name: 'select_sub_element',
    undoable: false,
    description: 'Select one vertex, edge, or face by zero-based index. Also selects the owning object. Pass clear true to drop the sub-selection. mode toggle (Ctrl-click) adds or removes that element so Fill can use several vertices or a loop of edges. Edge indices come from the mesh edge list in face-walk order.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        kind: { type: 'string', enum: ['vertex', 'edge', 'face'] },
        index: { type: 'number' },
        clear: { type: 'boolean' },
        indices: { type: 'array', items: { type: 'integer' } },
        mode: { type: 'string', enum: ['replace', 'add', 'remove', 'toggle'] },
      },
    },
    run: selectSubElement,
  },
  {
    name: 'transform_sub_element',
    undoable: true,
    description: 'Translate, rotate (degrees), or scale the vertices of a vertex, edge, or face. One element pivots on its own center. Pass indices to transform every selected component around their shared centroid; a vertex shared by two faces moves once. Translate is in the object\'s local axes, meters. This is what the sub-object gizmo commits.',
    inputSchema: {
      type: 'object',
      required: ['id', 'kind'],
      properties: {
        id: idSchema,
        kind: { type: 'string', enum: ['vertex', 'edge', 'face'] },
        index: { type: 'number' },
        indices: { type: 'array', items: { type: 'number' } },
        translate: vec3,
        rotate: vec3,
        scale: vec3,
      },
    },
    run: transformSubElementCommand,
  },
  {
    name: 'move_vertex',
    undoable: true,
    description: 'Move one vertex by a local delta or to an absolute local position. index is zero-based.',
    inputSchema: { type: 'object', required: ['id', 'index'], properties: { id: idSchema, index: { type: 'number' }, delta: vec3, position: vec3 } },
    run: (state, args) => moveElement(state, args, 'vertex'),
  },
  {
    name: 'move_edge',
    undoable: true,
    description: 'Move both vertices of an edge by a local delta in meters. index is the zero-based edge from the mesh edge list.',
    inputSchema: { type: 'object', required: ['id', 'index', 'delta'], properties: { id: idSchema, index: { type: 'number' }, delta: vec3 } },
    run: (state, args) => moveElement(state, args, 'edge'),
  },
  {
    name: 'move_face',
    undoable: true,
    description: 'Move every vertex of a face by a local delta in meters. face index is zero-based.',
    inputSchema: { type: 'object', required: ['id', 'index', 'delta'], properties: { id: idSchema, index: { type: 'number' }, delta: vec3 } },
    run: (state, args) => moveElement(state, args, 'face'),
  },
  {
    name: 'extrude_face',
    undoable: true,
    description: 'Extrude one face along its normal by distance meters. Builds side walls to the new cap and leaves that cap selected. Positive distance follows the outward normal. Example: {"id":"cube_1","faceIndex":0,"distance":0.25}.',
    inputSchema: {
      type: 'object',
      required: ['id', 'faceIndex', 'distance'],
      properties: { id: idSchema, faceIndex: { type: 'number' }, index: { type: 'number' }, distance: { type: 'number' }, scale: { type: 'number' } },
    },
    run: extrudeFaceCommand,
  },
  {
    name: 'set_edit_op',
    undoable: true,
    description: 'Change parameters of one recorded Edit mode operation and replay the object edit stack from its base mesh. Example: {"id":"cube_1","opId":"op_1","width":0.16,"segments":4}.',
    inputSchema: { type: 'object', required: ['id', 'opId'], properties: { id: idSchema, opId: { type: 'string' } }, additionalProperties: true },
    run: setEditOp,
  },
  {
    name: 'set_edit_op_enabled',
    undoable: true,
    description: 'Enable or disable one recorded edit and replay the stack.',
    inputSchema: { type: 'object', required: ['id', 'opId', 'enabled'], properties: { id: idSchema, opId: { type: 'string' }, enabled: { type: 'boolean' } } },
    run: setEditOpEnabled,
  },
  {
    name: 'remove_edit_op',
    undoable: true,
    description: 'Remove one recorded edit and replay the remaining stack.',
    inputSchema: { type: 'object', required: ['id', 'opId'], properties: { id: idSchema, opId: { type: 'string' } } },
    run: removeEditOp,
  },
  {
    name: 'bake_edit_stack',
    undoable: true,
    description: 'Flatten the current mesh and drop the edit stack. Undo restores the stack.',
    inputSchema: { type: 'object', properties: { id: idSchema } },
    run: bakeEditStackCommand,
  },
  {
    name: 'begin_model_tool',
    undoable: false,
    description: 'Start an Edit mode tool: bevel, chamfer, loopCut, inset, knife, subdivide, or merge. Calling it again with the same tool cancels. View state, not undone.',
    inputSchema: { type: 'object', required: ['tool'], properties: { tool: { type: 'string' } } },
    run: (state, args) => {
      const tool = args.tool
      if (tool !== 'bevel' && tool !== 'chamfer' && tool !== 'loopCut' && tool !== 'inset' && tool !== 'knife' && tool !== 'subdivide' && tool !== 'merge') {
        fail('Unknown model tool.')
      }
      armModelTool(tool)
      state.view.selectArmed = modelToolState().tool == null
      return { label: modelToolState().tool ? `Start ${tool}` : `Exit ${tool}`, data: { tool: modelToolState().tool } }
    },
  },
  {
    name: 'bevel',
    undoable: true,
    description: 'Bevel selected edges, vertices, or the boundary edges of selected faces. width is meters. segments defaults to 3. profile 0 is flat, positive is convex, and negative is concave, from -1 to 1. Example: {"kind":"edge","indices":[0],"width":0.1,"segments":3,"profile":0.65}.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } }, width: { type: 'number' }, segments: { type: 'number' }, profile: { type: 'number' } } },
    run: bevelCommand,
  },
  {
    name: 'chamfer',
    undoable: true,
    description: 'Chamfer selected edges or vertices with one flat segment. width is meters.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } }, width: { type: 'number' } } },
    run: chamferCommand,
  },
  {
    name: 'loop_cut',
    undoable: true,
    description: 'Cut a quad edge loop. edge is the starting edge index. cuts defaults to 1. slide is 0 to 1 along the ring and defaults to 0.5.',
    inputSchema: { type: 'object', required: ['edge'], properties: { id: idSchema, edge: { type: 'number' }, cuts: { type: 'number' }, slide: { type: 'number' } } },
    run: loopCutCommand,
  },
  {
    name: 'inset_faces',
    undoable: true,
    description: 'Inset selected faces by thickness meters. Negative thickness outsets. depth pushes the inner face along its normal. individual defaults to true.',
    inputSchema: { type: 'object', properties: { id: idSchema, faces: { type: 'array', items: { type: 'integer' } }, thickness: { type: 'number' }, depth: { type: 'number' }, individual: { type: 'boolean' } } },
    run: insetCommand,
  },
  {
    name: 'subdivide',
    undoable: true,
    description: 'Subdivide selected faces or edges. cuts defaults to 1.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } }, cuts: { type: 'number' } } },
    run: subdivideCommand,
  },
  {
    name: 'merge_vertices',
    undoable: true,
    description: 'Merge vertices. mode is center, first, last, or distance. threshold is used by distance.',
    inputSchema: { type: 'object', properties: { id: idSchema, indices: { type: 'array', items: { type: 'integer' } }, mode: { type: 'string' }, threshold: { type: 'number' } } },
    run: mergeCommand,
  },
  {
    name: 'dissolve',
    undoable: true,
    description: 'Dissolve selected vertices, edges, or faces by merging neighbors where the result stays planar.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } } } },
    run: dissolveCommand,
  },
  {
    name: 'bridge',
    undoable: true,
    description: 'Bridge two selected faces or two selected edge loops with quads.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } } } },
    run: bridgeCommand,
  },
  {
    name: 'knife',
    undoable: true,
    description: 'Cut faces along a polyline of local-space points.',
    inputSchema: { type: 'object', required: ['points'], properties: { id: idSchema, points: { type: 'array' } } },
    run: knifeCommand,
  },
  {
    name: 'flip_normals',
    undoable: true,
    description: 'Flip winding on selected faces, or on every face when none are selected.',
    inputSchema: { type: 'object', properties: { id: idSchema, kind: { type: 'string' }, indices: { type: 'array', items: { type: 'integer' } } } },
    run: flipCommand,
  },
  {
    name: 'set_select_tool',
    undoable: false,
    description: 'Choose click or loop selection. A saved box tool loads as click. View state, not undone.',
    inputSchema: { type: 'object', required: ['tool'], properties: { tool: { type: 'string', enum: ['click', 'box', 'loop'] } } },
    run: (state, args) => {
      const tool = args.tool === 'box' ? 'click' : args.tool
      if (tool !== 'click' && tool !== 'loop') fail('tool must be click or loop.')
      state.view.selectTool = tool
      state.view.selectArmed = true
      return { label: `Select ${tool}`, data: { tool } }
    },
  },
  {
    name: 'revolve',
    undoable: true,
    description: 'Spin a profile around an axis into one mesh. Profile points are {x,y,z}. Axis can be two points, an edge, or X/Y/Z through the origin. Angle defaults to 360. Steps default to 32.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        profile: { type: 'array' },
        axis: { type: 'string', enum: ['x', 'y', 'z'] },
        axisA: vec3,
        axisB: vec3,
        angle: { type: 'number' },
        steps: { type: 'number' },
        capEnds: { type: 'boolean' },
        flipNormals: { type: 'boolean' },
        mergeAxis: { type: 'boolean' },
      },
    },
    run: revolveCommand,
  },
  {
    name: 'set_revolve_params',
    undoable: true,
    description: 'Retune a live revolve: angle, steps, capEnds, flipNormals, mergeAxis.',
    inputSchema: { type: 'object', properties: { id: idSchema, angle: { type: 'number' }, steps: { type: 'number' }, capEnds: { type: 'boolean' }, flipNormals: { type: 'boolean' }, mergeAxis: { type: 'boolean' } } },
    run: setRevolveParams,
  },
  {
    name: 'create_reference_image',
    undoable: true,
    description: 'Add a reference image as its own scene object. Pass a PNG, JPEG, or WebP data URL. facing is front, top, right, or perspective. The plane keeps the image aspect ratio. Opacity defaults to 0.5.',
    inputSchema: {
      type: 'object',
      required: ['dataUrl'],
      properties: {
        dataUrl: { type: 'string' },
        id: { type: 'string' },
        name: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        mime: { type: 'string' },
        facing: { type: 'string', enum: ['front', 'top', 'right', 'perspective'] },
        opacity: { type: 'number' },
        transform: { type: 'object' },
      },
    },
    run: createReferenceImage,
  },
  {
    name: 'set_reference_image',
    undoable: true,
    description: 'Edit a reference image: opacity, inFront, flipped, or replace the picture with a new data URL.',
    inputSchema: {
      type: 'object',
      properties: {
        id: idSchema,
        opacity: { type: 'number' },
        inFront: { type: 'boolean' },
        flipped: { type: 'boolean' },
        dataUrl: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        mime: { type: 'string' },
        name: { type: 'string' },
      },
    },
    run: setReferenceImage,
  },
  ...DRAW_COMMANDS,
]

export const COMMAND_MAP: Record<string, CommandDef> = Object.fromEntries(COMMANDS.map((command) => [command.name, command]))

export function toolDefinitions(): ToolDefinition[] {
  return COMMANDS.map((command) => ({
    name: command.name,
    description: command.description,
    undoable: command.undoable,
    inputSchema: command.inputSchema,
    ...(command.outputSchema ? { outputSchema: command.outputSchema } : {}),
  }))
}
