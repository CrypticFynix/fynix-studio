import { useEffect, useRef, useState } from 'react'
import { cn, formatNumber } from '@/lib/utils.ts'

type Props = {
  label: string
  value: number
  step?: number
  min?: number
  max?: number
  disabled?: boolean
  wide?: boolean
  onCommit: (value: number) => void
  onPreview?: (value: number) => void
  onFocusChange?: (focused: boolean) => void
}

export function NumericField({ label, value, step = 0.1, min, max, disabled, wide, onCommit, onPreview, onFocusChange }: Props) {
  const [text, setText] = useState(formatNumber(value))
  const focused = useRef(false)

  useEffect(() => {
    if (!focused.current) setText(formatNumber(value))
  }, [value])

  function commit(nextText = text) {
    const parsed = Number(nextText)
    if (!Number.isFinite(parsed)) {
      setText(formatNumber(value))
      return
    }
    const clamped = clamp(parsed, min, max)
    setText(formatNumber(clamped))
    if (Math.abs(clamped - value) > 1e-6) onCommit(clamped)
  }

  return (
    <label className={cn('grid items-center gap-1', wide ? 'grid-cols-[7.2rem_minmax(0,1fr)]' : 'grid-cols-[1.4rem_minmax(0,1fr)]', disabled && 'opacity-50')}>
      <span
        className={cn('cursor-ew-resize font-mono text-[10px] text-muted-foreground select-none', wide ? 'truncate text-left' : 'text-center')}
        onPointerDown={(event) => {
          if (disabled) return
          const startX = event.clientX
          const start = value
          const target = event.currentTarget
          target.setPointerCapture(event.pointerId)
          const move = (ev: PointerEvent) => {
            const next = clamp(start + (ev.clientX - startX) * step * 0.35, min, max)
            setText(formatNumber(next))
            onPreview?.(next)
          }
          const up = (ev: PointerEvent) => {
            target.releasePointerCapture(ev.pointerId)
            target.removeEventListener('pointermove', move)
            target.removeEventListener('pointerup', up)
            const next = clamp(start + (ev.clientX - startX) * step * 0.35, min, max)
            onCommit(next)
          }
          target.addEventListener('pointermove', move)
          target.addEventListener('pointerup', up)
        }}
      >
        {label}
      </span>
      <input
        disabled={disabled}
        value={text}
        inputMode="decimal"
        className="h-7 w-full rounded border border-transparent bg-[#10141b] px-1.5 font-mono text-xs text-foreground outline-none focus:border-[#8ee0c6]"
        onFocus={() => {
          focused.current = true
          onFocusChange?.(true)
        }}
        onBlur={() => {
          focused.current = false
          commit()
          onFocusChange?.(false)
        }}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit()
            event.currentTarget.blur()
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            const direction = event.key === 'ArrowUp' ? 1 : -1
            const next = clamp(value + direction * step * (event.shiftKey ? 10 : 1), min, max)
            onCommit(next)
          }
        }}
      />
    </label>
  )
}

function clamp(value: number, min?: number, max?: number) {
  let next = value
  if (min != null) next = Math.max(min, next)
  if (max != null) next = Math.min(max, next)
  return next
}
