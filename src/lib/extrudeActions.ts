import { engine } from '../studio.ts'
import { blockPickingBriefly } from './interaction.ts'
import { commitExtrudeSession, cancelExtrudeSession } from './extrudeSession.ts'
import { restoreLiveMesh } from './liveMesh.ts'

function tidy(value: number) {
  return Math.round(value * 1e6) / 1e6
}

export function confirmExtrude() {
  const payload = commitExtrudeSession()
  if (!payload) return false
  blockPickingBriefly()
  const result = engine.execute(
    'extrude_face',
    { id: payload.objectId, faceIndex: payload.faceIndex, distance: tidy(payload.distance), scale: tidy(payload.scale ?? 1) },
    { source: 'human' },
  )
  if (!result.ok) restoreLiveMesh(payload.objectId)
  return result.ok
}

export function abortExtrude() {
  const cancelled = cancelExtrudeSession()
  if (cancelled) blockPickingBriefly()
  return cancelled
}
