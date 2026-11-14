import * as THREE from 'three'
import type { ImageMap, MaterialProps, ViewMode } from './types.ts'

const images = new Map<string, THREE.Texture>()

function sharedTexture(image: ImageMap, colorSpace: THREE.ColorSpace) {
  const key = `${colorSpace}:${image.dataUrl}`
  const cached = images.get(key)
  if (cached) return cached
  const texture = new THREE.Texture()
  const element = new Image()
  element.onload = () => {
    texture.image = element
    texture.needsUpdate = true
  }
  element.src = image.dataUrl
  texture.colorSpace = colorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  images.set(key, texture)
  return texture
}

function mappedTexture(image: ImageMap, material: MaterialProps, color: boolean) {
  const texture = sharedTexture(image, color ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace).clone()
  const uv = material.uv ?? { repeat: 1, offsetU: 0, offsetV: 0, rotation: 0 }
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(uv.repeat, uv.repeat)
  texture.offset.set(uv.offsetU, uv.offsetV)
  texture.rotation = THREE.MathUtils.degToRad(uv.rotation)
  texture.center.set(0.5, 0.5)
  texture.needsUpdate = true
  return texture
}

export function createSurfaceMaterials(slots: Array<MaterialProps | null>, fallback: MaterialProps, viewMode: ViewMode, selected: boolean, hovered: boolean) {
  const list = (slots.length > 0 ? slots : [null]).map((slot) => slot ?? fallback)
  return list.map((material) => {
    const albedo = material.maps?.albedo ? mappedTexture(material.maps.albedo, material, true) : null
    const common = {
      color: material.color,
      opacity: material.opacity,
      transparent: material.opacity < 0.999,
      depthWrite: material.opacity > 0.95,
      side: THREE.DoubleSide,
      shadowSide: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      map: albedo,
    }
    if (viewMode !== 'rendered') {
      return new THREE.MeshBasicMaterial(common)
    }
    const standard = new THREE.MeshStandardMaterial({
      ...common,
      roughness: material.roughness,
      metalness: material.metalness,
      wireframe: material.wireframe,
      emissive: material.emissive,
      emissiveIntensity: material.emissiveIntensity + (selected ? 0.05 : 0) + (hovered ? 0.08 : 0),
    })
    if (material.maps?.normal) {
      standard.normalMap = mappedTexture(material.maps.normal, material, false)
      const scale = material.normalScale ?? 1
      standard.normalScale = new THREE.Vector2(scale, scale)
    }
    if (material.maps?.roughness) standard.roughnessMap = mappedTexture(material.maps.roughness, material, false)
    if (material.maps?.metalness) standard.metalnessMap = mappedTexture(material.maps.metalness, material, false)
    if (material.maps?.ao) {
      standard.aoMap = mappedTexture(material.maps.ao, material, false)
      standard.aoMapIntensity = material.aoIntensity ?? 1
    }
    if (material.maps?.height) {
      standard.bumpMap = mappedTexture(material.maps.height, material, false)
      standard.bumpScale = material.bumpScale ?? 0.05
    }
    return standard
  })
}

export function disposeSurfaceMaterials(materials: THREE.Material[]) {
  for (const material of materials) {
    const maps = material as THREE.MeshStandardMaterial
    for (const map of [maps.map, maps.normalMap, maps.roughnessMap, maps.metalnessMap, maps.aoMap, maps.bumpMap]) {
      map?.dispose()
    }
    material.dispose()
  }
}
