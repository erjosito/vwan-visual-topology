import { useEffect, useState, type RefObject } from 'react'
import { t } from './i18n'
import type { DetailBgpRelationship, DetailEntity } from './network-detail-projection'

export function NetworkDetailRelationships({ graph, loadBalancers, bgpRelationships }: {
  graph: RefObject<HTMLDivElement | null>
  loadBalancers: DetailEntity[]
  bgpRelationships: DetailBgpRelationship[]
}) {
  const [edges, setEdges] = useState<{ key: string; lb: string; kind: 'frontend' | 'backend' | 'public'; path: string; label: string }[]>([])
  const [bgpEdges, setBgpEdges] = useState<(DetailBgpRelationship & { path: string; x: number; y: number })[]>([])
  useEffect(() => {
    const root = graph.current
    if (!root) return
    const measure = () => {
      const bounds = root.getBoundingClientRect()
      const nodes = [...root.querySelectorAll<HTMLElement>('[data-entity-id]')]
      const icon = (node?: HTMLElement) => {
        const element = node?.querySelector<HTMLElement>('.detail-resource-icon')
        return element?.checkVisibility({ checkVisibilityCSS: true }) ? element.getBoundingClientRect() : undefined
      }
      const next: typeof edges = []
      for (const lb of loadBalancers) {
        const source = icon(nodes.find(node => node.dataset.entityKind === 'load-balancer' && node.dataset.entityId === lb.id))
        if (!source) continue
        const x = source.left + source.width / 2 - bounds.left, y = source.top + source.height / 2 - bounds.top
        for (const frontend of lb.loadBalancer?.frontends ?? []) {
          if (frontend.kind === 'public') {
            const rail = root.querySelector<HTMLElement>('.detail-internet-boundary')?.getBoundingClientRect()
            if (rail) next.push({ key: `${lb.id}:frontend:${frontend.id}`, lb: lb.id, kind: 'public',
              path: `M ${source.right - bounds.left} ${y} H ${rail.left - bounds.left}`,
              label: `${lb.name}: ${t('Public frontend')} ${frontend.address ?? t('IP address unknown')}` })
          } else {
            const subnet = [...root.querySelectorAll<HTMLElement>('[data-subnet-id]')].find(node => node.dataset.subnetId === frontend.subnetId)
            const pipe = subnet?.querySelector<HTMLElement>('.detail-subnet-target')
            if (pipe?.checkVisibility({ checkVisibilityCSS: true })) {
              const target = pipe.getBoundingClientRect()
              const endX = Math.min(Math.max(x, target.left - bounds.left + 24), target.right - bounds.left - 24)
              next.push({ key: `${lb.id}:frontend:${frontend.id}`, lb: lb.id, kind: 'frontend',
                path: `M ${endX} ${target.bottom - bounds.top} V ${source.top - bounds.top - 12} H ${x} V ${source.top - bounds.top}`,
                label: `${lb.name}: ${t('Frontend placement')} ${frontend.address ?? t('IP address unknown')}` })
            }
          }
        }
        let memberIndex = 0
        for (const pool of lb.loadBalancer?.pools ?? []) for (const member of pool.members) {
          const target = icon(nodes.find(node => node.dataset.entityKind === 'nic' && node.dataset.entityId === member.nicId
            && node.closest<HTMLElement>('[data-subnet-id]')?.dataset.subnetId === member.subnetId))
            ?? icon(nodes.find(node => node.dataset.entityKind === 'nic' && node.dataset.entityId === member.nicId
              && !!node.dataset.originalEntity))
          if (!target) continue
          const leftward = target.left < source.left
          const startX = (leftward ? source.left : source.right) - bounds.left
          const endX = (leftward ? target.right : target.left) - bounds.left
          const endY = target.top + target.height / 2 - bounds.top
          const lane = leftward ? Math.max(source.bottom, target.bottom) - bounds.top + 6 + memberIndex * 6
            : Math.min(source.top, target.top) - bounds.top - 10 - memberIndex * 6
          const startBend = startX + (leftward ? -10 : 10)
          const endBend = endX + (leftward ? 10 : -10)
          next.push({ key: `${lb.id}:${pool.id}:${member.key}`, lb: lb.id, kind: 'backend',
            path: `M ${startX} ${y} H ${startBend} V ${lane} H ${endBend} V ${endY} H ${endX}`,
            label: `${lb.name}: ${t('Backend membership')} ${member.name} · ${member.address ?? t('IP address unknown')}` })
          memberIndex++
        }
      }
      setEdges(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      const nextBgp: typeof bgpEdges = []
      for (const relationship of bgpRelationships) {
        const source = icon(nodes.find(node => node.dataset.entityKind === 'appliance'
          && node.dataset.entityId === relationship.applianceId && !!node.dataset.originalEntity))
        const target = icon(nodes.find(node => node.dataset.entityKind === 'route-server'
          && node.dataset.entityId === relationship.routeServerId && !!node.dataset.originalEntity))
        if (!source || !target) continue
        const startX = source.right - bounds.left, startY = source.top + source.height / 2 - bounds.top
        const endX = target.right - bounds.left, endY = target.top + target.height / 2 - bounds.top
        const lane = Math.max(startX, endX) + 20 + nextBgp.length * 18
        nextBgp.push({ ...relationship, path: `M ${startX} ${startY} H ${lane} V ${endY} H ${endX}`,
          x: lane + 4, y: startY + 18 })
      }
      setBgpEdges(previous => JSON.stringify(previous) === JSON.stringify(nextBgp) ? previous : nextBgp)
    }
    const resize = new ResizeObserver(measure)
    const observe = () => { resize.disconnect(); resize.observe(root); for (const node of root.querySelectorAll<HTMLElement>('[data-entity-id], .detail-subnet-target')) resize.observe(node) }
    const mutation = new MutationObserver(() => { observe(); measure() })
    observe()
    mutation.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] })
    measure()
    return () => { resize.disconnect(); mutation.disconnect() }
  }, [graph, loadBalancers, bgpRelationships])
  return <svg className="detail-lb-edges" aria-label={t('Network resource relationships')}>
    {edges.map(edge => <path key={edge.key} d={edge.path} data-lb-id={edge.lb} data-lb-relationship={edge.kind}>
      <title>{edge.label}</title>
    </path>)}
    {bgpEdges.map(edge => <g key={`${edge.applianceId}:${edge.routeServerId}`} data-bgp-appliance-id={edge.applianceId}
      data-bgp-route-server-id={edge.routeServerId} data-bgp-availability={edge.availability}>
      <title>{t('BGP control-plane link')}: {edge.label} · {t(edge.availability === 'available' ? 'Available'
        : edge.availability === 'unavailable' ? 'Unavailable' : 'Not assessed')}{edge.peerState ? ` (${edge.peerState})` : ''}</title>
      <path d={edge.path} className="detail-bgp-edge" />
      <text x={edge.x} y={edge.y} className="detail-bgp-label">BGP</text>
    </g>)}
  </svg>
}
