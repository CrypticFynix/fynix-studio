import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { measureConstraint, targetCentroid, type ConstraintTarget } from '../core/constraint.ts'
import { listedSubSelections } from '../core/selection.ts'
import { collectSelectionVertices, pickSubElement } from '../core/mesh.ts'
import { planarNormal, type ScaleMode } from '../core/scaleSelection.ts'
import { worldMatrix } from '../core/spatial.ts'
import type { Vec3 } from '../core/types.ts'
import {
  armConstraint,
  cancelConstraint,
  constraintState,
  isConstraining,
  setConstraintAnchor,
  setConstraintPair,
  subscribeConstraint,
} from '../lib/constraintSession.ts'
import { clearConstraintPreview, previewConstraintDistance } from '../lib/constraintPreview.ts'
import { getNode, setDragging } from '../lib/nodes.ts'
import { pushLiveMesh, restoreLiveMesh } from '../lib/liveMesh.ts'
import {
  armScale,
  cancelScale,
  finishScale,
  isScaling,
  noteScaleDrag,
  scaleState,
  subscribeScale,
  toggleScaleLock,
} from '../lib/scaleSession.ts'
import { ignoreRaycast } from '../lib/interaction.ts'
import { engine } from '../studio.ts'

export function beginConstraintTool() {
  const scene = engine.getScene()
  const view = engine.getView()
  const subs = listedSubSelections(scene)
  if (subs.length >= 2) {
    const first = toTarget(subs[subs.length - 2])
    const second = toTarget(subs[subs.length - 1])
    armConstraint({ first, second, distance: safeDistance(first, second) })
    return
  }
  if (view.editorMode === 'object' && scene.selection.length >= 2) {
    const ids = scene.selection
    const first = { objectId: ids[ids.length - 2], kind: 'object' as const, index: 0 }
    const second = { objectId: ids[ids.length - 1], kind: 'object' as const, index: 0 }
    armConstraint({ first, second, distance: safeDistance(first, second) })
    return
  }
  armConstraint()
}

export function beginScaleTool() {
  engine.execute('set_transform_mode', { mode: 'scale' }, { source: 'human' })
  if (engine.getView().editorMode === 'draw') return
  const scene = engine.getScene()
  if (engine.getView().editorMode === 'object' && scene.selection.length === 0) return
  if (engine.getView().editorMode === 'edit' && listedSubSelections(scene).length === 0) return
  armScale()
}

export function confirmActiveScale() {
  const current = scaleState()
  if (!current.active || !current.dragging) return false
  const mode = current.lock ?? current.mode
  engine.execute('scale_selection', { factor: current.factor, mode }, { source: 'human' })
  const scene = engine.getScene()
  for (const id of scene.selection) {
    restoreLiveMesh(id)
    setDragging(id, false)
  }
  finishScale()
  engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
  return true
}

export function ConstraintLayer() {
  const phase = useSyncExternalStore(subscribeConstraint, () => constraintState().phase)
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  const line = useMemo(() => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3))
    const material = new THREE.LineBasicMaterial({ color: '#f2d7a4', depthTest: false, transparent: true })
    const object = new THREE.Line(geometry, material)
    object.frustumCulled = false
    object.renderOrder = 40
    object.raycast = ignoreRaycast
    object.visible = false
    return object
  }, [])

  useEffect(() => {
    if (phase === 'idle') return
    const onDown = (event: PointerEvent) => {
      if (constraintState().phase !== 'pick' || event.button !== 0) return
      const target = pickTarget(event, camera, gl.domElement, size)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      const current = constraintState()
      if (!current.first) {
        setConstraintAnchor(target)
        return
      }
      if (sameTarget(current.first, target)) return
      setConstraintPair(current.first, target, safeDistance(current.first, target))
    }
    gl.domElement.addEventListener('pointerdown', onDown, true)
    return () => gl.domElement.removeEventListener('pointerdown', onDown, true)
  }, [camera, gl, phase, size])

  useEffect(() => {
    let frame = 0
    const tick = () => {
      const current = constraintState()
      const visible = current.first && current.second
      line.visible = Boolean(visible)
      if (current.first && current.second) {
        const a = anchorPoint(current.first)
        const b = anchorPoint(current.second)
        const position = line.geometry.getAttribute('position') as THREE.BufferAttribute
        position.setXYZ(0, a.x, a.y, a.z)
        position.setXYZ(1, b.x, b.y, b.z)
        position.needsUpdate = true
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [line])

  return <primitive object={line} />
}

export function ConstraintPanel() {
  const current = useSyncExternalStore(subscribeConstraint, constraintState)
  const phase = current.phase
  const distance = current.distance
  useEffect(() => {
    if (phase === 'idle') clearConstraintPreview()
  }, [phase])
  if (phase === 'idle') return null
  return (
    <form
      className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#f2d7a4]/40 bg-[#1a140c]/95 px-3 py-1.5 text-[12px] text-[#f2d7a4] shadow-lg"
      onSubmit={(event) => {
        event.preventDefault()
        const current = constraintState()
        if (!current.first || !current.second) return
        const input = new FormData(event.currentTarget).get('distance')
        const value = Number(input)
        if (!(value > 0)) return
        clearConstraintPreview()
        engine.execute('set_constraint_distance', { first: current.first, second: current.second, distance: value }, { source: 'human' })
        cancelConstraint()
      }}
    >
      <span>{phase === 'pick' ? (current.first ? 'Second element' : 'First element') : 'Distance'}</span>
      {phase === 'input' && (
        <input
          name="distance"
          autoFocus
          defaultValue={roundDistance(distance)}
          className="w-24 rounded bg-black/40 px-2 py-0.5 font-mono text-white outline-none"
          onChange={(event) => {
            const value = Number(event.currentTarget.value)
            if (value > 0) previewConstraintDistance(value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              clearConstraintPreview()
              cancelConstraint()
            }
          }}
        />
      )}
      <span className="text-[10px] tracking-wide text-[#d9c7a4]">{phase === 'input' ? 'Enter applies · Esc cancels' : 'Click an element'}</span>
    </form>
  )
}

export function ScaleLayer() {
  const active = useSyncExternalStore(subscribeScale, () => scaleState().active)
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)

  useEffect(() => {
    if (!active) return
    const prepared = prepareScale(camera, gl.domElement, size)
    if (!prepared) {
      cancelScale()
      return
    }
    const onMove = (event: PointerEvent) => {
      const current = scaleState()
      if (!current.active) return
      const radius = Math.max(Math.hypot(event.clientX - prepared.pivotScreen.x, event.clientY - prepared.pivotScreen.y), 12)
      const factor = radius / prepared.startRadius
      const mode = current.lock ?? prepared.baseMode
      noteScaleDrag({ factor, mode, label: scaleLabel(current.lock, prepared.baseMode), pivot: prepared.pivot })
      previewScale(prepared, current.lock ?? prepared.baseMode, factor)
    }
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !scaleState().dragging) return
      event.preventDefault()
      event.stopPropagation()
      confirmActiveScale()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
      if (prepared.edit) {
        restoreLiveMesh(prepared.edit.id)
        setDragging(prepared.edit.id, false)
      }
      for (const id of prepared.objects) {
        setDragging(id, false)
        const node = getNode(id)
        const transform = engine.getScene().objects[id]?.transform
        if (!node || !transform) continue
        node.position.set(transform.position.x, transform.position.y, transform.position.z)
        node.rotation.set(
          THREE.MathUtils.degToRad(transform.rotation.x),
          THREE.MathUtils.degToRad(transform.rotation.y),
          THREE.MathUtils.degToRad(transform.rotation.z),
        )
        node.scale.set(transform.scale.x, transform.scale.y, transform.scale.z)
      }
    }
  }, [active, camera, gl, size])

  return null
}

export function ScalePanel() {
  const active = useSyncExternalStore(subscribeScale, () => scaleState().active)
  const factor = useSyncExternalStore(subscribeScale, () => scaleState().factor)
  const label = useSyncExternalStore(subscribeScale, () => scaleState().label)
  if (!active) return null
  return (
    <div className="pointer-events-none absolute top-16 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#8ee0c6]/40 bg-[#10241c]/90 px-3 py-1.5 font-mono text-[12px] text-[#d7efe4] shadow-lg">
      {label} {factor.toFixed(2)}× · click or Enter confirms · X Y Z lock an axis · Esc cancels
    </div>
  )
}

export function onScaleKey(key: string) {
  if (!isScaling()) return false
  const lower = key.toLowerCase()
  if (lower === 'x' || lower === 'y' || lower === 'z') {
    toggleScaleLock(lower)
    return true
  }
  if (key === 'Backspace' || key === '-' || key === '.' || /^[0-9]$/.test(key) || key === 'Enter') {
    return noteScaleTyped(key)
  }
  return false
}

let scaleTyped = ''
function noteScaleTyped(key: string) {
  if (key === 'Enter') {
    const value = Number(scaleTyped)
    scaleTyped = ''
    if (Number.isFinite(value)) noteScaleDrag({ factor: value, dragging: true })
    return true
  }
  if (key === 'Backspace') scaleTyped = scaleTyped.slice(0, -1)
  else scaleTyped += key
  const value = Number(scaleTyped)
  if (Number.isFinite(value)) noteScaleDrag({ factor: value, dragging: true, label: `Scale ${scaleTyped}` })
  return true
}

type PreparedScale = {
  baseMode: ScaleMode
  normal: Vec3 | null
  pivot: Vec3
  pivotScreen: { x: number; y: number }
  startRadius: number
  edit: { id: string; indices: number[]; basePositions: Vec3[] } | null
  objects: string[]
}

function prepareScale(camera: THREE.Camera, dom: HTMLCanvasElement, size: { width: number; height: number }): PreparedScale | null {
  const scene = engine.getScene()
  const view = engine.getView()
  const worldPoints: Vec3[] = []
  let edit: PreparedScale['edit'] = null
  let objects: string[] = []
  if (view.editorMode === 'edit') {
    const items = listedSubSelections(scene)
    if (items.length === 0 || items.some((item) => item.objectId !== items[0].objectId)) return null
    const object = scene.objects[items[0].objectId]
    if (!object?.mesh) return null
    const indices = collectSelectionVertices(object.mesh, items)
    const matrix = worldMatrix(scene, object.id)
    for (const index of indices) {
      const point = object.mesh.positions[index]
      const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
      worldPoints.push({ x: next.x, y: next.y, z: next.z })
    }
    edit = { id: object.id, indices, basePositions: object.mesh.positions.map((position) => ({ ...position })) }
    setDragging(object.id, true)
  } else {
    objects = scene.selection.filter((id) => scene.objects[id]?.mesh)
    for (const id of objects) {
      const mesh = scene.objects[id].mesh!
      const matrix = worldMatrix(scene, id)
      for (const point of mesh.positions) {
        const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
        worldPoints.push({ x: next.x, y: next.y, z: next.z })
      }
      setDragging(id, true)
    }
  }
  if (worldPoints.length === 0) return null
  const pivot = worldPoints.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y, z: sum.z + point.z }), { x: 0, y: 0, z: 0 })
  pivot.x /= worldPoints.length
  pivot.y /= worldPoints.length
  pivot.z /= worldPoints.length
  const normal = planarNormal(worldPoints, 1e-3)
  const baseMode: ScaleMode = normal ? 'planar' : 'uniform'
  const pivotScreen = project(camera, dom, size, pivot)
  const pointer = lastPointer.x === 0 && lastPointer.y === 0 ? pivotScreen : lastPointer
  noteScaleDrag({ factor: 1, mode: baseMode, label: scaleLabel(null, baseMode), pivot, dragging: false })
  return {
    baseMode,
    normal,
    pivot,
    pivotScreen,
    startRadius: Math.max(Math.hypot(pointer.x - pivotScreen.x, pointer.y - pivotScreen.y), 24),
    edit,
    objects,
  }
}

function previewScale(prepared: PreparedScale, mode: ScaleMode, factor: number) {
  if (prepared.edit) {
    const object = engine.getScene().objects[prepared.edit.id]
    if (!object?.mesh) return
    const world = worldMatrix(engine.getScene(), prepared.edit.id)
    const inverse = world.clone().invert()
    const positions = prepared.edit.basePositions.map((position) => ({ ...position }))
    const selected = new Set(prepared.edit.indices)
    for (const index of prepared.edit.indices) {
      const base = prepared.edit.basePositions[index]
      const point = new THREE.Vector3(base.x, base.y, base.z).applyMatrix4(world)
      const scaled = scaleAround(point, prepared.pivot, factor, mode, prepared.normal)
      const local = new THREE.Vector3(scaled.x, scaled.y, scaled.z).applyMatrix4(inverse)
      positions[index] = { x: local.x, y: local.y, z: local.z }
    }
    for (let index = 0; index < positions.length; index += 1) {
      if (!selected.has(index)) positions[index] = { ...prepared.edit.basePositions[index] }
    }
    pushLiveMesh(prepared.edit.id, { ...object.mesh, positions, edited: true })
    return
  }
  for (const id of prepared.objects) {
    const node = getNode(id)
    const mesh = engine.getScene().objects[id]?.mesh
    if (!node || !mesh) continue
    const base = worldMatrix(engine.getScene(), id)
    const linear = linearScale(mode, factor, prepared.normal)
    const moved = new THREE.Matrix4()
      .makeTranslation(prepared.pivot.x, prepared.pivot.y, prepared.pivot.z)
      .multiply(linear)
      .multiply(new THREE.Matrix4().makeTranslation(-prepared.pivot.x, -prepared.pivot.y, -prepared.pivot.z))
      .multiply(base)
    const parent = node.parent
    parent?.updateWorldMatrix(true, false)
    const local = parent ? parent.matrixWorld.clone().invert().multiply(moved) : moved
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    local.decompose(position, quaternion, scale)
    node.position.copy(position)
    node.quaternion.copy(quaternion)
    node.scale.copy(scale)
  }
}

function linearScale(mode: ScaleMode, factor: number, normal: Vec3 | null) {
  const safe = Math.min(50, Math.max(0.02, factor))
  if (mode === 'x') return new THREE.Matrix4().makeScale(safe, 1, 1)
  if (mode === 'y') return new THREE.Matrix4().makeScale(1, safe, 1)
  if (mode === 'z') return new THREE.Matrix4().makeScale(1, 1, safe)
  if (mode === 'planar' && normal) {
    const n = new THREE.Vector3(normal.x, normal.y, normal.z).normalize()
    const hint = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    const u = new THREE.Vector3().crossVectors(hint, n).normalize()
    const v = new THREE.Vector3().crossVectors(n, u).normalize()
    const basis = new THREE.Matrix4().makeBasis(u, v, n)
    return basis.clone().multiply(new THREE.Matrix4().makeScale(safe, safe, 1)).multiply(basis.clone().invert())
  }
  return new THREE.Matrix4().makeScale(safe, safe, safe)
}

function scaleAround(point: THREE.Vector3, pivot: Vec3, factor: number, mode: ScaleMode, normal: Vec3 | null) {
  const offset = { x: point.x - pivot.x, y: point.y - pivot.y, z: point.z - pivot.z }
  const safe = Math.min(50, Math.max(0.02, factor))
  if (mode === 'x' || mode === 'y' || mode === 'z') {
    const next = { ...offset, [mode]: offset[mode] * safe }
    return { x: pivot.x + next.x, y: pivot.y + next.y, z: pivot.z + next.z }
  }
  if (mode === 'planar' && normal) {
    const along = offset.x * normal.x + offset.y * normal.y + offset.z * normal.z
    return {
      x: pivot.x + normal.x * along + (offset.x - normal.x * along) * safe,
      y: pivot.y + normal.y * along + (offset.y - normal.y * along) * safe,
      z: pivot.z + normal.z * along + (offset.z - normal.z * along) * safe,
    }
  }
  return { x: pivot.x + offset.x * safe, y: pivot.y + offset.y * safe, z: pivot.z + offset.z * safe }
}

function scaleLabel(lock: 'x' | 'y' | 'z' | null, base: ScaleMode) {
  if (lock) return `Scale ${lock.toUpperCase()}`
  return base === 'planar' ? 'Scale in plane' : 'Scale uniform'
}

const lastPointer = { x: 0, y: 0 }

if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (event) => {
    lastPointer.x = event.clientX
    lastPointer.y = event.clientY
  })
}

function project(camera: THREE.Camera, dom: HTMLCanvasElement, size: { width: number; height: number }, point: Vec3) {
  const vector = new THREE.Vector3(point.x, point.y, point.z).project(camera)
  const rect = dom.getBoundingClientRect()
  return {
    x: rect.left + (vector.x * 0.5 + 0.5) * size.width,
    y: rect.top + (-vector.y * 0.5 + 0.5) * size.height,
  }
}

function roundDistance(value: number) {
  return String(Math.round(value * 1000) / 1000)
}

function toTarget(item: { objectId: string; kind: 'vertex' | 'edge' | 'face'; index: number }): ConstraintTarget {
  return { objectId: item.objectId, kind: item.kind, index: item.index }
}

function sameTarget(a: ConstraintTarget, b: ConstraintTarget) {
  return a.objectId === b.objectId && a.kind === b.kind && a.index === b.index
}

function safeDistance(first: ConstraintTarget, second: ConstraintTarget) {
  try {
    return measureConstraint(engine.getScene(), first, second, 1).distance || 1
  } catch {
    return 1
  }
}

function anchorPoint(target: ConstraintTarget): Vec3 {
  try {
    return targetCentroid(engine.getScene(), target)
  } catch {
    return { x: 0, y: 0, z: 0 }
  }
}

function pickTarget(event: PointerEvent, camera: THREE.Camera, dom: HTMLCanvasElement, size: { width: number; height: number }): ConstraintTarget | null {
  const rect = dom.getBoundingClientRect()
  const pointer = {
    x: ((event.clientX - rect.left) / Math.max(rect.width, 1)) * size.width,
    y: ((event.clientY - rect.top) / Math.max(rect.height, 1)) * size.height,
  }
  const ndc = new THREE.Vector2((pointer.x / size.width) * 2 - 1, -(pointer.y / size.height) * 2 + 1)
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(ndc, camera)
  const scene = engine.getScene()
  let best: { target: ConstraintTarget; distance: number } | null = null
  for (const object of Object.values(scene.objects)) {
    if (!object.mesh || !object.visible) continue
    const node = getNode(object.id)
    if (!node) continue
    node.updateWorldMatrix(true, false)
    const matrix = node.matrixWorld
    const hit = pickSubElement({
      mesh: object.mesh,
      localToWorld: (point) => {
        const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
        return { x: next.x, y: next.y, z: next.z }
      },
      worldToScreen: (point) => {
        const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
        return { x: (projected.x * 0.5 + 0.5) * size.width, y: (-projected.y * 0.5 + 0.5) * size.height }
      },
      rayOrigin: { x: raycaster.ray.origin.x, y: raycaster.ray.origin.y, z: raycaster.ray.origin.z },
      rayDirection: { x: raycaster.ray.direction.x, y: raycaster.ray.direction.y, z: raycaster.ray.direction.z },
      pointer,
      mode: 'auto',
    })
    if (!hit) continue
    const world = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z).applyMatrix4(matrix)
    const distance = world.distanceTo(raycaster.ray.origin)
    const target: ConstraintTarget = { objectId: object.id, kind: hit.kind, index: hit.index }
    if (!best || distance < best.distance) best = { target, distance }
  }
  return best?.target ?? null
}

export function constraintIsActive() {
  return isConstraining()
}
