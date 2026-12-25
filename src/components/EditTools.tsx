import { useEffect, useSyncExternalStore } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { loopFromEdge } from '../core/modelTools.ts'
import { meshEdges, pickSubElement } from '../core/mesh.ts'
import { worldMatrix } from '../core/spatial.ts'
import type { Vec3 } from '../core/types.ts'
import { formatChord } from '../core/keymap.ts'
import { useKeymap } from '../lib/keybindings.ts'
import {
  cancelModelTool,
  modelToolState,
  subscribeModelTool,
  updateModelTool,
  type ModelToolName,
} from '../lib/modelToolSession.ts'
import { pushLiveMesh, restoreLiveMesh } from '../lib/liveMesh.ts'
import { engine } from '../studio.ts'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'
import {
  bevelMesh,
  insetFaces,
  loopCutMesh,
} from '../core/modelTools.ts'

const TOOL_BUTTONS: Array<{ tool: ModelToolName | 'extrude' | 'fill' | 'dissolve' | 'bridge' | 'flip'; label: string; group: string }> = [
  { tool: 'extrude', label: 'Extrude', group: 'Create' },
  { tool: 'fill', label: 'Fill', group: 'Create' },
  { tool: 'knife', label: 'Knife', group: 'Cut' },
  { tool: 'loopCut', label: 'Loop Cut', group: 'Cut' },
  { tool: 'bevel', label: 'Bevel', group: 'Shape' },
  { tool: 'chamfer', label: 'Chamfer', group: 'Shape' },
  { tool: 'inset', label: 'Inset', group: 'Shape' },
  { tool: 'subdivide', label: 'Subdivide', group: 'Shape' },
  { tool: 'merge', label: 'Merge', group: 'Clean' },
  { tool: 'dissolve', label: 'Dissolve', group: 'Clean' },
  { tool: 'bridge', label: 'Bridge', group: 'Clean' },
  { tool: 'flip', label: 'Flip', group: 'Clean' },
]

export function EditToolBar({ onExtrude, onFill }: { onExtrude: () => void; onFill: () => void }) {
  const keymap = useKeymap()
  const active = useSyncExternalStore(subscribeModelTool, () => modelToolState().tool)
  const shortcut: Record<string, string> = {
    extrude: formatChord(keymap.extrude),
    fill: formatChord(keymap.fill),
    knife: formatChord(keymap.knife),
    loopCut: formatChord(keymap.loopCut),
    bevel: formatChord(keymap.bevel),
    chamfer: formatChord(keymap.chamfer),
    inset: formatChord(keymap.inset),
    subdivide: formatChord(keymap.subdivide),
    merge: formatChord(keymap.merge),
    dissolve: formatChord(keymap.dissolve),
    bridge: formatChord(keymap.bridge),
    flip: formatChord(keymap.flipNormals),
  }
  return (
    <div className="flex max-w-[min(920px,calc(100vw-24px))] flex-wrap items-center gap-1" aria-label="Edit tools">
      {TOOL_BUTTONS.map((item, index) => {
        const previous = TOOL_BUTTONS[index - 1]
        const pressed = active === item.tool
        return (
          <span key={item.tool} className="flex items-center gap-1">
            {previous && previous.group !== item.group && <span className="mx-0.5 h-6 w-px bg-white/20" aria-hidden />}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={item.label}
                  aria-pressed={pressed}
                  className={`rounded-full border border-white/10 px-2 py-1 text-[11px] ${pressed ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-[#10141bcc] text-[#d5dbe6] hover:bg-white/10'}`}
                  onClick={() => {
                    if (item.tool === 'extrude') onExtrude()
                    else if (item.tool === 'fill') onFill()
                    else if (item.tool === 'dissolve') engine.execute('dissolve', {}, { source: 'human' })
                    else if (item.tool === 'bridge') engine.execute('bridge', {}, { source: 'human' })
                    else if (item.tool === 'flip') engine.execute('flip_normals', {}, { source: 'human' })
                    else engine.execute('begin_model_tool', { tool: item.tool }, { source: 'human' })
                  }}
                >
                  {item.label}
                </button>
              </TooltipTrigger>
              <TooltipContent>{item.label} ({shortcut[item.tool]})</TooltipContent>
            </Tooltip>
          </span>
        )
      })}
    </div>
  )
}

export function ModelToolHud() {
  const state = useSyncExternalStore(subscribeModelTool, modelToolState)
  if (!state.tool) return null
  const apply = () => applyActiveModelTool()
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg">
      <span className="font-medium capitalize">{state.tool === 'loopCut' ? 'Loop cut' : state.tool}</span>
      {(state.tool === 'bevel' || state.tool === 'chamfer') && (
        <NumberField label="Width" value={state.width} step={0.01} onChange={(width) => updateModelTool({ width })} />
      )}
      {state.tool === 'bevel' && (
        <>
          <NumberField label="Segments" value={state.segments} step={1} onChange={(segments) => updateModelTool({ segments: Math.max(1, Math.round(segments)) })} />
          <NumberField label="Profile" value={state.profile} step={0.05} onChange={(profile) => updateModelTool({ profile: Math.min(1, Math.max(0, profile)) })} />
        </>
      )}
      {state.tool === 'loopCut' && (
        <>
          <NumberField label="Cuts" value={state.cuts} step={1} onChange={(cuts) => updateModelTool({ cuts: Math.max(1, Math.round(cuts)) })} />
          <NumberField label="Slide" value={state.slide} step={0.05} onChange={(slide) => updateModelTool({ slide: Math.min(0.95, Math.max(0.05, slide)) })} />
        </>
      )}
      {state.tool === 'inset' && (
        <>
          <NumberField label="Thickness" value={state.thickness} step={0.01} onChange={(thickness) => updateModelTool({ thickness })} />
          <NumberField label="Depth" value={state.depth} step={0.01} onChange={(depth) => updateModelTool({ depth })} />
          <button type="button" className="rounded bg-white/10 px-2 py-0.5" onClick={() => updateModelTool({ outset: !state.outset })}>{state.outset ? 'Outset' : 'Inset'}</button>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={state.individual} onChange={(event) => updateModelTool({ individual: event.target.checked })} />
            Individual
          </label>
        </>
      )}
      {state.tool === 'subdivide' && (
        <NumberField label="Cuts" value={state.cuts} step={1} onChange={(cuts) => updateModelTool({ cuts: Math.max(1, Math.round(cuts)) })} />
      )}
      {state.tool === 'merge' && (
        <>
          {(['center', 'first', 'last', 'distance'] as const).map((mode) => (
            <button key={mode} type="button" className={`rounded px-2 py-0.5 ${state.mergeMode === mode ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} onClick={() => updateModelTool({ mergeMode: mode })}>
              {mode === 'center' ? 'At Center' : mode === 'first' ? 'At First' : mode === 'last' ? 'At Last' : 'By Distance'}
            </button>
          ))}
          {state.mergeMode === 'distance' && <NumberField label="Distance" value={state.threshold} step={0.001} onChange={(threshold) => updateModelTool({ threshold })} />}
        </>
      )}
      {state.tool === 'knife' && <span>{state.points.length} points</span>}
      <button type="button" className="rounded bg-[#8ee0c6] px-2 py-0.5 font-medium text-[#10241c]" onClick={apply}>Apply</button>
      <button type="button" className="rounded bg-white/10 px-2 py-0.5" onClick={() => { restorePreview(); cancelModelTool() }}>Cancel</button>
    </div>
  )
}

function NumberField({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-1">
      {label}
      <input
        aria-label={label}
        type="number"
        step={step}
        value={Number(value.toFixed(3))}
        className="w-16 rounded bg-black/40 px-1 py-0.5 font-mono text-white outline-none"
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </label>
  )
}

export function applyActiveModelTool() {
  const state = modelToolState()
  if (!state.tool) return false
  restorePreview()
  const result = state.tool === 'bevel'
    ? engine.execute('bevel', { width: state.width, segments: state.segments, profile: state.profile }, { source: 'human' })
    : state.tool === 'chamfer'
      ? engine.execute('chamfer', { width: state.width }, { source: 'human' })
      : state.tool === 'loopCut'
        ? state.edge == null ? { ok: false } : engine.execute('loop_cut', { edge: state.edge, cuts: state.cuts, slide: state.slide }, { source: 'human' })
        : state.tool === 'inset'
          ? engine.execute('inset_faces', { thickness: state.outset ? -Math.abs(state.thickness) : Math.abs(state.thickness), depth: state.depth, individual: state.individual }, { source: 'human' })
          : state.tool === 'knife'
            ? engine.execute('knife', { points: state.points }, { source: 'human' })
            : state.tool === 'subdivide'
              ? engine.execute('subdivide', { cuts: state.cuts }, { source: 'human' })
              : engine.execute('merge_vertices', { mode: state.mergeMode, threshold: state.threshold }, { source: 'human' })
  if (result.ok) cancelModelTool()
  return result.ok
}

export function nudgeModelTool(direction: 1 | -1) {
  const state = modelToolState()
  if (!state.tool) return false
  if (state.tool === 'bevel') updateModelTool({ segments: Math.max(1, state.segments + direction) })
  else if (state.tool === 'loopCut' || state.tool === 'subdivide') updateModelTool({ cuts: Math.max(1, state.cuts + direction) })
  else if (state.tool === 'chamfer' || state.tool === 'inset') updateModelTool(state.tool === 'inset' ? { thickness: Math.max(0.01, state.thickness + direction * 0.02) } : { width: Math.max(0.01, state.width + direction * 0.02) })
  else return false
  return true
}

let previewId: string | null = null

function restorePreview() {
  if (!previewId) return
  restoreLiveMesh(previewId)
  previewId = null
}

function previewMesh(id: string, mesh: Parameters<typeof pushLiveMesh>[1]) {
  previewId = id
  pushLiveMesh(id, mesh)
}

export function ModelToolLayer() {
  const tool = useSyncExternalStore(subscribeModelTool, () => modelToolState().tool)
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const size = useThree((state) => state.size)

  useEffect(() => {
    if (!tool) {
      restorePreview()
      return
    }
    const refresh = () => {
      const state = modelToolState()
      const scene = engine.getScene()
      const id = scene.subSelection?.objectId ?? engine.getView().editTargetId
      const object = id ? scene.objects[id] : undefined
      if (!object?.mesh || !id) return
      try {
        if (state.tool === 'bevel' || state.tool === 'chamfer') {
          const items = scene.subSelections ?? []
          if (items.length === 0) return
          const next = bevelMesh(object.mesh, items[0].kind, items.map((item) => item.index), {
            width: state.width,
            segments: state.tool === 'chamfer' ? 1 : state.segments,
            profile: state.tool === 'chamfer' ? 0 : state.profile,
          })
          previewMesh(id, next)
        } else if (state.tool === 'inset') {
          const faces = (scene.subSelections ?? []).filter((item) => item.kind === 'face').map((item) => item.index)
          if (faces.length === 0) return
          previewMesh(id, insetFaces(object.mesh, faces, state.outset ? -Math.abs(state.thickness) : Math.abs(state.thickness), state.depth, state.individual))
        } else if (state.tool === 'loopCut' && state.edge != null) {
          previewMesh(id, loopCutMesh(object.mesh, state.edge, state.cuts, state.slide))
        }
      } catch {
        restorePreview()
      }
    }
    refresh()
    const stop = subscribeModelTool(refresh)
    return () => {
      stop()
    }
  }, [tool])

  useEffect(() => {
    if (!tool) return
    const canvas = gl.domElement
    const pick = (event: PointerEvent) => {
      const scene = engine.getScene()
      const id = engine.getView().editTargetId ?? scene.selection[scene.selection.length - 1]
      const object = id ? scene.objects[id] : undefined
      if (!object?.mesh) return null
      const matrix = worldMatrix(scene, id)
      const rect = canvas.getBoundingClientRect()
      const pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      const ndc = new THREE.Vector2((pointer.x / size.width) * 2 - 1, -(pointer.y / size.height) * 2 + 1)
      const ray = new THREE.Raycaster()
      ray.setFromCamera(ndc, camera)
      return pickSubElement({
        mesh: object.mesh,
        localToWorld: (point) => {
          const world = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(matrix)
          return { x: world.x, y: world.y, z: world.z }
        },
        worldToScreen: (point) => {
          const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
          return { x: (projected.x * 0.5 + 0.5) * size.width, y: (-projected.y * 0.5 + 0.5) * size.height }
        },
        rayOrigin: { x: ray.ray.origin.x, y: ray.ray.origin.y, z: ray.ray.origin.z },
        rayDirection: { x: ray.ray.direction.x, y: ray.ray.direction.y, z: ray.ray.direction.z },
        pointer,
        mode: modelToolState().tool === 'loopCut' ? 'edge' : 'face',
      })
    }
    const onMove = (event: PointerEvent) => {
      const state = modelToolState()
      if (state.tool === 'loopCut' && !state.sliding) {
        const hit = pick(event)
        if (hit?.kind === 'edge') updateModelTool({ edge: hit.index })
      } else if (state.tool === 'loopCut' && state.sliding) {
        updateModelTool({ slide: Math.min(0.95, Math.max(0.05, state.slide + event.movementX * 0.002)) })
      } else if ((state.tool === 'bevel' || state.tool === 'chamfer') && event.buttons === 1) {
        updateModelTool({ width: Math.max(0.01, state.width + event.movementX * 0.002) })
      } else if (state.tool === 'inset' && event.buttons === 1) {
        updateModelTool({ thickness: Math.max(0.01, state.thickness + event.movementX * 0.002) })
      }
    }
    const onDown = (event: PointerEvent) => {
      const state = modelToolState()
      if (event.button === 2 && state.tool === 'loopCut') {
        event.preventDefault()
        updateModelTool({ slide: 0.5 })
        return
      }
      if (event.button !== 0) return
      if (state.tool === 'loopCut') {
        const hit = pick(event)
        if (!state.sliding && hit?.kind === 'edge') {
          updateModelTool({ edge: hit.index, sliding: true })
          event.preventDefault()
          event.stopPropagation()
        } else if (state.sliding) {
          applyActiveModelTool()
          event.preventDefault()
        }
      } else if (state.tool === 'knife') {
        const hit = pick(event)
        if (!hit) return
        const matrix = worldMatrix(engine.getScene(), engine.getView().editTargetId ?? engine.getScene().selection[engine.getScene().selection.length - 1])
        const local = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z).applyMatrix4(matrix.clone().invert())
        const point: Vec3 = { x: local.x, y: local.y, z: local.z }
        updateModelTool({ points: [...state.points, point] })
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onWheel = (event: WheelEvent) => {
      if (!modelToolState().tool) return
      event.preventDefault()
      nudgeModelTool(event.deltaY < 0 ? 1 : -1)
    }
    const onContext = (event: Event) => {
      if (modelToolState().tool === 'loopCut') event.preventDefault()
    }
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerdown', onDown, true)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('contextmenu', onContext)
    return () => {
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerdown', onDown, true)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('contextmenu', onContext)
    }
  }, [camera, gl, size, tool])

  void loopFromEdge
  void meshEdges
  return null
}
