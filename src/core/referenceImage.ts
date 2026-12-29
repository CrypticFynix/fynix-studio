import { fail } from './errors.ts'
import type { ReferenceImage, Vec3 } from './types.ts'

export const REFERENCE_IMAGE_MAX_SIDE = 4096
export const REFERENCE_IMAGE_DEFAULT_SIZE = 2
export const REFERENCE_IMAGE_DEFAULT_OPACITY = 0.5

export type ImageFacing = 'front' | 'top' | 'right' | 'perspective'

const DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i

export function parseImageDataUrl(value: unknown): { dataUrl: string; mime: string } {
  if (typeof value !== 'string' || !DATA_URL.test(value)) fail('Reference images must be a PNG, JPEG, or WebP data URL.')
  const mime = value.slice(5, value.indexOf(';')).replace('image/jpg', 'image/jpeg')
  if (value.length > 12_000_000) fail('That image is too large. Use a picture under about 8 MB.')
  return { dataUrl: value, mime }
}

export function imageDimensionsFromDataUrl(dataUrl: string): { width: number; height: number } | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return null
  let binary: string
  try {
    binary = atob(dataUrl.slice(comma + 1).replace(/\s+/g, ''))
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return imageDimensionsFromBytes(bytes)
}

export function imageDimensionsFromBytes(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = readU32(bytes, 16)
    const height = readU32(bytes, 20)
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      const size = (bytes[offset + 2] << 8) | bytes[offset + 3]
      if (marker >= 0xc0 && marker <= 0xc3) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6]
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8]
        return width > 0 && height > 0 ? { width, height } : null
      }
      offset += 2 + size
    }
  }
  if (bytes.length >= 30 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58 && bytes.length >= 30) {
      const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16)
      const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16)
      return { width, height }
    }
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x20 && bytes.length >= 30) {
      const width = bytes[26] | (bytes[27] << 8)
      const height = bytes[28] | (bytes[29] << 8)
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x4c && bytes.length >= 25) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >> 14) & 0x3fff) + 1
      return { width, height }
    }
  }
  return null
}

export function planeSize(width: number, height: number, longSide = REFERENCE_IMAGE_DEFAULT_SIZE) {
  const safeW = Math.max(1, width)
  const safeH = Math.max(1, height)
  if (safeW >= safeH) return { width: longSide, height: longSide * (safeH / safeW) }
  return { width: longSide * (safeW / safeH), height: longSide }
}

export function facingRotation(facing: ImageFacing): Vec3 {
  if (facing === 'top') return { x: -90, y: 0, z: 0 }
  if (facing === 'right') return { x: 0, y: 90, z: 0 }
  return { x: 0, y: 0, z: 0 }
}

export function defaultImageParams(input: {
  name: string
  mime: string
  dataUrl: string
  width: number
  height: number
}): ReferenceImage {
  return {
    name: input.name,
    mime: input.mime,
    dataUrl: input.dataUrl,
    width: input.width,
    height: input.height,
    opacity: REFERENCE_IMAGE_DEFAULT_OPACITY,
    inFront: false,
    flipped: false,
  }
}

export function uniformScaleValue(previous: Vec3, next: Vec3): number {
  const dx = Math.abs(next.x - previous.x)
  const dy = Math.abs(next.y - previous.y)
  const dz = Math.abs(next.z - previous.z)
  if (dx >= dy && dx >= dz) return next.x
  if (dy >= dx && dy >= dz) return next.y
  return next.z
}

function readU32(bytes: Uint8Array, offset: number) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}
