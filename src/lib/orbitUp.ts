import * as THREE from 'three'

type OrbitLike = {
  _quat?: THREE.Quaternion
  _quatInverse?: THREE.Quaternion
}

/** OrbitControls bakes camera.up into a quaternion once. Keep that quaternion in step when the up axis changes. */
export function alignOrbitUp(camera: THREE.Camera, controls: object | null, up: THREE.Vector3) {
  camera.up.copy(up)
  const orbit = controls as OrbitLike | null
  if (!orbit?._quat || !orbit._quatInverse) return
  orbit._quat.setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0))
  orbit._quatInverse.copy(orbit._quat).invert()
}
