import { imageDimensionsFromDataUrl, REFERENCE_IMAGE_MAX_SIDE } from '../core/referenceImage.ts'
import { engine } from '../studio.ts'

const ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'

export function isReferenceImageFile(file: File) {
  const name = file.name.toLowerCase()
  return file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp' || name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.webp')
}

export function pickReferenceImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = ACCEPT
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

export async function addReferenceImageFromFile(file: File, facing: 'front' | 'top' | 'right' | 'perspective' = 'perspective') {
  if (!isReferenceImageFile(file)) return { ok: false, error: 'Use a PNG, JPG, or WebP image.' }
  const prepared = await prepareReferenceImage(file)
  return engine.execute('create_reference_image', {
    name: file.name.replace(/\.[^.]+$/, '') || 'Reference',
    dataUrl: prepared.dataUrl,
    width: prepared.width,
    height: prepared.height,
    mime: prepared.mime,
    facing,
  }, { source: 'human' })
}

export async function replaceReferenceImageFromFile(id: string, file: File) {
  if (!isReferenceImageFile(file)) return { ok: false, error: 'Use a PNG, JPG, or WebP image.' }
  const prepared = await prepareReferenceImage(file)
  return engine.execute('set_reference_image', {
    id,
    dataUrl: prepared.dataUrl,
    width: prepared.width,
    height: prepared.height,
    mime: prepared.mime,
    name: file.name,
  }, { source: 'human' })
}

export async function prepareReferenceImage(file: File) {
  const dataUrl = await readFileAsDataUrl(file)
  const dims = imageDimensionsFromDataUrl(dataUrl) ?? await readBitmapSize(dataUrl)
  if (!dims) throw new Error('Could not read that image.')
  const longSide = Math.max(dims.width, dims.height)
  if (longSide <= REFERENCE_IMAGE_MAX_SIDE) {
    return { dataUrl, width: dims.width, height: dims.height, mime: file.type || mimeFromName(file.name) }
  }
  const scale = REFERENCE_IMAGE_MAX_SIDE / longSide
  const width = Math.max(1, Math.round(dims.width * scale))
  const height = Math.max(1, Math.round(dims.height * scale))
  const resized = await resizeDataUrl(dataUrl, width, height, file.type || mimeFromName(file.name))
  return { dataUrl: resized, width, height, mime: file.type || mimeFromName(file.name) }
}

function mimeFromName(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Could not read that image.'))
    reader.readAsDataURL(file)
  })
}

function readBitmapSize(dataUrl: string) {
  return new Promise<{ width: number; height: number } | null>((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => resolve(null)
    image.src = dataUrl
  })
}

function resizeDataUrl(dataUrl: string, width: number, height: number, mime: string) {
  return new Promise<string>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        reject(new Error('Could not resize that image.'))
        return
      }
      context.drawImage(image, 0, 0, width, height)
      resolve(canvas.toDataURL(mime === 'image/jpeg' ? 'image/jpeg' : mime, 0.92))
    }
    image.onerror = () => reject(new Error('Could not resize that image.'))
    image.src = dataUrl
  })
}
