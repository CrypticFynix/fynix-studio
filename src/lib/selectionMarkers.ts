import { meshEdges } from '../core/mesh.ts'
import type { EditableMesh, SubElementKind } from '../core/types.ts'

/** Unselected edit markers stay near-black. A selected marker uses the same blue as the object outline. */
export const IDLE_MARKER_COLOR = '#111318'
export const SELECTED_MARKER_COLOR = '#3b82f6'

export type MarkerSelection = { kind: SubElementKind; index: number } | null

export type MarkerSplit = {
  idleVertexIndices: number[]
  selectedVertexIndices: number[]
  idleEdgeIndices: number[]
  selectedEdgeIndices: number[]
}

/**
 * Split edit markers into idle and selected index lists.
 * A selected vertex or edge replaces its black marker. A selected face keeps the face fill
 * and also marks every boundary edge, so each selected element is blue.
 */
export function markerSplit(mesh: EditableMesh, selected: MarkerSelection | readonly MarkerSelection[]): MarkerSplit {
  const edges = meshEdges(mesh)
  const selectedVertices = new Set<number>()
  const selectedEdges = new Set<number>()
  const list = (Array.isArray(selected) ? selected : [selected]).filter((item): item is NonNullable<MarkerSelection> => Boolean(item))

  for (const item of list) {
    if (item.kind === 'vertex' && mesh.positions[item.index]) selectedVertices.add(item.index)
    if (item.kind === 'edge' && edges[item.index]) selectedEdges.add(item.index)
    if (item.kind === 'face' && mesh.faces[item.index]) {
      for (const edge of edges) {
        if (edge.faceIndices.includes(item.index)) selectedEdges.add(edge.index)
      }
    }
  }

  return {
    idleVertexIndices: mesh.positions.map((_, index) => index).filter((index) => !selectedVertices.has(index)),
    selectedVertexIndices: [...selectedVertices],
    idleEdgeIndices: edges.map((edge) => edge.index).filter((index) => !selectedEdges.has(index)),
    selectedEdgeIndices: [...selectedEdges],
  }
}
