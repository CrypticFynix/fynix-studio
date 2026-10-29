/** Corner orientation widget. Canvas and CSS are about twice the previous 96 / 64px widget. */
export const VIEW_AXIS_CANVAS = 192
export const VIEW_AXIS_LENGTH = 58
export const VIEW_AXIS_LINE_WIDTH = 6
export const VIEW_AXIS_LABEL_RADIUS = 16
export const VIEW_AXIS_HIT_RADIUS = 28
export const VIEW_AXIS_FONT = '800 22px sans-serif'
export const VIEW_AXIS_COLORS = ['#ff2d2d', '#2ee56a', '#2f7bff'] as const
export const VIEW_AXIS_NAMES = ['X', 'Y', 'Z'] as const

/** Projected axis direction drawn at a stable length so the widget stays readable while orbiting. */
export function axisScreenVector(dx: number, dy: number, depth: number, length = VIEW_AXIS_LENGTH) {
  const magnitude = Math.hypot(dx, dy)
  if (magnitude < 0.015) {
    const stub = length * 0.2
    return { x: 0, y: depth < 0 ? -stub : stub }
  }
  return { x: (dx / magnitude) * length, y: (dy / magnitude) * length }
}
