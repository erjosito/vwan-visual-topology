import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { t } from './i18n'
import { NvaGuestRoutes } from './NvaGuestRoutes'
import type { DetailEntity } from './network-detail-projection'
import type { Workload } from './inventory'
import virtualMachine from './assets/azure/virtual-machine.svg'
import networkInterface from './assets/azure/network-interface.svg'
import firewall from './assets/azure/firewall.svg'
import gateway from './assets/azure/virtual-network-gateway.svg'
import routeServer from './assets/azure/route-server.svg'
import natGateway from './assets/azure/nat-gateway.svg'
import loadBalancer from './assets/azure/load-balancer.svg'
import privateEndpoint from './assets/azure/private-endpoint.svg'
import applicationGateway from './assets/azure/application-gateway.svg'
import frontDoor from './assets/azure/front-door.svg'
import trafficManager from './assets/azure/traffic-manager.svg'
import vnetAppliance from './assets/azure/vnet-appliance.svg'

function resourceIcon(entity: DetailEntity) {
  const kind = 'kind' in entity.original ? entity.original.kind : undefined
  switch (entity.kind) {
    case 'nic': return networkInterface
    case 'appliance': return kind === 'azure-firewall' ? firewall : kind === 'vnra' ? vnetAppliance : virtualMachine
    case 'gateway': return gateway
    case 'route-server': return routeServer
    case 'nat': return natGateway
    case 'load-balancer': return loadBalancer
    case 'private-endpoint': return privateEndpoint
    case 'application': return kind === 'front-door' ? frontDoor : kind === 'traffic-manager' ? trafficManager : applicationGateway
  }
}

export function NetworkDetailAttachments({ entities, workloads, relatedNics, selectedId, selectedTargetId, subnetId, focusRequest, onRevealOriginal, onRevealSubnet, subnetNames, compactLoadBalancers, onSelect, onActions }: {
  entities: DetailEntity[]
  workloads: Workload[]
  relatedNics?: DetailEntity[]
  selectedId?: string
  selectedTargetId?: string
  subnetId?: string
  focusRequest?: { key: string; sequence: number }
  onRevealOriginal?: (entity: DetailEntity) => void
  onRevealSubnet?: (id: string) => void
  subnetNames?: Map<string, string>
  compactLoadBalancers?: boolean
  onSelect: (id: string) => void
  onActions: (entity: DetailEntity, invoker: HTMLElement, x: number, y: number) => void
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [pendingFocus, setPendingFocus] = useState<string>()
  const graph = useRef<HTMLDivElement>(null)
  const currentEntities = useRef(entities)
  useEffect(() => { currentEntities.current = entities }, [entities])
  const [edges, setEdges] = useState<{ key: string; path: string }[]>([])
  useEffect(() => {
    if (!focusRequest) return
    const index = currentEntities.current.findIndex((entity) => `${entity.kind}:${entity.id}` === focusRequest.key)
    if (index < 0) return
    setQuery('')
    setPage(Math.floor(index / 12))
    setPendingFocus(focusRequest.key)
  }, [focusRequest])
  const backingDevices = new Map(entities.filter(entity => entity.kind === 'appliance').map(entity => [entity.id, entity]))
  const nestedDevice = (nic: DetailEntity) => {
    const device = backingDevices.get(nic.backingDeviceId ?? '')
    return subnetId && device?.nicIds?.length === 1 && device.subnetIds.length === 1 ? device : undefined
  }
  const roots = entities.filter(entity => !(subnetId && entity.kind === 'appliance'
    && entities.some(nic => nic.kind === 'nic' && nic.backingDeviceId === entity.id)))
  const matches = roots.filter((entity) => [entity.id, entity.name, ...entity.addresses,
    backingDevices.get(entity.backingDeviceId ?? '')?.name ?? '', entity.backingDeviceId ?? '',
    ...(backingDevices.get(entity.backingDeviceId ?? '')?.addresses ?? []),
    ...workloads.filter((workload) => entity.workloadIds.includes(workload.id)).flatMap((workload) => [workload.id, workload.name])]
    .join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / 12) - 1))
  const visible = matches.slice(currentPage * 12, (currentPage + 1) * 12)
  const visibleKeys = visible.map((entity) => `${entity.kind}:${entity.id}`).join('\n')
  useLayoutEffect(() => {
    if (!pendingFocus) return
    const target = [...(graph.current?.querySelectorAll<HTMLElement>('[data-original-entity]') ?? [])]
      .find((element) => element.dataset.originalEntity === pendingFocus)?.querySelector<HTMLButtonElement>('button')
    if (!target) return
    target.scrollIntoView({ block: 'center' })
    target.focus({ preventScroll: true })
    setPendingFocus(undefined)
  }, [pendingFocus, visibleKeys])
  useLayoutEffect(() => {
    const element = graph.current
    if (!element || !subnetId) return
    const subnet = element.closest('.detail-subnet')!
    const measure = () => {
      const bounds = element.getBoundingClientRect()
      const start = subnet.querySelector('.detail-subnet-target')!.getBoundingClientRect().bottom - bounds.top
      setEdges([...element.querySelectorAll<HTMLElement>(':scope > .detail-device-grid > [data-entity-id]')].map((node) => {
        const target = node.querySelector('.detail-resource-icon')!.getBoundingClientRect()
        const end = target.top - bounds.top, x = target.left - bounds.left + target.width / 2
        return { key: `${node.dataset.entityKind}:${node.dataset.entityId}`, path: `M 40 ${start} V ${end - 16} H ${x} V ${end}` }
      }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(subnet)
    for (const node of element.querySelectorAll<HTMLElement>(':scope > .detail-device-grid > [data-entity-id]')) observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [subnetId, visibleKeys])
  const menu = (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, entity: DetailEntity) => {
    event.preventDefault()
    event.stopPropagation()
    const invoker = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget
      : (event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null)
        ?? event.currentTarget.querySelector<HTMLButtonElement>('button')!
    const bounds = invoker.getBoundingClientRect()
    onActions(entity, invoker, 'clientX' in event ? event.clientX : bounds.left, 'clientY' in event ? event.clientY : bounds.bottom)
  }
  return <div className="detail-attachments" ref={graph} data-attachment-graph={subnetId}>
    {subnetId && <>
      <svg className="detail-attachment-edges" aria-hidden="true">
        {edges.map((edge) => <path key={edge.key} d={edge.path} data-attachment-edge={edge.key} />)}
      </svg>
    </>}
    {roots.length > 12 && <label>{t('Search attached entities')}<input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }} /></label>}
    <div className="detail-device-grid">
      {visible.map((entity) => {
        const reference = !!subnetId && (entity.subnetIds.length > 1 || (entity.nicIds?.length ?? 0) > 1)
        const child = nestedDevice(entity)
        const backing = backingDevices.get(entity.backingDeviceId ?? '')
        const health = entity.backendHealth ?? []
        const simulatedFailure = health.some(entry => entry.simulated)
        const vmFailure = entity.simulatedVmFailure || backing?.simulatedVmFailure
        const declaredHealth = health.some(entry => entry.status === 'unhealthy')
          ? health.every(entry => entry.status === 'unhealthy') ? 'unhealthy' : 'mixed' : undefined
        const healthDescription = declaredHealth ? health.map(entry =>
          `${entry.loadBalancerName} / ${entry.probeName}: ${t(entry.status === 'unhealthy' ? 'Declared unhealthy'
            : entry.status === 'healthy' ? 'Declared healthy' : 'Unknown')}`).join('; ') : undefined
        return <div key={`${entity.kind}:${entity.id}`}
        className="detail-device" data-entity-id={entity.id} data-entity-kind={entity.kind}
        data-declared-health={declaredHealth}
        data-simulated-nva-failure={simulatedFailure || undefined}
        data-simulated-vm-failure={vmFailure || undefined}
        data-original-entity={!reference && (!entity.loadBalancer || compactLoadBalancers) ? `${entity.kind}:${entity.id}` : undefined}
        data-attachment-reference={reference ? `${entity.kind}:${entity.id}` : undefined}
        onContextMenu={(event) => menu(event, entity)}
        onKeyDown={(event) => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) menu(event, entity) }}
        data-selected={entity.workloadIds.includes(selectedId ?? '') || !!entity.target && entity.target.id === selectedTargetId} data-testid="detail-device">
        <button type="button" className="detail-device-target" aria-label={`${t(entity.label)}: ${entity.name}`} title={`${entity.name} · ${entity.id}`}
          aria-description={[entity.id, ...(entity.subnetIds.length > 1 ? [t('Original entity; {0} declared subnet associations', entity.subnetIds.length)] : []),
            ...(healthDescription ? [healthDescription] : [])].join(' · ')}
          aria-pressed={entity.target ? entity.target.id === selectedTargetId : undefined}
          onClick={(event) => {
            if (entity.kind === 'nic' && entity.workloadIds[0]) onSelect(entity.workloadIds[0])
            else menu(event, entity)
          }}
          onContextMenu={(event) => menu(event, entity)}
          onKeyDown={(event) => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) menu(event, entity) }}>
          <img className="detail-resource-icon" src={resourceIcon(entity)} alt="" />
          <span><small>{t(entity.label)}:</small><strong>{entity.name}</strong></span>
        </button>
        {(vmFailure || declaredHealth) && <span className="detail-backend-health" title={healthDescription}>
          <span aria-hidden="true">&times; </span>{t(vmFailure ? 'Simulated VM failure' : simulatedFailure ? 'Simulated failure (LB health only)'
            : declaredHealth === 'unhealthy' ? 'LB probes declared unhealthy' : 'Some LB probes declared unhealthy')}
        </span>}
        {(subnetId && entity.subnetAddresses ? entity.subnetAddresses.filter((entry) => entry.subnetId === subnetId).map((entry) => entry.address) : entity.addresses)
          .map((address, index) => <code className="detail-device-address" key={index}>{address}</code>)}
        {entity.nvaInterfaces?.filter(ref => !subnetId || ref.subnetId === subnetId).map(ref =>
          <small key={ref.id} data-testid="nva-interface-role" title={`${ref.nicId} / ${ref.ipConfigurationId}`}>
            {t('NVA interface')}: {ref.id}{ref.role ? ` (${ref.role.toUpperCase()})` : ''}
          </small>)}
        {entity.lbMemberships?.map((membership) => <small key={`${membership.id}:${membership.poolId}:${membership.ipConfigurationId}`}
          data-testid="nic-lb-membership" title={`${membership.poolId} / ${membership.ipConfigurationId}`}>
          {t('Backend membership')}: {membership.name}
        </small>)}
        {!reference && entity.nvaRouting && <NvaGuestRoutes routing={entity.nvaRouting} snat={entity.nvaSnat} dnat={entity.nvaDnat} />}
        {!reference && relatedNics?.filter(nic => entity.nicIds?.includes(nic.id)).map(nic =>
          <div className="detail-backed-device" key={nic.id} data-nic-reference={nic.id}>
            <button type="button" className="detail-original-link" onClick={() => onRevealOriginal?.(nic)}>
              {t('NIC')}: {nic.name}
            </button>
            {nic.addresses.map(address => <code key={address}>{address}</code>)}
            {nic.lbMemberships?.map(membership => <small key={`${membership.id}:${membership.poolId}`} data-testid="nic-lb-membership">
              {t('Backend membership')}: {membership.name}
            </small>)}
          </div>)}
        {entity.loadBalancer && compactLoadBalancers && <div className="detail-lb-summary">
          {entity.loadBalancer.frontends.map(frontend => <code key={frontend.id}>{frontend.address ?? t('IP address unknown')}</code>)}
          {entity.loadBalancer.rules.map(rule => <small key={rule.id} data-testid="detail-lb-rule" title={rule.id}>
            {t(rule.kind)}{rule.floating !== undefined ? ` · ${t(rule.floating ? 'Floating IP' : 'Nonfloating')}` : ''}
          </small>)}
          <small>{t('Backend membership')}: {[...new Set(entity.loadBalancer.pools.flatMap(pool => pool.members.map(member => member.nicId)))].length}</small>
          {entity.loadBalancer.pools.some(pool => pool.unknown) && <small>{t('Backend membership unknown')}</small>}
        </div>}
        {entity.loadBalancer && !compactLoadBalancers && <div className="detail-lb-relationships">
          <strong>{t('Frontend placement')}</strong>
          {!entity.loadBalancer.frontends.length && <p>{t('Frontend scope unknown')}</p>}
          {entity.loadBalancer.frontends.map((frontend) => <div key={frontend.id} className="detail-lb-endpoint">
            <span>{frontend.name} · {t(frontend.kind === 'private' ? 'Internal frontend' : 'Public frontend')}</span>
            <code>{frontend.address ?? t('IP address unknown')}</code>
            <small>{frontend.id}</small>
            {frontend.subnetId && <button type="button" onClick={() => onRevealSubnet?.(frontend.subnetId!)}>
              {t('Subnet')}: {subnetNames?.get(frontend.subnetId) ?? frontend.subnetId}
            </button>}
            {frontend.publicIpId && <small>{t('Public IP')}: <code>{frontend.publicIpId}</code></small>}
          </div>)}
          <strong>{t('Backend membership')}</strong>
          {entity.loadBalancer.pools.map((pool) => <div key={pool.id}>
            <span>{pool.name}</span> <small>{pool.id}</small>
            {pool.unknown && <p>{t('Backend membership unknown')}</p>}
            {!pool.unknown && !pool.members.length && <p>{t('No declared backend members')}</p>}
            {pool.members.map((member) => <div key={member.key} className="detail-lb-endpoint">
              <button type="button" aria-label={`${t('Backend membership')}: ${member.name} · ${member.workloadId} · ${member.nicId} · ${member.ipConfigurationId}`}
                aria-pressed={selectedId === member.workloadId} onClick={() => onSelect(member.workloadId)}>{member.name}</button>
              <code>{member.address ?? t('IP address unknown')}</code>
              <small>{member.workloadId} · {member.nicId} · {member.ipConfigurationId}</small>
              {member.subnetId && <button type="button" onClick={() => onRevealSubnet?.(member.subnetId!)}>
                {t('Subnet')}: {subnetNames?.get(member.subnetId) ?? member.subnetId}
              </button>}
            </div>)}
          </div>)}
        </div>}
        {!entity.loadBalancer && entity.subnetIds.length > 1 && <>
          {reference ? <button type="button" className="detail-original-link" title={t('Attachment reference → original entity')}
            aria-label={t('Attachment reference → original entity')} onClick={() => onRevealOriginal?.(entity)}>
            {t('Attachment reference → original entity')}
          </button> : <div className="detail-subnet-references" aria-label={t('Declared attachments')}>
            {entity.subnetIds.map((id) => <button key={id} type="button"
              aria-label={`${t('Subnet')}: ${subnetNames?.get(id) ?? id} · ${id}`} onClick={() => onRevealSubnet?.(id)}>
              {subnetNames?.get(id) ?? id}
            </button>)}
          </div>}
        </>}
        {backing && !child && <button type="button" className="detail-original-link"
          data-backing-reference={backing.id} onClick={() => onRevealOriginal?.(backing)}
          aria-label={`${t('Backing device → original')}: ${backing.name}`}>
          {t('Backing device → original')}: {backing.name}
        </button>}
        {!child && workloads.filter((workload) => entity.workloadIds.includes(workload.id)).map((workload) => <button key={workload.id}
          type="button" className="detail-workload-reference" title={`${t('Workload')}: ${workload.name} · ${workload.id}`}
          aria-label={`${t('Workload')}: ${workload.name} · ${workload.id}`}
          aria-pressed={selectedId === workload.id} onClick={() => onSelect(workload.id)}>
          {workload.name}
        </button>)}
        {child && <div className="detail-backed-device" data-backing-relationship={`${entity.id}:${child.id}`}>
          <NetworkDetailAttachments entities={[child]} workloads={workloads} selectedId={selectedId} selectedTargetId={selectedTargetId}
            onSelect={onSelect} onActions={onActions} onRevealOriginal={onRevealOriginal} onRevealSubnet={onRevealSubnet} subnetNames={subnetNames} />
        </div>}
      </div>})}
    </div>
    {roots.length > 12 && <div className="row detail-pagination">
      <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('Previous attachments')}</button>
      <span role="status">{t('Showing {0} of {1} attachments', Math.min(12, Math.max(0, matches.length - currentPage * 12)), matches.length)}</span>
      <button type="button" disabled={(currentPage + 1) * 12 >= matches.length} onClick={() => setPage(currentPage + 1)}>{t('Next attachments')}</button>
    </div>}
  </div>
}
