import { planarizeMesh } from './meshEdit.ts'
import type { EditableMesh } from './types.ts'

/** Every committed mesh edit ends here, so a bent face is split along its crease. */
export function finalizeEditedMesh(mesh: EditableMesh): EditableMesh {
  return planarizeMesh(mesh)
}
