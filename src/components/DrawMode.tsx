import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { worldDrawFrame } from '../core/drawCommands.ts'
import { collectDrawReferences, resolveDrawSnap, type DrawRef } from '../core/drawSnap.ts'
import { drawModeAfterOrbit, orbitGestureExitsDraw } from '../core/drawSession.ts'
import { frameFromFace, placeUv, projectUv, rayHitPlane, type Uv } from '../core/drawPlane.ts'
import { arcPoints, circlePoints, rectanglePoints, regularPolygonPoints } from '../core/drawShapes.ts'
import { worldMatrix } from '../core/spatial.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { acquiredRefs, clearAcquired, trackAcquire } from '../lib/drawAcquire.ts'
import {
  cancelStroke,
  finishStroke,
  noteStrokeHover,
  resetStroke,
  settleStrokeForInterrupt,
  strokeClick,
  strokePointerDown,
  strokePointerMove,
  strokePointerUp,
  strokeState,
  type StrokeCommit,
} from '../lib/drawStroke.ts'
import { ignoreRaycast, isOrbiting } from '../lib/interaction.ts'
import { alignOrbitUp } from '../lib/orbitUp.ts'
import { engine } from '../studio.ts'

/**
 * Draw mode stays in the perspective workspace. An orthographic camera made the plane
 * feel like a separate sheet and restored the old view on the way out. The perspective
 * camera eases until it looks along the plane normal, so the ground grid, lights, and
 * objects never leave. Pan and zoom keep working. Orbit leaves Draw and does not move
 * the camera back.
 */
export function DrawLayer() {
  const snap = useEngine()
  if (snap.view.editorMode !== 'draw') return null
  return (
    <>
      <DrawCameraAlign />
      <DrawOrbitExit />
      <DrawPlaneGuide />
      <DrawPreview />
      <DrawController />
    </>
  )
}

function DrawCameraAlign() {
  const snap = useEngine()
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as { target: THREE.Vector3; update: () => void } | null
  const anim = useRef<{
    fromPos: THREE.Vector3
    toPos: THREE.Vector3
    fromTarget: THREE.Vector3
    toTarget: THREE.Vector3
    t: number
  } | null>(null)
  const alignedKey = useRef('')
  const planeKey = JSON.stringify(snap.view.drawPlane)

  useEffect(() => {
    if (snap.view.editorMode !== 'draw') {
      alignedKey.current = ''
      anim.current = null
    }
  }, [snap.view.editorMode])

  useEffect(() => {
    if (snap.view.editorMode !== 'draw' || !snap.view.drawPlane || !controls) return
    if (alignedKey.current === planeKey) return
    const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
    if (!frame) return
    alignedKey.current = planeKey
    const target = new THREE.Vector3(frame.world.origin.x, frame.world.origin.y, frame.world.origin.z)
    const normal = new THREE.Vector3(frame.world.normal.x, frame.world.normal.y, frame.world.normal.z)
    const up = new THREE.Vector3(frame.world.v.x, frame.world.v.y, frame.world.v.z)
    const towardCamera = camera.position.clone().sub(target)
    if (towardCamera.dot(normal) < 0) {
      normal.negate()
      up.negate()
    }
    const distance = Math.max(camera.position.distanceTo(controls.target), Math.max(frame.extent * 1.8, 3.4))
    alignOrbitUp(camera, controls, up.normalize())
    anim.current = {
      fromPos: camera.position.clone(),
      toPos: target.clone().add(normal.multiplyScalar(distance)),
      fromTarget: controls.target.clone(),
      toTarget: target,
      t: 0,
    }
  }, [camera, controls, planeKey, snap.view.drawPlane, snap.view.editorMode])

  useFrame((_, delta) => {
    const current = anim.current
    if (!current || !controls) return
    if (isOrbiting()) {
      anim.current = null
      return
    }
    current.t = Math.min(1, current.t + delta * 1.8)
    const k = current.t * current.t * (3 - 2 * current.t)
    camera.position.lerpVectors(current.fromPos, current.toPos, k)
    controls.target.lerpVectors(current.fromTarget, current.toTarget, k)
    if (current.t >= 1) {
      camera.position.copy(current.toPos)
      controls.target.copy(current.toTarget)
      anim.current = null
    }
  })

  return null
}

function DrawOrbitExit() {
  const gl = useThree((state) => state.gl)
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (event.button !== 1) return
      const view = engine.getView()
      if (!orbitGestureExitsDraw(view.editorMode, event)) return
      const commit = settleStrokeForInterrupt()
      if (commit) commitStroke(commit)
      clearAcquired()
      const mode = drawModeAfterOrbit({ scene: engine.getScene(), view: engine.getView() })
      if (mode === 'edit' && engine.getView().editTargetId) {
        engine.execute('set_editor_mode', { mode: 'edit', id: engine.getView().editTargetId }, { source: 'human' })
      } else {
        engine.execute('set_editor_mode', { mode: 'object' }, { source: 'human' })
      }
    }
    gl.domElement.addEventListener('pointerdown', onDown, true)
    return () => gl.domElement.removeEventListener('pointerdown', onDown, true)
  }, [gl])
  return null
}

function DrawPlaneGuide() {
  const snap = useEngine()
  const camera = useThree((state) => state.camera)
  const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
  const grid = useMemo(() => {
    if (!frame || !snap.view.drawPlane) return null
    const helper = new THREE.GridHelper(Math.max(frame.extent * 2, 8), 16, '#8ee0c6', '#3c4654')
    helper.rotation.x = Math.PI / 2
    helper.renderOrder = -1
    helper.traverse((child) => {
      child.raycast = ignoreRaycast
      child.renderOrder = -1
    })
    const material = helper.material
    const materials = Array.isArray(material) ? material : [material]
    for (const item of materials) {
      item.transparent = true
      item.opacity = 0.22
      item.depthWrite = false
      item.polygonOffset = true
      item.polygonOffsetFactor = 4
      item.polygonOffsetUnits = 4
    }
    return helper
  }, [snap.view.drawPlane, frame?.extent])
  if (!frame || !grid) return null
  const normal = new THREE.Vector3(frame.world.normal.x, frame.world.normal.y, frame.world.normal.z)
  const origin = new THREE.Vector3(frame.world.origin.x, frame.world.origin.y, frame.world.origin.z)
  const facing = camera.position.clone().sub(origin).dot(normal) >= 0 ? 1 : -1
  const sunk = origin.addScaledVector(normal, -facing * 0.012)
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(frame.world.u.x, frame.world.u.y, frame.world.u.z),
    new THREE.Vector3(frame.world.v.x, frame.world.v.y, frame.world.v.z),
    normal,
  )
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(basis)
  return (
    <group position={[sunk.x, sunk.y, sunk.z]} quaternion={quaternion}>
      <primitive object={grid} />
      <mesh raycast={ignoreRaycast} renderOrder={-1}>
        <planeGeometry args={[Math.max(frame.extent * 2, 8), Math.max(frame.extent * 2, 8)]} />
        <meshBasicMaterial color="#8ee0c6" transparent opacity={0.04} depthWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={4} polygonOffsetUnits={4} />
      </mesh>
    </group>
  )
}

function DrawPreview() {
  const geometry = useMemo(() => new THREE.BufferGeometry(), [])
  const guideGeometry = useMemo(() => new THREE.BufferGeometry(), [])
  const axisGeometry = useMemo(() => new THREE.BufferGeometry(), [])
  const acquiredGeometry = useMemo(() => new THREE.BufferGeometry(), [])
  const previewLine = useMemo(() => {
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: '#f0c27a', depthTest: false }))
    line.raycast = ignoreRaycast
    line.frustumCulled = false
    return line
  }, [geometry])
  const guideLine = useMemo(() => {
    const material = new THREE.LineDashedMaterial({
      color: '#d5e2f2',
      dashSize: 0.18,
      gapSize: 0.11,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    })
    const line = new THREE.LineSegments(guideGeometry, material)
    line.raycast = ignoreRaycast
    line.frustumCulled = false
    return line
  }, [guideGeometry])
  const axisLine = useMemo(() => {
    const line = new THREE.Line(axisGeometry, new THREE.LineBasicMaterial({ color: '#ffd36a', transparent: true, opacity: 0.95, depthTest: false }))
    line.raycast = ignoreRaycast
    line.frustumCulled = false
    line.visible = false
    return line
  }, [axisGeometry])
  const acquiredDots = useMemo(() => {
    const points = new THREE.Points(
      acquiredGeometry,
      new THREE.PointsMaterial({ color: '#d5deea', size: 7, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.9 }),
    )
    points.raycast = ignoreRaycast
    points.frustumCulled = false
    return points
  }, [acquiredGeometry])
  const textures = useMemo(() => ({
    endpoint: markerTexture('endpoint', '#f0c27a'),
    midpoint: markerTexture('midpoint', '#8ec5ff'),
    center: markerTexture('center', '#d7efe4'),
    guide: markerTexture('guide', '#f0c27a'),
    intersection: markerTexture('intersection', '#f3d48a'),
    axis: markerTexture('axis', '#e7c98a'),
  }), [])
  const snapMark = useMemo(() => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.endpoint, depthTest: false, depthWrite: false, transparent: true }))
    sprite.scale.set(0.16, 0.16, 1)
    sprite.visible = false
    sprite.raycast = ignoreRaycast
    return sprite
  }, [textures.endpoint])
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
    const kind = stroke.snap
    snapMark.visible = Boolean(hover && kind && kind !== 'grid')
    if (hover && frame) {
      const placed = placeUv(hover, frame.world)
      snapMark.position.set(placed.x, placed.y, placed.z)
      const map = kind === 'midpoint' || kind === 'center' || kind === 'guide' || kind === 'intersection' || kind === 'axis' || kind === 'endpoint'
        ? textures[kind]
        : textures.endpoint
      const material = snapMark.material as THREE.SpriteMaterial
      if (material.map !== map) material.map = map
    }
    const acquired = acquiredRefs()
    writeAcquired(acquiredGeometry, frame?.world ?? null, acquired)
    writeGuides(guideGeometry, guideLine, frame?.world ?? null, acquired.map((point) => point.uv), Math.max(frame?.extent ?? 4, 6))
    writeAxis(axisGeometry, axisLine, frame?.world ?? null, stroke.points[stroke.points.length - 1] ?? null, stroke.axis, Math.max(frame?.extent ?? 4, 6))
  })
  return (
    <>
      <primitive object={guideLine} />
      <primitive object={axisLine} />
      <primitive object={previewLine} />
      <primitive object={acquiredDots} />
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
      const stroke = strokeState()
      const radius = snapRadius(camera, size.height, Math.max(Math.abs(hit.t), 0.25))
      const refs = collectDrawReferences(engine.getScene(), frame.world, stroke.points)
      const view = engine.getView()
      const anchor = stroke.points[stroke.points.length - 1] ?? null
      const direct = nearestRef(hit.uv, refs, radius)
      if (!event.altKey) trackAcquire(direct, performance.now())
      const snapped = resolveDrawSnap({
        cursor: hit.uv,
        radius,
        tool: view.drawTool,
        alt: event.altKey,
        anchor,
        refs,
        acquired: acquiredRefs().map((point) => point.uv),
        gridStep: view.gridSnap && view.snapTranslation > 0 ? view.snapTranslation : null,
        closeTo: stroke.points.length >= 3 ? stroke.points[0] : null,
      })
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
    const aimRay = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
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
      aimRay(event)
      const tool = engine.getView().drawTool
      if (strokeState().points.length === 0) {
        const face = faceUnderPointer()
        const plane = engine.getView().drawPlane
        if (face && (plane?.kind !== 'face' || plane.objectId !== face.id || plane.faceIndex !== face.faceIndex)) {
          engine.execute('set_draw_plane', { objectId: face.id, faceIndex: face.faceIndex }, { source: 'human' })
          return
        }
      }
      const reading = readPointer(event)
      if (!reading) return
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
        noteStrokeHover(null, null, false, null)
        return
      }
      noteStrokeHover(reading.uv, reading.kind, reading.closeable, reading.axis)
      strokePointerMove(reading.uv, engine.getView().drawTool)
    }
    const onUp = (event: PointerEvent) => {
      if (engine.getView().editorMode !== 'draw' || event.button !== 0) return
      const reading = readPointer(event)
      if (!reading) return
      const commit = strokePointerUp(reading.uv, engine.getView().drawTool)
      if (commit) commitStroke(commit)
    }
    dom.addEventListener('pointerdown', onDown, true)
    dom.addEventListener('pointermove', onMove)
    dom.addEventListener('pointerup', onUp)
    return () => {
      dom.removeEventListener('pointerdown', onDown, true)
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

function nearestRef(cursor: Uv, refs: DrawRef[], radius: number) {
  let best: DrawRef | null = null
  let bestDistance = radius
  for (const ref of refs) {
    const distance = Math.hypot(ref.uv.u - cursor.u, ref.uv.v - cursor.v)
    if (distance > bestDistance) continue
    best = ref
    bestDistance = distance
  }
  return best
}

function snapRadius(camera: THREE.Camera, height: number, distance: number) {
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const ortho = camera as THREE.OrthographicCamera
    return ((ortho.top - ortho.bottom) / Math.max(ortho.zoom, 0.0001) / Math.max(height, 1)) * 16
  }
  const persp = camera as THREE.PerspectiveCamera
  const fov = ((persp.fov || 36) * Math.PI) / 180
  const worldHeight = 2 * Math.tan(fov / 2) * Math.max(distance, 0.25)
  return (worldHeight / Math.max(height, 1)) * 14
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

function writeGuides(geometry: THREE.BufferGeometry, line: THREE.LineSegments, frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null, points: Uv[], span: number) {
  const count = Math.max(points.length * 2, 1)
  const attribute = ensurePreview(geometry, count * 2)
  const array = attribute.array as Float32Array
  if (!frame || points.length === 0) {
    geometry.setDrawRange(0, 0)
    line.visible = false
    return
  }
  points.forEach((point, index) => {
    const verticalA = placeUv({ u: point.u, v: -span }, frame)
    const verticalB = placeUv({ u: point.u, v: span }, frame)
    const horizontalA = placeUv({ u: -span, v: point.v }, frame)
    const horizontalB = placeUv({ u: span, v: point.v }, frame)
    const offset = index * 12
    array[offset] = verticalA.x
    array[offset + 1] = verticalA.y
    array[offset + 2] = verticalA.z
    array[offset + 3] = verticalB.x
    array[offset + 4] = verticalB.y
    array[offset + 5] = verticalB.z
    array[offset + 6] = horizontalA.x
    array[offset + 7] = horizontalA.y
    array[offset + 8] = horizontalA.z
    array[offset + 9] = horizontalB.x
    array[offset + 10] = horizontalB.y
    array[offset + 11] = horizontalB.z
  })
  attribute.needsUpdate = true
  geometry.setDrawRange(0, points.length * 4)
  geometry.computeBoundingSphere()
  line.visible = true
  line.computeLineDistances()
}

function writeAxis(
  geometry: THREE.BufferGeometry,
  line: THREE.Line,
  frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null,
  anchor: Uv | null,
  axis: 'horizontal' | 'vertical' | null,
  span: number,
) {
  const attribute = ensurePreview(geometry, 2)
  if (!frame || !anchor || !axis) {
    line.visible = false
    geometry.setDrawRange(0, 0)
    return
  }
  const a = axis === 'horizontal' ? placeUv({ u: -span, v: anchor.v }, frame) : placeUv({ u: anchor.u, v: -span }, frame)
  const b = axis === 'horizontal' ? placeUv({ u: span, v: anchor.v }, frame) : placeUv({ u: anchor.u, v: span }, frame)
  const array = attribute.array as Float32Array
  array[0] = a.x
  array[1] = a.y
  array[2] = a.z
  array[3] = b.x
  array[4] = b.y
  array[5] = b.z
  attribute.needsUpdate = true
  geometry.setDrawRange(0, 2)
  geometry.computeBoundingSphere()
  line.visible = true
}

function writeAcquired(geometry: THREE.BufferGeometry, frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null, points: DrawRef[]) {
  const attribute = ensurePreview(geometry, Math.max(points.length, 1))
  const array = attribute.array as Float32Array
  if (!frame) {
    geometry.setDrawRange(0, 0)
    return
  }
  points.forEach((point, index) => {
    const placed = placeUv(point.uv, frame)
    array[index * 3] = placed.x
    array[index * 3 + 1] = placed.y
    array[index * 3 + 2] = placed.z
  })
  attribute.needsUpdate = true
  geometry.setDrawRange(0, points.length)
  geometry.computeBoundingSphere()
}

function markerTexture(kind: 'endpoint' | 'midpoint' | 'center' | 'guide' | 'intersection' | 'axis', color: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (!context) return new THREE.CanvasTexture(canvas)
  context.clearRect(0, 0, 64, 64)
  context.strokeStyle = color
  context.fillStyle = color
  context.lineWidth = 4
  if (kind === 'endpoint') context.fillRect(18, 18, 28, 28)
  else if (kind === 'midpoint') {
    context.beginPath()
    context.moveTo(32, 8)
    context.lineTo(54, 32)
    context.lineTo(32, 56)
    context.lineTo(10, 32)
    context.closePath()
    context.fill()
  } else if (kind === 'center') {
    context.beginPath()
    context.arc(32, 32, 18, 0, Math.PI * 2)
    context.stroke()
    context.beginPath()
    context.arc(32, 32, 3.5, 0, Math.PI * 2)
    context.fill()
  } else {
    context.beginPath()
    context.moveTo(16, 16)
    context.lineTo(48, 48)
    context.moveTo(48, 16)
    context.lineTo(16, 48)
    context.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  return texture
}

export function commitActiveDrawStroke() {
  const commit = finishStroke()
  if (!commit) return false
  commitStroke(commit)
  return true
}

export function cancelActiveDrawStroke() {
  clearAcquired()
  return cancelStroke()
}
