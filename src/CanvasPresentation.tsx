import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { t, useLanguage } from './i18n'
import { CanvasPresentationContext, useCanvasPresentation, type CanvasPanelPosition, type CanvasStyle, type ConnectionStyle } from './useCanvasPresentation'
import { useWorkspaceSession } from './workspace-context'
import './canvas-presentation.css'

const storageKey = 'aznet-canvas-style:v1'
const connectionStorageKey = 'aznet-connection-style:v1'
const selectionActionsStorageKey = 'aznet-selection-actions:v1'
const spokeGroupingStorageKey = 'aznet-spoke-grouping:v1'

function readSpokeGrouping() {
  try { return localStorage.getItem(spokeGroupingStorageKey) === 'true' }
  catch { return false }
}

function readSelectionActionsVisible() {
  try { return localStorage.getItem(selectionActionsStorageKey) !== 'false' }
  catch { return true }
}

function readConnectionStyle(): ConnectionStyle {
  try {
    const value = localStorage.getItem(connectionStorageKey)
    if (value === 'curved' || value === 'straight') return value
  } catch { /* Keep mode defaults when storage is unavailable. */ }
  return 'default'
}

function readStyle(): CanvasStyle {
  try { return localStorage.getItem(storageKey) === 'dots' ? 'dots' : 'grid' }
  catch { return 'grid' }
}

export function CanvasPresentationProvider({ children }: { children: ReactNode }) {
  const [style, setStyle] = useState<CanvasStyle>(readStyle)
  const [maximized, setMaximized] = useState(false)
  const [headerActionsOpen, setHeaderActionsOpen] = useState(false)
  const [connectionStyle, setConnectionStyle] = useState(readConnectionStyle)
  const [selectionActionsVisible, setSelectionActionsVisible] = useState(readSelectionActionsVisible)
  const [groupEquivalentSpokes, setGroupEquivalentSpokes] = useState(readSpokeGrouping)
  const selectionActionsPosition = useRef<CanvasPanelPosition | undefined>(undefined)
  const getSelectionActionsPosition = useCallback(() => selectionActionsPosition.current, [])
  const rememberSelectionActionsPosition = useCallback((position: CanvasPanelPosition) => {
    selectionActionsPosition.current = position
  }, [])
  useEffect(() => {
    if (!headerActionsOpen) return
    const dismiss = (event: KeyboardEvent) => {
      const target = event.target
      if (event.key !== 'Escape' || event.defaultPrevented || !(target instanceof Element)
        || !target.closest('header') || target.closest('dialog, details[open]')) return
      event.preventDefault()
      setHeaderActionsOpen(false)
      document.querySelector<HTMLButtonElement>('.workspace-header-toggle')?.focus()
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [headerActionsOpen])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setStyle(readStyle())
      if (event.key === connectionStorageKey || event.key === null) setConnectionStyle(readConnectionStyle())
      if (event.key === selectionActionsStorageKey || event.key === null) setSelectionActionsVisible(readSelectionActionsVisible())
      if (event.key === spokeGroupingStorageKey || event.key === null) setGroupEquivalentSpokes(readSpokeGrouping())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return <CanvasPresentationContext.Provider value={{
    style,
    setStyle: (next) => {
      setStyle(next)
      try { localStorage.setItem(storageKey, next) } catch { /* Keep the in-session choice. */ }
    },
    maximized,
    headerActionsOpen,
    toggleHeaderActions: () => setHeaderActionsOpen(value => !value),
    connectionStyle,
    selectionActionsVisible,
    groupEquivalentSpokes,
    setGroupEquivalentSpokes: (next) => {
      setGroupEquivalentSpokes(next)
      try { localStorage.setItem(spokeGroupingStorageKey, String(next)) } catch { /* Keep the in-session choice. */ }
    },
    setSelectionActionsVisible: (next) => {
      setSelectionActionsVisible(next)
      try { localStorage.setItem(selectionActionsStorageKey, String(next)) } catch { /* Keep the in-session choice. */ }
    },
    getSelectionActionsPosition,
    rememberSelectionActionsPosition,
    setConnectionStyle: (next) => {
      setConnectionStyle(next)
      try { localStorage.setItem(connectionStorageKey, next) } catch { /* Keep the in-session choice. */ }
    },
    toggleMaximized: () => {
      setHeaderActionsOpen(false)
      setMaximized((value) => !value)
    },
  }}>{children}</CanvasPresentationContext.Provider>
}

export function CanvasBackground({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const { style } = useCanvasPresentation()
  const patternId = useId()
  return <>
    <defs>
      <pattern id={patternId} width="28" height="28" patternUnits="userSpaceOnUse" data-canvas-pattern={style}>
        {style === 'grid'
          ? <path d="M 28 0 L 0 0 0 28" fill="none" stroke="var(--grid)" strokeWidth="1" />
          : <circle cx="1" cy="1" r="1" fill="var(--grid)" />}
      </pattern>
    </defs>
    <rect x={x} y={y} width={width} height={height} fill={`url(#${patternId})`} pointerEvents="none" />
  </>
}

export function CanvasStartActions({ onAdd, onExamples }: { onAdd: () => void; onExamples: () => void }) {
  const session = useWorkspaceSession(), language = useLanguage()
  const { headerActionsOpen, toggleHeaderActions } = useCanvasPresentation()
  const [hidden, setHidden] = useState(false)
  const text = (en: string, ja: string) => language === 'ja' ? ja : en
  if (!session || session.practice || hidden) return null
  return <nav className="canvas-start-actions" aria-label={text('Start your design', 'デザインを開始')}>
    <button type="button" onClick={() => {
      if (!headerActionsOpen) toggleHeaderActions()
      onAdd()
    }}>{text('Add a resource', 'リソースを追加')}</button>
    <button type="button" onClick={session.openLibrary}>{text('Open a design', 'デザインを開く')}</button>
    <button type="button" onClick={onExamples}>{text('Load an example', 'サンプルを開く')}</button>
    <button type="button" onClick={event => {
      event.currentTarget.closest('.canvas-stage, .aznet-canvas-shell')?.querySelector<SVGSVGElement>('svg[tabindex]')?.focus()
      setHidden(true)
    }} aria-label={text('Hide start actions', '開始アクションを非表示')}>x</button>
  </nav>
}

export function CanvasEdgeSelection({ selected, path, dotted = false }: { selected: boolean; path: string; dotted?: boolean }) {
  // Disabled halos scale with the base path so their gaps stay aligned while zooming.
  return selected ? <path className="canvas-edge-selection" d={path} fill="none" stroke="var(--focus)"
    strokeWidth={dotted ? 6 : 8} strokeDasharray={dotted ? '0 9' : '1 5'} strokeDashoffset={dotted ? -1 : undefined}
    strokeLinecap="round" vectorEffect={dotted ? undefined : 'non-scaling-stroke'}
    pointerEvents="none" aria-hidden="true" /> : null
}

export function CanvasControls({ zoom, onZoom, onResetView, onFitView, minZoom = 0.75, maxZoom = 1.5, zoomStep = 0.25, children, status }: {
  zoom: number
  onZoom: (zoom: number) => void
  onResetView: () => void
  onFitView?: () => void
  minZoom?: number
  maxZoom?: number
  zoomStep?: number
  children?: ReactNode
  status?: ReactNode
}) {
  const preview = useWorkspaceSession()?.presentationPreview
  const zoomLevels = [...new Set([minZoom, 0.75, 1, 1.25, 1.5, maxZoom, zoom])]
    .filter((level) => level === zoom || (level >= minZoom && level <= maxZoom)).sort((a, b) => a - b)
  return <div className="canvas-controls-stack">{status}<div className="canvas-controls" role="group" aria-label={t('Canvas controls')}>
    <div className="canvas-zoom-controls">
      <button type="button" aria-label={t('Zoom out')} title={t('Zoom out')} aria-keyshortcuts="Control+-" disabled={zoom <= minZoom}
        onClick={() => onZoom(Math.max(minZoom, +(zoom - zoomStep).toFixed(2)))}>-</button>
      <select aria-label={t('Canvas zoom')} title={t('Canvas zoom shortcuts: Ctrl+plus/minus or mouse wheel. Gestures apply only inside the canvas.')} value={zoom} onChange={(event) => onZoom(Number(event.target.value))}>
        {zoomLevels.map((level) => <option key={level} value={level}>{Math.round(level * 100)}%</option>)}
      </select>
      <button type="button" aria-label={t('Zoom in')} title={t('Zoom in')} aria-keyshortcuts="Control+=" disabled={zoom >= maxZoom}
        onClick={() => onZoom(Math.min(maxZoom, +(zoom + zoomStep).toFixed(2)))}>+</button>
    </div>
    <button type="button" onClick={onResetView}>{t('Reset view')}</button>
    {onFitView && <button type="button" onClick={onFitView}>{t('Fit view')}</button>}
    {children}
    {!preview && <CanvasStyleSettings labeled={false} />}
  </div></div>
}

export function CanvasStyleSettings({ labeled = true }: { labeled?: boolean }) {
  const { style, setStyle, connectionStyle, setConnectionStyle, selectionActionsVisible, setSelectionActionsVisible } = useCanvasPresentation()
  const preview = useWorkspaceSession()?.presentationPreview
  return <>
    <label>{labeled && t('Canvas style')}<select aria-label={t('Canvas style')} value={style} onChange={(event) => setStyle(event.target.value as CanvasStyle)}>
      <option value="grid">{t('Grid / edge-to-edge')}</option>
      <option value="dots">{t('Dots / framed')}</option>
    </select></label>
    <label>{labeled && t('Connection style')}<select aria-label={t('Connection style')} title={t('Parallel connections stay separated in every style.')}
      value={connectionStyle} onChange={(event) => setConnectionStyle(event.target.value as ConnectionStyle)}>
      <option value="default">{t('Mode-default links')}</option>
      <option value="curved">{t('Curved links')}</option>
      <option value="straight">{t('Straight links')}</option>
    </select></label>
    <SpokeGroupingSetting />
    {preview && <label className="row"><input type="checkbox" checked={selectionActionsVisible}
      onChange={event => setSelectionActionsVisible(event.target.checked)} />{t('Show selection actions')}</label>}
  </>
}

export function SpokeGroupingSetting() {
  const { groupEquivalentSpokes, setGroupEquivalentSpokes } = useCanvasPresentation()
  return <label className="row" title={t('Visual group only. Original resources, prefixes and routing are unchanged.')}>
    <input type="checkbox" checked={groupEquivalentSpokes} onChange={event => setGroupEquivalentSpokes(event.target.checked)} />
    {t('Group equivalent spokes and sites')}
  </label>
}

export function CanvasMaximizeButton() {
  const { maximized, toggleMaximized } = useCanvasPresentation()
  const label = t(maximized ? 'Restore panels' : 'Maximize canvas')
  return <button type="button" className="canvas-view-toggle" aria-label={label} title={label} aria-pressed={maximized} onClick={toggleMaximized}>
    <span className="canvas-maximize-label">{label}</span>
    <span className="canvas-maximize-icon" aria-hidden="true">[ ]</span>
  </button>
}

export function WorkspaceActionsToggle() {
  const { headerActionsOpen, toggleHeaderActions } = useCanvasPresentation()
  return <button type="button" className="workspace-header-toggle" aria-expanded={headerActionsOpen}
    onClick={toggleHeaderActions}>{t('Workspace actions')}</button>
}
