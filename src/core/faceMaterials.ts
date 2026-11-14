import type { EditableMesh, MaterialProps } from './types.ts'

export function cloneMaterial(material: MaterialProps): MaterialProps {
  return structuredClone(material)
}

export function hasFaceMaterials(mesh: EditableMesh) {
  return Boolean(mesh.faceMaterials?.some((item) => item != null) && mesh.faceMaterials?.length === mesh.faces.length)
}

/** Clone the materials for the given source face indices. Drops the array when every entry inherits. */
export function takeFaceMaterials(mesh: EditableMesh, sourceIndices: number[]): Array<MaterialProps | null> | undefined {
  if (!mesh.faceMaterials || mesh.faceMaterials.length !== mesh.faces.length) return undefined
  const next = sourceIndices.map((index) => {
    const item = mesh.faceMaterials?.[index]
    return item ? cloneMaterial(item) : null
  })
  return next.some((item) => item != null) ? next : undefined
}

export function cloneFaceMaterials(mesh: EditableMesh): Array<MaterialProps | null> | undefined {
  return takeFaceMaterials(mesh, mesh.faces.map((_, index) => index))
}

/** New faces inserted in place of `faceIndex` inherit that face's override. */
export function replaceFaceMaterials(mesh: EditableMesh, faceIndex: number, replacementCount: number): Array<MaterialProps | null> | undefined {
  if (!mesh.faceMaterials || mesh.faceMaterials.length !== mesh.faces.length || replacementCount < 1) return undefined
  const source = mesh.faceMaterials[faceIndex]
  const next = mesh.faceMaterials.map((item) => (item ? cloneMaterial(item) : null))
  const inserted = Array.from({ length: replacementCount }, () => (source ? cloneMaterial(source) : null))
  next.splice(faceIndex, 1, ...inserted)
  return next.some((item) => item != null) ? next : undefined
}

/**
 * Faces appended after an edit inherit `faceIndex`.
 * When `removed` is set, that face is dropped before the new ones are appended.
 */
export function extendFaceMaterials(mesh: EditableMesh, faceIndex: number, nextFaceCount: number, removed: boolean): Array<MaterialProps | null> | undefined {
  if (!mesh.faceMaterials || mesh.faceMaterials.length !== mesh.faces.length) return undefined
  const source = mesh.faceMaterials[faceIndex]
  const next = mesh.faceMaterials.map((item) => (item ? cloneMaterial(item) : null))
  if (removed) next.splice(faceIndex, 1)
  while (next.length < nextFaceCount) next.push(source ? cloneMaterial(source) : null)
  next.length = nextFaceCount
  return next.some((item) => item != null) ? next : undefined
}
