import type { Vec3 } from '../core/types.ts'

/** Default orbit target used before the viewport reports a live camera. */
export const DEFAULT_CAMERA_FOCUS: Vec3 = { x: 0, y: 1.15, z: 0 }

let focus: Vec3 = { ...DEFAULT_CAMERA_FOCUS }

export function getCameraFocus(): Vec3 {
  return { x: focus.x, y: focus.y, z: focus.z }
}

export function setCameraFocus(next: Vec3) {
  focus = { x: next.x, y: next.y, z: next.z }
}
