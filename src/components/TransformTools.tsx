import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { appendTypedChar, lockedRotation, lockedTranslation, parseTypedNumber, pointerAngle, rotateDelta, snapAngle } from '../core/transformGesture.ts'
import { worldMatrix } from '../core/spatial.ts'
import { getNode, setDragging } from '../lib/nodes.ts'
import {
  cancelTransformGesture,
  isTransformGestureActive,
  subscribeTransformGesture,
  transformGesture,
  updateTransformGesture,
} from '../lib/transformSession.ts'
import { engine } from '../studio.ts'

export function TransformGestureLayer() {
  const active = useSyncExternalStore(subscribeTransformGesture, isTransformGestureActive, () => false)
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  const start = useRef<{ pointer: { x: number; y: number }; angle: number; bases: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }> } | null>(null)

  useEffect(() => {
    if (!active) {
      start.current = null
      return
    }
    const scene = engine.getScene()
    const bases = new Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>()
    for (const id of scene.selection) {
      const node = getNode(id)
      if (!node) continue
      bases.set(id, { position: node.position.clone(), rotation: node.rotation.clone() })
      setDragging(id, true)
    }
    const pivot = selectionPivot(camera, size)
    start.current = { pointer: pivot, angle: 0, bases }

    const local = (event: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const onMove = (event: PointerEvent) => {
      if (!start.current) return
      const gesture = transformGesture()
      if (gesture.typed) return
      const pointer = local(event)
      if (gesture.kind === 'rotate') {
        if (start.current.angle === 0 && start.current.pointer.x === pivot.x && start.current.pointer.y === pivot.y) {
          start.current.angle = pointerAngle(pivot, pointer)
          start.current.pointer = pointer
        }
        const view = engine.getView()
        const snap = view.gridSnap || event.ctrlKey || event.metaKey ? view.snapRotation : null
        const degrees = snapAngle(rotateDelta(start.current.angle, pointerAngle(pivot, pointer)), snap)
        updateTransformGesture({ value: degrees, label: `Rotate ${degrees.toFixed(1)}°` })
        applyRotate(start.current.bases, degrees, gesture.lock)
      } else {
        const dx = (pointer.x - start.current.pointer.x) * 0.01
        const dy = -(pointer.y - start.current.pointer.y) * 0.01
        const delta = lockedTranslation({ x: dx, y: dy, z: 0 }, gesture.lock)
        updateTransformGesture({ value: Math.hypot(delta.x, delta.y, delta.z), label: `Move ${Math.hypot(delta.x, delta.y, delta.z).toFixed(2)}` })
        applyMove(start.current.bases, delta)
      }
    }
    const onDown = (event: PointerEvent) => {
      if (event.button === 0) {
        event.preventDefault()
        confirmTransformGesture(start.current?.bases ?? new Map())
      } else if (event.button === 2) {
        event.preventDefault()
        restoreBases(start.current?.bases ?? new Map())
        cancelTransformGesture()
        engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [active, camera, gl, size])

  return null
}

export function TransformGestureHud() {
  const gesture = useSyncExternalStore(subscribeTransformGesture, transformGesture, transformGesture)
  if (!gesture.active) return null
  const typed = gesture.typed ? ` · ${gesture.typed}` : ''
  return (
    <div className="pointer-events-none absolute bottom-16 left-1/2 z-30 -translate-x-1/2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 font-mono text-[12px] text-[#d7efe4] shadow-lg" data-transform-hud>
      {gesture.label}{typed}{gesture.lock ? ` · ${gesture.lock.toUpperCase()}` : ''} · X Y Z lock · Enter confirms · Esc cancels
    </div>
  )
}

export function onTransformGestureKey(key: string) {
  if (!isTransformGestureActive()) return false
  const gesture = transformGesture()
  const lower = key.toLowerCase()
  if (lower === 'x' || lower === 'y' || lower === 'z') {
    updateTransformGesture({ lock: gesture.lock === lower ? null : lower })
    return true
  }
  if (key === 'Enter') {
    confirmTransformGesture()
    return true
  }
  if (key === 'Escape') {
    cancelTransformGesture()
    engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
    return true
  }
  if (key === 'Backspace' || key === '-' || key === '.' || /^[0-9]$/.test(key)) {
    const typed = appendTypedChar(gesture.typed, key)
    const parsed = parseTypedNumber(typed)
    updateTransformGesture({ typed, value: parsed ?? gesture.value, label: gesture.kind === 'rotate' ? `Rotate ${typed || '0'}°` : `Move ${typed || '0'}` })
    return true
  }
  return false
}

function confirmTransformGesture(bases?: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>) {
  const gesture = transformGesture()
  if (!gesture.active) return false
  const typed = parseTypedNumber(gesture.typed)
  const value = typed ?? gesture.value
  const scene = engine.getScene()
  for (const id of scene.selection) setDragging(id, false)
  if (gesture.kind === 'rotate') {
    const delta = lockedRotation(value, gesture.lock)
    engine.execute('rotate_object', { ids: scene.selection, ...delta, space: engine.getView().space }, { source: 'human' })
  } else {
    const node = getNode(scene.selection[scene.selection.length - 1] ?? '')
    const base = bases?.get(scene.selection[scene.selection.length - 1] ?? '')
    if (typed != null) {
      const delta = lockedTranslation({ x: typed, y: typed, z: typed }, gesture.lock ?? 'x')
      engine.execute('translate_object', { ids: scene.selection, ...delta, space: engine.getView().space }, { source: 'human' })
    } else if (node && base) {
      engine.execute('set_transform', {
        id: scene.selection[scene.selection.length - 1],
        position: { x: node.position.x, y: node.position.y, z: node.position.z },
      }, { source: 'human' })
    }
  }
  cancelTransformGesture()
  engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
  return true
}

function applyRotate(bases: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>, degrees: number, lock: 'x' | 'y' | 'z' | null) {
  const delta = lockedRotation(degrees, lock)
  for (const [id, base] of bases) {
    const node = getNode(id)
    if (!node) continue
    node.rotation.set(
      base.rotation.x + THREE.MathUtils.degToRad(delta.x),
      base.rotation.y + THREE.MathUtils.degToRad(delta.y),
      base.rotation.z + THREE.MathUtils.degToRad(delta.z),
    )
  }
}

function applyMove(bases: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>, delta: { x: number; y: number; z: number }) {
  for (const [id, base] of bases) {
    const node = getNode(id)
    if (!node) continue
    node.position.set(base.position.x + delta.x, base.position.y + delta.y, base.position.z + delta.z)
  }
}

function restoreBases(bases: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>) {
  for (const [id, base] of bases) {
    const node = getNode(id)
    if (!node) continue
    node.position.copy(base.position)
    node.rotation.copy(base.rotation)
    setDragging(id, false)
  }
}

function selectionPivot(camera: THREE.Camera, size: { width: number; height: number }) {
  const scene = engine.getScene()
  const id = scene.selection[scene.selection.length - 1]
  const object = id ? scene.objects[id] : undefined
  if (!object) return { x: size.width / 2, y: size.height / 2 }
  const world = new THREE.Vector3(object.transform.position.x, object.transform.position.y, object.transform.position.z).applyMatrix4(worldMatrix(scene, id).clone().invert().multiply(worldMatrix(scene, id)))
  void world
  const point = new THREE.Vector3(object.transform.position.x, object.transform.position.y, object.transform.position.z)
  const node = getNode(id)
  if (node) node.getWorldPosition(point)
  point.project(camera)
  return { x: (point.x * 0.5 + 0.5) * size.width, y: (-point.y * 0.5 + 0.5) * size.height }
}
