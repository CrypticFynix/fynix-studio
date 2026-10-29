export type Vec3 = { x: number; y: number; z: number }

export type PrimitiveType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'pyramid'

export type BoxParams = {
  type: 'box'
  width: number
  height: number
  depth: number
  widthSegments: number
  heightSegments: number
  depthSegments: number
}

export type SphereParams = {
  type: 'sphere'
  radius: number
  widthSegments: number
  heightSegments: number
}

export type CylinderParams = {
  type: 'cylinder'
  radiusTop: number
  radiusBottom: number
  height: number
  radialSegments: number
}

export type ConeParams = {
  type: 'cone'
  radius: number
  height: number
  radialSegments: number
}

export type TorusParams = {
  type: 'torus'
  radius: number
  tube: number
  radialSegments: number
  tubularSegments: number
}

export type PlaneParams = {
  type: 'plane'
  width: number
  height: number
  widthSegments: number
  heightSegments: number
}

export type PyramidParams = {
  type: 'pyramid'
  width: number
  depth: number
  height: number
}

export type GeometryParams =
  | BoxParams
  | SphereParams
  | CylinderParams
  | ConeParams
  | TorusParams
  | PlaneParams
  | PyramidParams

export type MaterialProps = {
  color: string
  roughness: number
  metalness: number
  opacity: number
  wireframe: boolean
  emissive: string
  emissiveIntensity: number
}

export type Transform = {
  position: Vec3
  rotation: Vec3
  scale: Vec3
}

export type EditableMesh = {
  positions: Vec3[]
  faces: number[][]
  edited: boolean
}

export type SubElementKind = 'vertex' | 'edge' | 'face'

export type SubSelection = {
  objectId: string
  kind: SubElementKind
  index: number
}

export type SceneObject = {
  id: string
  name: string
  kind: 'mesh' | 'group'
  primitive?: PrimitiveType
  parentId: string | null
  visible: boolean
  locked: boolean
  transform: Transform
  geometry?: GeometryParams
  material?: MaterialProps
  mesh?: EditableMesh
  createdIndex: number
}

export type SceneState = {
  objects: Record<string, SceneObject>
  selection: string[]
  subSelection: SubSelection | null
  nextIndex: number
}

export type TransformMode = 'translate' | 'rotate' | 'scale'
export type SelectionMode = 'object' | 'auto' | 'vertex' | 'edge' | 'face'
export type EditorMode = 'object' | 'edit'
export type CoordinateSpace = 'world' | 'local'
export type CameraPreset = 'perspective' | 'top' | 'front' | 'right'

export type CameraRequest =
  | { nonce: number; kind: 'preset'; preset: CameraPreset }
  | { nonce: number; kind: 'focus'; ids: string[] }

export type ViewState = {
  transformMode: TransformMode
  space: CoordinateSpace
  gridSnap: boolean
  editorMode: EditorMode
  editTargetId: string | null
  selectionMode: SelectionMode
  snapTranslation: number
  snapRotation: number
  snapScale: number
  cameraNonce: number
  cameraRequest: CameraRequest | null
}

export type AppState = {
  scene: SceneState
  view: ViewState
}

export type Source = 'human' | 'ai' | 'system'

export type CommandCall = {
  name: string
  args?: Record<string, unknown>
}

export type JsonSchema = {
  type?: string | string[]
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  enum?: readonly unknown[]
  minimum?: number
  maximum?: number
  additionalProperties?: boolean
  default?: unknown
}

export type ToolDefinition = {
  name: string
  description: string
  undoable: boolean
  inputSchema: JsonSchema
}

export type Bounds = {
  min: Vec3
  max: Vec3
  center: Vec3
  size: Vec3
}

export type ObjectSummary = {
  id: string
  name: string
  kind: 'mesh' | 'group'
  primitive: PrimitiveType | null
  parentId: string | null
  childIds: string[]
  visible: boolean
  locked: boolean
  transform: Transform
  world: Transform
  bounds: Bounds
  geometry: GeometryParams | null
  material: MaterialProps | null
  vertexCount: number
  edgeCount: number
  faceCount: number
  triangleCount: number
  edited: boolean
}

export type SceneSummary = {
  units: { length: 'meters'; rotation: 'degrees'; up: 'Y'; front: '+Z' }
  objectCount: number
  selectedIds: string[]
  primarySelection: string | null
  editorMode: EditorMode
  editTargetId: string | null
  selectionMode: SelectionMode
  subSelection: (SubSelection & { label: string }) | null
  objects: ObjectSummary[]
  spatialRelationships: string[]
}

export type SceneFile = {
  format: 'fynix.scene'
  version: 1
  selection: string[]
  subSelection?: SubSelection | null
  objects: SceneObject[]
}

export type LogEntry = {
  id: string
  command: string
  args: Record<string, unknown>
  source: Source
  timestamp: number
  ok: boolean
  error?: string
  label: string
  batchId?: string
  undoable: boolean
}

export type CommandResult = {
  ok: boolean
  command: string
  data?: unknown
  error?: string
  label?: string
}

export type BatchResult = {
  ok: boolean
  results: CommandResult[]
  error?: string
  rolledBack?: boolean
}

export type ProtocolInfo = {
  name: 'fynix-studio'
  version: '0.6.1'
  units: { length: 'meters'; rotation: 'degrees'; upAxis: 'Y'; front: '+Z'; handedness: 'right-handed' }
  batchTokens: Record<string, string>
  notes: string[]
}

export const SCENE_FORMAT = 'fynix.scene' as const
export const SCENE_VERSION = 1 as const

export function createEmptyScene(): SceneState {
  return { objects: {}, selection: [], subSelection: null, nextIndex: 1 }
}

export function createInitialView(): ViewState {
  return {
    transformMode: 'translate',
    space: 'world',
    gridSnap: false,
    editorMode: 'object',
    editTargetId: null,
    selectionMode: 'object',
    snapTranslation: 0.5,
    snapRotation: 15,
    snapScale: 0.1,
    cameraNonce: 0,
    cameraRequest: null,
  }
}

export function createInitialAppState(): AppState {
  return { scene: createEmptyScene(), view: createInitialView() }
}

export function identityTransform(): Transform {
  return {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  }
}
