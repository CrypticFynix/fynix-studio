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
export function markerSplit(mesh: EditableMesh, selected: MarkerSelection): MarkerSplit {
  const edges = meshEdges(mesh)
  const selectedVertices = new Set<number>()
  const selectedEdges = new Set<number>()

  if (selected?.kind === 'vertex' && mesh.positions[selected.index]) selectedVertices.add(selected.index)
  if (selected?.kind === 'edge' && edges[selected.index]) selectedEdges.add(selected.index)
  if (selected?.kind === 'face' && mesh.faces[selected.index]) {
    for (const edge of edges) {
      if (edge.faceIndices.includes(selected.index)) selectedEdges.add(edge.index)
    }
  }

  return {
    idleVertexIndices: mesh.positions.map((_, index) => index).filter((index) => !selectedVertices.has(index)),
    selectedVertexIndices: [...selectedVertices],
    idleEdgeIndices: edges.map((edge) => edge.index).filter((index) => !selectedEdges.has(index)),
    selectedEdgeIndices: [...selectedEdges],
  }
}
