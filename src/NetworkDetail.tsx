import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { t } from './i18n'
import { NvaGuestRoutes } from './NvaGuestRoutes'
import { inventoryOwners, pruneDeletedInventory, sameInventoryOwner, validateInventory, type InventoryOwner, type InventoryTopology } from './inventory'
import { pruneDeletedPrivateDns } from './dns-workspace-admission'
import { NatGatewayEditor } from './NatGatewayEditor'
import { RouterSnatEditor } from './RouterSnatEditor'
import { NsgEditor } from './NsgEditor'
import { DnatEditor } from './DnatEditor'
import { LoadBalancerEditor } from './LoadBalancerEditor'
import { PrivateLinkEditor } from './PrivateLinkEditor'
import { TcpProxyEditor } from './TcpProxyEditor'
import { HttpProxyEditor } from './HttpProxyEditor'
import { FirewallProxyEditor } from './FirewallProxyEditor'
import './network-detail.css'
import './network-detail-messages-ja'
import { contains, ipv4 } from './validation'
import { subnetAddressError, vnetAddressError } from './azure-net/addressing'
import { nextSubnetAddress } from './azure-net/subnet-allocation'
import { ApplicationFlowPanel } from './ApplicationFlowPanel'
import { applicationProjection, validateApplicationInventory, type ApplicationRequest, type ApplicationResult } from './application'
import { revisionOf } from './platform/service'
import { TopologyContextMenu, type ContextAction } from './TopologyContextMenu'
import { networkDetailBgpRelationships, networkDetailProjection, type DetailEntity, type DetailTarget } from './network-detail-projection'
import type { AzNvaBgpPeer } from './azure-net/engine'
import { NetworkDetailAttachments } from './NetworkDetailAttachments'
import { NetworkDetailRelationships } from './NetworkDetailRelationships'
import { NetworkDetailInternet } from './NetworkDetailInternet'
import subnetIcon from './assets/azure/subnet.svg'
import virtualNetworkIcon from './assets/azure/virtual-network.svg'
import { guidanceAnchor } from './learning/guidance'
import type { FlowLaunchContext as PacketTraceContext } from './flow-explorer'
import { nvaBackendFailureAction } from './nva-backend-failure'

const FirewallPolicyEditor = lazy(() => import('./FirewallPolicyEditor').then(module => ({ default: module.FirewallPolicyEditor })))

export interface DetailBoundary { direction: 'forward' | 'reply'; destination: string; evidence: string; subnetIds: string[] }

export function NetworkDetail({ topology, owner, nvaBgpPeers, selectedId, selectedTargetId, initialLoadBalancerId, initialWorkloadSubnetId, initialFirewallId, boundaries = [], returnFocus, suspended = false, onSelect, onSelectTarget, onApplianceAction, onTracePacket, onExploreFlow, getContextActions, commit, onClose }: {
  topology: InventoryTopology
  owner: InventoryOwner
  nvaBgpPeers?: Record<string, AzNvaBgpPeer[]>
  selectedId?: string
  selectedTargetId?: string
  initialLoadBalancerId?: string
  initialWorkloadSubnetId?: string
  initialFirewallId?: string
  boundaries?: DetailBoundary[]
  returnFocus?: Element | null
  suspended?: boolean
  onSelect: (id: string) => void
  onSelectTarget?: (target: DetailTarget) => void
  onApplianceAction?: (vnetId: string, applianceId: string, action: 'configure' | 'routes') => void
  onTracePacket?: (context: PacketTraceContext) => void
  onExploreFlow?: (context: PacketTraceContext) => void
  getContextActions?: (target: DetailTarget) => ContextAction[]
  commit: (update: (draft: InventoryTopology) => void) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef(document.activeElement)
  const closeButton = useRef<HTMLButtonElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const graph = useRef<HTMLDivElement>(null)
  const configurationDialog = useRef<HTMLDialogElement>(null)
  const configurationCloseButton = useRef<HTMLButtonElement>(null)
  const configurationOpener = useRef<Element | null>(null)
  type Configuration = { kind: 'all' | 'workload' | 'new-workload' | 'load-balancer' | 'subnet' | 'application' | 'firewall'; subnetId?: string; selector?: string; applianceId?: string; applicationServiceId?: string }
  const [configuration, setConfiguration] = useState<Configuration | undefined>(() => initialLoadBalancerId
    ? { kind: 'load-balancer', selector: `[data-learning-anchor=${JSON.stringify(guidanceAnchor('load-balancer-health', owner.id, initialLoadBalancerId))}]` }
    : initialWorkloadSubnetId ? { kind: 'new-workload', selector: '[data-testid="add-workload-form"] input[name="name"]' }
      : initialFirewallId ? { kind: 'firewall', applianceId: initialFirewallId } : undefined)
  const pendingAction = useRef<(() => void) | undefined>(undefined)
  const openConfiguration = (value: Configuration) => {
    if (!configurationDialog.current?.open) configurationOpener.current = document.activeElement
    setConfiguration(value)
  }
  const closeConfiguration = () => {
    configurationDialog.current?.close()
    setConfiguration(undefined)
    if (configurationOpener.current?.isConnected && 'focus' in configurationOpener.current) (configurationOpener.current as HTMLElement).focus({ preventScroll: true })
    else closeButton.current?.focus({ preventScroll: true })
  }
  const [query, setQuery] = useState('')
  const [loadBalancerId, setLoadBalancerId] = useState(initialLoadBalancerId)
  const [subnetQuery, setSubnetQuery] = useState('')
  const [subnetPage, setSubnetPage] = useState(0)
  const [internetCheckSubnetId, setInternetCheckSubnetId] = useState<string>()
  const [sharedFocus, setSharedFocus] = useState<{ key: string; sequence: number }>()
  const [subnetFocus, setSubnetFocus] = useState<{ id: string }>()
  const [menu, setMenu] = useState<{ title: string; actions: ContextAction[]; x: number; y: number; invoker: HTMLElement }>()
  const resumeFocus = useRef<HTMLElement | SVGElement | null>(null)
  const rememberFocus = () => {
    const element = menu?.invoker ?? document.activeElement
    resumeFocus.current = element instanceof HTMLElement || element instanceof SVGElement ? element : null
  }
  const tracePacket = (context: PacketTraceContext) => { rememberFocus(); onTracePacket?.(context) }
  const exploreFlow = (context: PacketTraceContext) => { rememberFocus(); onExploreFlow?.(context) }
  const [error, setError] = useState('')
  const [declarePublicIp, setDeclarePublicIp] = useState(false)
  const workloadDraft = (subnetId: string) => {
    const draft = { subnetId, address: '', error: '' }
    if (!initialWorkloadSubnetId) return draft
    try {
      if (topology.version !== 2 || owner.kind !== 'vnet') throw new Error(t('Select subnet'))
      const vnet = topology.vnets.find(vnet => vnet.id === owner.id)
      const subnet = vnet?.subnets.find(subnet => subnet.id === subnetId)
      if (!vnet || !subnet) throw new Error(t('Select subnet'))
      draft.address = nextSubnetAddress(topology, vnet, subnet.prefix)
    } catch (error) { draft.error = error instanceof Error ? error.message : t('Inventory edit failed.') }
    return draft
  }
  const [newWorkload, setNewWorkload] = useState(() => workloadDraft(initialWorkloadSubnetId ?? ''))
  const [applicationEvidence, setApplicationEvidence] = useState<{ topology: InventoryTopology; result?: ApplicationResult }>()
  const [applicationServiceId, setApplicationServiceId] = useState('')
  const [applicationKind, setApplicationKind] = useState<ApplicationRequest['kind']>('http')
  const applicationResult = applicationEvidence?.topology === topology ? applicationEvidence.result : undefined
  const applicationSelection = applicationProjection(topology, owner, applicationResult)
  const network = inventoryOwners(topology).find((entry) => sameInventoryOwner(entry, owner))
  const addressError = network ? vnetAddressError(network) : undefined
  const nics = (topology.inventory?.nics ?? []).filter((nic) => sameInventoryOwner(nic.owner, owner))
  const workloads = (topology.inventory?.workloads ?? []).filter((workload) => workload.nicIds.some((id) => nics.some((nic) => nic.id === id)))
  const matchingWorkloads = workloads.filter((workload) => [workload.name, workload.id,
    ...nics.filter((nic) => workload.nicIds.includes(nic.id)).flatMap((nic) => [nic.name, ...nic.ipConfigurations.map((config) => config.privateIp ?? '')])]
    .join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const selected = workloads.find((workload) => workload.id === selectedId)
  const visible = matchingWorkloads.slice(0, 100)
  if (selected && matchingWorkloads.includes(selected) && !visible.includes(selected)) {
    if (visible.length === 100) visible.pop()
    visible.push(selected)
  }
  const entities = networkDetailProjection(topology, owner)
  const bgpRelationships = networkDetailBgpRelationships(topology, owner, nvaBgpPeers)
  const loadBalancers = entities.filter((entity) => entity.kind === 'load-balancer')
  const attachedEntities = entities.filter((entity) => entity.kind !== 'load-balancer')
  const sharedEntities = attachedEntities.filter((entity) => entity.subnetIds.length > 1 || (entity.nicIds?.length ?? 0) > 1)
  const subnetNames = new Map(network?.subnets.map((subnet) => [subnet.id, subnet.name]))
  const lbSubnet = (entity: DetailEntity) => entity.subnetIds[0]
    ?? entity.loadBalancer?.pools.flatMap(pool => pool.members.flatMap(member => member.subnetId ? [member.subnetId] : []))[0]
  const publicLb = (entity: DetailEntity) => entity.loadBalancer?.frontends.some(frontend => frontend.kind === 'public')
  const placedLbs = loadBalancers.filter(entity => network?.subnets.some(subnet => subnet.id === lbSubnet(entity)))
  const showLoadBalancers = (values: DetailEntity[]) => <NetworkDetailAttachments entities={values} workloads={workloads} selectedId={selectedId}
    compactLoadBalancers focusRequest={sharedFocus} onSelect={selectWorkload} onActions={entityActions} />
  const revealOriginal = (entity: DetailEntity) => {
    if (entity.kind === 'nic' && entity.subnetIds[0]) revealSubnet(entity.subnetIds[0])
    setSharedFocus((previous) => ({
      key: `${entity.kind}:${entity.id}`, sequence: (previous?.sequence ?? 0) + 1,
    }))
  }
  const revealSubnet = (id: string, editor?: string) => {
    const index = network?.subnets.findIndex((subnet) => subnet.id === id) ?? -1
    if (index < 0) return
    setSubnetQuery('')
    setSubnetPage(Math.floor(index / 100))
    setSubnetFocus({ id })
    if (editor) openConfiguration({ kind: 'subnet', subnetId: id, selector: editor })
  }
  const matchingSubnets = (network?.subnets ?? []).filter((subnet) => [subnet.id, subnet.name, subnet.prefix].join(' ').toLocaleLowerCase().includes(subnetQuery.toLocaleLowerCase()))
  const currentSubnetPage = Math.min(subnetPage, Math.max(0, Math.ceil(matchingSubnets.length / 100) - 1))
  const visibleSubnets = matchingSubnets.slice(currentSubnetPage * 100, (currentSubnetPage + 1) * 100)
  const subnetPagination = matchingSubnets.length > 100 && <div className="row">
    <button type="button" disabled={currentSubnetPage === 0} onClick={() => setSubnetPage(currentSubnetPage - 1)}>{t('Previous subnets')}</button>
    <span role="status">{t('Subnet page {0} of {1}', currentSubnetPage + 1, Math.ceil(matchingSubnets.length / 100))}</span>
    <button type="button" disabled={(currentSubnetPage + 1) * 100 >= matchingSubnets.length} onClick={() => setSubnetPage(currentSubnetPage + 1)}>{t('Next subnets')}</button>
  </div>
  useLayoutEffect(() => {
    if (suspended) { configurationDialog.current?.close(); dialog.current?.close(); return }
    const previous = returnFocus ?? opener.current
    dialog.current?.showModal()
    closeButton.current?.focus()
    return () => {
      if (previous?.isConnected && 'focus' in previous) (previous as HTMLElement).focus({ preventScroll: true })
      const action = pendingAction.current
      pendingAction.current = undefined
      if (action) queueMicrotask(action)
    }
  }, [returnFocus, suspended])
  useLayoutEffect(() => {
    if (!configuration || suspended) return
    const popup = configurationDialog.current
    if (!popup) return
    if (!popup.open) popup.showModal()
    const element = configuration.selector ? popup.querySelector<HTMLElement>(configuration.selector) : undefined
    if (element) {
      for (let ancestor: HTMLElement | null = element; ancestor && ancestor !== popup; ancestor = ancestor.parentElement) {
        if (ancestor instanceof HTMLDetailsElement) ancestor.open = true
      }
      element.scrollIntoView({ block: 'start' })
      ;(element.matches('button, input, select, summary') ? element : element.querySelector<HTMLElement>('summary, button, input, select'))?.focus()
    } else configurationCloseButton.current?.focus()
  }, [configuration, suspended])
  useLayoutEffect(() => {
    if (!suspended && resumeFocus.current?.isConnected) {
      resumeFocus.current.focus({ preventScroll: true })
      resumeFocus.current = null
    }
  }, [suspended])
  useLayoutEffect(() => {
    if (!subnetFocus) return
    const element = [...(dialog.current?.querySelectorAll<HTMLElement>('[data-subnet-id]') ?? [])].find((entry) => entry.dataset.subnetId === subnetFocus.id)
    if (!element) return
    const content = element.querySelector<HTMLDetailsElement>('.detail-subnet-content')
    if (content) content.open = true
    element.scrollIntoView({ block: 'center' })
    element.querySelector<HTMLButtonElement>('.detail-subnet-target')?.focus({ preventScroll: true })
    setSubnetFocus(undefined)
  }, [subnetFocus, currentSubnetPage])
  const change = (update: (draft: InventoryTopology) => void) => {
    try {
      const candidate = structuredClone(topology)
      update(candidate)
      pruneDeletedInventory(candidate, topology)
      pruneDeletedPrivateDns(candidate, topology)
      validateInventory(candidate)
      validateApplicationInventory(candidate)
      commit(update)
      setError('')
      return true
    } catch (error) { setError(error instanceof Error ? error.message : t('Inventory edit failed.')); return false }
  }
  const close = () => dialog.current?.close()
  const leaveFor = (action: () => void) => { pendingAction.current = action; if (configurationDialog.current?.open) closeConfiguration(); close() }
  const selectWorkload = (id: string) => {
    setQuery('')
    onSelect(id)
    openConfiguration({ kind: 'workload', selector: '[data-testid="selected-workload-form"] input' })
  }
  const sharedActions = (target: DetailTarget): ContextAction[] => (getContextActions?.(target) ?? []).map(function wrap(action): ContextAction {
    return { ...action, children: action.children?.map(wrap),
      ...(action.run || action.onSelect ? { run: () => {
        // Release the top-layer modal before an overview inspector or another dialog takes focus.
        leaveFor(() => (action.run ?? action.onSelect)?.())
      }, onSelect: undefined } : {}) }
  })
  const openActions = (title: string, actions: ContextAction[], invoker: HTMLElement, x: number, y: number) => {
    setMenu({ title, actions, invoker, x, y })
  }
  const entityActions = (entity: DetailEntity, invoker: HTMLElement, x: number, y: number) => {
    if (entity.target) onSelectTarget?.(entity.target)
    const actions = entity.target ? sharedActions(entity.target) : []
    for (const id of entity.workloadIds) {
      const workload = workloads.find((workload) => workload.id === id)
      if (workload) {
        actions.unshift({ label: t('Edit workload: {0}', workload.name), run: () => selectWorkload(id) })
        if (onTracePacket) actions.push({ label: t('Trace packets from this workload'), run: () => tracePacket({
          owner, workloadId: id, ...(entity.kind === 'nic' ? { nicId: entity.id } : {}),
        }) })
        if (onTracePacket) actions.push({ label: t('Trace packets to this workload'), run: () => tracePacket({
          owner, workloadId: id, role: 'target', ...(entity.kind === 'nic' ? { nicId: entity.id } : {}),
        }) })
      }
    }
    if (entity.kind === 'nic') {
      const backingIds = workloads.filter((workload) => entity.workloadIds.includes(workload.id)).flatMap((workload) => workload.backingDeviceId ? [workload.backingDeviceId] : [])
      for (const device of entities.filter((candidate) => backingIds.includes(candidate.id) && candidate.target)) {
        actions.push({ label: `${t(device.label)}: ${device.name}`, children: sharedActions(device.target!) })
      }
    }
    if (entity.kind === 'nic') {
      const workload = workloads.find((workload) => entity.workloadIds.includes(workload.id))
      actions.push({ label: t('NIC NSG'), disabled: !workload, run: workload ? () => {
        setQuery(workload.id)
        onSelect(workload.id)
        openConfiguration({ kind: 'workload', selector: `[data-testid=${JSON.stringify(`nsg-editor-nic-${entity.id}`)}]` })
      } : undefined })
    }
    if (entity.kind === 'appliance') {
      if (topology.version === 2 && topology.vnets.find(vnet => vnet.id === owner.id)?.appliances.some(device => device.id === entity.id && device.kind === 'azure-firewall')) {
        actions.unshift({ label: t('Configure Firewall Policy'), run: () => openConfiguration({ kind: 'firewall', applianceId: entity.id }) })
      }
      const fault = nvaBackendFailureAction(topology, owner, entity.id, t, change)
      if (fault) {
        // Keep this edit in the current dialog rather than leaving for the overview action.
        const sharedIndex = actions.findIndex(action => action.label === fault.label)
        if (sharedIndex >= 0) actions.splice(sharedIndex, 1)
        actions.push(fault)
      }
      const healthActions = [...new Map(entity.backendHealth?.map(health => [health.loadBalancerId, health])).values()]
        .map((health): ContextAction => ({ label: health.loadBalancerName, run: () => {
          const lbId = health.loadBalancerId
          setLoadBalancerId(lbId)
          openConfiguration({ kind: 'load-balancer',
            selector: `[data-learning-anchor=${JSON.stringify(guidanceAnchor('load-balancer-health', owner.id, lbId))}]` })
        } }))
      if (healthActions.length) actions.push({ label: t('Declare LB backend health'), menuGroup: 'configure',
        ...(healthActions.length === 1 ? { run: healthActions[0].run } : { children: healthActions }) })
    }
    if (entity.kind === 'nat') actions.push({ label: t('Internet egress'), disabled: !entity.subnetIds.length, run: () => {
      const subnetId = invoker.closest<HTMLElement>('[data-subnet-id]')?.dataset.subnetId ?? entity.subnetIds[0]
      if (subnetId) revealSubnet(subnetId, '.nat-gateway-editor summary')
    } })
    if (entity.kind === 'load-balancer') actions.push({ label: t('Standard Load Balancers'), run: () => {
      setLoadBalancerId(entity.id)
      openConfiguration({ kind: 'load-balancer', selector: '[data-testid="load-balancer-editor"]' })
    } })
    if (entity.kind === 'load-balancer') actions.push({ label: t('Load Balancer relationships'), run: () => {
      setLoadBalancerId(entity.id)
      openConfiguration({ kind: 'load-balancer' })
    } })
    if (entity.kind === 'application') {
      const isApplicationGateway = 'kind' in entity.original && entity.original.kind === 'application-gateway'
      actions.push({ label: t(isApplicationGateway ? 'Test HTTP(S) flow' : 'Application and DNS testing'), run: () => {
        if (isApplicationGateway) {
          setApplicationKind('http')
          setApplicationServiceId(entity.id)
          setApplicationEvidence(undefined)
        }
        openConfiguration({
          kind: 'application', selector: '[data-testid="application-flow-panel"]',
          ...(isApplicationGateway ? { applicationServiceId: entity.id } : {}),
        })
      } })
    }
    if (entity.kind === 'private-endpoint' && entity.subnetIds[0]) {
      const subnetId = entity.subnetIds[0], children = sharedActions({ kind: 'subnet', id: subnetId })
      if (children.length) actions.push({ label: t('Subnet actions: {0}', network?.subnets.find((subnet) => subnet.id === subnetId)?.name ?? subnetId), children })
    }
    if (!actions.length) actions.push({ label: t('Declared association only; no device actions are modeled.'), disabled: true })
    openActions(entity.name, actions, invoker, x, y)
  }
  const contextMenu = menu && <TopologyContextMenu x={menu.x} y={menu.y} title={menu.title} actions={menu.actions}
    onClose={() => { if (menu.invoker.isConnected) menu.invoker.focus({ preventScroll: true }); setMenu(undefined) }} />
  return <dialog ref={dialog} className="object-dialog network-detail" aria-labelledby="network-detail-title"
    data-testid="network-detail-dialog" onClose={event => { if (event.target === event.currentTarget && !suspended) onClose() }} onCancel={(event) => { event.preventDefault(); close() }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return
      if (configurationDialog.current?.open) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (menu) { menu.invoker.focus(); setMenu(undefined) } else close() }
      if (event.key === 'Tab') {
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')]
          .filter((entry) => entry.checkVisibility({ checkVisibilityCSS: true }))
        if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
        else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
      }
    }}>
    <header className="row dialog-heading"><h2 id="network-detail-title">{t('VNet detail')}: {network?.name ?? t('Unavailable')}</h2>
      <button type="button" onClick={() => openConfiguration({ kind: 'all' })}>{t('Configuration and workload inventory')}</button>
      {onTracePacket && <button type="button" onClick={() => tracePacket({ owner })}>{t('Packet tracing')}</button>}
      {onExploreFlow && <button type="button" onClick={() => exploreFlow({ owner })}>{t('Flow explorer')}</button>}
      <button ref={closeButton} type="button" onClick={close} aria-label={t('Close VNet detail')}>{t('Close')}</button></header>
    {!network ? <p role="status">{t('The original network is no longer available. No replacement network is shown.')}</p> : <>
      <div className="network-detail-graph" data-testid="vnet-detail-diagram">
      <div className="detail-network-heading">
        <img src={virtualNetworkIcon} alt="" />
        <div><h3>{network.name}</h3><code style={{ color: addressError ? 'var(--error)' : undefined }}
          title={addressError ? t(addressError) : undefined}>{network.prefixes.join(', ')}</code></div>
      <button type="button" onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect()
        onSelectTarget?.({ kind: 'network', id: owner.id })
        openActions(network.name, [
          { label: t('Configuration and workload inventory'), run: () => openConfiguration({ kind: 'all' }) },
          ...(onTracePacket ? [{ label: t('Packet tracing'), run: () => tracePacket({ owner }) }] : []),
          ...sharedActions({ kind: 'network', id: owner.id }),
        ], event.currentTarget, bounds.left, bounds.bottom)
      }}>{t('Network actions')}</button>
      </div>
        <section aria-label={t('Subnets and NIC attachments')}>
          <label className="detail-subnet-search">{t('Search subnets')}<input type="search" value={subnetQuery} onChange={(event) => { setSubnetQuery(event.target.value); setSubnetPage(0) }} /></label>
          {!network.subnets.length && <p>{t('No detailed subnets have been declared. No workload addressing is inferred from VNet prefixes.')}</p>}
          <div className="detail-relationship-graph" ref={graph}>
          <NetworkDetailRelationships graph={graph} loadBalancers={loadBalancers} bgpRelationships={bgpRelationships} />
          <div className="detail-subnet-layout">
          <div className="detail-subnet-list">
          {visibleSubnets.map((subnet) => {
            const addressError = subnetAddressError(network.prefixes, subnet.prefix)
            const attached = nics.filter((nic) => nic.ipConfigurations.some((config) => config.subnetId === subnet.id))
            const directions = [...new Set(boundaries.filter((boundary) => boundary.subnetIds.includes(subnet.id)
              || (ipv4(boundary.destination) !== undefined && contains(subnet.prefix, ipv4(boundary.destination)!))).map((boundary) => boundary.direction))]
            const subnetActions = () => { onSelectTarget?.({ kind: 'subnet', id: subnet.id }); return [...sharedActions({ kind: 'subnet', id: subnet.id }),
              { label: t('Subnet configuration'), run: () => revealSubnet(subnet.id, '.detail-subnet-policies') },
              { label: t('Subnet NSG'), run: () => revealSubnet(subnet.id, `[data-testid=${JSON.stringify(`nsg-editor-subnet-${subnet.id}`)}]`) },
              ...(onExploreFlow ? (['source', 'target'] as const).map(role => ({
                label: t(role === 'source' ? 'Explore flows from this subnet' : 'Explore flows to this subnet'),
                run: () => exploreFlow({ owner, subnetId: subnet.id, role }),
              })) : []),
              ...(onTracePacket ? [{ label: t('Packet tracing'), run: () => tracePacket({ owner, subnetId: subnet.id }) }] : [])]
            }
            const localLbs = placedLbs.filter(entity => lbSubnet(entity) === subnet.id)
            return <article className={`detail-subnet detail-subnet-tone-${network.subnets.indexOf(subnet) % 4}`} key={subnet.id} data-testid="detail-subnet" data-subnet-id={subnet.id}>
              <h4><button type="button" className="detail-subnet-target" aria-label={`${t('Subnet')}: ${subnet.name} ${subnet.prefix}`}
                title={`${subnet.name} · ${subnet.prefix} · ${subnet.id}`}
                aria-pressed={selectedTargetId === subnet.id}
                onClick={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); openActions(subnet.name, subnetActions(), event.currentTarget, bounds.left, bounds.bottom) }}
                onContextMenu={(event) => { event.preventDefault(); openActions(subnet.name, subnetActions(), event.currentTarget, event.clientX, event.clientY) }}
                onKeyDown={(event) => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
                  event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect()
                  openActions(subnet.name, subnetActions(), event.currentTarget, bounds.left, bounds.bottom)
                } }}><img src={subnetIcon} alt="" /><span>{subnet.name}</span>{' '}<code
                  style={{ color: addressError ? 'var(--error)' : undefined }}
                  title={addressError ? t(addressError) : undefined}>{subnet.prefix}</code></button></h4>
              {applicationSelection.subnetIds.has(subnet.id) && <p data-testid="application-subnet-reference"><strong>{t('Selected application reference')}</strong>: <code>{subnet.id}</code></p>}
              {directions.map((direction) => <p key={direction}><strong>{t(direction === 'forward' ? 'Forward routing' : 'Reply routing')}</strong></p>)}
              <p className="detail-subnet-count">{t('{0} NIC attachments', attached.length)}</p>
              <NetworkDetailInternet topology={topology} owner={owner} subnetId={subnet.id} check={internetCheckSubnetId === subnet.id}
                onToggleCheck={() => setInternetCheckSubnetId(previous => previous === subnet.id ? undefined : subnet.id)} />
              <details open className="detail-subnet-content"><summary>{t('Attached devices and policies')}</summary>
              <div className={localLbs.length ? 'detail-lb-cluster' : undefined}>
              {localLbs.length > 0 && <div className="detail-internal-lbs">{showLoadBalancers(localLbs.filter(entity => !publicLb(entity)))}</div>}
              <NetworkDetailAttachments key={subnet.id} entities={attachedEntities.filter((entity) => entity.subnetIds.includes(subnet.id))}
                workloads={workloads} selectedId={selectedId} selectedTargetId={selectedTargetId} subnetId={subnet.id}
                focusRequest={sharedFocus}
                onRevealOriginal={revealOriginal} onSelect={selectWorkload} onActions={entityActions} />
              {localLbs.length > 0 && <div className="detail-public-lbs">{showLoadBalancers(localLbs.filter(entity => publicLb(entity)))}</div>}
              </div></details>
            </article>
          })}
          {loadBalancers.some(entity => !placedLbs.includes(entity)) && <section className="detail-network-devices" aria-label={t('Load Balancer relationships')}>
            {showLoadBalancers(loadBalancers.filter(entity => !placedLbs.includes(entity)))}
          </section>}
          </div>
          <aside className="detail-internet-boundary" aria-label={t('Public Internet')}>
            <strong>{t('Public Internet')}</strong>
          </aside>
          </div>
          {subnetPagination}
          {sharedEntities.length > 0 && <section className="detail-shared-devices" aria-label={t('Shared original entities')}>
            <h4>{t('Shared original entities')}</h4>
            <p>{t('Each shared entity is shown once here. Subnet branches are references to this original, not copies or forwarding paths.')}</p>
            <NetworkDetailAttachments entities={sharedEntities} workloads={workloads} selectedId={selectedId} selectedTargetId={selectedTargetId}
              relatedNics={attachedEntities.filter(entity => entity.kind === 'nic')}
              focusRequest={sharedFocus} subnetNames={subnetNames} onRevealSubnet={revealSubnet} onRevealOriginal={revealOriginal} onSelect={selectWorkload} onActions={entityActions} />
          </section>}
          {attachedEntities.some((entity) => !entity.subnetIds.length) && <section className="detail-network-devices" aria-label={t('Network-level associations')}>
            <h4>{t('Network-level associations')}</h4>
            <p>{t('No matching subnet association is available for these entities. Missing subnets are not created.')}</p>
            <NetworkDetailAttachments entities={attachedEntities.filter((entity) => !entity.subnetIds.length)}
              workloads={workloads} selectedId={selectedId} selectedTargetId={selectedTargetId} onSelect={selectWorkload} onActions={entityActions} />
          </section>}
          </div>
        </section>
        <p className="detail-diagram-help">{t('Subnet pipes and branches show declared attachments, not forwarding links. Right-click or press Shift+F10 on a resource for actions.')}</p>
        <p className="detail-diagram-help">{t('The Internet bar is an external boundary, always shown independently of public Load Balancers. It does not assert connectivity. Subnet posture describes configuration; packet checks evaluate only the chosen traffic.')}</p>
        {loadBalancers.length > 0 && <p className="detail-diagram-help">{t('Solid lines: frontend placement. Dashed lines: NIC backend membership. These relationships are not forwarding paths.')}</p>}
        {bgpRelationships.length > 0 && <p className="detail-diagram-help">{t('Long dashed lines labeled BGP: configured NVA to ARS control-plane relationships, not packet paths or live sessions. Unavailable relationships are red. Only visible original endpoints are linked; inspect BGP neighbors for peers in other VNets.')}</p>}
      </div>
      {error && !configuration && <p role="alert" className="notice error">{error}</p>}
      {boundaries.length > 0 && <section aria-label={t('Selected flow boundaries')}>
        <h3>{t('Selected flow boundaries')}</h3>
        {boundaries.slice(0, 16).map((boundary, index) => <p key={index}>
          <strong>{t(boundary.direction === 'forward' ? 'Forward routing' : 'Reply routing')}</strong>{' → '}
          <code>{boundary.destination}</code>: {boundary.evidence}
        </p>)}
        <p>{t('External destinations remain boundary references; no global Internet links are added.')}</p>
      </section>}
      <dialog ref={configurationDialog} className="object-dialog network-detail detail-configuration" data-testid="network-configuration-dialog"
        onClose={event => event.stopPropagation()}
        aria-labelledby="network-configuration-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); closeConfiguration() }}
        onKeyDown={event => {
          event.stopPropagation()
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); closeConfiguration() }
        }}>
        <header className="row dialog-heading"><h2 id="network-configuration-title">{t(configuration?.kind === 'workload' ? 'Selected workload'
          : configuration?.kind === 'new-workload' ? 'Add named workload'
          : configuration?.kind === 'subnet' ? 'Subnet configuration' : configuration?.kind === 'load-balancer' ? 'Standard Load Balancers'
            : configuration?.kind === 'application' ? configuration.applicationServiceId ? 'Application Gateway HTTP(S) flow' : 'Application and DNS testing' : 'Configuration and workload inventory')}</h2>
          {onTracePacket && <button type="button" onClick={() => tracePacket({ owner, ...(configuration?.kind === 'workload' && selected ? { workloadId: selected.id } : {}) })}>{t('Packet tracing')}</button>}
          <button ref={configurationCloseButton} type="button" onClick={closeConfiguration} aria-label={t('Close configuration')}>{t('Close')}</button></header>
        {error && <p role="alert" className="notice error">{error}</p>}
        <div hidden={configuration?.kind !== 'all'}>
        <p><code>{owner.id}</code> · {network.prefixes.join(', ')}</p>
        <p>{t('This is a view of the original topology. Workloads are endpoints, not extra routers. Declare original NSGs, NAT, ingress and Standard Load Balancers without adding global Internet links.')}</p>
        {owner.kind === 'spoke' && <form onSubmit={(event) => {
          event.preventDefault()
          const form = event.currentTarget, data = new FormData(form), id = `subnet-${crypto.randomUUID()}`
          if (change((draft) => {
            if (draft.version !== 1) return
            const spoke = draft.spokes.find((spoke) => spoke.id === owner.id)!
            ;(spoke.subnets ??= []).push({ id, name: String(data.get('name')), prefix: String(data.get('prefix')) })
          })) form.reset()
        }}>
          <h4>{t('Declare subnet')}</h4>
          <label>{t('Subnet name')}<input name="name" required maxLength={120} /></label>
          <label>{t('Subnet prefix')}<input name="prefix" required placeholder="10.1.1.0/24" /></label>
          <button type="submit">{t('Add detailed subnet')}</button>
        </form>}
        <section aria-label={t('Named workloads')}>
          <details open className="detail-workload-inventory"><summary>{t('Workload inventory and NIC policies')}</summary>
          <h3>{t('Named workloads')} ({workloads.length})</h3>
          <label>{t('Search workloads')}<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <p role="status">{t('Showing {0} of {1} workloads', visible.length, workloads.length)}</p>
          {visible.map((workload) => <article key={workload.id} className="detail-workload" data-selected={selectedId === workload.id}>
            <button type="button" aria-pressed={selectedId === workload.id} onClick={() => onSelect(workload.id)}>{workload.name}</button>
            <code>{workload.id}</code>
            {applicationSelection.workloadIds.has(workload.id) && <p data-testid="application-workload-reference"><strong>{t('Selected application reference')}</strong></p>}
            {workload.backingDeviceId && <p>{t('Existing router backing identity')}: <code>{workload.backingDeviceId}</code></p>}
            {topology.version === 2 && topology.vnets.flatMap(vnet => vnet.appliances)
              .filter(device => device.id === workload.backingDeviceId && device.interfaceRouting).map(device =>
                <NvaGuestRoutes key={device.id} routing={device.interfaceRouting!}
                  snat={topology.inventory?.routerSnatPolicies?.find(policy => policy.owner.kind === 'appliance' && policy.owner.id === device.id)}
                  dnat={topology.inventory?.routerDnatPolicies?.find(policy => policy.owner.kind === 'appliance' && policy.owner.id === device.id)}
                  onChange={update => change(draft => {
                  if (draft.version === 2) update(draft.vnets.flatMap(vnet => vnet.appliances).find(entry => entry.id === device.id)!.interfaceRouting!)
                })} />)}
            {nics.filter((nic) => workload.nicIds.includes(nic.id)).map((nic) => <div key={nic.id}>
              <strong>{nic.name}</strong>
              {nic.ipConfigurations.map((config) => <p key={config.id} className="detail-association">
                <code>{config.privateIp ?? t('Address unknown')}</code>{' → '}
                {network.subnets.find((subnet) => subnet.id === config.subnetId)?.name}
                {config.publicIpId && <> · {t('Public IP')}: <code>{topology.inventory?.publicIps.find((entry) => entry.id === config.publicIpId)?.address ?? t('Address unknown')}</code> ({t('association only; translation not assessed')})</>}
              </p>)}
              {configuration?.kind === 'all' && <NsgEditor topology={topology} owner={owner} target={{ kind: 'nic', id: nic.id }} change={change} />}
            </div>)}
          </article>)}
          {!workloads.length && <p>{t('No named workloads are declared. Legacy subnet probes remain available; they are not discovered VMs.')}</p>}
          </details>
        </section>
        </div>
        {configuration?.kind === 'all' && <>
          <label className="detail-subnet-search">{t('Search subnets')}<input type="search" value={subnetQuery} onChange={event => { setSubnetQuery(event.target.value); setSubnetPage(0) }} /></label>
          {subnetPagination}
        </>}
        {(configuration?.kind === 'all' || configuration?.kind === 'subnet') && (configuration.kind === 'all'
          ? visibleSubnets : network.subnets.filter(subnet => subnet.id === configuration.subnetId)).map(subnet =>
          <details className="detail-subnet-policies" key={subnet.id} data-configuration-subnet={subnet.id}><summary>{t('Subnet configuration')}: {subnet.name}</summary>
            <NatGatewayEditor topology={topology} owner={owner} subnetId={subnet.id} change={change} />
            <NsgEditor topology={topology} owner={owner} target={{ kind: 'subnet', id: subnet.id }} change={change} />
            {topology.version === 2 && topology.vnets.find(vnet => vnet.id === owner.id)?.appliances.filter(device => device.subnetId === subnet.id).map(device =>
              <div key={device.id}>
                {device.kind === 'vnra' && onApplianceAction ? <div data-testid="detail-vnra">
                  <strong>{t('Managed VNRA')}: {device.name}</strong> · <code>{device.privateIp}</code> · <code>{device.id}</code>
                  <button type="button" onClick={() => leaveFor(() => onApplianceAction(owner.id, device.id, 'configure'))}>{t('Configure Managed VNRA')}</button>
                  <button type="button" onClick={() => leaveFor(() => onApplianceAction(owner.id, device.id, 'routes'))}>{t('Inspect Appliance Subnet Effective Routes')}</button>
                </div> : device.kind === 'azure-firewall' ? <Suspense fallback={null}><FirewallPolicyEditor topology={topology} applianceId={device.id} change={change} /></Suspense>
                  : device.interfaceRouting ? <p>{t('Interface-bound NAT is authored in native JSON. These declarations do not establish guest policy, readiness or live sessions.')}</p> : <>
                  <RouterSnatEditor topology={topology} owner={{ kind: 'appliance', id: device.id }} name={device.name}
                    kind="nva-snat" change={change} />
                  <DnatEditor topology={topology} owner={{ kind: 'appliance', id: device.id }} name={device.name}
                    kind="nva-dnat" change={change} />
                </>}
              </div>)}
          </details>)}
      <div hidden={configuration?.kind !== 'all' && configuration?.kind !== 'application'}>
      {topology.version === 2 && <ApplicationFlowPanel key={revisionOf(topology)} topology={topology} owner={owner} result={applicationResult}
        serviceId={applicationServiceId} onServiceChange={setApplicationServiceId}
        kind={applicationKind} onKindChange={setApplicationKind}
        onResult={(result) => setApplicationEvidence({ topology, result })} />}
      </div>
      <div hidden={configuration?.kind !== 'all' && configuration?.kind !== 'load-balancer'}>
      {configuration?.kind === 'load-balancer' && <><h3>{t('Load Balancer relationships')}</h3>
      <NetworkDetailAttachments entities={loadBalancers.filter(entity => entity.id === loadBalancerId)}
        workloads={workloads} selectedId={selectedId} subnetNames={subnetNames} onRevealSubnet={id => { closeConfiguration(); revealSubnet(id) }}
        onSelect={selectWorkload} onActions={entityActions} /></>}
      <LoadBalancerEditor key={JSON.stringify([loadBalancerId, configuration?.selector])} initialSelectedId={loadBalancerId}
        topology={topology} owner={owner} change={change} onSelect={(id) => { setQuery(''); onSelect(id) }}
        onTraceRule={onTracePacket ? (loadBalancerId, ruleId) => tracePacket({ owner, role: 'target', loadBalancerRule: { loadBalancerId, ruleId } }) : undefined} />
      </div>
      <div hidden={configuration?.kind !== 'all'}>
      <PrivateLinkEditor topology={topology} owner={owner} change={change} />
      <TcpProxyEditor topology={topology} owner={owner} change={change} />
      <HttpProxyEditor topology={topology} owner={owner} change={change} />
      <FirewallProxyEditor topology={topology} owner={owner} change={change} />
      </div>
      {configuration?.kind === 'firewall' && configuration.applianceId && <Suspense fallback={null}><FirewallPolicyEditor
        key={configuration.applianceId} topology={topology} applianceId={configuration.applianceId} change={change} /></Suspense>}
      <div hidden={configuration?.kind !== 'all' && configuration?.kind !== 'workload'}>
      {configuration?.kind === 'workload' && selected && nics.filter(nic => selected.nicIds.includes(nic.id)).map(nic =>
        <NsgEditor key={nic.id} topology={topology} owner={owner} target={{ kind: 'nic', id: nic.id }} change={change} />)}
      {selected && <form data-testid="selected-workload-form" key={JSON.stringify([selected, nics.filter((nic) => selected.nicIds.includes(nic.id)), topology.inventory?.publicIps])} onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const saved = change((draft) => {
          const inventory = draft.inventory!
          inventory.workloads.find((workload) => workload.id === selected.id)!.name = String(data.get('name'))
          for (const nic of inventory.nics.filter((nic) => selected.nicIds.includes(nic.id))) {
            nic.name = String(data.get(JSON.stringify(['nicName', nic.id])))
            for (const config of nic.ipConfigurations) {
              const address = String(data.get(JSON.stringify(['privateIp', nic.id, config.id]))).trim()
              if (address) config.privateIp = address
              else delete config.privateIp
              const primary = String(data.get(JSON.stringify(['primary', nic.id, config.id])))
              if (primary === 'unknown') delete config.primary
              else config.primary = primary === 'primary'
              if (config.publicIpId) {
                const publicIp = inventory.publicIps.find((entry) => entry.id === config.publicIpId)!
                const address = String(data.get(JSON.stringify(['publicIp', publicIp.id]))).trim()
                if (address) publicIp.address = address
                else delete publicIp.address
              }
            }
          }
        })
        if (saved) requestAnimationFrame(() => saveButton.current?.focus({ preventScroll: true }))
      }}>
        <h3>{t('Selected workload')}</h3>
        {onTracePacket && <button type="button" onClick={() => tracePacket({ owner, workloadId: selected.id })}>{t('Trace packets from this workload')}</button>}
        <label>{t('Workload name')}<input name="name" required defaultValue={selected.name} maxLength={120} /></label>
        {nics.filter((nic) => selected.nicIds.includes(nic.id)).map((nic) => <fieldset key={nic.id}>
          <legend>{nic.name}</legend>
          <label>{t('NIC name')}<input name={JSON.stringify(['nicName', nic.id])} required defaultValue={nic.name} maxLength={120} /></label>
          {nic.ipConfigurations.map((config) => <div key={config.id}>
            {onTracePacket && <div className="row">{(['source', 'target'] as const).map(role => <button type="button" key={role}
              onClick={() => tracePacket({ owner, workloadId: selected.id, nicId: nic.id, ipConfigurationId: config.id, subnetId: config.subnetId, role })}>
              {t(role === 'source' ? 'Trace from this IP configuration' : 'Trace to this IP configuration')}
            </button>)}</div>}
            <label>{config.name} · {t('IPv4 association role')}<select name={JSON.stringify(['primary', nic.id, config.id])}
              aria-label={`${config.name} · ${t('IPv4 association role')}`} defaultValue={config.primary === undefined ? 'unknown' : config.primary ? 'primary' : 'secondary'}>
              <option value="unknown">{t('Unknown')}</option><option value="primary">{t('Primary')}</option><option value="secondary">{t('Secondary')}</option>
            </select></label>
            <label>{config.name} · {t('Private IPv4 address (blank means unknown)')}
              <input name={JSON.stringify(['privateIp', nic.id, config.id])} defaultValue={config.privateIp ?? ''} />
            </label>
            {config.publicIpId && <label>{t('Public IPv4 address (blank means unknown)')}
              <input name={JSON.stringify(['publicIp', config.publicIpId])} defaultValue={topology.inventory?.publicIps.find((entry) => entry.id === config.publicIpId)?.address ?? ''} />
            </label>}
          </div>)}
        </fieldset>)}
        <button ref={saveButton} type="submit">{t('Save workload')}</button>
        <button type="button" onClick={() => {
          if (change((draft) => {
            draft.inventory!.workloads = draft.inventory!.workloads.filter((workload) => workload.id !== selected.id)
            draft.inventory!.nics = draft.inventory!.nics.filter((nic) => !selected.nicIds.includes(nic.id))
          })) { onSelect(''); if (configuration?.kind === 'workload') closeConfiguration(); else configurationCloseButton.current?.focus() }
        }}>{t('Remove workload and NICs')}</button>
      </form>}
      </div>
      <div hidden={configuration?.kind !== 'all' && configuration?.kind !== 'new-workload'}>
      <form data-testid="add-workload-form" onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget, data = new FormData(form)
        const id = `vm-${crypto.randomUUID()}`, nicId = `nic-${crypto.randomUUID()}`, configId = `ip-${crypto.randomUUID()}`, publicIpId = `pip-${crypto.randomUUID()}`
        const name = String(data.get('name')), address = String(data.get('address')).trim(), publicAddress = String(data.get('publicAddress')).trim()
        if (change((draft) => {
          const inventory = draft.inventory ??= { workloads: [], nics: [], publicIps: [] }
          inventory.workloads.push({ id, name, nicIds: [nicId] })
          inventory.nics.push({ id: nicId, name: `${name} NIC`, owner, ipConfigurations: [{
            id: configId, name: 'Primary', primary: true, subnetId: String(data.get('subnet')),
            ...(address ? { privateIp: address } : {}), ...(data.get('publicIp') ? { publicIpId } : {}),
          }] })
          if (data.get('publicIp')) inventory.publicIps.push({ id: publicIpId, name: `${name} public IP`, sku: 'Standard', allocation: 'Static', ...(publicAddress ? { address: publicAddress } : {}) })
        })) {
          form.reset(); setDeclarePublicIp(false); setNewWorkload({ subnetId: '', address: '', error: '' })
          if (configuration?.kind === 'new-workload') selectWorkload(id)
          else onSelect(id)
        }
      }}>
        <h3>{t('Add named workload')}</h3>
        {newWorkload.error && <p role="alert" className="notice error">{t(newWorkload.error)}</p>}
        <label>{t('Workload name')}<input name="name" required maxLength={120} /></label>
        <label>{t('Subnet')}<select name="subnet" required value={newWorkload.subnetId}
          onChange={event => setNewWorkload(initialWorkloadSubnetId ? workloadDraft(event.target.value) : { ...newWorkload, subnetId: event.target.value })}
          aria-label={t('Subnet')}><option value="" disabled>{t('Select subnet')}</option>
          {network.subnets.map((subnet) => <option key={subnet.id} value={subnet.id}>{subnet.name} · {subnet.prefix}</option>)}
        </select></label>
        <label>{t('Private IPv4 address (blank means unknown)')}<input name="address" value={newWorkload.address} onChange={event => setNewWorkload({ ...newWorkload, address: event.target.value })} /></label>
        <label><input type="checkbox" name="publicIp" checked={declarePublicIp} onChange={(event) => setDeclarePublicIp(event.target.checked)} />{t('Declare public IP association')}</label>
        <label>{t('Public IPv4 address (blank means unknown)')}<input name="publicAddress" disabled={!declarePublicIp} /></label>
        <button type="submit" disabled={!network.subnets.length || !!newWorkload.error}>{t('Add workload and NIC')}</button>
      </form>
      </div>
      {configuration && contextMenu}
      </dialog>
    </>}
    {!configuration && contextMenu}
  </dialog>
}
