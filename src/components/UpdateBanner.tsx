import { useState } from 'react'
import { checkForUpdates, downloadUpdate, installUpdate, useUpdateState } from '../lib/updates.ts'

const BANNER_STATUSES = new Set(['available', 'downloading', 'downloaded', 'not-available', 'error', 'dev-mode'])

export function UpdateBanner() {
  const state = useUpdateState()
  const [dismissed, setDismissed] = useState<string | null>(null)
  const key = `${state.status}:${state.availableVersion ?? ''}:${state.message ?? ''}`
  if (!BANNER_STATUSES.has(state.status) || dismissed === key) return null

  return (
    <div className="pointer-events-none absolute inset-x-0 top-16 z-40 flex justify-center px-3">
      <div className="pointer-events-auto flex max-w-[min(640px,calc(100vw-24px))] flex-wrap items-center gap-2 rounded-full border border-[#8ee0c6]/35 bg-[#10241c]/95 px-3 py-1.5 text-[12px] text-[#d7efe4] shadow-lg">
        <span>{bannerText(state)}</span>
        {state.status === 'available' && (
          <button type="button" className="rounded-full bg-[#8ee0c6] px-2.5 py-0.5 text-[11px] text-[#10241c]" onClick={() => void downloadUpdate()}>
            Download
          </button>
        )}
        {state.status === 'downloaded' && (
          <button type="button" className="rounded-full bg-[#8ee0c6] px-2.5 py-0.5 text-[11px] text-[#10241c]" onClick={() => void installUpdate()}>
            Restart to Update
          </button>
        )}
        {(state.status === 'not-available' || state.status === 'error' || state.status === 'dev-mode') && (
          <button type="button" className="rounded-full border border-white/15 px-2.5 py-0.5 text-[11px]" onClick={() => void checkForUpdates()}>
            Check again
          </button>
        )}
        <button type="button" className="rounded-full px-2 py-0.5 text-[11px] text-[#9ad8c4] hover:bg-white/10" onClick={() => setDismissed(key)}>
          Dismiss
        </button>
      </div>
    </div>
  )
}

function bannerText(state: ReturnType<typeof useUpdateState>) {
  if (state.status === 'downloading') return state.message ?? `Downloading update… ${Math.round(state.percent ?? 0)}%`
  return state.message ?? 'An update is available.'
}
