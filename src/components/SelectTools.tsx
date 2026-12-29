import { useEffect, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { loopSelectFromDrag } from '../core/loopSelect.ts'
import { marqueeObjectIds, marqueeSubElements, normalizeRect, worldPoint } from '../core/marquee.ts'
import { meshEdges, pickSubElement } from '../core/mesh.ts'
import { worldMatrix } from '../core/spatial.ts'
import type { SubElementKind, Vec3 } from '../core/types.ts'
import { clickSelectMode, marqueeSelectMode, selectThrough } from '../lib/selectMode.ts'
import { gizmoBlocksPicking, isOrbiting } from '../lib/interaction.ts'
import { isModelToolActive } from '../lib/modelToolSession.ts'
import { isRevolveActive } from '../lib/revolveSession.ts'
import { isExtruding } from '../lib/extrudeSession.ts'
import { isScaling } from '../lib/scaleSession.ts'
import { isTransformGestureActive } from '../lib/transformSession.ts'
import { isConstraining } from '../lib/constraintSession.ts'
import { marqueeAllowed, selectionBlocksMarquee } from '../core/marqueeGate.ts'
import { sampleVisible } from '../core/occlusion.ts'
import { engine } from '../studio.ts'

type DragState = {
  kind: 'marquee' | 'loop'
  start: { x: number; y: number }
  current: { x: number; y: number }
  hit: { objectId: string; kind: SubElementKind; index: number } | null
  preview: number[]
  previewScreen: Array<{ x: number; y: number }>
}

let drag: DragState | null = null
let gestureConsumed = false
let backgroundDrag = false
let backgroundStart: { x: number; y: number } | null = null
const listeners = new Set<() => void>()

export function takeSelectGesture() {
  const consumed = gestureConsumed
  gestureConsumed = false
  return consumed
}

function publish() {
  for (const listener of listeners) listener()
}

export function selectDragState() {
  return drag
}

export function subscribeSelectDrag(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function MarqueeOverlay() {
  const [state, setState] = useState(drag)
  useEffect(() => subscribeSelectDrag(() => setState(drag ? { ...drag, previewScreen: [...(drag.previewScreen ?? [])] } : null)), [])
  if (!state) return null
  if (state.kind === 'loop') {
    return (
      <svg data-loop-preview className="pointer-events-none absolute inset-0 z-20 h-full w-full">
        {state.previewScreen.map((point, index) => (
          <circle key={index} cx={point.x} cy={point.y} r="4" fill="#8ee0c6" />
        ))}
      </svg>
    )
  }
  const rect = normalizeRect(state.start, state.current)
  return (
    <div
      data-marquee
      className="pointer-events-none absolute z-20 border border-[#8ee0c6] bg-[#8ee0c6]/15"
      style={{ left: rect.x0, top: rect.y0, width: Math.max(1, rect.x1 - rect.x0), height: Math.max(1, rect.y1 - rect.y0) }}
    />
  )
}

export function SelectLayer() {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  const raycaster = useRef(new THREE.Raycaster())

  useEffect(() => {
    const canvas = gl.domElement
    const project = (point: Vec3) => {
      const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
      return { x: (projected.x * 0.5 + 0.5) * size.width, y: (-projected.y * 0.5 + 0.5) * size.height }
    }
    const projectClip = (point: Vec3) => {
      const clip = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
      const view = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse)
      const projected = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
      void clip
      void view
      return { x: projected.x, y: projected.y, z: projected.z, w: projected.w }
    }
    const cameraInfo = () => ({
      origin: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      project,
      projectClip,
    })
    const visible = (point: Vec3, objectId: string) => {
      const origin = { x: camera.position.x, y: camera.position.y, z: camera.position.z }
      return sampleVisible(engine.getScene(), origin, point, objectId)
    }
    const pointer = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const pickObject = (event: PointerEvent) => {
      const point = pointer(event)
      const ndc = new THREE.Vector2((point.x / size.width) * 2 - 1, -(point.y / size.height) * 2 + 1)
      raycaster.current.setFromCamera(ndc, camera)
      const scene = engine.getScene()
      let best: { id: string; distance: number } | null = null
      for (const object of Object.values(scene.objects)) {
        if (object.kind === 'image' && object.image && object.visible && !object.locked) {
          const matrix = worldMatrix(scene, object.id)
          const longSide = 2
          const width = object.image.width >= object.image.height ? longSide : longSide * (object.image.width / Math.max(1, object.image.height))
          const height = object.image.height > object.image.width ? longSide : longSide * (object.image.height / Math.max(1, object.image.width))
          const corners = [
            new THREE.Vector3(-width / 2, -height / 2, 0).applyMatrix4(matrix),
            new THREE.Vector3(width / 2, -height / 2, 0).applyMatrix4(matrix),
            new THREE.Vector3(width / 2, height / 2, 0).applyMatrix4(matrix),
            new THREE.Vector3(-width / 2, height / 2, 0).applyMatrix4(matrix),
          ]
          const hit = raycaster.current.ray.intersectTriangle(corners[0], corners[1], corners[2], false, new THREE.Vector3())
            ?? raycaster.current.ray.intersectTriangle(corners[0], corners[2], corners[3], false, new THREE.Vector3())
          if (hit) {
            const distance = hit.distanceTo(raycaster.current.ray.origin)
            if (!best || distance < best.distance) best = { id: object.id, distance }
          }
          continue
        }
        if (object.kind !== 'mesh' || !object.mesh || !object.visible) continue
        const matrix = worldMatrix(scene, object.id)
        for (const face of object.mesh.faces) {
          if (face.length < 3) continue
          for (let i = 1; i < face.length - 1; i += 1) {
            const a = object.mesh.positions[face[0]]
            const b = object.mesh.positions[face[i]]
            const c = object.mesh.positions[face[i + 1]]
            const va = new THREE.Vector3(a.x, a.y, a.z).applyMatrix4(matrix)
            const vb = new THREE.Vector3(b.x, b.y, b.z).applyMatrix4(matrix)
            const vc = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(matrix)
            const hit = raycaster.current.ray.intersectTriangle(va, vb, vc, false, new THREE.Vector3())
            if (!hit) continue
            const distance = hit.distanceTo(raycaster.current.ray.origin)
            if (!best || distance < best.distance) best = { id: object.id, distance }
          }
        }
        for (const wire of object.mesh.wires ?? []) {
          for (let i = 0; i < wire.length - 1; i += 1) {
            const a = object.mesh.positions[wire[i]]
            const b = object.mesh.positions[wire[i + 1]]
            const va = new THREE.Vector3(a.x, a.y, a.z).applyMatrix4(matrix)
            const vb = new THREE.Vector3(b.x, b.y, b.z).applyMatrix4(matrix)
            const closest = new THREE.Vector3()
            const dist = raycaster.current.ray.distanceSqToSegment(va, vb, undefined, closest)
            if (dist < 0.01) {
              const distance = closest.distanceTo(raycaster.current.ray.origin)
              if (!best || distance < best.distance) best = { id: object.id, distance }
            }
          }
        }
      }
      return best
    }
    const pickEdit = (event: PointerEvent) => {
      const view = engine.getView()
      const id = view.editTargetId
      const object = id ? engine.getScene().objects[id] : undefined
      if (!id || !object?.mesh) return null
      const point = pointer(event)
      const ndc = new THREE.Vector2((point.x / size.width) * 2 - 1, -(point.y / size.height) * 2 + 1)
      raycaster.current.setFromCamera(ndc, camera)
      const matrix = worldMatrix(engine.getScene(), id)
      const mode = view.selectionMode === 'vertex' || view.selectionMode === 'edge' || view.selectionMode === 'face' ? view.selectionMode : 'face'
      const hit = pickSubElement({
        mesh: object.mesh,
        localToWorld: (item) => {
          const world = new THREE.Vector3(item.x, item.y, item.z).applyMatrix4(matrix)
          return { x: world.x, y: world.y, z: world.z }
        },
        worldToScreen: (item) => project(item) ?? { x: 0, y: 0 },
        rayOrigin: { x: raycaster.current.ray.origin.x, y: raycaster.current.ray.origin.y, z: raycaster.current.ray.origin.z },
        rayDirection: { x: raycaster.current.ray.direction.x, y: raycaster.current.ray.direction.y, z: raycaster.current.ray.direction.z },
        pointer: point,
        mode,
      })
      return hit ? { objectId: id, kind: hit.kind, index: hit.index } : null
    }

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || isOrbiting() || gizmoBlocksPicking() || isModelToolActive() || isRevolveActive()) return
      if (engine.getView().editorMode === 'draw') return
      const view = engine.getView()
      const scene = engine.getScene()
      const canMarquee = marqueeAllowed({
        editorMode: view.editorMode,
        selectTool: view.selectTool === 'loop' ? 'loop' : 'click',
        selectArmed: view.selectArmed,
        hasSelection: selectionBlocksMarquee(view.editorMode, scene.selection.length, (scene.subSelections ?? []).length),
        modelToolActive: isModelToolActive(),
        extruding: isExtruding(),
        scaling: isScaling(),
        transforming: isTransformGestureActive(),
        revolving: isRevolveActive(),
        constraining: isConstraining(),
      })
      const start = pointer(event)
      const editHit = view.editorMode === 'edit' ? pickEdit(event) : null
      const objectHit = view.editorMode === 'object' ? pickObject(event) : null
      const loop = view.selectTool === 'loop' || event.altKey
      if (loop && editHit && view.editorMode === 'edit') {
        drag = { kind: 'loop', start, current: start, hit: editHit, preview: [editHit.index], previewScreen: [] }
        publish()
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const empty = view.editorMode === 'edit' ? !editHit : !objectHit
      backgroundStart = empty ? start : null
      backgroundDrag = false
      if (canMarquee && empty) {
        drag = { kind: 'marquee', start, current: start, hit: null, preview: [], previewScreen: [] }
        publish()
      }
    }
    const onMove = (event: PointerEvent) => {
      if (backgroundStart && !drag) {
        const current = pointer(event)
        if (Math.hypot(current.x - backgroundStart.x, current.y - backgroundStart.y) >= 4) backgroundDrag = true
      }
      if (!drag) return
      drag = { ...drag, current: pointer(event) }
      if (drag.kind === 'loop' && drag.hit) {
        const object = engine.getScene().objects[drag.hit.objectId]
        if (object?.mesh) {
          const result = loopSelectFromDrag(
            object.mesh,
            drag.hit.kind,
            drag.hit.index,
            { x: drag.current.x - drag.start.x, y: drag.current.y - drag.start.y },
            (point) => project(worldPoint(engine.getScene(), drag!.hit!.objectId, point)),
          )
          const previewScreen = result.indices.map((index) => {
            if (result.kind === 'face') {
              const face = object.mesh!.faces[index]
              const center = face.reduce((sum, vertex) => {
                const point = object.mesh!.positions[vertex]
                return { x: sum.x + point.x / face.length, y: sum.y + point.y / face.length, z: sum.z + point.z / face.length }
              }, { x: 0, y: 0, z: 0 })
              return project(worldPoint(engine.getScene(), object.id, center))
            }
            const edge = meshEdges(object.mesh!)[index]
            const a = object.mesh!.positions[edge.a]
            const b = object.mesh!.positions[edge.b]
            return project(worldPoint(engine.getScene(), object.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }))
          }).filter((point): point is { x: number; y: number } => point != null)
          drag = { ...drag, preview: result.indices, previewScreen }
        }
      }
      publish()
    }
    const onUp = (event: PointerEvent) => {
      if (backgroundDrag) gestureConsumed = true
      backgroundDrag = false
      backgroundStart = null
      if (!drag) return
      const current = drag
      drag = null
      gestureConsumed = true
      publish()
      const moved = Math.hypot(current.current.x - current.start.x, current.current.y - current.start.y)
      if (current.kind === 'loop' && current.hit) {
        const mode = event.ctrlKey || event.metaKey ? 'add' : 'replace'
        engine.execute('select_sub_element', { id: current.hit.objectId, kind: current.hit.kind, indices: current.preview, mode }, { source: 'human' })
        return
      }
      if (moved < 4) {
        if (engine.getView().editorMode === 'object') {
          const hit = pickObject(event)
          if (!hit) engine.execute('select_object', { mode: 'clear' }, { source: 'human' })
          else engine.execute('select_object', { id: hit.id, mode: clickSelectMode(event) }, { source: 'human' })
        } else if (!pickEdit(event)) {
          engine.execute('select_object', { mode: 'clear' }, { source: 'human' })
        }
        return
      }
      const rect = normalizeRect(current.start, current.current)
      const through = selectThrough(event)
      const mode = marqueeSelectMode(event)
      const view = engine.getView()
      const cam = cameraInfo()
      if (view.editorMode === 'object') {
        const ids = marqueeObjectIds(engine.getScene(), rect, project, visible, through, cam)
        engine.execute('select_object', { ids, mode }, { source: 'human' })
        return
      }
      const id = view.editTargetId
      if (!id) return
      const kind = view.selectionMode === 'vertex' || view.selectionMode === 'edge' || view.selectionMode === 'face' ? view.selectionMode : 'face'
      const indices = marqueeSubElements(engine.getScene(), id, kind, rect, project, visible, through, cam)
      engine.execute('select_sub_element', { id, kind, indices, mode }, { source: 'human' })
    }
    canvas.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      canvas.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [camera, gl, size])

  return null
}
