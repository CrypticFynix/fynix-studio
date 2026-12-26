import { meshEdges } from './mesh.ts'
import { replayEditStack } from './editStack.ts'
import type { EditOwners, EditableMesh, SceneObject, SubSelection } from './types.ts'

export function refreshEditOwners(object: SceneObject) {
  if (!object.editStack || !object.mesh) {
    delete object.editOwners
    return
  }
  object.editOwners = computeEditOwners(object)
}

export function editOpIdForSelection(object: SceneObject | undefined, selection: SubSelection | null): string | null {
  if (!object?.editOwners || !selection || selection.objectId !== object.id) return null
  const owners = object.editOwners
  if (selection.kind === 'face') return owners.faces[selection.index] ?? null
  if (selection.kind === 'edge') return owners.edges[selection.index] ?? null
  return owners.vertices[selection.index] ?? null
}

function computeEditOwners(object: SceneObject): EditOwners {
  const stack = object.editStack!
  let mesh = structuredClone(stack.baseMesh)
  const faceOwner = new Map<string, string>()
  for (let index = 0; index < stack.ops.length; index += 1) {
    const op = stack.ops[index]
    if (!op.enabled) continue
    const beforeFaces = new Set(mesh.faces.map((_, faceIndex) => faceKey(mesh, faceIndex)))
    const beforeVertices = new Set(mesh.positions.map((point) => pointKey(point)))
    const sliced: SceneObject = {
      ...object,
      mesh: structuredClone(stack.baseMesh),
      editStack: { ...structuredClone(stack), ops: structuredClone(stack.ops.slice(0, index + 1)) },
    }
    replayEditStack(sliced)
    mesh = sliced.mesh ?? mesh
    mesh.faces.forEach((face, faceIndex) => {
      const key = faceKey(mesh, faceIndex)
      if (beforeFaces.has(key)) return
      const created = face.filter((vertex) => !beforeVertices.has(pointKey(mesh.positions[vertex]))).length
      if (created === face.length) faceOwner.set(key, op.id)
    })
  }
  const live = object.mesh!
  const faces = live.faces.map((_, index) => faceOwner.get(faceKey(live, index)) ?? null)
  const edges = meshEdges(live).map((edge) => {
    for (let i = edge.faceIndices.length - 1; i >= 0; i -= 1) {
      const owner = faces[edge.faceIndices[i]]
      if (owner) return owner
    }
    return null
  })
  const vertices = live.positions.map((_, index) => {
    const faceIndex = live.faces.findIndex((face, current) => Boolean(faces[current]) && face.includes(index))
    return faceIndex >= 0 ? faces[faceIndex] : null
  })
  return { faces, edges, vertices }
}

function faceKey(mesh: EditableMesh, index: number) {
  return mesh.faces[index].map((vertex) => pointKey(mesh.positions[vertex])).sort().join('|')
}

function pointKey(point: { x: number; y: number; z: number }) {
  return `${point.x.toFixed(4)},${point.y.toFixed(4)},${point.z.toFixed(4)}`
}
