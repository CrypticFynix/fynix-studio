import { describe, expect, it } from 'vitest'
import { previewPoints } from '../src/core/drawPreview.ts'
import { resolveDrawSnap } from '../src/core/drawSnap.ts'
import { resetStroke, strokeClick, strokePointerMove, strokePointerUp, strokeState } from '../src/lib/drawStroke.ts'

describe('two-click circle', () => {
  it('places the center on the first click and commits the radius on the second', () => {
    resetStroke('circle')
    expect(strokeClick({ u: 1, v: 2 }, 'circle', false)).toBeNull()
    expect(strokeState().points).toEqual([{ u: 1, v: 2 }])
    expect(strokeState().showGuides).toBe(false)
    strokePointerMove({ u: 1.4, v: 2 }, 'circle')
    const preview = previewPoints('circle', strokeState().points, strokeState().hover)
    expect(preview.length).toBeGreaterThan(8)
    expect(preview[0]).toEqual(preview[preview.length - 1])
    expect(Math.hypot(preview[0].u - 1, preview[0].v - 2)).toBeCloseTo(0.4, 1)
    expect(strokePointerUp({ u: 1.4, v: 2 }, 'circle')).toBeNull()
    expect(strokeState().points).toHaveLength(1)
    const commit = strokeClick({ u: 1, v: 2.5 }, 'circle', false)
    expect(commit?.radius).toBeCloseTo(0.5, 6)
    expect(commit?.points[0]).toEqual({ u: 1, v: 2 })
    expect(strokeState().points).toHaveLength(0)
    expect(strokeState().showGuides).toBe(false)
  })
})

describe('quiet alignment guides', () => {
  it('draws no guide until a stroke is lining up, then a segment to each active alignment', () => {
    const idle = resolveDrawSnap({
      cursor: { u: 0.02, v: 1 },
      radius: 0.08,
      tool: 'line',
      alt: false,
      anchor: null,
      refs: [{ id: 'b', uv: { u: 1, v: 2 }, kind: 'endpoint' }],
      acquired: [],
      gridStep: null,
      closeTo: null,
    })
    expect(idle.guides).toEqual([])

    const away = resolveDrawSnap({
      cursor: { u: 0.4, v: 0.35 },
      radius: 0.08,
      tool: 'line',
      alt: false,
      anchor: { u: 0, v: 0 },
      refs: [{ id: 'b', uv: { u: 1, v: 2 }, kind: 'endpoint' }],
      acquired: [],
      gridStep: null,
      closeTo: null,
    })
    expect(away.guides).toEqual([])
    expect(away.kind).toBeNull()

    const both = resolveDrawSnap({
      cursor: { u: 1.02, v: 0.02 },
      radius: 0.08,
      tool: 'line',
      alt: false,
      anchor: { u: 0, v: 0 },
      refs: [{ id: 'b', uv: { u: 1, v: 2 }, kind: 'endpoint' }],
      acquired: [],
      gridStep: null,
      closeTo: null,
    })
    expect(both.uv).toEqual({ u: 1, v: 0 })
    expect(both.kind).toBe('intersection')
    expect(both.guides).toHaveLength(2)
    expect(both.guides).toEqual(
      expect.arrayContaining([
        { from: { u: 0, v: 0 }, to: { u: 1, v: 0 } },
        { from: { u: 1, v: 2 }, to: { u: 1, v: 0 } },
      ]),
    )
  })
})
