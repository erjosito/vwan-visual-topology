import { useEffect, useRef, useState } from 'react'
import { t } from './i18n'
import type { InventoryOwner, InventoryTopology } from './inventory'
import type { Simulation } from './routing'
import type { AzSimulationResult } from './azure-net/engine'
import { PacketFlowPanel } from './PacketFlowPanel'
import './packet-trace.css'

export interface PacketTraceContext { owner?: InventoryOwner; workloadId?: string }

export default function PacketTraceDialog({ request, ownerKind, topology, simulation, onSelectWorkload, onOpenNetwork }: {
  request: PacketTraceContext
  ownerKind: InventoryOwner['kind']
  topology: InventoryTopology
  simulation: Simulation | AzSimulationResult
  onSelectWorkload: (id: string) => void
  onOpenNetwork: (id: string) => void
}) {
  const [dismissed, setDismissed] = useState<PacketTraceContext>()
  const [context, setContext] = useState(request)
  if ((request.owner || request.workloadId) && context !== request
    && (request.workloadId || JSON.stringify(context) !== JSON.stringify(request))) setContext(request)
  const open = request !== dismissed
  const onClose = () => setDismissed(request)
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const element = dialog.current!
    if (!open) { element.close(); return }
    const previous = document.activeElement
    element.showModal()
    close.current?.focus()
    return () => {
      element.close()
      if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [open])
  return <dialog ref={dialog} className="object-dialog packet-trace-dialog" aria-labelledby="packet-trace-title"
    data-testid="packet-trace-dialog" onCancel={(event) => { event.preventDefault(); onClose() }}
    onKeyDown={(event) => {
      if (event.key !== 'Tab') return
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary')]
        .filter((element) => element.checkVisibility({ checkVisibilityCSS: true }))
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
    }}>
    <header className="row dialog-heading"><h2 id="packet-trace-title">{t('Packet tracing')}</h2>
      <button ref={close} type="button" onClick={onClose} aria-label={t('Close packet tracing')}>{t('Close')}</button>
    </header>
    <p>{t('Route tracing explains forwarding paths. Packet tracing assesses declared workload tuples, NSGs and translations within supported bounds. Neither is live Azure packet capture or proof of application delivery.')}</p>
    <PacketFlowPanel topology={topology} simulation={simulation} launchContext={context}
      guidanceVnetId={context?.owner?.kind === 'vnet' ? context.owner.id : undefined} onHighlight={(id) => {
        const workload = topology.inventory?.workloads.find((workload) => workload.id === id)
        const nic = topology.inventory?.nics.find((nic) => workload?.nicIds.includes(nic.id))
        if (nic?.owner.kind !== ownerKind) return
        onClose()
        onSelectWorkload(id)
        onOpenNetwork(nic.owner.id)
      }} />
  </dialog>
}
