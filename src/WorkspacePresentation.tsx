import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'

export const ConfigurationEditStatus = lazy(() => import('./ConfigurationEditStatus'))

export function InspectorSection({ title, summary, initialOpen, basic = false, children }: {
  title: string; summary: string; initialOpen: boolean; basic?: boolean; children: ReactNode
}) {
  const [expanded, setExpanded] = useState(initialOpen)
  if (basic) return <section className="presentation-inspector-section presentation-basic-section" aria-label={title}>
    <h3>{title}<Suspense fallback={null}><ConfigurationEditStatus section /></Suspense></h3>
    {children}
  </section>
  return <details className="presentation-inspector-section" data-grouped
    open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{title}<span>{summary}</span><Suspense fallback={null}><ConfigurationEditStatus section /></Suspense></summary>
    {children}
  </details>
}

export function PresentationGroup({ label, title, children, onOpen }: { label: string; title?: string; children: ReactNode; onOpen?: () => void }) {
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (details.current && !details.current.contains(event.target as Node)) details.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])
  return <details ref={details} className="presentation-group" name="workspace-presentation-actions"
    onToggle={event => { if (event.currentTarget.open) onOpen?.() }}
    onKeyDown={(event) => {
      if ((event.target as Element).closest('dialog')) return
      if (event.key === 'Escape' && details.current?.open) {
        event.preventDefault(); event.stopPropagation()
        details.current.open = false
        details.current.querySelector('summary')?.focus()
      }
    }}>
    <summary title={title}>{label}</summary>
    <div className="presentation-group-content" onClick={(event) => {
      if ((event.target as Element).closest('dialog')) return
      if ((event.target as Element).closest('button, a[href]') && details.current?.open) {
        details.current.open = false
        details.current.querySelector('summary')?.focus()
      }
    }}>
      <button type="button" className="presentation-group-close">{t('Close')}</button>
      {children}
    </div>
  </details>
}
