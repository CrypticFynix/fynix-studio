import { useEffect, useState } from 'react'
import { studioMenus, type MenuItem } from '../core/menuModel.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { useKeymap } from '../lib/keybindings.ts'
import { checkForUpdates } from '../lib/updates.ts'
import { confirmDiscardUnsaved, newDocument, replaceWithPreset, saveDocument } from '../lib/documentSession.ts'
import { downloadText } from '../lib/utils.ts'
import { beginRevolve } from '../lib/revolveSession.ts'
import { addReferenceImageFromFile, pickReferenceImageFile } from '../lib/referenceImageFile.ts'
import { engine } from '../studio.ts'

export function MenuBar({ onImport }: { onImport: () => void | Promise<void> }) {
  const snap = useEngine()
  const keymap = useKeymap()
  const [open, setOpen] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const menus = studioMenus({
    canUndo: snap.canUndo,
    canRedo: snap.canRedo,
    hasSelection: snap.scene.selection.length > 0,
    canExtrude: snap.scene.subSelection?.kind === 'face',
    viewMode: snap.view.viewMode,
    showEditHighlights: snap.view.showEditHighlights,
    keymap,
  })
  const current = menus.find((menu) => menu.id === open) ?? null

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-menubar]')) return
      setOpen(null)
    }
    window.addEventListener('pointerdown', onPointer)
    return () => window.removeEventListener('pointerdown', onPointer)
  }, [open])

  useEffect(() => {
    if (!open || !current) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(null)
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((index) => Math.min(current.items.length - 1, index + 1))
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((index) => Math.max(0, index - 1))
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        const index = menus.findIndex((menu) => menu.id === open)
        const step = event.key === 'ArrowRight' ? 1 : menus.length - 1
        const next = menus[(index + step) % menus.length]
        setOpen(next.id)
        setActive(0)
      }
      if (event.key === 'Enter') {
        const item = current.items[active]
        if (item && !item.disabled) run(item)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, current, menus, open])

  function run(item: MenuItem) {
    setOpen(null)
    if (item.disabled) return
    void runItem(item)
  }

  async function runItem(item: MenuItem) {
    if (item.id === 'new') {
      if (await confirmDiscardUnsaved()) newDocument()
      return
    }
    if (item.id === 'import') {
      await onImport()
      return
    }
    if (item.id === 'save') {
      await saveDocument(false)
      return
    }
    if (item.id === 'save-as') {
      await saveDocument(true)
      return
    }
    if (item.command === 'begin_revolve') {
      const scene = engine.getScene()
      const id = scene.selection[scene.selection.length - 1]
      const object = id ? scene.objects[id] : undefined
      const profile = object?.mesh?.wires?.[0]?.map((index) => object.mesh!.positions[index]) ?? []
      if (profile.length < 2) engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })
      beginRevolve(profile)
      return
    }
    if (item.command === 'pick_reference_image') {
      const file = await pickReferenceImageFile()
      if (file) await addReferenceImageFromFile(file)
      return
    }
    if (item.command === 'load_preset') {
      if (!(await confirmDiscardUnsaved())) return
      replaceWithPreset(String(item.args?.name ?? ''))
      return
    }
    if (item.id === 'check-updates' || item.command === 'check_for_updates') {
      void checkForUpdates()
      return
    }
    if (item.command === 'undo') {
      engine.undo('human')
      return
    }
    if (item.command === 'redo') {
      engine.redo('human')
      return
    }
    const result = engine.execute(item.command, item.args ?? {}, { source: 'human' })
    if (!result.ok || !result.data || typeof result.data !== 'object' || !('text' in result.data)) return
    const file = result.data as { filename?: string; text?: string; mime?: string }
    if (file.filename && file.text && file.mime) downloadText(file.filename, file.text, file.mime)
  }

  return (
    <nav data-menubar className="relative flex items-center" aria-label="Application menu">
      {menus.map((menu) => (
        <div key={menu.id} className="relative">
          <button
            type="button"
            aria-expanded={open === menu.id}
            className={`rounded px-2.5 py-1 text-sm ${open === menu.id ? 'bg-secondary text-foreground' : 'text-[#d5dbe6] hover:bg-white/10'}`}
            onMouseEnter={() => {
              if (open) {
                setOpen(menu.id)
                setActive(0)
              }
            }}
            onClick={() => {
              setActive(0)
              setOpen(open === menu.id ? null : menu.id)
            }}
          >
            {menu.label}
          </button>
          {open === menu.id && (
            <div role="menu" className="absolute top-full left-0 z-50 mt-1 min-w-64 rounded-lg border border-border bg-[#171c26] p-1 shadow-2xl">
              {menu.items.map((entry, index) => (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  disabled={entry.disabled}
                  className={`flex w-full items-center justify-between gap-6 rounded-md px-2 py-1.5 text-left text-sm ${entry.disabled ? 'cursor-not-allowed opacity-40' : index === active ? 'bg-secondary text-foreground' : 'text-[#d5dbe6] hover:bg-secondary'}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(entry)}
                >
                  <span>{entry.checked ? `✓ ${entry.label}` : entry.label}</span>
                  {entry.shortcut && entry.shortcut !== 'Unbound' && (
                    <span className="font-mono text-[11px] text-[#9aa6b8]">{entry.shortcut}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  )
}
