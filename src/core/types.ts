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

export type ImageMap = {
  name: string
  mime: string
  dataUrl: string
}

export type MaterialMapSet = {
  albedo?: ImageMap
  normal?: ImageMap
  roughness?: ImageMap
  metalness?: ImageMap
  ao?: ImageMap
  height?: ImageMap
}

export type MaterialUv = {
  repeat: number
  offsetU: number
  offsetV: number
  rotation: number
}

export type MaterialProps = {
  color: string
  roughness: number
  metalness: number
  opacity: number
  wireframe: boolean
  emissive: string
  emissiveIntensity: number
  normalScale?: number
  aoIntensity?: number
  bumpScale?: number
  uv?: MaterialUv
  maps?: MaterialMapSet
}

export type Transform = {
  position: Vec3
  rotation: Vec3
  scale: Vec3
}

export type EditableMesh = {
  positions: Vec3[]
  faces: number[][]
  /** Hole loops aligned with `faces`. A missing entry means that face has no holes. */
  holes?: Array<number[][] | undefined>
  /** Open polylines stored as vertex chains. They are not closed and have no face. */
  wires?: number[][]
  /** Per-face overrides aligned with `faces`. Null inherits the object material. */
  faceMaterials?: Array<MaterialProps | null>
  edited: boolean
}

export type SubElementKind = 'vertex' | 'edge' | 'face'

export type SubSelection = {
  objectId: string
  kind: SubElementKind
  index: number
}

export type ReferenceImage = {
  name: string
  mime: string
  dataUrl: string
  width: number
  height: number
  opacity: number
  inFront: boolean
  flipped: boolean
}

export type SceneObject = {
  id: string
  name: string
  kind: 'mesh' | 'group' | 'image'
  primitive?: PrimitiveType
  parentId: string | null
  visible: boolean
  locked: boolean
  transform: Transform
  geometry?: GeometryParams
  material?: MaterialProps
  mesh?: EditableMesh
  /** Local offset from the geometry center. The object rotates and scales around this point. */
  pivot?: Vec3
  /** Present only after an Edit mode operation. Replay starts from baseMesh. */
  editStack?: EditStack
  /** Live lathe parameters. Changing them rebuilds the mesh. */
  revolve?: RevolveParams
  /** Present on reference-image objects. The pixels live in the scene file. */
  image?: ReferenceImage
  /** Runtime map of mesh elements created by recorded edits. Not saved. */
  editOwners?: EditOwners
  createdIndex: number
}

export type SceneState = {
  objects: Record<string, SceneObject>
  selection: string[]
  subSelection: SubSelection | null
  /** Shift-clicked vertices or edges. `subSelection` is the last item, kept for gizmos. */
  subSelections: SubSelection[]
  nextIndex: number
}

export type TransformMode = 'translate' | 'rotate' | 'scale'
export type SelectionMode = 'object' | 'auto' | 'vertex' | 'edge' | 'face'
export type EditorMode = 'object' | 'edit' | 'draw'
export type AxisPlaneName = 'XY' | 'YZ' | 'XZ'
export type DrawTool = 'line' | 'freehand' | 'rectangle' | 'circle' | 'arc' | 'polygon'
export type DrawPlane =
  | { kind: 'axis'; plane: AxisPlaneName; origin: Vec3 }
  | { kind: 'face'; objectId: string; faceIndex: number }
export type CoordinateSpace = 'world' | 'local'
export type CameraPreset = 'perspective' | 'top' | 'front' | 'right'
export type ViewMode = 'wireframe' | 'solid' | 'rendered'

export type CameraRequest =
  | { nonce: number; kind: 'preset'; preset: CameraPreset }
  | { nonce: number; kind: 'focus'; ids: string[] }
  | { nonce: number; kind: 'origin' }

export type PanelName = 'preferences' | 'shortcuts' | 'about'
export type PanelRequest = { nonce: number; panel: PanelName } | null
export type ExtrudeArm = { nonce: number; objectId: string; faceIndex: number } | null

export type ViewState = {
  transformMode: TransformMode
  space: CoordinateSpace
  gridSnap: boolean
  editorMode: EditorMode
  editTargetId: string | null
  /** Mode to restore when orbiting leaves Draw. The camera stays where the orbit put it. */
  drawReturnMode: 'object' | 'edit'
  drawPlane: DrawPlane | null
  drawTool: DrawTool
  /** Wireframe, solid color, or lit render. View state, not undone. */
  viewMode: ViewMode
  selectionMode: SelectionMode
  snapTranslation: number
  snapRotation: number
  snapScale: number
  cameraNonce: number
  cameraRequest: CameraRequest | null
  panelRequest: PanelRequest
  extrudeArm: ExtrudeArm
  /** Highlight geometry created by recorded edits. Off by default. View state, not undone. */
  showEditHighlights: boolean
  /** Click or loop-drag selection. View state, not undone. */
  selectTool: 'click' | 'loop'
  /** True while Select is the active tool. Move, Rotate, and Scale turn this off. */
  selectArmed: boolean
  /** Working axis chosen from the view gizmo or the draw bar. */
  drawAxis: 'x' | 'y' | 'z' | null
}

export type RevolveParams = {
  profile: Vec3[]
  axisOrigin: Vec3
  axisDirection: Vec3
  angle: number
  steps: number
  capEnds: boolean
  flipNormals: boolean
  mergeAxis: boolean
}

export type EditOpTool = 'bevel' | 'chamfer' | 'loopCut' | 'inset' | 'subdivide' | 'merge' | 'extrude' | 'fill' | 'dissolve' | 'bridge' | 'flipNormals' | 'knife'

export type EditOp = {
  id: string
  tool: EditOpTool
  label: string
  enabled: boolean
  args: Record<string, unknown>
  warning?: boolean
}

export type EditStack = {
  baseMesh: EditableMesh
  ops: EditOp[]
  nextOp: number
}

export type EditOwners = {
  faces: Array<string | null>
  edges: Array<string | null>
  vertices: Array<string | null>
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
  /** Present when the command result `data` carries fields an agent should read back. */
  outputSchema?: JsonSchema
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
  kind: 'mesh' | 'group' | 'image'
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
  drawPlane: DrawPlane | null
  drawTool: DrawTool
  viewMode: ViewMode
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
  version: '0.7.21'
  units: { length: 'meters'; rotation: 'degrees'; upAxis: 'Y'; front: '+Z'; handedness: 'right-handed' }
  batchTokens: Record<string, string>
  notes: string[]
}

export const SCENE_FORMAT = 'fynix.scene' as const
export const SCENE_VERSION = 1 as const

export function createEmptyScene(): SceneState {
  return { objects: {}, selection: [], subSelection: null, subSelections: [], nextIndex: 1 }
}

export function createInitialView(): ViewState {
  return {
    transformMode: 'translate',
    space: 'world',
    gridSnap: false,
    editorMode: 'object',
    editTargetId: null,
    drawReturnMode: 'object',
    drawPlane: null,
    drawTool: 'line',
    viewMode: 'rendered',
    selectionMode: 'object',
    snapTranslation: 0.5,
    snapRotation: 15,
    snapScale: 0.1,
    cameraNonce: 0,
    cameraRequest: null,
    panelRequest: null,
    extrudeArm: null,
    showEditHighlights: false,
    selectTool: 'click',
    selectArmed: true,
    drawAxis: null,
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
