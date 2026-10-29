import { buildEditableMesh, faceNormal } from './mesh.ts'
import type { MaterialProps, SceneObject, SceneState } from './types.ts'

/** ASCII FBX 7.4.0. Coordinates stay in meters; UnitScaleFactor 100 tells importers that one unit is one meter. */
export function sceneToFbx(scene: SceneState): string {
  const visibleMeshes = new Set(
    Object.values(scene.objects)
      .filter((object) => object.kind === 'mesh' && object.visible && (object.mesh || object.geometry))
      .map((object) => object.id),
  )
  const included = Object.values(scene.objects)
    .filter((object) => keepsNode(scene, object.id, visibleMeshes))
    .sort((a, b) => a.createdIndex - b.createdIndex)

  let nextId = 2000
  const modelId = new Map<string, number>()
  const geometryId = new Map<string, number>()
  const materialId = new Map<string, number>()
  for (const object of included) {
    modelId.set(object.id, nextId)
    nextId += 1
    if (visibleMeshes.has(object.id)) {
      geometryId.set(object.id, nextId)
      nextId += 1
      materialId.set(object.id, nextId)
      nextId += 1
    }
  }

  const objects: string[] = []
  for (const object of included) {
    if (visibleMeshes.has(object.id)) objects.push(geometryBlock(object, geometryId.get(object.id)!))
    objects.push(modelBlock(object, modelId.get(object.id)!, visibleMeshes.has(object.id)))
    if (visibleMeshes.has(object.id) && object.material) objects.push(materialBlock(object, materialId.get(object.id)!))
  }

  const connections: string[] = []
  for (const object of included) {
    const id = modelId.get(object.id)!
    const parent = object.parentId && modelId.has(object.parentId) ? modelId.get(object.parentId)! : 0
    connections.push(`\t\tC: "OO",${id},${parent}`)
    if (geometryId.has(object.id)) connections.push(`\t\tC: "OO",${geometryId.get(object.id)},${id}`)
    if (materialId.has(object.id)) connections.push(`\t\tC: "OO",${materialId.get(object.id)},${id}`)
  }

  const definitionCount = modelId.size + geometryId.size + materialId.size
  return `; FBX 7.4.0 project file
; Created by Fynix Studio
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
\tCreator: "Fynix Studio 0.4"
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "FrontAxis", "int", "Integer", "",2
\t\tP: "FrontAxisSign", "int", "Integer", "",1
\t\tP: "CoordAxis", "int", "Integer", "",0
\t\tP: "CoordAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t\tP: "OriginalUnitScaleFactor", "double", "Number", "",100
\t\tP: "AmbientColor", "ColorRGB", "Color", "",0,0,0
\t\tP: "DefaultCamera", "KString", "", "", "Producer Perspective"
\t}
}
Documents:  {
\tCount: 1
\tDocument: 1000, "", "Scene" {
\t\tRootNode: 0
\t}
}
References:  {
}
Definitions:  {
\tVersion: 100
\tCount: ${definitionCount}
\tObjectType: "Model" {
\t\tCount: ${modelId.size}
\t}
\tObjectType: "Geometry" {
\t\tCount: ${geometryId.size}
\t}
\tObjectType: "Material" {
\t\tCount: ${materialId.size}
\t}
}
Objects:  {
${objects.join('\n')}
}
Connections:  {
${connections.join('\n')}
}
`
}

function keepsNode(scene: SceneState, id: string, visibleMeshes: Set<string>) {
  if (visibleMeshes.has(id)) return true
  for (const meshId of visibleMeshes) {
    let parent = scene.objects[meshId]?.parentId
    while (parent) {
      if (parent === id) return true
      parent = scene.objects[parent]?.parentId ?? null
    }
  }
  return false
}

function geometryBlock(object: SceneObject, id: number) {
  const mesh = object.mesh ?? (object.geometry ? buildEditableMesh(object.geometry) : null)
  if (!mesh) return ''
  const vertices = mesh.positions.flatMap((position) => [fmt(position.x), fmt(position.y), fmt(position.z)])
  const polygon: number[] = []
  const normals: string[] = []
  mesh.faces.forEach((face, faceIndex) => {
    const normal = faceNormal(mesh, faceIndex)
    face.forEach((vertex, corner) => {
      polygon.push(corner === face.length - 1 ? ~vertex : vertex)
      normals.push(fmt(normal.x), fmt(normal.y), fmt(normal.z))
    })
  })
  const name = fbxName(object.name || object.id)
  return `\tGeometry: ${id}, "Geometry::${name}", "Mesh" {
\t\tVertices: ${vertices.join(',')}
\t\tPolygonVertexIndex: ${polygon.join(',')}
\t\tGeometryVersion: 124
\t\tLayerElementNormal: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "Direct"
\t\t\tNormals: ${normals.join(',')}
\t\t}
\t\tLayerElementMaterial: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "AllSame"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tMaterials: 0
\t\t}
\t\tLayer: 0 {
\t\t\tVersion: 100
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementNormal"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementMaterial"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t}
\t}`
}

function modelBlock(object: SceneObject, id: number, mesh: boolean) {
  const name = fbxName(object.name || object.id)
  const position = object.transform.position
  const rotation = object.transform.rotation
  const scale = object.transform.scale
  return `\tModel: ${id}, "Model::${name}", "${mesh ? 'Mesh' : 'Null'}" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "RotationActive", "bool", "", "",1
\t\t\tP: "InheritType", "enum", "", "",1
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${fmt(position.x)},${fmt(position.y)},${fmt(position.z)}
\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",${fmt(rotation.x)},${fmt(rotation.y)},${fmt(rotation.z)}
\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A",${fmt(scale.x)},${fmt(scale.y)},${fmt(scale.z)}
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}`
}

function materialBlock(object: SceneObject, id: number) {
  const material = object.material as MaterialProps
  const diffuse = rgb(material.color)
  const emissive = rgb(material.emissive)
  const specular = diffuse.map((channel) => fmt(channel * material.metalness))
  const shininess = fmt((1 - clamp01(material.roughness)) * 100)
  const opacity = fmt(clamp01(material.opacity))
  const name = fbxName(object.name || object.id)
  return `\tMaterial: ${id}, "Material::${name}", "" {
\t\tVersion: 102
\t\tShadingModel: "Phong"
\t\tMultiLayer: 0
\t\tProperties70:  {
\t\t\tP: "DiffuseColor", "Color", "", "A",${diffuse.map(fmt).join(',')}
\t\t\tP: "SpecularColor", "Color", "", "A",${specular.join(',')}
\t\t\tP: "EmissiveColor", "Color", "", "A",${emissive.map(fmt).join(',')}
\t\t\tP: "Shininess", "double", "Number", "",${shininess}
\t\t\tP: "Opacity", "double", "Number", "",${opacity}
\t\t\tP: "TransparencyFactor", "double", "Number", "",${fmt(1 - clamp01(material.opacity))}
\t\t}
\t}`
}

function keepsColor(channel: number) {
  return Math.min(1, Math.max(0, channel))
}

function rgb(hex: string): number[] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return [0.8, 0.8, 0.8]
  const value = Number.parseInt(match[1], 16)
  return [keepsColor(((value >> 16) & 255) / 255), keepsColor(((value >> 8) & 255) / 255), keepsColor((value & 255) / 255)]
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}

function fmt(value: number) {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.round(value * 1e6) / 1e6
  return String(rounded)
}

function fbxName(name: string) {
  return name.replace(/["\n\r]/g, ' ').trim() || 'Object'
}
