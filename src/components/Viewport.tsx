import { Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { canonical } from '../core/canonical.ts'
import { buildGeometry } from '../core/geometry.ts'
import { elementCenter, faceNormal, meshEdges, pickSubElement, transformSubElement } from '../core/mesh.ts'
import { geometryFromMesh } from '../core/sceneMesh.ts'
import { summarize } from '../core/summary.ts'
import type { EditableMesh, SceneObject, SelectionMode, SubElementKind, Transform, Vec3 } from '../core/types.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { setMeshPreview, useMeshPreview } from '../lib/meshPreview.ts'
import { getNode, isDragging, registerNode, setDragging, unregisterNode } from '../lib/nodes.ts'
import { engine } from '../studio.ts'

const gizmoGuard = { active: false, until: 0 }

function gizmoBlocksPicking() {
  return gizmoGuard.active || performance.now() < gizmoGuard.until
}

function armGizmo() {
  gizmoGuard.active = true
}

function releaseGizmo() {
  gizmoGuard.active = false
  gizmoGuard.until = performance.now() + 250
}

export function Viewport() {
  const snap = useEngine()
  const summary = useMemo(() => summarize(snap.scene), [snap.scene])
  const meshes = summary.objects.filter((object) => object.kind === 'mesh')
  const vertices = meshes.reduce((sum, object) => sum + object.vertexCount, 0)
  const triangles = meshes.reduce((sum, object) => sum + object.triangleCount, 0)
  const primary = summary.primarySelection
  const primaryObject = summary.objects.find((object) => object.id === primary)

  return (
    <div className="relative h-full min-h-0 min-w-0 flex-1" onContextMenu={(event) => event.preventDefault()}>
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_18%,#2a3548_0%,#151a23_46%,#0c0f14_100%)]" />
      <Canvas
        className="absolute inset-0"
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 1.75]}
        camera={{ position: [5.4, 3.15, 6.7], fov: 36, near: 0.05, far: 200 }}
        gl={{ antialias: true, alpha: true }}
        onPointerMissed={() => {
          if (gizmoBlocksPicking()) return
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
          position={[7, 11, 6]}
          intensity={2.4}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-near={1}
          shadow-camera-far={40}
          shadow-camera-left={-12}
          shadow-camera-right={12}
          shadow-camera-top={12}
          shadow-camera-bottom={-12}
          shadow-bias={-0.00025}
        />
        <directionalLight position={[-6, 4, -3]} intensity={0.45} color="#9eb6ff" />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.001, 0]} receiveShadow raycast={() => null}>
          <planeGeometry args={[80, 80]} />
          <shadowMaterial opacity={0.28} />
        </mesh>
        <Grid
          args={[40, 40]}
          cellSize={0.5}
          cellThickness={0.6}
          cellColor="#2c384c"
          sectionSize={2}
          sectionThickness={1.15}
          sectionColor="#46556e"
          fadeDistance={28}
          fadeStrength={1.5}
          infiniteGrid
          raycast={() => null}
        />
        <OriginAxes />
        <SceneNodes parentId={null} />
        <SelectionBounds ids={snap.view.selectionMode === 'object' ? summary.selectedIds : []} />
        {snap.view.selectionMode === 'object' ? <Gizmo /> : <SubGizmo />}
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
        />
        <CameraRig />
      </Canvas>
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
            Focus
          </button>
        </div>
        <div className="max-w-[46%] rounded-full border border-white/10 bg-[#10141bcc] px-3 py-1 text-right font-mono text-[11px] text-[#c5cedd] backdrop-blur">
          <div>
            {summary.objectCount} objects · {vertices.toLocaleString()} verts · {triangles.toLocaleString()} tris
            {primaryObject ? ` · ${primaryObject.name}` : ''}
          </div>
          <div className="text-[10px] tracking-wide text-[#9aa6b8]">Middle orbit · Shift+middle pan · Scroll zoom</div>
        </div>
      </div>
    </div>
  )
}

function SceneNodes({ parentId }: { parentId: string | null }) {
  const snap = useEngine()
  const children = Object.values(snap.scene.objects)
    .filter((object) => object.parentId === parentId)
    .sort((a, b) => a.createdIndex - b.createdIndex)
  return children.map((object) => (
    <SceneNode key={object.id} object={object}>
      <SceneNodes parentId={object.id} />
    </SceneNode>
  ))
}

function SceneNode({ object, children }: { object: SceneObject; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null)
  const snap = useEngine()
  const preview = useMeshPreview()
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const selected = snap.scene.selection.includes(object.id)
  const [hovered, setHovered] = useState(false)
  const [hoverElement, setHoverElement] = useState<{ kind: SubElementKind; index: number } | null>(null)
  const transformKey = canonical(object.transform)
  const shownMesh = preview?.id === object.id ? preview.mesh : object.mesh
  const meshKey = canonical(shownMesh ?? null)
  const geometry = useMemo(() => {
    if (shownMesh) return geometryFromMesh(shownMesh)
    if (object.geometry) return buildGeometry(object.geometry)
    return null
  }, [meshKey, object.geometry, shownMesh])

  useEffect(() => () => geometry?.dispose(), [geometry])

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

  return (
    <group ref={ref}>
      {geometry && object.material && (
        <mesh
          geometry={geometry}
          castShadow
          receiveShadow
          onPointerUp={(event) => {
            if (!gizmoBlocksPicking()) return
            event.stopPropagation()
          }}
          onClick={(event) => {
            event.stopPropagation()
            if (gizmoBlocksPicking()) return
            if (snap.view.selectionMode === 'object') {
              engine.execute('select_object', { id: object.id, mode: event.shiftKey ? 'toggle' : 'replace' }, { source: 'human' })
              return
            }
            const hit = pickAt(event, object, ref.current, camera, size, snap.view.selectionMode)
            if (hit) engine.execute('select_sub_element', { id: object.id, kind: hit.kind, index: hit.index }, { source: 'human' })
          }}
          onPointerMove={(event) => {
            if (snap.view.selectionMode === 'object' || !selected) {
              if (hoverElement) setHoverElement(null)
              return
            }
            const hit = pickAt(event, object, ref.current, camera, size, snap.view.selectionMode)
            const next = hit ? { kind: hit.kind, index: hit.index } : null
            if (next?.kind !== hoverElement?.kind || next?.index !== hoverElement?.index) setHoverElement(next)
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            engine.execute('focus_camera', { id: object.id }, { source: 'human' })
          }}
          onPointerOver={(event) => {
            event.stopPropagation()
            setHovered(true)
            document.body.style.cursor = 'pointer'
          }}
          onPointerOut={() => {
            setHovered(false)
            document.body.style.cursor = ''
          }}
        >
          <meshStandardMaterial
            color={object.material.color}
            roughness={object.material.roughness}
            metalness={object.material.metalness}
            opacity={object.material.opacity}
            transparent={object.material.opacity < 0.999}
            wireframe={object.material.wireframe}
            emissive={object.material.emissive}
            emissiveIntensity={object.material.emissiveIntensity + (selected ? 0.05 : 0) + (hovered ? 0.08 : 0)}
            depthWrite={object.material.opacity > 0.95}
          />
        </mesh>
      )}
      {shownMesh && selected && snap.view.selectionMode !== 'object' && (
        <MeshOverlay
          mesh={shownMesh}
          hover={hoverElement}
          selected={snap.scene.subSelection?.objectId === object.id ? snap.scene.subSelection : null}
        />
      )}
      {children}
    </group>
  )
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
  node.updateWorldMatrix(true, false)
  const matrix = node.matrixWorld
  const localToWorld = (point: Vec3) => {
    const vector = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
    return { x: vector.x, y: vector.y, z: vector.z }
  }
  const worldToScreen = (point: Vec3) => {
    const vector = new THREE.Vector3(point.x, point.y, point.z).project(camera)
    return { x: (vector.x * 0.5 + 0.5) * size.width, y: (1 - (vector.y * 0.5 + 0.5)) * size.height }
  }
  return pickSubElement({
    mesh: object.mesh,
    localToWorld,
    worldToScreen,
    rayOrigin: { x: event.ray.origin.x, y: event.ray.origin.y, z: event.ray.origin.z },
    rayDirection: { x: event.ray.direction.x, y: event.ray.direction.y, z: event.ray.direction.z },
    pointer: {
      x: (event.pointer.x * 0.5 + 0.5) * size.width,
      y: (1 - (event.pointer.y * 0.5 + 0.5)) * size.height,
    },
    mode,
  })
}

function SelectionBar() {
  const snap = useEngine()
  const sub = snap.scene.subSelection
  const owner = sub ? snap.scene.objects[sub.objectId] : undefined
  const modes: Array<{ mode: SelectionMode; label: string; key: string }> = [
    { mode: 'object', label: 'Object', key: '1' },
    { mode: 'auto', label: 'Auto', key: '2' },
    { mode: 'vertex', label: 'Vertex', key: '3' },
    { mode: 'edge', label: 'Edge', key: '4' },
    { mode: 'face', label: 'Face', key: '5' },
  ]
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex items-start justify-between gap-3 px-3">
      <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-[#10141bcc] p-1 backdrop-blur">
        {modes.map((item) => (
          <button
            key={item.mode}
            type="button"
            className={`rounded-full px-2.5 py-1 text-[11px] tracking-wide ${snap.view.selectionMode === item.mode ? 'bg-[#8ee0c6] text-[#10241c]' : 'text-[#d5dbe6] hover:bg-white/10'}`}
            onClick={() => engine.execute('set_selection_mode', { mode: item.mode }, { source: 'human' })}
          >
            {item.label}
            <span className="ml-1 font-mono opacity-70">{item.key}</span>
          </button>
        ))}
        <button
          type="button"
          disabled={sub?.kind !== 'face'}
          className="rounded-full px-2.5 py-1 text-[11px] tracking-wide text-[#f2d7a4] enabled:hover:bg-white/10 disabled:opacity-40"
          onClick={() => {
            if (sub?.kind === 'face') engine.execute('extrude_face', { id: sub.objectId, faceIndex: sub.index, distance: 0.25 }, { source: 'human' })
          }}
        >
          Extrude
          <span className="ml-1 font-mono opacity-70">E</span>
        </button>
      </div>
      <div className="rounded-full border border-white/10 bg-[#10141bcc] px-3 py-1 font-mono text-[11px] text-[#e7edf6] backdrop-blur">
        {owner && sub ? `Selected: ${owner.name} › ${sub.kind[0].toUpperCase()}${sub.kind.slice(1)} #${sub.index}` : snap.view.selectionMode === 'object' ? 'Object mode' : `${snap.view.selectionMode} mode`}
      </div>
    </div>
  )
}

function MeshOverlay({
  mesh,
  hover,
  selected,
}: {
  mesh: EditableMesh
  hover: { kind: SubElementKind; index: number } | null
  selected: { kind: SubElementKind; index: number } | null
}) {
  const edgePositions = useMemo(() => {
    const data: number[] = []
    for (const edge of meshEdges(mesh)) {
      const a = mesh.positions[edge.a]
      const b = mesh.positions[edge.b]
      data.push(a.x, a.y, a.z, b.x, b.y, b.z)
    }
    return new Float32Array(data)
  }, [mesh])
  const vertexPositions = useMemo(() => new Float32Array(mesh.positions.flatMap((position) => [position.x, position.y, position.z])), [mesh])
  const selectedEdge = selected?.kind === 'edge' ? meshEdges(mesh)[selected.index] : undefined
  const hoverEdge = hover?.kind === 'edge' ? meshEdges(mesh)[hover.index] : undefined
  const faceGeometry = useMemo(() => {
    if (selected?.kind !== 'face') return null
    const face = mesh.faces[selected.index]
    if (!face) return null
    const normal = faceNormal(mesh, selected.index)
    const positions: number[] = []
    for (let i = 1; i < face.length - 1; i += 1) {
      for (const corner of [0, i, i + 1]) {
        const point = mesh.positions[face[corner]]
        positions.push(point.x + normal.x * 0.004, point.y + normal.y * 0.004, point.z + normal.z * 0.004)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geometry
  }, [mesh, selected])

  return (
    <group raycast={() => null}>
      <lineSegments raycast={() => null}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[edgePositions, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color="#8aa0b8" transparent opacity={0.85} />
      </lineSegments>
      <points raycast={() => null}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[vertexPositions, 3]} />
        </bufferGeometry>
        <pointsMaterial color="#d5deea" size={5} sizeAttenuation={false} />
      </points>
      {selected?.kind === 'vertex' && mesh.positions[selected.index] && (
        <mesh position={[mesh.positions[selected.index].x, mesh.positions[selected.index].y, mesh.positions[selected.index].z]} raycast={() => null}>
          <sphereGeometry args={[0.035, 12, 8]} />
          <meshBasicMaterial color="#8ee0c6" depthTest={false} />
        </mesh>
      )}
      {hover?.kind === 'vertex' && hover.index !== selected?.index && mesh.positions[hover.index] && (
        <mesh position={[mesh.positions[hover.index].x, mesh.positions[hover.index].y, mesh.positions[hover.index].z]} raycast={() => null}>
          <sphereGeometry args={[0.028, 10, 8]} />
          <meshBasicMaterial color="#f0c27a" depthTest={false} />
        </mesh>
      )}
      {selectedEdge && <EdgeLine mesh={mesh} a={selectedEdge.a} b={selectedEdge.b} color="#8ee0c6" />}
      {hoverEdge && hover?.index !== selected?.index && <EdgeLine mesh={mesh} a={hoverEdge.a} b={hoverEdge.b} color="#f0c27a" />}
      {faceGeometry && (
        <mesh geometry={faceGeometry} raycast={() => null}>
          <meshBasicMaterial color="#8ee0c6" transparent opacity={0.45} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  )
}

function EdgeLine({ mesh, a, b, color }: { mesh: EditableMesh; a: number; b: number; color: string }) {
  const positions = useMemo(() => {
    const start = mesh.positions[a]
    const end = mesh.positions[b]
    return new Float32Array([start.x, start.y, start.z, end.x, end.y, end.z])
  }, [a, b, mesh])
  return (
    <lineSegments raycast={() => null}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial color={color} depthTest={false} />
    </lineSegments>
  )
}

function SubGizmo() {
  const snap = useEngine()
  const sub = snap.scene.subSelection
  const helper = useMemo(() => new THREE.Object3D(), [])
  const drag = useRef<{ position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 } | null>(null)
  const object = sub ? snap.scene.objects[sub.objectId] : undefined

  useLayoutEffect(() => {
    const node = sub ? getNode(sub.objectId) : undefined
    const mesh = object?.mesh
    if (!node || !sub || !mesh) return
    const center = elementCenter(mesh, sub.kind, sub.index)
    node.add(helper)
    helper.position.set(center.x, center.y, center.z)
    helper.rotation.set(0, 0, 0)
    helper.scale.set(1, 1, 1)
    return () => {
      node.remove(helper)
    }
  }, [helper, object?.mesh, sub])

  if (!sub || !object?.mesh || object.locked || !object.visible) return null
  const snapOn = snap.view.gridSnap
  return (
    <TransformControls
      object={helper}
      mode={snap.view.transformMode}
      space="local"
      size={0.7}
      translationSnap={snapOn ? snap.view.snapTranslation : null}
      rotationSnap={snapOn ? THREE.MathUtils.degToRad(snap.view.snapRotation) : null}
      scaleSnap={snapOn ? snap.view.snapScale : null}
      onMouseDown={() => {
        armGizmo()
        setDragging(sub.objectId, true)
        drag.current = { position: helper.position.clone(), quaternion: helper.quaternion.clone(), scale: helper.scale.clone() }
      }}
      onObjectChange={() => {
        const start = drag.current
        const mesh = object.mesh
        if (!start || !mesh || !sub) return
        setMeshPreview({ id: sub.objectId, mesh: previewFromHelper(mesh, sub.kind, sub.index, helper, start) })
      }}
      onMouseUp={() => {
        const start = drag.current
        const mesh = object.mesh
        setDragging(sub.objectId, false)
        releaseGizmo()
        if (!start || !mesh || !sub) {
          setMeshPreview(null)
          return
        }
        const change = deltaFromHelper(helper, start)
        setMeshPreview(null)
        if (change) engine.execute('transform_sub_element', { id: sub.objectId, kind: sub.kind, index: sub.index, ...change }, { source: 'human' })
      }}
    />
  )
}

function previewFromHelper(
  mesh: EditableMesh,
  kind: SubElementKind,
  index: number,
  helper: THREE.Object3D,
  start: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 },
) {
  return transformSubElement(mesh, kind, index, deltaFromHelper(helper, start) ?? {})
}

function deltaFromHelper(helper: THREE.Object3D, start: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }) {
  const translate = { x: helper.position.x - start.position.x, y: helper.position.y - start.position.y, z: helper.position.z - start.position.z }
  const quaternion = helper.quaternion.clone().multiply(start.quaternion.clone().invert())
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ')
  const rotate = {
    x: THREE.MathUtils.radToDeg(euler.x),
    y: THREE.MathUtils.radToDeg(euler.y),
    z: THREE.MathUtils.radToDeg(euler.z),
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
  const primary = snap.scene.selection[snap.scene.selection.length - 1]
  const object = primary ? snap.scene.objects[primary] : undefined
  const [target, setTarget] = useState<THREE.Object3D | null>(null)
  const dragStart = useRef<Transform | null>(null)

  useLayoutEffect(() => {
    const node = primary ? getNode(primary) ?? null : null
    setTarget((current) => (current === node ? current : node))
  }, [primary, snap.revision])

  if (!target || !object || !primary || object.locked || !object.visible) return null
  const snapOn = snap.view.gridSnap
  return (
    <TransformControls
      object={target}
      mode={snap.view.transformMode}
      space={snap.view.space}
      size={0.85}
      translationSnap={snapOn ? snap.view.snapTranslation : null}
      rotationSnap={snapOn ? THREE.MathUtils.degToRad(snap.view.snapRotation) : null}
      scaleSnap={snapOn ? snap.view.snapScale : null}
      onMouseDown={() => {
        armGizmo()
        setDragging(primary, true)
        dragStart.current = readTransform(target)
      }}
      onMouseUp={() => {
        const next = readTransform(target)
        const start = dragStart.current
        setDragging(primary, false)
        releaseGizmo()
        if (start && !sameTransform(start, next)) {
          engine.execute('set_transform', { id: primary, position: next.position, rotation: next.rotation, scale: next.scale }, { source: 'human' })
        }
      }}
    />
  )
}

function SelectionBounds({ ids }: { ids: string[] }) {
  return ids.map((id) => <BoundsHelper key={id} id={id} />)
}

function BoundsHelper({ id }: { id: string }) {
  const helper = useMemo(() => {
    const box = new THREE.BoxHelper(new THREE.Object3D(), 0x8ee0c6)
    const material = box.material
    if (!Array.isArray(material)) {
      material.depthTest = false
      material.transparent = true
      material.opacity = 0.95
    }
    box.raycast = () => {}
    box.renderOrder = 5
    return box
  }, [])
  useFrame(() => {
    const node = getNode(id)
    if (node) helper.setFromObject(node)
  })
  return <primitive object={helper} />
}

function OriginAxes() {
  const axes = useMemo(() => {
    const helper = new THREE.AxesHelper(1.1)
    helper.raycast = () => {}
    return helper
  }, [])
  return <primitive object={axes} />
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
    if (request.kind === 'preset') {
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
