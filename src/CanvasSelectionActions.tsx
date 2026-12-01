import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { contextActionDisabled } from './context-actions'
import type { ContextAction } from './TopologyContextMenu'
import { useWorkspaceSession } from './workspace-context'
import { useCanvasPresentation, type CanvasPanelPosition } from './useCanvasPresentation'
import './CanvasSelectionActions.css'

const labels = { configure: 'Configure', connect: 'Hub connection', peer: 'Peer', inspect: 'Inspect routes', trace: 'Trace path' }
const TopologyContextMenu = lazy(() => import('./TopologyContextMenu').then(module => ({ default: module.TopologyContextMenu })))

function boundedPosition(element: HTMLElement, position: CanvasPanelPosition): CanvasPanelPosition {
  const parent = element.offsetParent
  if (!(parent instanceof HTMLElement)) return position
  const controls = parent.querySelector<HTMLElement>(':scope > .canvas-controls-stack')
  const height = controls ? Math.min(parent.clientHeight, controls.offsetTop - 8) : parent.clientHeight
  return {
    x: Math.max(0, Math.min(parent.clientWidth - element.offsetWidth, position.x)),
    y: Math.max(0, Math.min(height - element.offsetHeight, position.y)),
  }
}

export function CanvasSelectionActions({ title, actions, onAll, onRun }: {
  title: string; actions: ContextAction[]; onAll: () => void; onRun: () => void
}) {
  const [menu, setMenu] = useState<{ label: string; button: HTMLButtonElement }>()
  const [expanded, setExpanded] = useState(true)
  const session = useWorkspaceSession()
  const { headerActionsOpen, toggleHeaderActions, selectionActionsVisible, setSelectionActionsVisible,
    getSelectionActionsPosition, rememberSelectionActionsPosition } = useCanvasPresentation()
  const [position, setPosition] = useState(getSelectionActionsPosition)
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | undefined>(undefined)
  const enabled = !!session?.presentationPreview && !session.practice && selectionActionsVisible
  useLayoutEffect(() => {
    const element = panel.current
    if (!element || !enabled || !element.offsetParent) return
    const observer = new ResizeObserver(() => setPosition(current => {
      if (!current) return current
      const next = boundedPosition(element, current)
      rememberSelectionActionsPosition(next)
      return next.x === current.x && next.y === current.y ? current : next
    }))
    observer.observe(element)
    observer.observe(element.offsetParent)
    const controls = element.offsetParent.querySelector(':scope > .canvas-controls-stack')
    if (controls) observer.observe(controls)
    return () => observer.disconnect()
  }, [enabled, rememberSelectionActionsPosition])
  const moveTo = (next: CanvasPanelPosition) => {
    if (!panel.current) return
    const bounded = boundedPosition(panel.current, next)
    rememberSelectionActionsPosition(bounded)
    setPosition(bounded)
  }
  if (!enabled) return null
  const closeMenu = () => { menu?.button.focus(); setMenu(undefined) }
  const primary = actions.filter(action => action.selectionAction && !action.danger)
  const menuAction = primary.find(action => action.label === menu?.label)
  if (!primary.length) return null
  return <nav ref={panel} className="canvas-selection-actions" aria-label={t('Selected object actions')}
    style={position ? { left: position.x, top: position.y } : undefined}>
    <div className="canvas-selection-heading">
    <button type="button" className="canvas-selection-move" aria-label={`${t('Move selection actions')}: ${title}`}
      title={`${title}. ${t('Drag to move. Arrow keys move the panel; Home resets its position.')}`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return
        const element = panel.current!
        setMenu(undefined)
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: element.offsetLeft, top: element.offsetTop }
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        const start = drag.current
        if (start?.pointerId !== event.pointerId) return
        moveTo({ x: start.left + event.clientX - start.x, y: start.top + event.clientY - start.y })
      }} onPointerUp={() => { drag.current = undefined }} onLostPointerCapture={() => { drag.current = undefined }}
      onPointerCancel={() => { drag.current = undefined }}
      onKeyDown={event => {
        const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key]
        if (!delta && event.key !== 'Home') return
        event.preventDefault()
        event.stopPropagation()
        setMenu(undefined)
        const element = panel.current!
        moveTo(delta ? { x: element.offsetLeft + delta[0], y: element.offsetTop + delta[1] } : { x: 12, y: 12 })
      }}><span aria-hidden="true">:: </span>{title}</button>
    <button type="button" aria-expanded={expanded} aria-label={t(expanded ? 'Minimize selection actions' : 'Expand selection actions')}
      onClick={() => { setMenu(undefined); setExpanded(value => !value) }}>{expanded ? '-' : '+'}</button>
    <button type="button" aria-label={t('Hide selection actions')} title={t('Show again from View > Show selection actions')}
      onClick={event => {
        event.currentTarget.closest('.canvas-stage, .aznet-canvas-shell')?.querySelector<SVGSVGElement>('svg[tabindex]')?.focus()
        setSelectionActionsVisible(false)
      }}>x</button>
    </div>
    {expanded && <div className="canvas-selection-buttons">{primary.map(action => <button key={action.label} type="button" title={t(action.label)} disabled={contextActionDisabled(action)}
      aria-haspopup={action.children?.length ? 'menu' : undefined}
      aria-expanded={action.children?.length ? menu?.label === action.label : undefined}
      onClick={event => {
        if (action.children?.length) setMenu({ label: action.label, button: event.currentTarget })
        else { onRun(); (action.run ?? action.onSelect)?.() }
      }}>{t(labels[action.selectionAction!])}</button>)}
      <button type="button" onClick={() => {
        if (!headerActionsOpen) toggleHeaderActions()
        onAll()
      }}>{t('All actions')}</button>
    </div>}
    {menu && menuAction?.children && !contextActionDisabled(menuAction) && <Suspense fallback={null}><TopologyContextMenu x={menu.button.getBoundingClientRect().left}
      y={menu.button.getBoundingClientRect().bottom + 4} title={t(menuAction.label)}
      actions={menuAction.children} onClose={closeMenu} /></Suspense>}
  </nav>
}
