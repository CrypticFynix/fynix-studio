import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { worldDrawFrame } from '../core/drawCommands.ts'
import { gridVisibility, drawPlaneIsWorldGround } from '../core/studioGrid.ts'
import { drawGridSpec, xzSnapPhase } from '../core/gridLayout.ts'
import { collectDrawReferences, resolveDrawSnap, type DrawRef, type GuideSegment } from '../core/drawSnap.ts'
import { drawModeAfterOrbit, orbitGestureExitsDraw } from '../core/drawSession.ts'
import { frameFromFace, placeUv, projectUv, rayHitPlane, type Uv } from '../core/drawPlane.ts'
import { previewPoints } from '../core/drawPreview.ts'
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
    const spec = drawGridSpec(frame.extent, Math.max(snap.view.snapTranslation, 0.01))
    const helper = new THREE.GridHelper(spec.size, spec.divisions, '#8ee0c6', '#3c4654')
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
  }, [snap.view.drawPlane, snap.view.snapTranslation, frame?.extent])
  if (!frame || !grid || !gridVisibility(snap.view.editorMode, snap.view.drawPlane).draw) return null
  const normal = new THREE.Vector3(frame.world.normal.x, frame.world.normal.y, frame.world.normal.z)
  const origin = new THREE.Vector3(frame.world.origin.x, frame.world.origin.y, frame.world.origin.z)
  const facing = camera.position.clone().sub(origin).dot(normal) >= 0 ? 1 : -1
  const sunk = origin.addScaledVector(normal, -facing * 0.001)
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
  const camera = useThree((state) => state.camera)
  const geometry = useMemo(() => new THREE.BufferGeometry(), [])
  const guideGeometry = useMemo(() => new THREE.BufferGeometry(), [])
  const previewLine = useMemo(() => {
    const material = new THREE.LineBasicMaterial({ color: '#ffe14a', depthTest: false, depthWrite: false, transparent: true, toneMapped: false })
    const line = new THREE.Line(geometry, material)
    line.raycast = ignoreRaycast
    line.frustumCulled = false
    line.renderOrder = 30
    return line
  }, [geometry])
  const snapPoint = useMemo(() => {
    const pointGeometry = new THREE.BufferGeometry()
    pointGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    const material = new THREE.PointsMaterial({
      color: '#ffe14a',
      size: 8,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
    const point = new THREE.Points(pointGeometry, material)
    point.raycast = ignoreRaycast
    point.frustumCulled = false
    point.visible = false
    point.renderOrder = 31
    return point
  }, [])
  const guideLine = useMemo(() => {
    const material = new THREE.LineDashedMaterial({
      color: '#b7c3d4',
      dashSize: 0.07,
      gapSize: 0.05,
      transparent: true,
      opacity: 0.55,
      depthTest: false,
    })
    const line = new THREE.LineSegments(guideGeometry, material)
    line.raycast = ignoreRaycast
    line.frustumCulled = false
    line.visible = false
    line.renderOrder = 28
    return line
  }, [guideGeometry])
  useFrame(() => {
    const frame = worldDrawFrame(engine.getScene(), engine.getView().drawPlane)
    const stroke = strokeState()
    const points = frame ? previewPoints(stroke.tool, stroke.points, stroke.hover) : []
    const attribute = ensurePreview(geometry, Math.max(points.length, 1))
    const array = attribute.array as Float32Array
    const normal = frame ? new THREE.Vector3(frame.world.normal.x, frame.world.normal.y, frame.world.normal.z) : null
    points.forEach((point, index) => {
      if (!frame || !normal) return
      const placed = new THREE.Vector3(placeUv(point, frame.world).x, placeUv(point, frame.world).y, placeUv(point, frame.world).z)
      const facing = camera.position.clone().sub(placed).dot(normal) >= 0 ? 1 : -1
      placed.addScaledVector(normal, facing * 0.012)
      array[index * 3] = placed.x
      array[index * 3 + 1] = placed.y
      array[index * 3 + 2] = placed.z
    })
    attribute.needsUpdate = true
    geometry.setDrawRange(0, points.length)
    geometry.computeBoundingSphere()
    previewLine.visible = points.length >= 2
    const showSnapPoint = points.length === 1 && stroke.snap != null && frame != null
    snapPoint.visible = showSnapPoint
    if (showSnapPoint && frame) {
      const placed = placeUv(points[0], frame.world)
      const position = snapPoint.geometry.getAttribute('position') as THREE.BufferAttribute
      position.setXYZ(0, placed.x, placed.y, placed.z)
      position.needsUpdate = true
    }
    writeQuietGuides(guideGeometry, guideLine, frame?.world ?? null, stroke.showGuides ? stroke.guides : [])
  })
  return (
    <>
      <primitive object={guideLine} />
      <primitive object={previewLine} />
      <primitive object={snapPoint} />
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
      const gridPhase = view.drawPlane && drawPlaneIsWorldGround(view.drawPlane) && view.drawPlane.kind === 'axis'
        ? xzSnapPhase(view.drawPlane.origin, view.snapTranslation)
        : { u: 0, v: 0 }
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
        gridPhase,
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
      if (tool === 'line' || tool === 'arc' || tool === 'circle') {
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
      const drawing = strokeState().points.length > 0
      noteStrokeHover(reading.uv, reading.kind, reading.closeable, reading.axis, reading.guides, drawing && reading.guides.length > 0)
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

function writeQuietGuides(
  geometry: THREE.BufferGeometry,
  line: THREE.LineSegments,
  frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null,
  guides: GuideSegment[],
) {
  const attribute = ensurePreview(geometry, Math.max(guides.length, 1) * 2)
  if (!frame || guides.length === 0) {
    geometry.setDrawRange(0, 0)
    line.visible = false
    return
  }
  const array = attribute.array as Float32Array
  guides.forEach((guide, index) => {
    const from = placeUv(guide.from, frame)
    const to = placeUv(guide.to, frame)
    const offset = index * 6
    array[offset] = from.x
    array[offset + 1] = from.y
    array[offset + 2] = from.z
    array[offset + 3] = to.x
    array[offset + 4] = to.y
    array[offset + 5] = to.z
  })
  attribute.needsUpdate = true
  geometry.setDrawRange(0, guides.length * 2)
  geometry.computeBoundingSphere()
  line.visible = true
  line.computeLineDistances()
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
