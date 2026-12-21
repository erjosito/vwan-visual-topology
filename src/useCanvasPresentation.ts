import { createContext, useContext } from 'react'

export type CanvasStyle = 'grid' | 'dots'
export type ConnectionStyle = 'default' | 'curved' | 'straight'
export type CanvasPanelPosition = { x: number; y: number }
export const CanvasPresentationContext = createContext({
  style: 'grid' as CanvasStyle,
  setStyle: (_style: CanvasStyle) => {},
  maximized: false,
  toggleMaximized: () => {},
  headerActionsOpen: false,
  toggleHeaderActions: () => {},
  connectionStyle: 'default' as ConnectionStyle,
  setConnectionStyle: (_style: ConnectionStyle) => {},
  selectionActionsVisible: true,
  setSelectionActionsVisible: (_visible: boolean) => {},
  groupEquivalentSpokes: false,
  setGroupEquivalentSpokes: (_group: boolean) => {},
  getSelectionActionsPosition: (): CanvasPanelPosition | undefined => undefined,
  rememberSelectionActionsPosition: (_position: CanvasPanelPosition) => {},
})

export function useCanvasPresentation() {
  return useContext(CanvasPresentationContext)
}
