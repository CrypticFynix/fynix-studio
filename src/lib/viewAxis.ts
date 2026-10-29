/** Corner orientation widget. Canvas and CSS are about twice the previous 96 / 64px widget. */
export const VIEW_AXIS_CANVAS = 192
export const VIEW_AXIS_LENGTH = 58
export const VIEW_AXIS_LINE_WIDTH = 6
export const VIEW_AXIS_LABEL_RADIUS = 16
export const VIEW_AXIS_HIT_RADIUS = 28
export const VIEW_AXIS_FONT = '800 22px sans-serif'
export const VIEW_AXIS_COLORS = ['#ff2d2d', '#2ee56a', '#2f7bff'] as const
export const VIEW_AXIS_NAMES = ['X', 'Y', 'Z'] as const

/**
 * Camera-space axis (x right, y up, z toward the back of the camera) in widget pixels.
 * The scale is linear, so an axis that turns toward the camera shrinks smoothly instead of popping.
 */
export function axisScreenVector(cameraX: number, cameraY: number, cameraZ: number, length = VIEW_AXIS_LENGTH) {
  return { x: cameraX * length, y: -cameraY * length, depth: cameraZ }
}
