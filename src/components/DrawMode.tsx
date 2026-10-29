import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { worldDrawFrame } from '../core/drawCommands.ts'
import { frameFromFace, placeUv, projectUv, rayHitPlane, type Uv } from '../core/drawPlane.ts'
import { arcPoints, circlePoints, rectanglePoints, regularPolygonPoints } from '../core/drawShapes.ts'
import { worldMatrix } from '../core/spatial.ts'
import { useEngine } from '../hooks/useEngine.ts'
import {
  cancelStroke,
  finishStroke,
  noteStrokeHover,
  resetStroke,
  strokeClick,
  strokePointerDown,
  strokePointerMove,
  strokePointerUp,
  strokeState,
  type StrokeCommit,
} from '../lib/drawStroke.ts'
import { ignoreRaycast } from '../lib/interaction.ts'
import { engine } from '../studio.ts'

export function DrawLayer() {
  const snap = useEngine()
  if (snap.view.editorMode !== 'draw') return null
  return (
    <>
      <DraftCamera />
      <DrawPlaneGuide />
      <DrawPreview />
      <DrawController />
    </>
  )
}

function DraftCamera() {
  const snap = useEngine()
  const set = useThree((state) => state.set)
  const get = useThree((state) => state.get)
  const size = useThree((state) => state.size)
  const controls = useThree((state) => state.controls) as { target: THREE.Vector3; update: () => void } | null
  const ortho = useMemo(() => new THREE.OrthographicCamera(-4, 4, 4, -4, -200, 200), [])
  const saved = useRef<{ camera: THREE.PerspectiveCamera; position: THREE.Vector3; target: THREE.Vector3; up: THREE.Vector3 } | null>(null)
  const planeKey = JSON.stringify(snap.view.drawPlane)

  useEffect(() => {
    return () => {
      const restore = saved.current
      if (!restore) return
      saved.current = null
      restore.camera.position.copy(restore.position)
      restore.camera.up.copy(restore.up)
      restore.camera.lookAt(restore.target)
      restore.camera.updateProjectionMatrix()
      set({ camera: restore.camera })
      const live = get().controls as { target: THREE.Vector3; update: () => void } | null
      if (live) {
        live.target.copy(restore.target)
        live.update()
      }
    }
  }, [get, set])

  useEffect(() => {
    const current = get().camera
    const drawing = snap.view.editorMode === 'draw' && snap.view.drawPlane
    if (!drawing) return
    if (!saved.current && (current as THREE.PerspectiveCamera).isPerspectiveCamera) {
      saved.current = {
        camera: current as THREE.PerspectiveCamera,
        position: current.position.clone(),
        target: controls?.target.clone() ?? new THREE.Vector3(0, 1.15, 0),
        up: current.up.clone(),
      }
    }
    const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
    if (!frame) return
    const aspect = size.width / Math.max(size.height, 1)
    const half = Math.max(frame.extent, 1.5)
    ortho.left = -half * aspect
    ortho.right = half * aspect
    ortho.top = half
    ortho.bottom = -half
    ortho.zoom = 1
    ortho.position.set(
      frame.world.origin.x + frame.world.normal.x * Math.max(8, half * 2),
      frame.world.origin.y + frame.world.normal.y * Math.max(8, half * 2),
      frame.world.origin.z + frame.world.normal.z * Math.max(8, half * 2),
    )
    ortho.up.set(frame.up.x, frame.up.y, frame.up.z)
    ortho.lookAt(frame.world.origin.x, frame.world.origin.y, frame.world.origin.z)
    ortho.updateProjectionMatrix()
    if (get().camera !== ortho) set({ camera: ortho })
    const live = get().controls as { target: THREE.Vector3; update: () => void } | null
    if (live) {
      live.target.set(frame.world.origin.x, frame.world.origin.y, frame.world.origin.z)
      live.update()
    }
  }, [controls, get, ortho, planeKey, set, size.height, size.width, snap.view.drawPlane, snap.view.editorMode])

  return null
}

function DrawPlaneGuide() {
  const snap = useEngine()
  const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
  const grid = useMemo(() => {
    if (!frame || !snap.view.drawPlane) return null
    const helper = new THREE.GridHelper(Math.max(frame.extent * 2, 8), 16, '#8ee0c6', '#3c4654')
    helper.rotation.x = Math.PI / 2
    helper.traverse((child) => {
      child.raycast = ignoreRaycast
    })
    const material = helper.material
    const materials = Array.isArray(material) ? material : [material]
    for (const item of materials) {
      item.transparent = true
      item.opacity = 0.45
      item.depthWrite = false
    }
    return helper
  }, [snap.view.drawPlane, frame?.extent])
  if (!frame || !grid) return null
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(frame.world.u.x, frame.world.u.y, frame.world.u.z),
    new THREE.Vector3(frame.world.v.x, frame.world.v.y, frame.world.v.z),
    new THREE.Vector3(frame.world.normal.x, frame.world.normal.y, frame.world.normal.z),
  )
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(basis)
  return (
    <group position={[frame.world.origin.x, frame.world.origin.y, frame.world.origin.z]} quaternion={quaternion}>
      <primitive object={grid} />
      <mesh raycast={ignoreRaycast}>
        <planeGeometry args={[Math.max(frame.extent * 2, 8), Math.max(frame.extent * 2, 8)]} />
        <meshBasicMaterial color="#8ee0c6" transparent opacity={0.05} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}

function DrawPreview() {
  const geometry = useMemo(() => new THREE.BufferGeometry(), [])
  const previewLine = useMemo(() => {
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: '#f0c27a', depthTest: false }))
    line.raycast = ignoreRaycast
    return line
  }, [geometry])
  const snapMark = useMemo(() => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: '#f0c27a', depthTest: false, depthWrite: false, transparent: true }))
    sprite.scale.set(0.08, 0.08, 1)
    sprite.visible = false
    sprite.raycast = ignoreRaycast
    return sprite
  }, [])
  useFrame(() => {
    const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
    const stroke = strokeState()
    const points = frame ? previewPoints(stroke.tool, stroke.points, stroke.hover) : []
    const attribute = ensurePreview(geometry, Math.max(points.length, 1))
    const array = attribute.array as Float32Array
    points.forEach((point, index) => {
      if (!frame) return
      const placed = placeUv(point, frame.world)
      array[index * 3] = placed.x
      array[index * 3 + 1] = placed.y
      array[index * 3 + 2] = placed.z
    })
    attribute.needsUpdate = true
    geometry.setDrawRange(0, points.length)
    const hover = stroke.hover
    snapMark.visible = Boolean(hover && (stroke.snap === 'vertex' || stroke.snap === 'endpoint'))
    if (hover && frame) {
      const placed = placeUv(hover, frame.world)
      snapMark.position.set(placed.x, placed.y, placed.z)
    }
  })
  return (
    <>
      <primitive object={previewLine} />
      <primitive object={snapMark} />
    </>
  )
}

function DrawController() {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const size = useThree((state) => state.size)
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  const pointer = useMemo(() => new THREE.Vector2(), [])
  const snap = useEngine()

  useEffect(() => {
    if (snap.view.drawTool !== strokeState().tool && strokeState().points.length === 0) resetStroke(snap.view.drawTool)
  }, [snap.view.drawTool])

  useEffect(() => {
    const dom = gl.domElement
    const readPointer = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
      if (!frame) return null
      const hit = rayHitPlane(
        { x: raycaster.ray.origin.x, y: raycaster.ray.origin.y, z: raycaster.ray.origin.z },
        { x: raycaster.ray.direction.x, y: raycaster.ray.direction.y, z: raycaster.ray.direction.z },
        frame.world,
      )
      if (!hit) return null
      const radius = snapRadius(camera, size.height)
      const snapped = snapUv(hit.uv, radius, collectTargets(frame.world), strokeState().points)
      return { ...snapped, frame }
    }
    const faceUnderPointer = () => {
      const hits = raycaster.intersectObjects(scene.children, true)
      for (const hit of hits) {
        const mesh = hit.object as THREE.Mesh
        let node: THREE.Object3D | null = mesh
        let id: string | undefined
        while (node) {
          if (typeof node.userData.fynixId === 'string') {
            id = node.userData.fynixId
            break
          }
          node = node.parent
        }
        if (!id || hit.faceIndex == null) continue
        const object = engine.getScene().objects[id]
        if (!object?.mesh) continue
        const local = worldMatrix(engine.getScene(), id).clone().invert()
        const point = hit.point.clone().applyMatrix4(local)
        const faceIndex = faceIndexAt(object.mesh, { x: point.x, y: point.y, z: point.z })
        if (faceIndex == null) continue
        return { id, faceIndex }
      }
      return null
    }
    const onDown = (event: PointerEvent) => {
      if (engine.getView().editorMode !== 'draw') return
      if (event.button === 2) {
        const commit = finishStroke()
        if (commit) commitStroke(commit)
        else cancelStroke()
        return
      }
      if (event.button !== 0) return
      const tool = engine.getView().drawTool
      const reading = readPointer(event)
      if (!reading) return
      if (strokeState().points.length === 0) {
        const face = faceUnderPointer()
        const plane = engine.getView().drawPlane
        if (face && (plane?.kind !== 'face' || plane.objectId !== face.id || plane.faceIndex !== face.faceIndex)) {
          engine.execute('set_draw_plane', { objectId: face.id, faceIndex: face.faceIndex }, { source: 'human' })
          return
        }
      }
      if (!engine.getView().drawPlane) return
      if (tool === 'line' || tool === 'arc') {
        const commit = strokeClick(reading.uv, tool, reading.closeable)
        if (commit) commitStroke(commit)
        return
      }
      strokePointerDown(reading.uv, tool)
    }
    const onMove = (event: PointerEvent) => {
      if (engine.getView().editorMode !== 'draw') return
      const reading = readPointer(event)
      if (!reading) {
        noteStrokeHover(null, null, false)
        return
      }
      noteStrokeHover(reading.uv, reading.snap, reading.closeable)
      strokePointerMove(reading.uv, engine.getView().drawTool)
    }
    const onUp = (event: PointerEvent) => {
      if (engine.getView().editorMode !== 'draw' || event.button !== 0) return
      const reading = readPointer(event)
      if (!reading) return
      const commit = strokePointerUp(reading.uv, engine.getView().drawTool)
      if (commit) commitStroke(commit)
    }
    dom.addEventListener('pointerdown', onDown)
    dom.addEventListener('pointermove', onMove)
    dom.addEventListener('pointerup', onUp)
    return () => {
      dom.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('pointermove', onMove)
      dom.removeEventListener('pointerup', onUp)
    }
  }, [camera, gl, pointer, raycaster, scene, size.height])

  return null
}

function commitStroke(commit: StrokeCommit) {
  const view = engine.getView()
  if (!view.drawPlane) return
  if (commit.tool === 'rectangle' && commit.points.length >= 2) {
    engine.execute('draw_rectangle', { a: commit.points[0], b: commit.points[1] }, { source: 'human' })
    return
  }
  if ((commit.tool === 'circle' || commit.tool === 'polygon') && commit.points[0] && commit.radius) {
    const command = commit.tool === 'circle' ? 'draw_circle' : 'draw_polygon'
    engine.execute(command, { center: commit.points[0], radius: commit.radius, sides: 6, segments: 32 }, { source: 'human' })
    return
  }
  if (commit.tool === 'arc' && commit.points.length >= 3) {
    engine.execute('draw_arc', { a: commit.points[0], through: commit.points[1], b: commit.points[2] }, { source: 'human' })
    return
  }
  engine.execute('draw_polyline', { points: commit.points, closed: commit.closed }, { source: 'human' })
}

function previewPoints(tool: string, points: Uv[], hover: Uv | null) {
  if (tool === 'rectangle' && points[0] && hover) return rectanglePoints(points[0], hover)
  if (tool === 'circle' && points[0] && hover) {
    const radius = Math.hypot(hover.u - points[0].u, hover.v - points[0].v)
    return radius > 0.001 ? [...circlePoints(points[0], radius, 32), circlePoints(points[0], radius, 32)[0]] : points
  }
  if (tool === 'polygon' && points[0] && hover) {
    const radius = Math.hypot(hover.u - points[0].u, hover.v - points[0].v)
    const loop = regularPolygonPoints(points[0], radius, 6)
    return radius > 0.001 ? [...loop, loop[0]] : points
  }
  if (tool === 'arc' && points.length >= 2 && hover) {
    const arc = arcPoints(points[0], points[1], hover, 24)
    return arc ?? [...points, hover]
  }
  if (tool === 'line' && points.length > 0 && hover) return [...points, hover]
  if (tool === 'freehand') return points
  if (hover && points.length === 0) return [hover]
  return points
}

function snapUv(point: Uv, radius: number, targets: Uv[], strokePoints: Uv[]) {
  const best: { uv: Uv | null; distance: number; snap: 'vertex' | 'endpoint' } = { uv: null, distance: Infinity, snap: 'vertex' }
  const consider = (candidate: Uv, snap: 'vertex' | 'endpoint') => {
    const distance = Math.hypot(candidate.u - point.u, candidate.v - point.v)
    if (distance > radius || distance >= best.distance) return
    best.uv = candidate
    best.distance = distance
    best.snap = snap
  }
  if (strokePoints.length >= 3) consider(strokePoints[0], 'endpoint')
  for (const target of targets) consider(target, 'vertex')
  if (best.uv) {
    const closeable = strokePoints.length >= 3 && best.snap === 'endpoint'
    return { uv: best.uv, snap: best.snap, closeable }
  }
  const view = engine.getView()
  if (view.gridSnap && view.snapTranslation > 0) {
    const step = view.snapTranslation
    return {
      uv: { u: Math.round(point.u / step) * step, v: Math.round(point.v / step) * step },
      snap: 'grid' as const,
      closeable: false,
    }
  }
  return { uv: point, snap: null, closeable: false }
}

function collectTargets(frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } }) {
  const targets: Uv[] = []
  const scene = engine.getScene()
  for (const object of Object.values(scene.objects)) {
    if (!object.mesh) continue
    const matrix = worldMatrix(scene, object.id)
    for (const position of object.mesh.positions) {
      const world = new THREE.Vector3(position.x, position.y, position.z).applyMatrix4(matrix)
      const dx = world.x - frame.origin.x
      const dy = world.y - frame.origin.y
      const dz = world.z - frame.origin.z
      const distance = Math.abs(dx * frame.normal.x + dy * frame.normal.y + dz * frame.normal.z)
      if (distance > 0.03) continue
      const u = dx * frame.u.x + dy * frame.u.y + dz * frame.u.z
      const v = dx * frame.v.x + dy * frame.v.y + dz * frame.v.z
      targets.push({ u, v })
    }
  }
  return targets
}

function snapRadius(camera: THREE.Camera, height: number) {
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const ortho = camera as THREE.OrthographicCamera
    return ((ortho.top - ortho.bottom) / Math.max(ortho.zoom, 0.0001) / Math.max(height, 1)) * 16
  }
  return 0.18
}

function faceIndexAt(mesh: Parameters<typeof frameFromFace>[0], point: { x: number; y: number; z: number }) {
  let best = -1
  let bestDistance = 0.08
  mesh.faces.forEach((face, index) => {
    const frame = frameFromFace(mesh, index)
    if (!frame) return
    const delta = { x: point.x - frame.origin.x, y: point.y - frame.origin.y, z: point.z - frame.origin.z }
    const distance = Math.abs(delta.x * frame.normal.x + delta.y * frame.normal.y + delta.z * frame.normal.z)
    if (distance > bestDistance) return
    const uv = projectUv(point, frame)
    const polygon = face.map((vertex) => projectUv(mesh.positions[vertex], frame))
    if (!pointInPolygon(uv, polygon)) return
    bestDistance = distance
    best = index
  })
  return best >= 0 ? best : null
}

function pointInPolygon(point: Uv, polygon: Uv[]) {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous]
    const b = polygon[index]
    const crosses = a.v > point.v !== b.v > point.v
    if (crosses && point.u < ((b.u - a.u) * (point.v - a.v)) / (b.v - a.v) + a.u) inside = !inside
  }
  return inside
}

function ensurePreview(geometry: THREE.BufferGeometry, count: number) {
  const existing = geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  if (existing && existing.count >= count) return existing
  const attribute = new THREE.BufferAttribute(new Float32Array(Math.max(count, 2) * 3), 3)
  geometry.setAttribute('position', attribute)
  return attribute
}

export function commitActiveDrawStroke() {
  const commit = finishStroke()
  if (!commit) return false
  commitStroke(commit)
  return true
}

export function cancelActiveDrawStroke() {
  return cancelStroke()
}
