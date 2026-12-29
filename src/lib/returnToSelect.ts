import { engine } from '../studio.ts'

/** Neutral Select: click tool, marquee allowed only with an empty selection. */
export function returnToSelect() {
  const view = engine.getView()
  if (view.selectTool === 'click' && view.selectArmed) return
  engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
}
