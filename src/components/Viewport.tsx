import { Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import * as THREE from 'three'
import { ArcToolIcon, AutoModeIcon, CircleToolIcon, DrawModeIcon, EdgeModeIcon, EditModeIcon, FaceModeIcon, FillFaceIcon, FreehandToolIcon, LineToolIcon, ObjectModeIcon, PolygonToolIcon, RectangleToolIcon, VertexModeIcon } from './ModeIcons.tsx'
import { DrawLayer } from './DrawMode.tsx'
import { ConstraintLayer, ConstraintPanel, ScaleLayer, ScalePanel } from './GestureTools.tsx'
import { EditToolBar, ModelToolHud, ModelToolLayer } from './EditTools.tsx'
import { EditSelectionHud } from './EditSelectionHud.tsx'
import { MarqueeOverlay, SelectLayer, takeSelectGesture } from './SelectTools.tsx'
import { TransformGestureHud, TransformGestureLayer } from './TransformTools.tsx'
import { PrimitiveOptionsHud, ReferenceImageHud, RevolveOptionsHud } from './ToolOptionsHud.tsx'
import { addReferenceImageFromFile, isReferenceImageFile } from '../lib/referenceImageFile.ts'
import { planeSize } from '../core/referenceImage.ts'
import { clickSelectMode } from '../lib/selectMode.ts'
import { beginRevolve, isRevolveActive, updateRevolve } from '../lib/revolveSession.ts'
import { profileFromEdgeChain } from '../core/revolve.ts'
import { constraintState, subscribeConstraint } from '../lib/constraintSession.ts'
import { Ruler } from 'lucide-react'
import { isScaling, subscribeScale } from '../lib/scaleSession.ts'
import { markerUsesDepthTest, showCommittedDrawEdges, showSolidObjectEdges } from '../core/drawVisibility.ts'
import { gridFadeDistance, gridPoseAfterDrawExit, gridVisibility, shouldRestoreGrid } from '../core/studioGrid.ts'
import { markerVisibility, subObjectToolsVisible } from '../core/editMode.ts'
import { formatChord } from '../core/keymap.ts'
import { gizmoHandlePolicy } from '../lib/gizmoHandles.ts'
import { arrowPointsOutward } from '../lib/gizmoArrows.ts'
import { IDLE_MARKER_COLOR, SELECTED_MARKER_COLOR, markerSplit } from '../lib/selectionMarkers.ts'
import { VIEW_AXIS_CANVAS, VIEW_AXIS_COLORS, VIEW_AXIS_FONT, VIEW_AXIS_HIT_RADIUS, VIEW_AXIS_LABEL_RADIUS, VIEW_AXIS_LENGTH, VIEW_AXIS_LINE_WIDTH, VIEW_AXIS_NAMES, axisScreenVector } from '../lib/viewAxis.ts'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'
import { canonical } from '../core/canonical.ts'
import { formatExtrudeHud } from '../core/extrude.ts'
import { buildGeometry } from '../core/geometry.ts'
import { elementCenter, faceCenter, faceNormal, faceTriangleCorners, meshEdges, pickSubElement, selectionCentroid, transformSelectionInto } from '../core/mesh.ts'
import { isAncestor } from '../core/graph.ts'
import { createSurfaceMaterials, disposeSurfaceMaterials } from '../core/displayMaterial.ts'
import { geometryFromMesh, materialSlotsOf } from '../core/sceneMesh.ts'
import { summarize } from '../core/summary.ts'
import type { EditableMesh, SceneObject, SelectionMode, SubElementKind, Transform, Vec3 } from '../core/types.ts'
import { pivotMarkerVisible } from '../core/pivotMarker.ts'
import { isPivotEditing, subscribePivotEdit } from '../lib/pivotEdit.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { abortExtrude, confirmExtrude } from '../lib/extrudeActions.ts'
import {
  beginExtrudeSession,
  consumeExtrudeRequest,
  getExtrudeDistance,
  getExtrudeMode,
  getExtrudeScale,
  isExtruding,
  noteExtrudePointer,
  setExtrudeMode,
  requestModalExtrude,
  subscribeExtrudeDistance,
  subscribeExtrudeRequest,
  subscribeExtrudeStructure,
  updateExtrudeSession,
} from '../lib/extrudeSession.ts'
import { armGizmo, blockPickingBriefly, gizmoBlocksPicking, ignoreRaycast, isOrbiting, releaseGizmo, setOrbiting } from '../lib/interaction.ts'
import { setCameraFocus } from '../lib/cameraFocus.ts'
import { alignOrbitUp } from '../lib/orbitUp.ts'
import { pushLiveMesh, registerLiveMesh, restoreLiveMesh, writeMeshGeometry } from '../lib/liveMesh.ts'
import { getNode, isAnyDragging, isDragging, registerNode, setDragging, unregisterNode } from '../lib/nodes.ts'
import { useKeymap } from '../lib/keybindings.ts'
import { engine } from '../studio.ts'

const sharedRaycaster = new THREE.Raycaster()
const sharedNdc = new THREE.Vector2()
const vWorld = new THREE.Vector3()
const vScreen = new THREE.Vector3()
const worldA = new THREE.Vector3()
const worldB = new THREE.Vector3()
const deltaQuaternion = new THREE.Quaternion()
const inverseQuaternion = new THREE.Quaternion()
const deltaEuler = new THREE.Euler()
const viewPoint = new THREE.Vector3()

type SubHoverPainter = {
  vertex: (position: Vec3) => void
  edge: (a: Vec3, b: Vec3) => void
  face: (mesh: EditableMesh, faceIndex: number) => void
  hide: () => void
}

const subHoverPainters = new Map<string, SubHoverPainter>()
let stickyPick: { kind: 'vertex' | 'edge'; index: number } | null = null
let subPickConsumed = false

function registerSubHover(id: string, painter: SubHoverPainter) {
  subHoverPainters.set(id, painter)
  return () => {
    if (subHoverPainters.get(id) === painter) subHoverPainters.delete(id)
  }
}

function takeSubPick() {
  const consumed = subPickConsumed
  subPickConsumed = false
  return consumed
}

function markBody(mesh: THREE.Mesh | null, id: string) {
  if (!mesh) return
  mesh.userData.fynixBody = true
  mesh.userData.fynixId = id
}

export function Viewport() {
  const snap = useEngine()
  const keymap = useKeymap()
  const seenExtrude = useRef(0)
  const shadowLight = useRef<THREE.DirectionalLight>(null)
  useEffect(() => {
    const arm = snap.view.extrudeArm
    if (!arm || arm.nonce === seenExtrude.current) return
    seenExtrude.current = arm.nonce
    requestModalExtrude(arm.objectId, arm.faceIndex)
  }, [snap.view.extrudeArm])
  const summary = useMemo(() => summarize(snap.scene), [snap.scene])
  const meshes = summary.objects.filter((object) => object.kind === 'mesh')
  const vertices = meshes.reduce((sum, object) => sum + object.vertexCount, 0)
  const triangles = meshes.reduce((sum, object) => sum + object.triangleCount, 0)
  const primary = summary.primarySelection
  const primaryObject = summary.objects.find((object) => object.id === primary)

  return (
    <div
      className="relative h-full min-h-0 min-w-0 flex-1"
      onContextMenu={(event) => event.preventDefault()}
      onDragOver={(event) => {
        if ([...event.dataTransfer.files].some(isReferenceImageFile) || event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDrop={(event) => {
        const file = [...event.dataTransfer.files].find(isReferenceImageFile)
        if (!file) return
        event.preventDefault()
        event.stopPropagation()
        void addReferenceImageFromFile(file, currentViewFacing())
      }}
    >
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_18%,#2a3548_0%,#151a23_46%,#0c0f14_100%)]" />
      <Canvas
        className="absolute inset-0"
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 1.75]}
        camera={{ position: [5.4, 3.15, 6.7], fov: 36, near: 0.1, far: 160 }}
        gl={{ antialias: true, alpha: true }}
        onPointerMissed={() => {
          if (isExtruding() || gizmoBlocksPicking() || takeSubPick() || engine.getView().editorMode === 'draw') return
          if (takeSelectGesture()) return
          engine.execute('select_object', { mode: 'clear' }, { source: 'human' })
        }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping
          gl.toneMappingExposure = 1.05
          gl.setClearColor(0x000000, 0)
        }}
      >
        <color attach="background" args={['#151a23']} />
        <fog attach="fog" args={['#12161e', 18, 46]} />
        <hemisphereLight args={['#d5e2ff', '#3a2a22', 0.55]} />
        <ambientLight intensity={0.28} />
        <directionalLight
          ref={shadowLight}
          intensity={2.4}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-bias={-0.00015}
          shadow-normalBias={0.02}
        />
        <FitDirectionalShadow light={shadowLight} />
        <directionalLight position={[-6, 4, -3]} intensity={0.45} color="#9eb6ff" />
        <StageGuides />
        <SceneNodes parentId={null} />
        <SelectionBounds ids={snap.view.editorMode === 'object' ? summary.selectedIds : []} />
        {snap.view.editorMode === 'object' ? <Gizmo /> : snap.view.editorMode === 'edit' ? <SubGizmo /> : null}
        <DrawLayer />
        <OrbitControls
          makeDefault
          enableDamping
          enableZoom
          enableRotate
          enablePan
          dampingFactor={0.12}
          rotateSpeed={0.85}
          zoomSpeed={0.85}
          panSpeed={0.8}
          minDistance={0.4}
          maxDistance={80}
          target={[0, 1.15, 0]}
          mouseButtons={{
            LEFT: -1 as THREE.MOUSE,
            MIDDLE: THREE.MOUSE.ROTATE,
            RIGHT: null as unknown as THREE.MOUSE,
          }}
          onStart={() => setOrbiting(true)}
          onEnd={() => setOrbiting(false)}
        />
        <CameraRig />
        <RestoreWorldUp />
        <ExtrudeController />
        <ScreenSubPicker />
        <ConstraintLayer />
        <ScaleLayer />
        <ModelToolLayer />
        <SelectLayer />
        <TransformGestureLayer />
        <ViewAxisBridge />
      </Canvas>
      <ExtrudeHud />
      <ConstraintPanel />
      <ScalePanel />
      <ModelToolHud />
      <EditSelectionHud />
      <PrimitiveOptionsHud />
      <ReferenceImageHud />
      <RevolveOptionsHud />
      <MarqueeOverlay />
      <TransformGestureHud />
      <SelectionBar />
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex items-end justify-between gap-3 px-3">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          {(['perspective', 'top', 'front', 'right'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              className="rounded-full border border-white/10 bg-[#10141bcc] px-2.5 py-1 text-[11px] tracking-wide text-[#d5dbe6] backdrop-blur hover:border-[#8ee0c6] hover:text-white"
              onClick={() => engine.execute('focus_camera', { preset }, { source: 'human' })}
            >
              {preset === 'perspective' ? 'Persp' : preset[0].toUpperCase() + preset.slice(1)}
            </button>
          ))}
          <button
            type="button"
            className="rounded-full border border-white/10 bg-[#10141bcc] px-2.5 py-1 text-[11px] tracking-wide text-[#d5dbe6] backdrop-blur hover:border-[#8ee0c6] hover:text-white"
            onClick={() => engine.execute('focus_camera', { target: 'selection' }, { source: 'human' })}
          >
            Focus ({formatChord(keymap.frameSelection)})
          </button>
          <button
            type="button"
            aria-label="Go to Origin"
            className="rounded-full border border-white/10 bg-[#10141bcc] px-2.5 py-1 text-[11px] tracking-wide text-[#d5dbe6] backdrop-blur hover:border-[#8ee0c6] hover:text-white"
            onClick={() => engine.execute('focus_camera', { target: 'origin' }, { source: 'human' })}
          >
            Origin
          </button>
        </div>
        <div className="max-w-[46%] rounded-full border border-white/10 bg-[#10141bcc] px-3 py-1 text-right font-mono text-[11px] text-[#c5cedd] backdrop-blur">
          <div>
            {summary.objectCount} objects · {vertices.toLocaleString()} verts · {triangles.toLocaleString()} tris
            {primaryObject ? ` · ${primaryObject.name}` : ''}
          </div>
          <div className="text-[10px] tracking-wide text-[#9aa6b8]">
            {snap.view.editorMode === 'draw'
              ? 'Middle orbit leaves Draw · Shift+middle pan · Scroll zoom · Alt suspends snap'
              : 'Middle orbit · Shift+middle pan · Scroll zoom'}
          </div>
        </div>
      </div>
    </div>
  )
}

const StageGuides = memo(function StageGuides() {
  return (
    <>
      <ShadowCatcher />
        <StudioGrid />
    </>
  )
})

function RestoreWorldUp() {
  const snap = useEngine()
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as { update?: () => void } | null
  const previous = useRef(snap.view.editorMode)
  useEffect(() => {
    const next = snap.view.editorMode
    if (shouldRestoreGrid(previous.current, next)) {
      const pose = gridPoseAfterDrawExit()
      alignOrbitUp(camera, controls, new THREE.Vector3(pose.up.x, pose.up.y, pose.up.z))
      controls?.update?.()
    }
    previous.current = next
  }, [camera, controls, snap.view.editorMode])
  return null
}

const SHADOW_DIRECTION = new THREE.Vector3(7, 11, 6)

/** Size the shadow map to the meshes so a close-up face keeps a sharp contact shadow. */
function FitDirectionalShadow({ light }: { light: RefObject<THREE.DirectionalLight | null> }) {
  const scene = useThree((state) => state.scene)
  const snap = useEngine()
  const summary = useMemo(() => summarize(snap.scene), [snap.scene])
  useLayoutEffect(() => {
    const lamp = light.current
    if (!lamp) return
    if (!lamp.target.parent) scene.add(lamp.target)
    const box = new THREE.Box3()
    let any = false
    for (const object of summary.objects) {
      if (object.kind !== 'mesh' || !object.visible) continue
      box.expandByPoint(new THREE.Vector3(object.bounds.min.x, object.bounds.min.y, object.bounds.min.z))
      box.expandByPoint(new THREE.Vector3(object.bounds.max.x, object.bounds.max.y, object.bounds.max.z))
      any = true
    }
    if (!any) box.setFromCenterAndSize(new THREE.Vector3(0, 1, 0), new THREE.Vector3(4, 3, 4))
    box.expandByPoint(new THREE.Vector3(box.min.x, Math.min(box.min.y, 0), box.min.z))
    box.expandByScalar(0.4)
    const center = box.getCenter(new THREE.Vector3())
    const radius = THREE.MathUtils.clamp(box.getBoundingSphere(new THREE.Sphere()).radius, 1.8, 36)
    const direction = lamp.position.clone().sub(lamp.target.position)
    if (direction.lengthSq() < 1e-4) direction.copy(SHADOW_DIRECTION)
    direction.normalize()
    lamp.target.position.copy(center)
    lamp.position.copy(center).addScaledVector(direction, radius * 2.4 + 8)
    const camera = lamp.shadow.camera
    camera.left = -radius
    camera.right = radius
    camera.top = radius
    camera.bottom = -radius
    camera.near = 0.5
    camera.far = radius * 5 + 16
    camera.updateProjectionMatrix()
    lamp.target.updateMatrixWorld()
    lamp.updateMatrixWorld()
  }, [light, scene, summary])
  return null
}

function ShadowCatcher() {
  const snap = useEngine()
  const mesh = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(80, 80)
    const material = new THREE.ShadowMaterial({ opacity: 0.28, depthWrite: false, side: THREE.FrontSide })
    material.transparent = true
    const plane = new THREE.Mesh(geometry, material)
    plane.rotation.x = -Math.PI / 2
    plane.position.y = -0.02
    plane.receiveShadow = true
    plane.raycast = ignoreRaycast
    plane.renderOrder = 0
    return plane
  }, [])
  if (snap.view.viewMode !== 'rendered') return null
  return <primitive object={mesh} />
}

function StudioGrid() {
  const snap = useEngine()
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as { target: THREE.Vector3 } | null
  const visible = gridVisibility(snap.view.editorMode, snap.view.drawPlane).world
  const distance = controls ? camera.position.distanceTo(controls.target) : camera.position.length()
  const fadeDistance = gridFadeDistance(distance)
  const ref = useRef<THREE.Mesh>(null)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    mesh.renderOrder = 1
    mesh.raycast = ignoreRaycast
    const material = mesh.material
    if (!Array.isArray(material)) {
      material.depthWrite = false
      material.polygonOffset = true
      material.polygonOffsetFactor = -2
      material.polygonOffsetUnits = -2
      material.transparent = true
      material.needsUpdate = true
    }
  }, [visible])
  if (!visible) return null
  return (
    <Grid
      ref={ref}
      args={[40, 40]}
      cellSize={Math.max(snap.view.snapTranslation, 0.01)}
      cellThickness={0.6}
      cellColor="#2c384c"
      sectionSize={Math.max(snap.view.snapTranslation, 0.01) * 4}
      sectionThickness={1.15}
      sectionColor="#46556e"
      fadeDistance={fadeDistance}
      fadeStrength={1.5}
      infiniteGrid
      side={THREE.DoubleSide}
      raycast={ignoreRaycast}
      frustumCulled={false}
    />
  )
}

function ExtrudeHud() {
  const active = useSyncExternalStore(subscribeExtrudeStructure, isExtruding, () => false)
  const distance = useSyncExternalStore(subscribeExtrudeDistance, getExtrudeDistance, () => 0)
  const scale = useSyncExternalStore(subscribeExtrudeDistance, getExtrudeScale, () => 1)
  const mode = useSyncExternalStore(subscribeExtrudeStructure, getExtrudeMode, () => 'depth' as const)
  if (!active) return null
  return (
    <div
      data-testid="extrude-hud"
      className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#f2d7a4]/40 bg-[#1a140c]/95 px-3 py-2 font-mono text-[12px] text-[#f2d7a4] shadow-lg"
    >
      <span>{formatExtrudeHud(distance)}</span>
      <span>Scale {scale.toFixed(2)}</span>
      <button type="button" className={`rounded px-2 py-0.5 ${mode === 'depth' ? 'bg-[#f2d7a4] text-[#1a140c]' : 'bg-white/10'}`} onClick={() => setExtrudeMode('depth')}>Depth</button>
      <button type="button" className={`rounded px-2 py-0.5 ${mode === 'scale' ? 'bg-[#f2d7a4] text-[#1a140c]' : 'bg-white/10'}`} onClick={() => setExtrudeMode('scale')}>Scale</button>
    </div>
  )
}

function ExtrudeController() {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const controls = useThree((state) => state.controls) as { enabled: boolean } | null
  const pointer = useRef({ x: 0, y: 0 })

  useFrame(() => {
    if (controls) controls.enabled = !isExtruding()
  })

  useEffect(() => subscribeExtrudeRequest(() => {
    const pending = consumeExtrudeRequest()
    if (!pending || isExtruding()) return
    const object = engine.getScene().objects[pending.objectId]
    const node = getNode(pending.objectId)
    if (!object?.mesh || !node || object.locked) return
    node.updateWorldMatrix(true, false)
    const rect = gl.domElement.getBoundingClientRect()
    beginExtrudeSession({
      objectId: pending.objectId,
      faceIndex: pending.faceIndex,
      baseMesh: object.mesh,
      normalPixels: normalPixelsForFace(camera, rect.width, rect.height, node.matrixWorld, object.mesh, pending.faceIndex),
      startPointer: { ...pointer.current },
    })
  }), [camera, gl])

  useEffect(() => {
    const dom = gl.domElement
    const localPoint = (event: PointerEvent) => {
      const rect = dom.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const onMove = (event: PointerEvent) => {
      pointer.current = localPoint(event)
      noteExtrudePointer(pointer.current.x)
      if (!isExtruding()) return
      const view = engine.getView()
      const snap = view.gridSnap || event.ctrlKey || event.metaKey ? view.snapTranslation : null
      updateExtrudeSession(pointer.current, snap)
    }
    const onDown = (event: PointerEvent) => {
      if (!isExtruding()) return
      if (event.button === 0) {
        event.preventDefault()
        event.stopPropagation()
        confirmExtrude()
      } else if (event.button === 2) {
        event.preventDefault()
        event.stopPropagation()
        abortExtrude()
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [gl])

  return null
}

function normalPixelsForFace(
  camera: THREE.Camera,
  width: number,
  height: number,
  matrix: THREE.Matrix4,
  mesh: EditableMesh,
  faceIndex: number,
) {
  const center = faceCenter(mesh, faceIndex)
  const normal = faceNormal(mesh, faceIndex)
  worldA.set(center.x, center.y, center.z).applyMatrix4(matrix)
  worldB.set(center.x + normal.x, center.y + normal.y, center.z + normal.z).applyMatrix4(matrix)
  const start = projectToRect(camera, width, height, worldA)
  const end = projectToRect(camera, width, height, worldB)
  return { x: end.x - start.x, y: end.y - start.y }
}

function projectToRect(camera: THREE.Camera, width: number, height: number, world: THREE.Vector3) {
  vScreen.copy(world).project(camera)
  return {
    x: (vScreen.x * 0.5 + 0.5) * width,
    y: (1 - (vScreen.y * 0.5 + 0.5)) * height,
  }
}

function SceneNodes({ parentId }: { parentId: string | null }) {
  const snap = useEngine()
  const children = Object.values(snap.scene.objects)
    .filter((object) => object.parentId === parentId)
    .sort((a, b) => a.createdIndex - b.createdIndex)
  return children.map((object) => (
    object.kind === 'image'
      ? <ImageNode key={object.id} object={object}><SceneNodes parentId={object.id} /></ImageNode>
      : (
        <SceneNode key={object.id} object={object}>
          <SceneNodes parentId={object.id} />
        </SceneNode>
      )
  ))
}

function ImageNode({ object, children }: { object: SceneObject; children: ReactNode }) {
  const snap = useEngine()
  const ref = useRef<THREE.Group>(null)
  const selected = snap.scene.selection.includes(object.id)
  const image = object.image
  const size = image ? planeSize(image.width, image.height) : { width: 2, height: 2 }
  const texture = useMemo(() => {
    if (!image) return null
    const next = new THREE.TextureLoader().load(image.dataUrl)
    next.colorSpace = THREE.SRGBColorSpace
    next.wrapS = THREE.ClampToEdgeWrapping
    next.wrapT = THREE.ClampToEdgeWrapping
    if (image.flipped) {
      next.repeat.x = -1
      next.offset.x = 1
    }
    return next
  }, [image?.dataUrl, image?.flipped])
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    registerNode(object.id, node)
    return () => unregisterNode(object.id, node)
  }, [object.id])
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || isDragging(object.id)) return
    node.position.set(object.transform.position.x, object.transform.position.y, object.transform.position.z)
    node.rotation.set(
      THREE.MathUtils.degToRad(object.transform.rotation.x),
      THREE.MathUtils.degToRad(object.transform.rotation.y),
      THREE.MathUtils.degToRad(object.transform.rotation.z),
    )
    node.scale.set(object.transform.scale.x, object.transform.scale.y, object.transform.scale.z)
    node.visible = object.visible
  }, [object.id, object.visible, object.transform])
  useEffect(() => () => texture?.dispose(), [texture])
  if (!image) return <group ref={ref}>{children}</group>
  return (
    <group ref={ref}>
      <mesh
        userData={{ fynixBody: true, fynixId: object.id }}
        renderOrder={image.inFront ? 24 : 2}
        onClick={(event) => {
          event.stopPropagation()
          if (object.locked || gizmoBlocksPicking() || takeSelectGesture()) return
          if (snap.view.editorMode !== 'object') return
          engine.execute('select_object', { id: object.id, mode: clickSelectMode(event) }, { source: 'human' })
        }}
      >
        <planeGeometry args={[size.width, size.height]} />
        <meshBasicMaterial
          map={texture ?? undefined}
          transparent
          opacity={image.opacity}
          side={THREE.DoubleSide}
          depthWrite={false}
          depthTest={!image.inFront}
          toneMapped={false}
        />
      </mesh>
      {selected && (
        <lineSegments renderOrder={25} raycast={ignoreRaycast}>
          <edgesGeometry args={[new THREE.PlaneGeometry(size.width, size.height)]} />
          <lineBasicMaterial color="#3b82f6" depthTest={false} />
        </lineSegments>
      )}
      {children}
    </group>
  )
}

function SceneNode({ object, children }: { object: SceneObject; children: ReactNode }) {
  const editingPivot = useSyncExternalStore(subscribePivotEdit, isPivotEditing)
  const ref = useRef<THREE.Group>(null)
  const meshRef = useRef<THREE.Mesh>(null)
  const liveGeometry = useRef<THREE.BufferGeometry | null>(null)
  const hoverEdge = useRef<THREE.LineSegments>(null)
  const hoverFaceGeo = useRef<THREE.BufferGeometry>(null)
  const hoverFaceMesh = useRef<THREE.Mesh>(null)
  const hoverPositions = useMemo(() => new Float32Array(6), [])
  const hoverVertex = useMemo(() => createHoverVertex(), [])
  const snap = useEngine()
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const selected = snap.scene.selection.includes(object.id)
  const [hovered, setHovered] = useState(false)
  const transformKey = canonical(object.transform)
  const meshKey = canonical(object.mesh ?? null)
  const materialKey = canonical(object.material ?? null)
  const geometryKey = canonical(object.geometry ?? null)
  const geometry = useMemo(() => {
    if (object.mesh) return geometryFromMesh(object.mesh)
    if (object.geometry) return buildGeometry(object.geometry)
    return null
  }, [meshKey, geometryKey, object.mesh, object.geometry])
  const structureEdges = useMemo(() => (object.mesh ? linesFromEditable(object.mesh) : null), [meshKey, object.mesh])
  const wireGeometry = useMemo(() => {
    const wires = object.mesh?.wires
    if (!wires?.length || !object.mesh) return null
    const positions: number[] = []
    for (const wire of wires) {
      for (let index = 0; index < wire.length - 1; index += 1) {
        const a = object.mesh.positions[wire[index]]
        const b = object.mesh.positions[wire[index + 1]]
        if (!a || !b) continue
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z)
      }
    }
    if (positions.length === 0) return null
    const next = new THREE.BufferGeometry()
    next.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return next
  }, [meshKey, object.mesh])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh || !geometry || !object.material) return
    const slots = materialSlotsOf(geometry)
    const materials = createSurfaceMaterials(slots, object.material, snap.view.viewMode, selected, hovered)
    mesh.material = materials.length > 1 ? materials : materials[0]
    return () => disposeSurfaceMaterials(materials)
  }, [geometry, materialKey, meshKey, object.material, selected, hovered, snap.view.viewMode])

  useEffect(() => () => geometry?.dispose(), [geometry])
  useEffect(() => () => wireGeometry?.dispose(), [wireGeometry])
  useEffect(() => () => structureEdges?.dispose(), [structureEdges])
  useEffect(() => () => {
    hoverVertex.geometry.dispose()
    const material = hoverVertex.material
    if (!Array.isArray(material)) material.dispose()
  }, [hoverVertex])

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    registerNode(object.id, node)
    return () => unregisterNode(object.id, node)
  }, [object.id])

  useLayoutEffect(() => {
    const node = ref.current
    if (!node || isDragging(object.id)) return
    node.position.set(object.transform.position.x, object.transform.position.y, object.transform.position.z)
    node.rotation.set(
      THREE.MathUtils.degToRad(object.transform.rotation.x),
      THREE.MathUtils.degToRad(object.transform.rotation.y),
      THREE.MathUtils.degToRad(object.transform.rotation.z),
    )
    node.scale.set(object.transform.scale.x, object.transform.scale.y, object.transform.scale.z)
    node.visible = object.visible
  }, [object.id, object.visible, transformKey, object.transform])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh || !geometry) return
    return registerLiveMesh(object.id, {
      apply(live) {
        const current = mesh.geometry ?? geometry
        const next = writeMeshGeometry(current, live)
        if (next !== current) {
          mesh.geometry = next
          if (liveGeometry.current && liveGeometry.current !== next && liveGeometry.current !== geometry) liveGeometry.current.dispose()
          liveGeometry.current = next
        }
      },
      restore() {
        const live = liveGeometry.current
        if (live) {
          if (mesh.geometry === live) mesh.geometry = geometry
          live.dispose()
          liveGeometry.current = null
        }
        if (object.mesh && mesh.geometry === geometry) writeMeshGeometry(geometry, object.mesh)
      },
    })
  }, [geometry, object.id, object.mesh])

  useLayoutEffect(() => {
    markBody(meshRef.current, object.id)
  })

  useLayoutEffect(() => {
    return registerSubHover(object.id, {
      vertex(position) {
        const attribute = hoverVertex.geometry.getAttribute('position') as THREE.BufferAttribute
        attribute.setXYZ(0, position.x, position.y, position.z)
        attribute.needsUpdate = true
        hoverVertex.visible = true
        if (hoverEdge.current) hoverEdge.current.visible = false
        if (hoverFaceMesh.current) hoverFaceMesh.current.visible = false
      },
      edge(a, b) {
        const attribute = hoverEdge.current?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
        if (!attribute || !hoverEdge.current) return
        attribute.setXYZ(0, a.x, a.y, a.z)
        attribute.setXYZ(1, b.x, b.y, b.z)
        attribute.needsUpdate = true
        hoverEdge.current.visible = true
        hoverVertex.visible = false
        if (hoverFaceMesh.current) hoverFaceMesh.current.visible = false
      },
      face(mesh, faceIndex) {
        const visible = writeFaceFill(hoverFaceGeo.current, mesh, faceIndex)
        if (hoverFaceMesh.current) hoverFaceMesh.current.visible = visible
        hoverVertex.visible = false
        if (hoverEdge.current) hoverEdge.current.visible = false
      },
      hide() {
        hoverVertex.visible = false
        if (hoverEdge.current) hoverEdge.current.visible = false
        if (hoverFaceMesh.current) hoverFaceMesh.current.visible = false
      },
    })
  }, [hoverVertex, object.id])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh || !geometry) return
    const live = liveGeometry.current
    if (live && (isExtruding() || isDragging(object.id))) {
      if (mesh.geometry !== live) mesh.geometry = live
      return
    }
    if (live && live !== geometry) {
      if (mesh.geometry === live) mesh.geometry = geometry
      live.dispose()
      liveGeometry.current = null
    }
    if (mesh.geometry !== geometry) mesh.geometry = geometry
  })

  return (
    <group ref={ref}>
      {geometry && object.material && (
        <mesh
          ref={meshRef}
          geometry={geometry}
          visible={snap.view.viewMode !== 'wireframe'}
          castShadow={snap.view.viewMode === 'rendered'}
          receiveShadow={snap.view.viewMode === 'rendered'}
          renderOrder={1}
          onPointerUp={(event) => {
            if (!gizmoBlocksPicking() && !isExtruding()) return
            event.stopPropagation()
          }}
          onClick={(event) => {
            event.stopPropagation()
            if (gizmoBlocksPicking() || isExtruding() || takeSelectGesture()) return
            if (snap.view.editorMode === 'draw') return
            if (snap.view.editorMode === 'object') {
              engine.execute('select_object', { id: object.id, mode: clickSelectMode(event) }, { source: 'human' })
              return
            }
            if (object.id !== snap.view.editTargetId) return
            const hit = pickAt(event, object, ref.current, camera, size, snap.view.selectionMode)
            if (hit) engine.execute('select_sub_element', { id: object.id, kind: hit.kind, index: hit.index, mode: clickSelectMode(event) }, { source: 'human' })
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            engine.execute('focus_camera', { id: object.id }, { source: 'human' })
          }}
          onPointerOver={(event) => {
            event.stopPropagation()
            if (isExtruding() || isAnyDragging()) return
            setHovered(true)
            document.body.style.cursor = 'pointer'
          }}
          onPointerOut={() => {
            if (isExtruding() || isAnyDragging()) return
            setHovered(false)
            document.body.style.cursor = ''
          }}
        />
      )}
      {pivotMarkerVisible({ selected, transformMode: snap.view.transformMode, editingPivot, pivot: object.pivot }) && object.kind === 'mesh' && (
        <mesh renderOrder={30} raycast={ignoreRaycast}>
          <sphereGeometry args={[0.04, 16, 12]} />
          <meshBasicMaterial color="#ffb25a" depthTest={false} transparent opacity={0.95} toneMapped={false} />
        </mesh>
      )}
      {structureEdges && (showCommittedDrawEdges(snap.view.editorMode) || snap.view.viewMode === 'wireframe' || showSolidObjectEdges(snap.view.editorMode, snap.view.viewMode)) && (
        <lineSegments geometry={structureEdges} renderOrder={4} raycast={ignoreRaycast}>
          <lineBasicMaterial
            key={showSolidObjectEdges(snap.view.editorMode, snap.view.viewMode) ? 'solid-edges' : 'overlay-edges'}
            color={snap.view.viewMode === 'wireframe' ? '#d5deea' : '#141820'}
            transparent={!showSolidObjectEdges(snap.view.editorMode, snap.view.viewMode)}
            opacity={showSolidObjectEdges(snap.view.editorMode, snap.view.viewMode) ? 1 : 0.95}
            toneMapped={false}
            depthWrite={false}
            depthTest={snap.view.viewMode !== 'wireframe'}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
            onBeforeCompile={showSolidObjectEdges(snap.view.editorMode, snap.view.viewMode) ? biasCoplanarEdgeDepth : undefined}
          />
        </lineSegments>
      )}
      {wireGeometry && (
        <lineSegments
          geometry={wireGeometry}
          onClick={(event) => {
            event.stopPropagation()
            if (snap.view.editorMode !== 'object') return
            engine.execute('select_object', { id: object.id, mode: clickSelectMode(event) }, { source: 'human' })
          }}
        >
          <lineBasicMaterial
            color={selected ? '#3b82f6' : '#d7efe4'}
            depthTest={markerUsesDepthTest(snap.view.viewMode)}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </lineSegments>
      )}
      {geometry && (
        <>
          <primitive object={hoverVertex} />
          <lineSegments ref={hoverEdge} visible={false} renderOrder={11} raycast={ignoreRaycast}>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[hoverPositions, 3]} />
            </bufferGeometry>
            <lineBasicMaterial color="#f0c27a" depthTest={markerUsesDepthTest(snap.view.viewMode)} depthWrite={false} />
          </lineSegments>
          <mesh ref={hoverFaceMesh} visible={false} renderOrder={7} raycast={ignoreRaycast} frustumCulled={false}>
            <bufferGeometry ref={hoverFaceGeo} />
            <meshBasicMaterial
              color="#f0c27a"
              transparent
              opacity={0.55}
              depthTest={markerUsesDepthTest(snap.view.viewMode)}
              depthWrite={false}
              depthFunc={THREE.LessEqualDepth}
              side={THREE.DoubleSide}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
            />
          </mesh>
        </>
      )}
      {object.mesh && snap.view.editorMode === 'edit' && snap.view.editTargetId === object.id && (
        <MeshOverlay
          objectId={object.id}
          mesh={object.mesh}
          mode={snap.view.selectionMode}
          selected={(snap.scene.subSelections ?? []).filter((item) => item.objectId === object.id)}
        />
      )}
      {object.mesh && snap.view.showEditHighlights && object.editOwners && (
        <EditHighlight mesh={object.mesh} owners={object.editOwners} />
      )}
      {children}
    </group>
  )
}

function shouldSkipHover(id: string) {
  return isAnyDragging() || isDragging(id) || isOrbiting() || gizmoBlocksPicking() || isExtruding()
}

function pickAt(
  event: { pointer: { x: number; y: number }; ray: THREE.Ray },
  object: SceneObject,
  node: THREE.Object3D | null,
  camera: THREE.Camera,
  size: { width: number; height: number },
  mode: SelectionMode,
) {
  if (!object.mesh || !node || mode === 'object') return null
  sharedNdc.set(event.pointer.x, event.pointer.y)
  sharedRaycaster.setFromCamera(sharedNdc, camera)
  node.updateWorldMatrix(true, false)
  const matrix = node.matrixWorld
  const localToWorld = (point: Vec3) => {
    vWorld.set(point.x, point.y, point.z).applyMatrix4(matrix)
    return { x: vWorld.x, y: vWorld.y, z: vWorld.z }
  }
  const worldToScreen = (point: Vec3) => projectToScreen(camera, point, size)
  const origin = sharedRaycaster.ray.origin
  const direction = sharedRaycaster.ray.direction
  return pickSubElement({
    mesh: object.mesh,
    localToWorld,
    worldToScreen,
    rayOrigin: { x: origin.x, y: origin.y, z: origin.z },
    rayDirection: { x: direction.x, y: direction.y, z: direction.z },
    pointer: {
      x: (event.pointer.x * 0.5 + 0.5) * size.width,
      y: (1 - (event.pointer.y * 0.5 + 0.5)) * size.height,
    },
    mode,
    sticky: stickyPick,
  })
}

function projectToScreen(camera: THREE.Camera, point: Vec3, size: { width: number; height: number }) {
  viewPoint.copy(vWorld.set(point.x, point.y, point.z)).applyMatrix4(camera.matrixWorldInverse)
  if (viewPoint.z >= -1e-4) return { x: 1e7, y: 1e7 }
  vScreen.set(point.x, point.y, point.z).project(camera)
  return {
    x: (vScreen.x * 0.5 + 0.5) * size.width,
    y: (1 - (vScreen.y * 0.5 + 0.5)) * size.height,
  }
}

function startRevolveFromSelection() {
  const scene = engine.getScene()
  const id = scene.selection[scene.selection.length - 1]
  const object = id ? scene.objects[id] : undefined
  let profile = object?.mesh?.wires?.[0]?.map((index) => object.mesh!.positions[index]) ?? []
  if (profile.length < 2 && object?.mesh) {
    const edges = (scene.subSelections ?? []).filter((item) => item.objectId === object.id && item.kind === 'edge').map((item) => item.index)
    if (edges.length > 0) profile = profileFromEdgeChain(object.mesh, edges)
    else if (object.mesh.faces[0]) profile = object.mesh.faces[0].map((index) => object.mesh!.positions[index])
  }
  if (profile.length < 2) {
    engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })
    beginRevolve([])
    return
  }
  beginRevolve(profile)
}

function SelectionBar() {
  const snap = useEngine()
  const keymap = useKeymap()
  const sub = snap.scene.subSelection
  const editing = subObjectToolsVisible(snap.view.editorMode)
  const drawing = snap.view.editorMode === 'draw'
  const drawTools: Array<{ tool: 'line' | 'freehand' | 'rectangle' | 'circle' | 'arc' | 'polygon'; label: string; icon: typeof LineToolIcon }> = [
    { tool: 'line', label: 'Line — click points, Enter to finish', icon: LineToolIcon },
    { tool: 'freehand', label: 'Freehand — drag', icon: FreehandToolIcon },
    { tool: 'rectangle', label: 'Rectangle — drag', icon: RectangleToolIcon },
    { tool: 'circle', label: 'Circle — click center, click edge', icon: CircleToolIcon },
    { tool: 'arc', label: 'Arc — three clicks', icon: ArcToolIcon },
    { tool: 'polygon', label: 'Polygon — drag from center', icon: PolygonToolIcon },
  ]
  const primaryId = snap.scene.selection[snap.scene.selection.length - 1]
  const primary = primaryId ? snap.scene.objects[primaryId] : undefined
  const editTarget = snap.view.editTargetId ? snap.scene.objects[snap.view.editTargetId] : undefined
  const canEdit = Boolean((primary?.kind === 'mesh' && primary.mesh && !primary.locked) || (editing && editTarget?.mesh && !editTarget.locked))
  const modes: Array<{ mode: Exclude<SelectionMode, 'object'>; label: string; key: string; icon: typeof ObjectModeIcon }> = [
    { mode: 'auto', label: 'Auto', key: '1', icon: AutoModeIcon },
    { mode: 'vertex', label: 'Vertex', key: '2', icon: VertexModeIcon },
    { mode: 'edge', label: 'Edge', key: '3', icon: EdgeModeIcon },
    { mode: 'face', label: 'Face', key: '4', icon: FaceModeIcon },
  ]
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex items-start justify-between gap-3 px-3">
      <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Select"
                aria-pressed={snap.view.selectArmed}
                className={`grid size-8 place-items-center rounded-full ${snap.view.selectArmed ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                onClick={() => engine.execute('set_select_tool', { tool: 'click' }, { source: 'human' })}
              >
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
                  <path d="M3 2.5 12.5 8.2 8.4 9.1 7.2 13.4 3 2.5Z" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Select — drag empty space to box-select when nothing is selected</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Object"
                aria-pressed={snap.view.editorMode === 'object'}
                className={`grid size-8 place-items-center rounded-full ${snap.view.editorMode === 'object' ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                onClick={() => engine.execute('set_editor_mode', { mode: 'object' }, { source: 'human' })}
              >
                <ObjectModeIcon className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Object</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <button
                  type="button"
                  aria-label={canEdit || editing ? 'Edit (Tab)' : 'Select a mesh before Edit mode'}
                  aria-pressed={editing}
                  disabled={!canEdit && !editing}
                  className={`grid size-8 place-items-center rounded-full ${editing ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'} disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent`}
                  onClick={() => engine.execute('set_editor_mode', { mode: 'edit' }, { source: 'human' })}
                >
                  <EditModeIcon className="size-4" />
                </button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{canEdit || editing ? 'Edit (Tab)' : 'Select a mesh before Edit mode'}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Draw (D)"
                aria-pressed={drawing}
                className={`grid size-8 place-items-center rounded-full ${drawing ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                onClick={() => engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })}
              >
                <DrawModeIcon className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Draw ({formatChord(keymap.drawMode)})</TooltipContent>
          </Tooltip>
          <ConstraintToolButton />
        </div>
        <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur" aria-label="Selection tools">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Select All"
                className="grid size-8 place-items-center rounded-full text-[#d5dbe6] hover:bg-white/10"
                onClick={() => engine.execute('select_object', { target: 'all' }, { source: 'human' })}
              >
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
                  <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
                  <path d="M5 8.1 7.1 10.2 11.2 5.8" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Select All ({formatChord(keymap.selectAll)})</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Loop Select"
                aria-pressed={snap.view.selectTool === 'loop'}
                className={`grid size-8 place-items-center rounded-full ${snap.view.selectTool === 'loop' ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                onClick={() => engine.execute('set_select_tool', { tool: snap.view.selectTool === 'loop' ? 'click' : 'loop' }, { source: 'human' })}
              >
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
                  <ellipse cx="8" cy="8" rx="5.5" ry="3.2" />
                  <path d="M8 2.4v11.2" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Loop Select — drag on a face or edge. Alt-drag also works.</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Revolve"
                className="grid size-8 place-items-center rounded-full text-[#d5dbe6] hover:bg-white/10"
                onClick={() => startRevolveFromSelection()}
              >
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
                  <path d="M5 3.2c3.4 0 5.6 2.2 5.6 4.8S8.4 12.8 5 12.8" />
                  <path d="M5 3.2v9.6" />
                  <path d="M11.8 6.2c.8.6 1.2 1.3 1.2 1.8s-.4 1.2-1.2 1.8" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Revolve ({formatChord(keymap.revolve)}) — spin a profile around an axis</TooltipContent>
          </Tooltip>
        </div>
        {drawing && (
          <>
            <div className="h-6 w-px bg-white/20" aria-hidden />
            <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur" aria-label="Drawing plane">
              {(['x', 'y', 'z'] as const).map((axis) => (
                <button
                  key={axis}
                  type="button"
                  aria-label={`Draw axis ${axis.toUpperCase()}`}
                  aria-pressed={snap.view.drawAxis === axis}
                  className={`rounded-full px-2 py-1 font-mono text-[11px] ${snap.view.drawAxis === axis ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                  onClick={() => engine.execute('set_draw_plane', { axis }, { source: 'human' })}
                >
                  {axis.toUpperCase()}
                </button>
              ))}
              {(['XY', 'YZ', 'XZ'] as const).map((plane) => {
                const active = snap.view.drawPlane?.kind === 'axis' && snap.view.drawPlane.plane === plane
                return (
                  <button
                    key={plane}
                    type="button"
                    aria-pressed={active}
                    className={`rounded-full px-2 py-1 font-mono text-[11px] ${active ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                    onClick={() => engine.execute('set_draw_plane', { plane }, { source: 'human' })}
                  >
                    {plane}
                  </button>
                )
              })}
              <button
                type="button"
                aria-label="Pick face"
                aria-pressed={snap.view.drawPlane?.kind === 'face'}
                className={`rounded-full px-2 py-1 text-[11px] ${snap.view.drawPlane?.kind === 'face' ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                onClick={() => {
                  const sub = engine.getScene().subSelection
                  if (sub?.kind === 'face') {
                    engine.execute('set_draw_plane', { objectId: sub.objectId, faceIndex: sub.index }, { source: 'human' })
                  }
                }}
              >
                Pick face
              </button>
              <span className="px-1.5 text-[11px] text-[#9aa6b8]">
                {snap.view.drawPlane?.kind === 'face' ? `Face #${snap.view.drawPlane.faceIndex}` : 'Click a face'}
              </span>
            </div>
            <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur" aria-label="Draw tools">
              {drawTools.map((item) => {
                const active = snap.view.drawTool === item.tool
                return (
                  <Tooltip key={item.tool}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={item.label}
                        aria-pressed={active}
                        className={`grid size-8 place-items-center rounded-full ${active ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                        onClick={() => engine.execute('set_draw_tool', { tool: item.tool }, { source: 'human' })}
                      >
                        <item.icon className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{item.label}</TooltipContent>
                  </Tooltip>
                )
              })}
              <FillButton />
            </div>
          </>
        )}
        {editing && (
          <>
            <div className="h-6 w-px bg-white/20" aria-hidden />
            <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur">
              {modes.map((item) => {
                const active = snap.view.selectionMode === item.mode
                return (
                  <Tooltip key={item.mode}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={`${item.label} (${item.key})`}
                        aria-pressed={active}
                        className={`grid size-8 place-items-center rounded-full ${active ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
                        onClick={() => engine.execute('set_selection_mode', { mode: item.mode }, { source: 'human' })}
                      >
                        <item.icon className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{item.label} ({item.key})</TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
            <div className="h-6 w-px bg-white/20" aria-hidden />
            <EditToolBar
              onExtrude={() => {
                if (sub?.kind === 'face') requestModalExtrude(sub.objectId, sub.index)
              }}
              onFill={() => engine.execute('fill', {}, { source: 'human' })}
            />
          </>
        )}
      </div>
      <div className="pointer-events-auto flex flex-col items-end gap-1">
        <ViewModeSwitch />
        <EditHighlightToggle />
        <ViewAxisGizmo />
        <button
          type="button"
          aria-label="Draw axis from view gizmo"
          className="pointer-events-auto rounded-full border border-white/10 bg-[#10141bcc] px-2 py-1 text-[11px] text-[#d5dbe6] backdrop-blur hover:border-[#8ee0c6]"
          onClick={() => engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })}
        >
          Draw axis
        </button>
      </div>
    </div>
  )
}

function EditHighlightToggle() {
  const snap = useEngine()
  const active = snap.view.showEditHighlights
  return (
    <button
      type="button"
      aria-label="Edits"
      aria-pressed={active}
      className={`rounded-full border border-white/10 px-2 py-1 text-[11px] backdrop-blur ${active ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-[#10141bcc] text-[#d5dbe6] hover:bg-white/10'}`}
      onClick={() => engine.execute('set_edit_highlights', {}, { source: 'human' })}
    >
      Edits
    </button>
  )
}

function ViewModeSwitch() {
  const snap = useEngine()
  const modes = [
    ['wireframe', 'Wire'],
    ['solid', 'Solid'],
    ['rendered', 'Render'],
  ] as const
  return (
    <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur" aria-label="View mode">
      {modes.map(([mode, label]) => {
        const active = snap.view.viewMode === mode
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={active}
            className={`rounded-full px-2 py-1 text-[11px] ${active ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
            onClick={() => engine.execute('set_view_mode', { mode }, { source: 'human' })}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

function ConstraintToolButton() {
  const keymap = useKeymap()
  const active = useSyncExternalStore(subscribeConstraint, () => constraintState().phase !== 'idle')
  const label = `Constraint (${formatChord(keymap.constrain)})`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          className={`grid size-8 place-items-center rounded-full ${active ? 'bg-[#f2d7a4] text-[#1a140c]' : 'text-[#f2d7a4] hover:bg-white/10'}`}
          onClick={() => engine.execute('begin_constraint', {}, { source: 'human' })}
        >
          <Ruler className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}. Click again or press Escape to exit.</TooltipContent>
    </Tooltip>
  )
}

function FillButton() {
  const keymap = useKeymap()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Fill"
          className="grid size-8 place-items-center rounded-full text-[#d7efe4] hover:bg-white/10"
          onClick={() => engine.execute('fill', {}, { source: 'human' })}
        >
          <FillFaceIcon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>Fill ({formatChord(keymap.fill)})</TooltipContent>
    </Tooltip>
  )
}

function EditHighlight({ mesh, owners }: { mesh: EditableMesh; owners: NonNullable<SceneObject['editOwners']> }) {
  const geometry = useMemo(() => {
    const faces = owners.faces.flatMap((owner, index) => (owner ? [index] : []))
    const next = new THREE.BufferGeometry()
    writeFaceFills(next, mesh, faces)
    return next
  }, [mesh, owners])
  useEffect(() => () => geometry.dispose(), [geometry])
  if (owners.faces.every((owner) => !owner)) return null
  return (
    <mesh geometry={geometry} renderOrder={6} raycast={ignoreRaycast} frustumCulled={false}>
      <meshBasicMaterial color="#7ad7ff" transparent opacity={0.38} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
    </mesh>
  )
}

function MeshOverlay({
  objectId,
  mesh,
  mode,
  selected,
}: {
  objectId: string
  mesh: EditableMesh
  mode: SelectionMode
  selected: Array<{ kind: SubElementKind; index: number }>
}) {
  const edgeGeo = useRef<THREE.BufferGeometry>(null)
  const pointGeo = useRef<THREE.BufferGeometry>(null)
  const faceGeo = useRef<THREE.BufferGeometry>(null)
  const selectedEdgeGeo = useRef<THREE.BufferGeometry>(null)
  const selectedPointGeo = useRef<THREE.BufferGeometry>(null)
  const faceMesh = useRef<THREE.Mesh>(null)
  const edgeMat = useRef<THREE.LineBasicMaterial>(null)
  const pointMat = useRef<THREE.PointsMaterial>(null)
  const selectedPointMat = useRef<THREE.PointsMaterial>(null)
  const selectedRef = useRef(selected)
  const meshRef = useRef(mesh)
  selectedRef.current = selected
  meshRef.current = mesh
  const snap = useEngine()
  const depthTest = markerUsesDepthTest(snap.view.viewMode)
  const markers = markerVisibility(mode === 'object' ? 'object' : 'edit', mode)
  const showPoints = markers.vertices
  const showEdges = markers.edges

  const paint = (live: EditableMesh, current: Array<{ kind: SubElementKind; index: number }>) => {
    const split = markerSplit(live, current)
    writeEdges(edgeGeo.current, live, split.idleEdgeIndices)
    writeEdges(selectedEdgeGeo.current, live, split.selectedEdgeIndices)
    writePoints(pointGeo.current, live, split.idleVertexIndices)
    writePoints(selectedPointGeo.current, live, split.selectedVertexIndices)
    const selectedFaces = current.filter((item) => item.kind === 'face').map((item) => item.index)
    const faceVisible = writeFaceFills(faceGeo.current, live, selectedFaces)
    if (faceMesh.current) faceMesh.current.visible = faceVisible
  }

  useLayoutEffect(() => {
    paint(mesh, selected)
    const pointSize = mode === 'vertex' ? 7 : 6
    if (edgeMat.current) edgeMat.current.opacity = mode === 'edge' ? 0.95 : 0.72
    if (pointMat.current) pointMat.current.size = pointSize
    if (selectedPointMat.current) selectedPointMat.current.size = pointSize
  }, [mesh, mode, selected])

  useLayoutEffect(() => {
    return registerLiveMesh(objectId, {
      apply: (live) => paint(live, selectedRef.current),
      restore: () => paint(meshRef.current, selectedRef.current),
    })
  }, [objectId])

  return (
    <group raycast={ignoreRaycast}>
      <lineSegments visible={showEdges} renderOrder={4} raycast={ignoreRaycast}>
        <bufferGeometry ref={edgeGeo} />
        <lineBasicMaterial ref={edgeMat} color={IDLE_MARKER_COLOR} transparent depthTest={depthTest} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
      </lineSegments>
      <lineSegments visible={showEdges} renderOrder={5} raycast={ignoreRaycast}>
        <bufferGeometry ref={selectedEdgeGeo} />
        <lineBasicMaterial color={SELECTED_MARKER_COLOR} transparent depthTest={depthTest} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
      </lineSegments>
      <points visible={showPoints} renderOrder={6} raycast={ignoreRaycast}>
        <bufferGeometry ref={pointGeo} />
        <pointsMaterial ref={pointMat} map={vertexMarkerTexture} color={IDLE_MARKER_COLOR} size={7} sizeAttenuation={false} transparent depthTest={depthTest} depthWrite={false} />
      </points>
      <points visible={showPoints} renderOrder={9} raycast={ignoreRaycast}>
        <bufferGeometry ref={selectedPointGeo} />
        <pointsMaterial ref={selectedPointMat} map={vertexMarkerTexture} color={SELECTED_MARKER_COLOR} size={7} sizeAttenuation={false} transparent depthTest={depthTest} depthWrite={false} />
      </points>
      <mesh ref={faceMesh} visible={false} renderOrder={8} raycast={ignoreRaycast} frustumCulled={false}>
        <bufferGeometry ref={faceGeo} />
        <meshBasicMaterial
          color="#3dceb0"
          transparent
          opacity={0.72}
          depthTest={depthTest}
          depthWrite={false}
          depthFunc={THREE.LessEqualDepth}
          side={THREE.DoubleSide}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>
    </group>
  )
}

function ensurePositions(geometry: THREE.BufferGeometry, floats: number) {
  let attribute = geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!attribute || attribute.array.length !== floats) {
    attribute = new THREE.BufferAttribute(new Float32Array(floats), 3)
    geometry.setAttribute('position', attribute)
  }
  return attribute
}

function writeEdges(geometry: THREE.BufferGeometry | null, mesh: EditableMesh, indices: number[]) {
  if (!geometry) return
  const edges = meshEdges(mesh)
  const attribute = ensurePositions(geometry, Math.max(indices.length, 1) * 6)
  const array = attribute.array as Float32Array
  let offset = 0
  for (const index of indices) {
    const edge = edges[index]
    const a = edge ? mesh.positions[edge.a] : undefined
    const b = edge ? mesh.positions[edge.b] : undefined
    if (!a || !b) continue
    array[offset++] = a.x
    array[offset++] = a.y
    array[offset++] = a.z
    array[offset++] = b.x
    array[offset++] = b.y
    array[offset++] = b.z
  }
  attribute.needsUpdate = true
  geometry.setDrawRange(0, offset / 3)
  geometry.computeBoundingSphere()
}

const vertexMarkerTexture = createVertexMarkerTexture()

function createVertexMarkerTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    context.clearRect(0, 0, 64, 64)
    context.fillStyle = '#ffffff'
    context.beginPath()
    context.arc(32, 32, 24, 0, Math.PI * 2)
    context.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  return texture
}

function writePoints(geometry: THREE.BufferGeometry | null, mesh: EditableMesh, indices: number[]) {
  if (!geometry) return
  const attribute = ensurePositions(geometry, Math.max(indices.length, 1) * 3)
  const array = attribute.array as Float32Array
  let offset = 0
  for (const index of indices) {
    const position = mesh.positions[index]
    if (!position) continue
    array[offset++] = position.x
    array[offset++] = position.y
    array[offset++] = position.z
  }
  attribute.needsUpdate = true
  geometry.setDrawRange(0, offset / 3)
  geometry.computeBoundingSphere()
}

function writeFaceFill(geometry: THREE.BufferGeometry | null, mesh: EditableMesh, faceIndex: number) {
  if (!geometry) return false
  const corners = faceTriangleCorners(mesh, faceIndex)
  if (corners.length === 0) return false
  const attribute = ensurePositions(geometry, corners.length * 9)
  const array = attribute.array as Float32Array
  let offset = 0
  for (const [a, b, c] of corners) {
    for (const point of [a, b, c]) {
      array[offset++] = point.x
      array[offset++] = point.y
      array[offset++] = point.z
    }
  }
  attribute.needsUpdate = true
  geometry.setDrawRange(0, offset / 3)
  geometry.computeBoundingSphere()
  return true
}

function writeFaceFills(geometry: THREE.BufferGeometry | null, mesh: EditableMesh, faceIndices: number[]) {
  if (!geometry) return false
  const triangles = faceIndices.flatMap((faceIndex) => faceTriangleCorners(mesh, faceIndex))
  if (triangles.length === 0) return false
  const attribute = ensurePositions(geometry, triangles.length * 9)
  const array = attribute.array as Float32Array
  let offset = 0
  for (const [a, b, c] of triangles) {
    for (const point of [a, b, c]) {
      array[offset++] = point.x
      array[offset++] = point.y
      array[offset++] = point.z
    }
  }
  attribute.needsUpdate = true
  geometry.setDrawRange(0, offset / 3)
  geometry.computeBoundingSphere()
  return true
}

function SubGizmo() {
  const snap = useEngine()
  const scaling = useSyncExternalStore(subscribeScale, isScaling)
  const sub = snap.scene.subSelection
  const helper = useMemo(() => new THREE.Object3D(), [])
  const controls = useRef<{ enabled: boolean } | null>(null)
  const drag = useRef<{ position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3; items: Array<{ kind: SubElementKind; index: number }> } | null>(null)
  const preview = useRef<EditableMesh | null>(null)
  const object = sub ? snap.scene.objects[sub.objectId] : undefined
  const selectedItems = (snap.scene.subSelections ?? []).filter((item) => item.objectId === sub?.objectId && item.kind === sub?.kind)
  const items = selectedItems.length > 0 ? selectedItems : sub ? [sub] : []
  const itemKey = items.map((item) => `${item.kind}:${item.index}`).join('|')

  useFrame(() => {
    if (controls.current) controls.current.enabled = !isExtruding()
  })

  useLayoutEffect(() => {
    const node = sub ? getNode(sub.objectId) : undefined
    const mesh = object?.mesh
    if (!node || !sub || !mesh) return
    const center = items.length > 0 ? selectionCentroid(mesh, items) : elementCenter(mesh, sub.kind, sub.index)
    node.add(helper)
    helper.position.set(center.x, center.y, center.z)
    helper.rotation.set(0, 0, 0)
    helper.scale.set(1, 1, 1)
    return () => {
      node.remove(helper)
    }
  }, [helper, itemKey, object?.mesh, sub])

  if (!sub || !object?.mesh || object.locked || !object.visible) return null
  const snapOn = snap.view.gridSnap
  return (
    <TransformControls
      ref={(node) => {
        controls.current = node as { enabled: boolean } | null
        if (node) patchGizmoArrows(node as unknown as THREE.Object3D & { updateMatrixWorld: (force?: boolean) => void })
      }}
      object={helper}
      enabled={!scaling}
      mode={snap.view.transformMode}
      space="local"
      size={0.7}
      translationSnap={snapOn ? snap.view.snapTranslation : null}
      rotationSnap={snapOn ? THREE.MathUtils.degToRad(snap.view.snapRotation) : null}
      scaleSnap={snapOn ? snap.view.snapScale : null}
      onMouseDown={() => {
        armGizmo()
        setDragging(sub.objectId, true)
        const list = items.length > 0 ? items.map((item) => ({ kind: item.kind, index: item.index })) : [{ kind: sub.kind, index: sub.index }]
        drag.current = { position: helper.position.clone(), quaternion: helper.quaternion.clone(), scale: helper.scale.clone(), items: list }
        preview.current = { positions: object.mesh!.positions.map((position) => ({ ...position })), faces: object.mesh!.faces, edited: true }
      }}
      onObjectChange={() => {
        const start = drag.current
        const mesh = object.mesh
        const target = preview.current
        if (!start || !mesh || !sub || !target) return
        const change = deltaFromHelper(helper, start)
        if (!change) {
          pushLiveMesh(sub.objectId, mesh)
          return
        }
        transformSelectionInto(mesh, target, start.items, change)
        pushLiveMesh(sub.objectId, target)
      }}
      onMouseUp={() => {
        const start = drag.current
        const mesh = object.mesh
        setDragging(sub.objectId, false)
        releaseGizmo()
        const change = start && mesh && sub ? deltaFromHelper(helper, start) : null
        const list = start?.items ?? []
        preview.current = null
        if (!change || !sub || list.length === 0) {
          if (sub) restoreLiveMesh(sub.objectId)
          return
        }
        const result = engine.execute('transform_sub_element', {
          id: sub.objectId,
          kind: list[0].kind,
          index: list[list.length - 1].index,
          indices: list.map((item) => item.index),
          ...change,
        }, { source: 'human' })
        if (!result.ok) restoreLiveMesh(sub.objectId)
      }}
    />
  )
}

function deltaFromHelper(helper: THREE.Object3D, start: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }) {
  const translate = { x: helper.position.x - start.position.x, y: helper.position.y - start.position.y, z: helper.position.z - start.position.z }
  inverseQuaternion.copy(start.quaternion).invert()
  deltaQuaternion.copy(helper.quaternion).multiply(inverseQuaternion)
  deltaEuler.setFromQuaternion(deltaQuaternion, 'XYZ')
  const rotate = {
    x: THREE.MathUtils.radToDeg(deltaEuler.x),
    y: THREE.MathUtils.radToDeg(deltaEuler.y),
    z: THREE.MathUtils.radToDeg(deltaEuler.z),
  }
  const scale = {
    x: helper.scale.x / (start.scale.x || 1),
    y: helper.scale.y / (start.scale.y || 1),
    z: helper.scale.z / (start.scale.z || 1),
  }
  const change: { translate?: Vec3; rotate?: Vec3; scale?: Vec3 } = {}
  if (Math.hypot(translate.x, translate.y, translate.z) > 1e-4) change.translate = translate
  if (Math.hypot(rotate.x, rotate.y, rotate.z) > 0.05) change.rotate = rotate
  if (Math.abs(scale.x - 1) + Math.abs(scale.y - 1) + Math.abs(scale.z - 1) > 1e-3) change.scale = scale
  return Object.keys(change).length ? change : null
}

function Gizmo() {
  const snap = useEngine()
  const scaling = useSyncExternalStore(subscribeScale, isScaling)
  const primary = snap.scene.selection[snap.scene.selection.length - 1]
  const object = primary ? snap.scene.objects[primary] : undefined
  const [target, setTarget] = useState<THREE.Object3D | null>(null)
  const controls = useRef<{ enabled: boolean } | null>(null)
  const dragStart = useRef<Transform | null>(null)
  const groupDrag = useRef<{ starts: Map<string, THREE.Matrix4>; primaryStart: THREE.Matrix4 } | null>(null)

  useFrame(() => {
    if (controls.current) controls.current.enabled = !isExtruding()
  })

  useLayoutEffect(() => {
    const node = primary ? getNode(primary) ?? null : null
    setTarget((current) => (current === node ? current : node))
  }, [primary, snap.revision])

  if (!target || !object || !primary || object.locked || !object.visible) return null
  const snapOn = snap.view.gridSnap
  return (
    <TransformControls
      ref={(node) => {
        controls.current = node as { enabled: boolean } | null
        if (node) patchGizmoArrows(node as unknown as THREE.Object3D & { updateMatrixWorld: (force?: boolean) => void })
      }}
      object={target}
      enabled={!scaling}
      mode={snap.view.transformMode}
      space={snap.view.space}
      size={0.85}
      translationSnap={snapOn ? snap.view.snapTranslation : null}
      rotationSnap={snapOn ? THREE.MathUtils.degToRad(snap.view.snapRotation) : null}
      scaleSnap={snapOn ? snap.view.snapScale : null}
      onMouseDown={() => {
        armGizmo()
        const scene = engine.getScene()
        const others = scene.selection.filter((id) => {
          if (id === primary) return false
          const obj = scene.objects[id]
          if (!obj || obj.locked || !obj.visible) return false
          return !isAncestor(scene, primary, id) && !isAncestor(scene, id, primary)
        })
        const starts = new Map<string, THREE.Matrix4>()
        for (const id of others) {
          const node = getNode(id)
          if (!node) continue
          node.updateWorldMatrix(true, false)
          starts.set(id, node.matrixWorld.clone())
          setDragging(id, true)
        }
        setDragging(primary, true)
        target.updateWorldMatrix(true, false)
        groupDrag.current = starts.size > 0 ? { starts, primaryStart: target.matrixWorld.clone() } : null
        dragStart.current = readTransform(target)
      }}
      onObjectChange={() => {
        const drag = groupDrag.current
        if (!drag) return
        target.updateWorldMatrix(true, false)
        const delta = target.matrixWorld.clone().multiply(drag.primaryStart.clone().invert())
        for (const [id, start] of drag.starts) {
          const node = getNode(id)
          if (!node) continue
          applyWorldMatrix(node, delta.clone().multiply(start))
        }
      }}
      onMouseUp={() => {
        const next = readTransform(target)
        const start = dragStart.current
        const drag = groupDrag.current
        const companions = drag ? [...drag.starts.keys()] : []
        setDragging(primary, false)
        for (const id of companions) setDragging(id, false)
        groupDrag.current = null
        releaseGizmo()
        const commands: Array<{ name: string; args: Record<string, unknown> }> = []
        if (start && !sameTransform(start, next)) {
          commands.push({ name: 'set_transform', args: { id: primary, position: next.position, rotation: next.rotation, scale: next.scale } })
        }
        for (const id of companions) {
          const node = getNode(id)
          const obj = engine.getScene().objects[id]
          if (!node || !obj) continue
          const moved = readTransform(node)
          if (sameTransform(obj.transform, moved)) continue
          commands.push({ name: 'set_transform', args: { id, position: moved.position, rotation: moved.rotation, scale: moved.scale } })
        }
        if (commands.length === 1) engine.execute(commands[0].name, commands[0].args, { source: 'human' })
        else if (commands.length > 1) engine.executeBatch(commands, { source: 'human', undoAsOne: true })
      }}
    />
  )
}

function SelectionBounds({ ids }: { ids: string[] }) {
  return ids.map((id) => <ShapeCage key={id} id={id} />)
}

function ShapeCage({ id }: { id: string }) {
  const cages = useRef(new Map<THREE.Mesh, THREE.LineSegments>())
  useFrame(() => {
    const root = getNode(id)
    const seen = new Set<THREE.Mesh>()
    root?.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || !mesh.userData.fynixBody || !mesh.geometry) return
      seen.add(mesh)
      let line = cages.current.get(mesh)
      if (!line) {
        const material = new THREE.LineBasicMaterial({ color: 0x3b82f6, depthTest: markerUsesDepthTest(engine.getView().viewMode), depthWrite: false })
        line = new THREE.LineSegments(new THREE.BufferGeometry(), material)
        line.raycast = ignoreRaycast
        line.renderOrder = 6
        line.frustumCulled = false
        cages.current.set(mesh, line)
      }
      if (line.parent !== mesh) mesh.add(line)
      const material = line.material
      if (!Array.isArray(material)) material.depthTest = markerUsesDepthTest(engine.getView().viewMode)
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
      const version = position?.version ?? 0
      const editable = engine.getScene().objects[mesh.userData.fynixId as string]?.mesh
      if (editable && (line.userData.source !== mesh.geometry || line.userData.version !== version)) {
        const next = linesFromEditable(editable)
        line.geometry.dispose()
        line.geometry = next
        line.userData.source = mesh.geometry
        line.userData.version = version
      }
    })
    for (const [mesh, line] of cages.current) {
      if (seen.has(mesh)) continue
      line.removeFromParent()
      line.geometry.dispose()
      const material = line.material
      if (!Array.isArray(material)) material.dispose()
      cages.current.delete(mesh)
    }
  })
  useEffect(() => () => {
    for (const line of cages.current.values()) {
      line.removeFromParent()
      line.geometry.dispose()
      const material = line.material
      if (!Array.isArray(material)) material.dispose()
    }
    cages.current.clear()
  }, [])
  return null
}

/** Pull coplanar edges just in front of the face they lie on. Hidden edges stay behind the front faces. */
function biasCoplanarEdgeDepth(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <dithering_fragment>',
    '#include <dithering_fragment>\ngl_FragDepth = max(0.0, gl_FragCoord.z - 0.0004);',
  )
}

function linesFromEditable(mesh: EditableMesh) {
  const edges = meshEdges(mesh)
  const array = new Float32Array(Math.max(edges.length, 1) * 6)
  let offset = 0
  for (const edge of edges) {
    const a = mesh.positions[edge.a]
    const b = mesh.positions[edge.b]
    array[offset++] = a.x
    array[offset++] = a.y
    array[offset++] = a.z
    array[offset++] = b.x
    array[offset++] = b.y
    array[offset++] = b.z
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(array, 3))
  return geometry
}

function ScreenSubPicker() {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)
  useEffect(() => {
    const dom = gl.domElement
    const pick = (event: PointerEvent, allowButton = false) => {
      const view = engine.getView()
      const mode = view.selectionMode
      const scene = engine.getScene()
      const id = view.editTargetId
      const object = id ? scene.objects[id] : undefined
      const node = id ? getNode(id) : undefined
      const painter = id ? subHoverPainters.get(id) : undefined
      if (!object?.mesh || !node || view.editorMode !== 'edit' || mode === 'object' || shouldSkipHover(id ?? '') || (!allowButton && event.buttons !== 0)) {
        stickyPick = null
        painter?.hide()
        return null
      }
      const rect = dom.getBoundingClientRect()
      const pointer = {
        x: ((event.clientX - rect.left) / Math.max(rect.width, 1)) * size.width,
        y: ((event.clientY - rect.top) / Math.max(rect.height, 1)) * size.height,
      }
      sharedNdc.set((pointer.x / size.width) * 2 - 1, -(pointer.y / size.height) * 2 + 1)
      sharedRaycaster.setFromCamera(sharedNdc, camera)
      node.updateWorldMatrix(true, false)
      const matrix = node.matrixWorld
      const hit = pickSubElement({
        mesh: object.mesh,
        localToWorld: (point) => {
          vWorld.set(point.x, point.y, point.z).applyMatrix4(matrix)
          return { x: vWorld.x, y: vWorld.y, z: vWorld.z }
        },
        worldToScreen: (point) => projectToScreen(camera, point, size),
        rayOrigin: { x: sharedRaycaster.ray.origin.x, y: sharedRaycaster.ray.origin.y, z: sharedRaycaster.ray.origin.z },
        rayDirection: { x: sharedRaycaster.ray.direction.x, y: sharedRaycaster.ray.direction.y, z: sharedRaycaster.ray.direction.z },
        pointer,
        mode,
        sticky: stickyPick,
      })
      if (hit?.kind === 'vertex' || hit?.kind === 'edge') stickyPick = { kind: hit.kind, index: hit.index }
      else stickyPick = null
      if (!painter) return hit
      if (!hit) painter.hide()
      else if (hit.kind === 'face') painter.face(object.mesh, hit.index)
      else if (hit.kind === 'vertex') painter.vertex(object.mesh.positions[hit.index])
      else {
        const edge = meshEdges(object.mesh)[hit.index]
        if (edge) painter.edge(object.mesh.positions[edge.a], object.mesh.positions[edge.b])
        else painter.hide()
      }
      return hit
    }
    const onMove = (event: PointerEvent) => {
      pick(event)
    }
    const onDown = (event: PointerEvent) => {
      if (event.target !== dom && !dom.contains(event.target as Node)) return
      if (event.button !== 0 || isExtruding() || gizmoBlocksPicking()) return
      if (engine.getView().selectTool === 'loop' || event.altKey) return
      const hit = pick(event, true)
      if (!hit) return
      const id = engine.getView().editTargetId
      if (!id) return
      subPickConsumed = true
      blockPickingBriefly()
      if (isRevolveActive() && hit.kind === 'edge') {
        const object = engine.getScene().objects[id]
        const edge = object?.mesh ? meshEdges(object.mesh)[hit.index] : undefined
        if (object?.mesh && edge) {
          updateRevolve({
            axis: 'edge',
            axisA: object.mesh.positions[edge.a],
            axisB: object.mesh.positions[edge.b],
          })
        }
        return
      }
      engine.execute('select_sub_element', { id, kind: hit.kind, index: hit.index, mode: clickSelectMode(event) }, { source: 'human' })
    }
    const onLeave = () => {
      stickyPick = null
      for (const painter of subHoverPainters.values()) painter.hide()
    }
    dom.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown)
    dom.addEventListener('pointerleave', onLeave)
    return () => {
      dom.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('pointerleave', onLeave)
    }
  }, [camera, gl, size])
  return null
}

function createHoverVertex() {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
  const material = new THREE.PointsMaterial({
    map: vertexMarkerTexture,
    color: SELECTED_MARKER_COLOR,
    size: 8,
    sizeAttenuation: false,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  const points = new THREE.Points(geometry, material)
  points.visible = false
  points.renderOrder = 12
  points.frustumCulled = false
  points.raycast = ignoreRaycast
  return points
}

const viewAxisCanvas: { current: HTMLCanvasElement | null } = { current: null }
const axisViewRequest: { direction: THREE.Vector3 | null } = { direction: null }
const axisDirections = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, 0, 1),
]
const axisEnds: Array<{ x: number; y: number; axis: number; sign: 1 | -1 }> = []

function ViewAxisGizmo() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    viewAxisCanvas.current = ref.current
    return () => {
      if (viewAxisCanvas.current === ref.current) viewAxisCanvas.current = null
    }
  }, [])
  return (
    <canvas
      ref={ref}
      width={VIEW_AXIS_CANVAS}
      height={VIEW_AXIS_CANVAS}
      aria-label="View orientation"
      className="pointer-events-auto h-32 w-32"
      onPointerDown={(event) => {
        event.stopPropagation()
        const canvas = event.currentTarget
        const rect = canvas.getBoundingClientRect()
        const x = ((event.clientX - rect.left) / rect.width) * canvas.width
        const y = ((event.clientY - rect.top) / rect.height) * canvas.height
        const hit = nearestAxisEnd(x, y)
        if (!hit) return
        if (engine.getView().editorMode === 'draw' || event.shiftKey) {
          const axis = (['x', 'y', 'z'] as const)[hit.axis]
          engine.execute('set_draw_plane', { axis }, { source: 'human' })
          return
        }
        axisViewRequest.direction = axisDirections[hit.axis].clone().multiplyScalar(hit.sign)
      }}
    />
  )
}

function ViewAxisBridge() {
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as { target: THREE.Vector3 } | null
  const tip = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    const canvas = viewAxisCanvas.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !controls) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    axisEnds.length = 0
    const center = canvas.width / 2
    const elements = camera.matrixWorldInverse.elements
    const projected = axisDirections.map((direction) => {
      tip.copy(direction)
      const x = tip.x * elements[0] + tip.y * elements[4] + tip.z * elements[8]
      const y = tip.x * elements[1] + tip.y * elements[5] + tip.z * elements[9]
      const z = tip.x * elements[2] + tip.y * elements[6] + tip.z * elements[10]
      const screen = axisScreenVector(x, y, z, VIEW_AXIS_LENGTH)
      return { x: screen.x, y: screen.y, depth: screen.depth }
    })
    const order = [0, 1, 2].sort((a, b) => projected[b].depth - projected[a].depth)
    for (const index of order) {
      const point = projected[index]
      drawAxis(context, center, point.x, point.y, VIEW_AXIS_COLORS[index], VIEW_AXIS_NAMES[index], point.depth, index)
    }
  })
  return null
}

function drawAxis(
  context: CanvasRenderingContext2D,
  center: number,
  x: number,
  y: number,
  color: string,
  label: string,
  depth: number,
  index: number,
) {
  const front = depth < 0
  const negX = center - x * 0.62
  const negY = center - y * 0.62
  context.lineCap = 'round'
  context.strokeStyle = color
  context.globalAlpha = front ? 0.28 : 0.14
  context.lineWidth = VIEW_AXIS_LINE_WIDTH
  context.beginPath()
  context.moveTo(center, center)
  context.lineTo(negX, negY)
  context.stroke()
  context.globalAlpha = front ? 1 : 0.42
  context.beginPath()
  context.moveTo(center, center)
  context.lineTo(center + x, center + y)
  context.stroke()
  context.fillStyle = color
  context.globalAlpha = front ? 0.45 : 0.22
  context.beginPath()
  context.arc(negX, negY, 4.5, 0, Math.PI * 2)
  context.fill()
  const labelX = center + x * 1.22
  const labelY = center + y * 1.22
  context.globalAlpha = front ? 1 : 0.62
  context.beginPath()
  context.arc(labelX, labelY, VIEW_AXIS_LABEL_RADIUS, 0, Math.PI * 2)
  context.fill()
  context.globalAlpha = 1
  context.font = VIEW_AXIS_FONT
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.lineWidth = 4
  context.strokeStyle = '#071018'
  context.strokeText(label, labelX, labelY + 0.5)
  context.fillStyle = '#ffffff'
  context.fillText(label, labelX, labelY + 0.5)
  axisEnds.push({ x: labelX, y: labelY, axis: index, sign: 1 })
  axisEnds.push({ x: negX, y: negY, axis: index, sign: -1 })
}

function nearestAxisEnd(x: number, y: number) {
  let best: { axis: number; sign: 1 | -1; distance: number } | null = null
  for (const end of axisEnds) {
    const distance = Math.hypot(end.x - x, end.y - y)
    if (distance > VIEW_AXIS_HIT_RADIUS) continue
    if (!best || distance < best.distance) best = { axis: end.axis, sign: end.sign, distance }
  }
  return best
}

function pointGizmoArrowsOutward(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh & { tag?: string }
    if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return
    if (mesh.name !== 'X' && mesh.name !== 'Y' && mesh.name !== 'Z') return
    if (mesh.tag !== 'fwd' && mesh.tag !== 'bwd') return
    const axis = mesh.name === 'X' ? 0 : mesh.name === 'Y' ? 1 : 2
    const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!position) return
    const scale = mesh.scale.getComponent(axis) || 1
    let min = Infinity
    let max = -Infinity
    for (let index = 0; index < position.count; index += 1) {
      const value = position.getComponent(index, axis)
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
    if (!Number.isFinite(min) || Math.abs(max - min) < 1e-6) return
    const tipAtMax = radialSpread(position, axis, max, min, true) < radialSpread(position, axis, max, min, false)
    const tip = (tipAtMax ? max : min) * scale
    const base = (tipAtMax ? min : max) * scale
    const material = mesh.material
    if (!Array.isArray(material)) material.side = THREE.DoubleSide
    if (arrowPointsOutward(tip, base)) return
    const mid = (min + max) / 2
    for (let index = 0; index < position.count; index += 1) {
      const value = position.getComponent(index, axis)
      position.setComponent(index, axis, mid * 2 - value)
    }
    position.needsUpdate = true
  })
}

function radialSpread(position: THREE.BufferAttribute, axis: number, max: number, min: number, atMax: boolean) {
  const limit = (max - min) * 0.25
  let total = 0
  let count = 0
  for (let index = 0; index < position.count; index += 1) {
    const value = position.getComponent(index, axis)
    if (atMax ? value < max - limit : value > min + limit) continue
    let radius = 0
    for (let channel = 0; channel < 3; channel += 1) {
      if (channel === axis) continue
      const component = position.getComponent(index, channel)
      radius += component * component
    }
    total += Math.sqrt(radius)
    count += 1
  }
  return count === 0 ? Infinity : total / count
}

function patchGizmoArrows(node: THREE.Object3D & { updateMatrixWorld: (force?: boolean) => void; mode?: string }) {
  if (node.userData.arrowsPatched) return
  const original = node.updateMatrixWorld.bind(node)
  node.updateMatrixWorld = (force?: boolean) => {
    original(force)
    pointGizmoArrowsOutward(node)
    hideExtraGizmoHandles(node)
  }
  node.userData.arrowsPatched = true
  hideExtraGizmoHandles(node)
  node.traverse((object) => {
    if (object.renderOrder > 8) object.renderOrder = 8
  })
}

function hideExtraGizmoHandles(node: THREE.Object3D & { mode?: string }) {
  const mode = node.mode === 'rotate' || node.mode === 'scale' ? node.mode : 'translate'
  const hidden = new Set(gizmoHandlePolicy(mode).hidden)
  node.traverse((object) => {
    if (hidden.has(object.name)) object.visible = false
  })
}

let viewFacing: 'front' | 'top' | 'right' | 'perspective' = 'perspective'

function currentViewFacing() {
  return viewFacing
}

function rememberViewFacing(camera: THREE.Camera) {
  const direction = new THREE.Vector3()
  camera.getWorldDirection(direction)
  const ax = Math.abs(direction.x)
  const ay = Math.abs(direction.y)
  const az = Math.abs(direction.z)
  if (ay > 0.92 && ay >= ax && ay >= az) viewFacing = 'top'
  else if (az > 0.92 && az >= ax && az >= ay) viewFacing = 'front'
  else if (ax > 0.92 && ax >= ay && ax >= az) viewFacing = 'right'
  else viewFacing = 'perspective'
}

function CameraRig() {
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
  const seen = useRef(0)

  useEffect(() => {
    const request = snap.view.cameraRequest
    if (!request || request.nonce === seen.current || !controls) return
    seen.current = request.nonce
    const fromPos = camera.position.clone()
    const fromTarget = controls.target.clone()
    let toPos = fromPos.clone()
    let toTarget = fromTarget.clone()
    alignOrbitUp(camera, controls, new THREE.Vector3(0, 1, 0))
    if (request.kind === 'origin') {
      const offset = camera.position.clone().sub(controls.target)
      toTarget = new THREE.Vector3(0, 0, 0)
      toPos = offset
    } else if (request.kind === 'preset') {
      const presets = {
        perspective: { position: [5.4, 3.15, 6.7], target: [0, 1.15, 0] },
        top: { position: [0, 11, 0.01], target: [0, 0, 0] },
        front: { position: [0, 1.55, 8.4], target: [0, 1.15, 0] },
        right: { position: [8.4, 1.55, 0], target: [0, 1.15, 0] },
      } as const
      const preset = presets[request.preset]
      toPos = new THREE.Vector3(...preset.position)
      toTarget = new THREE.Vector3(...preset.target)
    } else {
      const box = new THREE.Box3()
      let hit = false
      for (const id of request.ids) {
        const node = getNode(id)
        if (!node) continue
        box.expandByObject(node)
        hit = true
      }
      if (!hit) box.setFromCenterAndSize(new THREE.Vector3(0, 1, 0), new THREE.Vector3(2, 2, 2))
      const center = box.getCenter(new THREE.Vector3())
      const sphere = box.getBoundingSphere(new THREE.Sphere())
      const fov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180
      const distance = Math.max((sphere.radius / Math.sin(fov / 2)) * 1.05, 1.4)
      const direction = camera.position.clone().sub(controls.target)
      if (direction.lengthSq() < 1e-6) direction.set(1, 0.45, 1)
      direction.normalize().multiplyScalar(distance)
      toTarget = center
      toPos = center.clone().add(direction)
    }
    anim.current = { fromPos, toPos, fromTarget, toTarget, t: 0 }
  }, [camera, controls, snap.view.cameraNonce, snap.view.cameraRequest])

  useFrame((_, delta) => {
    rememberViewFacing(camera)
    if (controls) setCameraFocus({ x: controls.target.x, y: controls.target.y, z: controls.target.z })
    if (axisViewRequest.direction && controls && !anim.current && engine.getView().editorMode !== 'draw') {
      const direction = axisViewRequest.direction.clone().normalize()
      axisViewRequest.direction = null
      alignOrbitUp(camera, controls, new THREE.Vector3(0, 1, 0))
      const distance = Math.max(camera.position.distanceTo(controls.target), 1.6)
      anim.current = {
        fromPos: camera.position.clone(),
        toPos: controls.target.clone().add(direction.multiplyScalar(distance)),
        fromTarget: controls.target.clone(),
        toTarget: controls.target.clone(),
        t: 0,
      }
    }
    const current = anim.current
    if (!current || !controls) return
    current.t = Math.min(1, current.t + delta * 2.2)
    const k = current.t * current.t * (3 - 2 * current.t)
    camera.position.lerpVectors(current.fromPos, current.toPos, k)
    controls.target.lerpVectors(current.fromTarget, current.toTarget, k)
    controls.update()
    if (current.t >= 1) anim.current = null
  })
  return null
}

function applyWorldMatrix(node: THREE.Object3D, world: THREE.Matrix4) {
  const parent = node.parent
  parent?.updateWorldMatrix(true, false)
  const local = parent ? parent.matrixWorld.clone().invert().multiply(world) : world.clone()
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  local.decompose(position, quaternion, scale)
  node.position.copy(position)
  node.quaternion.copy(quaternion)
  node.scale.copy(scale)
  node.updateWorldMatrix(true, false)
}

function readTransform(object: THREE.Object3D): Transform {
  const round = (value: number, places = 4) => {
    const factor = 10 ** places
    return Math.round(value * factor) / factor
  }
  return {
    position: { x: round(object.position.x), y: round(object.position.y), z: round(object.position.z) },
    rotation: {
      x: round(THREE.MathUtils.radToDeg(object.rotation.x), 3),
      y: round(THREE.MathUtils.radToDeg(object.rotation.y), 3),
      z: round(THREE.MathUtils.radToDeg(object.rotation.z), 3),
    },
    scale: { x: round(object.scale.x), y: round(object.scale.y), z: round(object.scale.z) },
  }
}

function sameTransform(a: Transform, b: Transform) {
  const close = (left: number, right: number) => Math.abs(left - right) < 0.001
  return (['position', 'rotation', 'scale'] as const).every((key) =>
    close(a[key].x, b[key].x) && close(a[key].y, b[key].y) && close(a[key].z, b[key].z),
  )
}
