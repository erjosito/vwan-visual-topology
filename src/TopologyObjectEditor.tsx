import { t, localizeDiagnostic } from './i18n'
import VnetCommunityEditor from './VnetCommunityEditor'
import { cloneElement, lazy, Suspense, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { objectLabels, preferenceLabels, siteLabel, topologyObject, transportLabels } from './model'
import type { ObjectKind, ObjectSelection, Preference, RouterSelection, Topology, Transport } from './model'
import { ER_PEERING_LOCATIONS_CATALOG, evaluateErSkuRegionalCompatibility } from './er-locations-catalog'
import { AzureRegionSelect } from './AzureRegionSelect'
import type { ErCircuitSku } from './er-locations-catalog'
import { spokeNvaConnectionForSite, spokeNvaConnectionForSpoke } from './topology-graph'
import { createExpressRouteAttachment, deleteTopologyObject, syncNvaDownstreamLinks, syncSiteNvaSpokeLinks } from './topology-mutations'
import { defaultSpokeNvaPeerIp, parseAsPath, validateTopology } from './validation'
import { CanvasOverlay } from './CanvasOverlay'
import { ConfigurationEditStatus, InspectorSection } from './WorkspacePresentation'
import { measureAzWork } from './azure-net/performance'
import { useWorkspaceConfigurationPending } from './workspace-context'
import { applyRoutingIntentEdit } from './native-routing-intent'
import { RoutingIntentNotice } from './RoutingIntentNotice'
import { nativeWanId, nativeWans } from './wan-scopes'
import { materializeWans, moveHubToWan } from './wan-mutations'
import { ErHubLearningSettings } from './ErRouteLearningSettings'
import type { ErHubRouteLearning } from './er-route-learning'
const HubStaticRoutesEditor = lazy(() => import('./HubStaticRoutesEditor').then((module) => ({ default: module.HubStaticRoutesEditor })))
const P2sGatewayEditor = lazy(() => import('./P2sGatewayEditor'))

export interface EditorRequest { kind: ObjectKind; id?: string; wanId?: string; hubId?: string; siteId?: string; locationId?: string; spokeId?: string; nvaSpokeId?: string; deleting?: boolean; focusFirewall?: boolean }

function Field({ title, children }: { title: string; children: ReactElement<{ 'aria-label'?: string }> }) {
  return <label className="field"><span>{title}</span>{cloneElement(children, { 'aria-label': title })}</label>
}

const prefixes = (value: string) => value.trim() === '*' ? [] : value.split(/[,\s]+/).filter(Boolean)

export function TopologyObjectEditor({ topology, request, onSave, onClose, onRouteMaps, onStaticRouting, onAddNva, onOpenErLocationInfo }: {
  topology: Topology; request: EditorRequest; onSave: (next: Topology, selection: ObjectSelection) => void; onClose: () => void; onRouteMaps: (router: RouterSelection) => void; onStaticRouting: (router: RouterSelection) => void; onAddNva: (spokeId: string) => void; onOpenErLocationInfo?: (peeringLocation?: string, sku?: ErCircuitSku, hubRegion?: string, erLocationId?: string) => void
}) {
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  useWorkspaceConfigurationPending(dirty)
  const item = request.id ? topologyObject(topology, { kind: request.kind, id: request.id }) : undefined
  const hub = topology.hubs.find((h) => h.id === request.id)
  const wans = nativeWans(topology)
  const hubWanId = (member: { wanId?: string }) => nativeWanId(topology, member)
  const [selectedWanId, setSelectedWanId] = useState(request.wanId ?? (hub ? hubWanId(hub) : wans.length === 1 ? wans[0].id : ''))
  const [moveConfirmed, setMoveConfirmed] = useState(false)
  const movingWan = !!hub && selectedWanId !== hubWanId(hub)
  const wanPeers = (wanId: string) => topology.hubs.filter(other => other.id !== hub?.id && hubWanId(other) === wanId).map(other => other.name).join(', ') || t('None')
  const [hubIntent, setHubIntent] = useState(hub?.routingIntent ?? { private: false, internet: false, privatePrefixes: [] })
  const [hubErLearning, setHubErLearning] = useState<ErHubRouteLearning>(() => hub ? {
    allowNonVirtualWanTraffic: hub.allowNonVirtualWanTraffic, erVnetRouteTagging: hub.erVnetRouteTagging,
  } : { allowNonVirtualWanTraffic: false, erVnetRouteTagging: 'unknown' })
  const [hubStatic, setHubStatic] = useState(() => ({ id: hub?.id ?? crypto.randomUUID(), firewall: hub?.firewall, routeTables: hub?.routeTables }))
  const [p2sGateway, setP2sGateway] = useState(() => topology.p2sGateways?.find(gateway => gateway.hubId === hub?.id))
  const p2sClient = topology.p2sClients?.find(client => client.id === request.id)
  const [clientGatewayId, setClientGatewayId] = useState(p2sClient?.gatewayId ?? topology.p2sGateways?.find(gateway => gateway.hubId === request.hubId)?.id ?? topology.p2sGateways?.[0]?.id ?? '')
  const clientGateway = topology.p2sGateways?.find(gateway => gateway.id === clientGatewayId)
  const [clientRouteStatus, setClientRouteStatus] = useState(p2sClient?.routes.status ?? 'predicted')
  const spoke = topology.spokes.find((s) => s.id === request.id)
  const site = topology.sites.find((s) => s.id === request.id)
  const connection = topology.connections.find((c) => c.id === request.id)
  const erLocation = topology.erLocations?.find((loc) => loc.id === request.id)
  const erLink = topology.erLinks?.find((link) => link.id === request.id)
  const [erEndpoint, setErEndpoint] = useState<'hub' | 'site'>(erLink?.siteId || request.siteId ? 'site' : 'hub')
  const [selectedErLocationId, setSelectedErLocationId] = useState<string>(erLink?.locationId ?? request.locationId ?? topology.erLocations?.[0]?.id ?? '')
  const [selectedErHubId, setSelectedErHubId] = useState<string>(erLink?.hubId ?? request.hubId ?? topology.hubs[0]?.id ?? '')
  const existingNvaConn = request.kind === 'site'
    ? (request.id ? spokeNvaConnectionForSite(topology, request.id) : request.spokeId ? spokeNvaConnectionForSpoke(topology, request.spokeId) : undefined)
    : undefined
  const isSpokeNva = request.kind === 'site' && (Boolean(request.spokeId) || Boolean(existingNvaConn))
  const [selectedHostSpokeId, setSelectedHostSpokeId] = useState(existingNvaConn?.spokeId ?? request.spokeId ?? topology.spokes.find((s) => Boolean(s.hubId))?.id ?? '')
  const [selectedSpokeHubId, setSelectedSpokeHubId] = useState(spoke ? (spoke.hubId ?? '') : (request.nvaSpokeId ? '' : request.hubId ?? topology.hubs[0]?.id ?? ''))
  const hostSpoke = topology.spokes.find((s) => s.id === selectedHostSpokeId)
  const inferredPeerIp = hostSpoke ? defaultSpokeNvaPeerIp(hostSpoke.prefixes) ?? '' : ''
  const [transportValue, setTransportValue] = useState<Transport>(connection?.transport ?? (isSpokeNva ? 'SpokeNVA' : 'ExpressRoute'))
  const link = topology.siteLinks.find((l) => l.id === request.id)
  const label = t(request.kind === 'site' ? isSpokeNva ? 'Spoke BGP NVA' : siteLabel(topology, request.id ?? '') : objectLabels[request.kind])
  const connectedSite = request.kind === 'site' && !item && !!request.hubId && !isSpokeNva
  const nvaSpokes = topology.spokes.filter((s) => s.id !== request.id && Boolean(s.hubId) && Boolean(spokeNvaConnectionForSpoke(topology, s.id)))
  const title = request.deleting ? t("Delete {0}", label) : t(item ? 'Edit {0}' : 'Add {0}', connectedSite ? t('connected site') : label)
  const diagramLabel = (item as { label?: string } | undefined)?.label
  const spokeDefaultRoute = spoke?.hubId ? spoke.propagateDefaultRoute ?? false : true
  const spokeRoutingSummary = [
    spoke?.bgpCommunities?.virtualNetworkCommunity,
    spoke?.bgpCommunities?.regionalCommunity,
    selectedSpokeHubId && spokeDefaultRoute ? t('Propagate default route (0.0.0.0/0)') : '',
  ].filter(Boolean).join(' · ')
  const nvaConnectionCount = (spoke?.nvaSpokeIds?.length ?? (request.nvaSpokeId ? 1 : 0))
    + topology.connections.filter((connection) => connection.spokeId === spoke?.id && connection.transport === 'SpokeNVA').length
  const hubIntentSummary = [
    hub?.routingIntent.private ? t('Private traffic via Azure Firewall') : '',
    hub?.routingIntent.internet ? t('Internet traffic via Azure Firewall') : '',
    hub?.routingIntent.privatePrefixes.length ? t('{0} configured prefixes', hub.routingIntent.privatePrefixes.length) : '',
  ].filter(Boolean).join(' · ')

  const save = (event: FormEvent<HTMLFormElement>) => measureAzWork('editor-submit', () => {
    event.preventDefault()
    try {
      const id = request.id ?? crypto.randomUUID()
      if (request.id && !item) throw new Error('This object no longer exists.')
      let next: Topology
      let savedSelection: ObjectSelection = { kind: request.kind, id }
      if (request.deleting) {
        next = deleteTopologyObject(topology, { kind: request.kind, id })
      } else {
        next = structuredClone(topology)
        const data = new FormData(event.currentTarget)
        const text = (name: string) => String(data.get(name) ?? '').trim()
        const name = text('name')
        const customLabel = text('label') || undefined
        if (request.kind === 'wan') {
          materializeWans(next)
          const index = next.wans!.findIndex(wan => wan.id === id)
          if (index < 0 && next.wans!.length >= 2) throw new Error('At most two VWANs are supported.')
          const value = { ...next.wans![index], id, name, allowBranchToBranchTraffic: data.has('wanBranchTransit') }
          if (index < 0) next.wans!.push(value)
          else next.wans![index] = value
        } else if (request.kind === 'hub') {
          if (movingWan && !moveConfirmed) throw new Error('Confirm the VWAN membership change before saving.')
          let wanId = hub?.wanId
          if (topology.wans || !hub || movingWan) {
            materializeWans(next)
            if (!next.wans!.length) next.wans!.push({ id: crypto.randomUUID(), name: 'Virtual WAN' })
            wanId = selectedWanId || (next.wans!.length === 1 ? next.wans![0].id : '')
            if (!wanId) throw new Error('Select a VWAN for this hub.')
            if (hub) moveHubToWan(next, id, wanId)
          }
          const value = {
            ...hub, id, name, label: customLabel, preference: text('preference') as Preference,
            ...hubErLearning,
            ...(text('region') || hub?.region !== undefined ? { region: text('region') } : {}),
            ...(wanId === undefined ? {} : { wanId }),
            firewall: hubStatic.firewall, routeTables: hubStatic.routeTables,
            routingIntent: { private: data.has('privateIntent'), internet: data.has('internetIntent'), privatePrefixes: prefixes(text('privatePrefixes')) },
          }
          if (hub) next.hubs[next.hubs.findIndex((h) => h.id === id)] = value
          else next.hubs.push(value)
          if (p2sGateway || next.p2sGateways?.some(gateway => gateway.hubId === id)) {
            const oldIds = new Set(next.p2sGateways?.filter(gateway => gateway.hubId === id).map(gateway => gateway.id))
            next.p2sGateways = [...(next.p2sGateways ?? []).filter(gateway => gateway.hubId !== id), ...(p2sGateway ? [{ ...p2sGateway, hubId: id }] : [])]
            next.p2sClients = next.p2sClients?.filter(client => !oldIds.has(client.gatewayId)
              || p2sGateway?.id === client.gatewayId && p2sGateway.configurations.some(config => config.id === client.configurationId))
          }
          if (next.interWanVpns) next.interWanVpns = next.interWanVpns.map((vpn) => [vpn.aHubId, vpn.bHubId].includes(id)
            ? { ...vpn, enabled: data.has(`vpn-enabled-${vpn.id}`), status: text(`vpn-status-${vpn.id}`) as 'configured' | 'unknown',
              aToB: prefixes(text(`vpn-a-${vpn.id}`)), bToA: prefixes(text(`vpn-b-${vpn.id}`)) } : vpn)
        } else if (request.kind === 'p2sClient') {
          const value = { ...p2sClient, id, name, gatewayId: clientGatewayId, configurationId: text('p2sConfig'),
            address: text('p2sAddress'), connected: data.has('p2sConnected'),
            routes: { status: clientRouteStatus, prefixes: clientRouteStatus === 'predicted' ? [] : prefixes(text('p2sRoutes')),
              ...(clientRouteStatus === 'observed' ? { capturedAt: text('p2sCapturedAt') } : {}) } }
          next.p2sClients = [...(next.p2sClients ?? []).filter(client => client.id !== id), value]
        } else if (request.kind === 'spoke') {
          const hubIdValue = text('hub') || undefined
          const selectedNvaSpokes = data.getAll('nvaSpokeIds').map(String).filter(Boolean)
          const virtualNetworkCommunity = text('virtualNetworkCommunity')
          const regionalCommunity = text('region') === (spoke?.region ?? '') ? spoke?.bgpCommunities?.regionalCommunity : undefined
          const value = {
            id,
            name,
            ...(text('region') ? { region: text('region') } : {}),
            ...(customLabel ? { label: customLabel } : {}),
            ...(hubIdValue ? { hubId: hubIdValue } : {}),
            ...(spoke?.hubRouting ? { hubRouting: structuredClone(spoke.hubRouting) } : {}),
            ...(spoke?.subnets ? { subnets: structuredClone(spoke.subnets) } : {}),
            ...((virtualNetworkCommunity || regionalCommunity) ? { bgpCommunities: {
              ...(virtualNetworkCommunity ? { virtualNetworkCommunity } : {}),
              ...(regionalCommunity ? { regionalCommunity } : {}),
            } } : {}),
            prefixes: prefixes(text('prefixes')),
            ...(selectedNvaSpokes.length ? { nvaSpokeIds: selectedNvaSpokes } : {}),
            ...(hubIdValue && data.has('propagateDefaultRoute') ? { propagateDefaultRoute: true } : {}),
          }
          if (hubIdValue) {
            for (const connection of next.connections.filter((connection) => connection.spokeId === id)) connection.hubId = hubIdValue
          }
          if (spoke) next.spokes[next.spokes.findIndex((s) => s.id === id)] = value
          else next.spokes.push(value)
        } else if (request.kind === 'site') {
          if (isSpokeNva) {
            const targetSpokeId = text('spoke') || selectedHostSpokeId
            const targetSpoke = next.spokes.find((s) => s.id === targetSpokeId)
            if (!targetSpoke?.hubId) throw new Error('Spoke BGP NVA requires a hub-attached hosting spoke.')
            const peerIp = text('peerIp') || defaultSpokeNvaPeerIp(targetSpoke.prefixes) || ''
            const value = { ...site, id, name, label: customLabel, asn: Number(text('asn')), prefixes: site?.prefixes ?? [], role: 'spoke-nva' as const }
            if (site) next.sites[next.sites.findIndex((s) => s.id === id)] = value
            else next.sites.push(value)
            const connValue = {
              ...(existingNvaConn ?? { id: crypto.randomUUID(), inbound: [], outbound: [], enabled: true, learnSiteRoutes: true }),
              name: existingNvaConn?.name || `${name} peering`,
              hubId: targetSpoke.hubId,
              siteId: id,
              spokeId: targetSpoke.id,
              peerIp,
              transport: 'SpokeNVA' as const,
              propagateDefaultRoute: data.has('propagateDefaultRoute') ? true : undefined,
            }
            if (existingNvaConn) next.connections[next.connections.findIndex((c) => c.id === existingNvaConn.id)] = connValue
            else next.connections.push(connValue)
            syncNvaDownstreamLinks(
              next,
              id,
              name,
              targetSpoke.id,
              data.getAll('downstreamVnets').map(String),
              data.getAll('downstreamSites').map(String),
            )
          } else {
            const value = { ...site, id, name, label: customLabel, asn: Number(text('asn')), prefixes: prefixes(text('prefix')) }
            if (site) next.sites[next.sites.findIndex((s) => s.id === id)] = value
            else next.sites.push(value)
            if (connectedSite) {
              if (transportValue === 'ExpressRoute') {
                createExpressRouteAttachment(next, {
                  hubId: request.hubId!,
                  siteId: id,
                  name: text('connectionName') || `${name} ER`,
                  enabled: true,
                  learnSiteRoutes: true,
                })
              } else {
                next.connections.push({
                  id: crypto.randomUUID(), name: text('connectionName') || `${name} connection`, hubId: request.hubId!, siteId: id,
                  transport: transportValue, enabled: true, inbound: [], outbound: [], learnSiteRoutes: true,
                  propagateDefaultRoute: true,
                })
              }
            }
            syncSiteNvaSpokeLinks(next, id, name, data.getAll('nvaSpokeIds').map(String))
          }
        } else if (request.kind === 'connection') {
          const selectedTransport = text('transport') as Transport
          if (selectedTransport === 'ExpressRoute' && (!connection || connection.transport !== 'ExpressRoute')) {
            const created = createExpressRouteAttachment(next, {
              hubId: text('hub'),
              siteId: text('site'),
              name,
              enabled: data.has('enabled'),
              learnSiteRoutes: data.has('learnSiteRoutes'),
              propagateDefaultRoute: data.has('propagateDefaultRoute'),
              replaceConnectionId: connection?.id,
            })
            savedSelection = { kind: 'erLocation', id: created.locationId }
          } else {
            const value = {
              ...(connection ?? { id, inbound: [], outbound: [] }),
              name, hubId: text('hub'), siteId: text('site'), transport: selectedTransport,
              enabled: data.has('enabled'), learnSiteRoutes: data.has('learnSiteRoutes'),
              propagateDefaultRoute: data.has('propagateDefaultRoute') ? true : undefined,
              spokeId: undefined, peerIp: undefined,
              ...(transportValue === 'SpokeNVA' ? {
                spokeId: text('spoke'), peerIp: text('peerIp'), hubId: topology.spokes.find((spoke) => spoke.id === text('spoke'))!.hubId,
              } : {}),
            }
            if (connection) next.connections[next.connections.findIndex((c) => c.id === id)] = value
            else next.connections.push(value)
          }
        } else if (request.kind === 'erLocation') {
          next.erLocations ??= []
          const index = next.erLocations.findIndex((location) => location.id === id)
          const peeringLoc = text('peeringLocation') || undefined
          const skuVal = (text('sku') || 'Standard') as ErCircuitSku
          const grEnabled = data.has('globalReachEnabled')
          const grPeerIds = data.getAll('globalReachLocationIds').map(String).filter((peerId) => peerId && peerId !== id)
          const value = {
            id,
            name,
            ...(customLabel ? { label: customLabel } : {}),
            ...(peeringLoc ? { peeringLocation: peeringLoc } : {}),
            sku: skuVal,
            ...(grEnabled ? { globalReachEnabled: true } : {}),
            ...(grPeerIds.length ? { globalReachLocationIds: grPeerIds } : {}),
          }
          if (index < 0) next.erLocations.push(value)
          else next.erLocations[index] = value
          for (const other of next.erLocations) {
            if (other.id === id) continue
            const existing = new Set(other.globalReachLocationIds ?? [])
            if (grPeerIds.includes(other.id)) existing.add(id)
            else existing.delete(id)
            if (existing.size) other.globalReachLocationIds = [...existing]
            else delete other.globalReachLocationIds
          }
        } else if (request.kind === 'erLink') {
          const value = { id, name, locationId: text('location'), enabled: data.has('enabled'),
            ...(erEndpoint === 'hub' ? { hubId: text('endpoint'), ...(data.has('propagateDefaultRoute') ? { propagateDefaultRoute: true } : {}) } : { siteId: text('endpoint') }),
            learnSiteRoutes: erEndpoint === 'site' && data.has('learnSiteRoutes') }
          next.erLinks ??= []
          const index = next.erLinks.findIndex((link) => link.id === id)
          if (index < 0) next.erLinks.push(value)
          else next.erLinks[index] = value
        } else {
          const policy = (direction: string) => ({
            prefixes: prefixes(text(`${direction}Prefixes`)), prepend: parseAsPath(text(`${direction}Prepend`)),
            receivePrepend: parseAsPath(text(`${direction}Receive`)),
          })
          const value = { id, name, a: text('a'), b: text('b'), enabled: data.has('enabled'), aToB: policy('aToB'), bToA: policy('bToA') }
          if (link) next.siteLinks[next.siteLinks.findIndex((l) => l.id === id)] = value
          else next.siteLinks.push(value)
        }
      }
      applyRoutingIntentEdit(topology, next)
      onSave(validateTopology(next), savedSelection)
    } catch (error) { setError(error instanceof Error ? error.message : 'Invalid input.') }
  })
  const hubOptions = topology.hubs.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)
  const siteOptions = topology.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)
  const transport = <Field title={t("Transport")}><select name="transport" value={transportValue} onChange={(event) => setTransportValue(event.target.value as Transport)}>{Object.entries(transportLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></Field>
  const removedSpokes = topology.spokes.filter((s) => s.hubId === request.id).length
  const removedConnections = topology.connections.filter((c) => request.kind === 'hub' ? c.hubId === request.id : c.siteId === request.id).length
  const removedPeers = topology.siteLinks.filter((l) => l.a === request.id || l.b === request.id).length

  return <CanvasOverlay title={title} className="object-editor" onClose={onClose}>
    <form onSubmit={save} data-configuration-scope data-configuration-pending={dirty} onChange={() => setDirty(true)}>
      {!request.deleting && <Suspense fallback={null}><ConfigurationEditStatus form /></Suspense>}
      {request.deleting ? <>
        <p>{t("Delete")} <strong>{item?.name}</strong>{t("? This cannot be undone. Save first if you need a file or cloud backup.")}</p>
        {request.kind === 'hub' && <p>{t('This also removes {0} attached spoke{1} and {2} connection{3}. On-premises sites are kept.', removedSpokes, removedSpokes === 1 ? '' : 's', removedConnections, removedConnections === 1 ? '' : 's')}</p>}
        {request.kind === 'site' && <p>{t('This also removes {0} hub connection{1} and {2} on-premises link{3}.', removedConnections, removedConnections === 1 ? '' : 's', removedPeers, removedPeers === 1 ? '' : 's')}</p>}
        {(request.kind === 'hub' || request.kind === 'site' || request.kind === 'erLocation') && <p>{t("Attached ER connections are also removed; the other endpoints are kept.")}</p>}
      </> : <>
        <Field title={t("Name")}><input name="name" required maxLength={120} defaultValue={item?.name ?? (isSpokeNva && hostSpoke ? `${hostSpoke.name} NVA` : '')} autoFocus /></Field>
        {request.kind === 'wan' && <>
          <p>{t('Standard VWAN. Membership provides backbone connectivity, not a packet-processing hop.')}</p>
          <label className="checkbox-field"><input name="wanBranchTransit" type="checkbox" defaultChecked={(topology.wans?.find(wan => wan.id === request.id)?.allowBranchToBranchTraffic ?? topology.allowBranchToBranchTraffic) !== false} />{t('Allow branch-to-branch traffic')}</label>
          <p>{t('Member hubs')}: {topology.hubs.filter(member => hubWanId(member) === request.id).map(member => member.name).join(', ') || t('None')}</p>
        </>}
        {(request.kind === 'hub' || request.kind === 'spoke' || request.kind === 'site' || request.kind === 'erLocation') && (
          <InspectorSection title={t('Node labels and annotations')} summary={diagramLabel || t('Optional diagram labels')} initialOpen={!!diagramLabel}>
            <Field title={t("Diagram label (optional)")}><input name="label" maxLength={120} defaultValue={diagramLabel ?? ''} placeholder={t("Optional note displayed on diagram node")} /></Field>
          </InspectorSection>
        )}
        {request.kind === 'erLocation' && <>
          <Field title={t("Peering location (Microsoft catalog)")}>
            <select name="peeringLocation" defaultValue={erLocation?.peeringLocation ?? erLocation?.name ?? ''}>
              <option value="">{t("Custom / match by name")}</option>
              {ER_PEERING_LOCATIONS_CATALOG.map((entry) => (
                <option key={entry.name} value={entry.name}>{entry.name} ({entry.geopoliticalRegion} · {entry.facility})</option>
              ))}
            </select>
          </Field>
          <Field title={t("ExpressRoute SKU")}>
            <select name="sku" defaultValue={erLocation?.sku ?? 'Standard'}>
              <option value="Local">{t("Local (ER Local Azure region only)")}</option>
              <option value="Standard">{t("Standard (same geopolitical region)")}</option>
              <option value="Premium">{t("Premium (global connectivity)")}</option>
            </select>
          </Field>
          {onOpenErLocationInfo && (
            <button type="button" onClick={() => onOpenErLocationInfo(erLocation?.peeringLocation ?? erLocation?.name, erLocation?.sku ?? 'Standard', undefined, erLocation?.id)}>
              {t("Show ER Location Info")}
            </button>
          )}
          <fieldset>
            <legend>{t("ExpressRoute Global Reach")}</legend>
            <label className="checkbox-field">
              <input type="checkbox" name="globalReachEnabled" defaultChecked={erLocation?.globalReachEnabled ?? false} />
              {t("Enable Global Reach between circuits at this ER location")}
            </label>
            {(topology.erLocations ?? []).filter((other) => other.id !== request.id).length > 0 && (
              <>
                <p className="muted">{t("Cross-location Global Reach peers (links on-premises sites across MSEE ASN 12076):")}</p>
                {(topology.erLocations ?? []).filter((other) => other.id !== request.id).map((other) => {
                  const checked = Boolean(
                    (erLocation?.globalReachLocationIds ?? []).includes(other.id) ||
                    (request.id && (other.globalReachLocationIds ?? []).includes(request.id))
                  )
                  return (
                    <label key={other.id} className="checkbox-field">
                      <input type="checkbox" name="globalReachLocationIds" value={other.id} defaultChecked={checked} />
                      {other.name} ({other.sku ?? 'Standard'})
                    </label>
                  )
                })}
              </>
            )}
          </fieldset>
          <p className="muted">{t("An ExpressRoute peering location groups site circuit attachments and their hub connections. Local/Standard/Premium SKU regional reachability and Global Reach (MSEE ASN 12076) are simulated.")}</p>
        </>}
        {request.kind === 'erLink' && <>
          <Field title={t("ER location")}><select name="location" required value={selectedErLocationId} onChange={(e) => setSelectedErLocationId(e.target.value)}>{topology.erLocations?.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.sku ?? 'Standard'})</option>)}</select></Field>
          <Field title={t("Endpoint type")}><select value={erEndpoint} onChange={(event) => setErEndpoint(event.target.value as 'hub' | 'site')}><option value="hub">{t("Virtual WAN hub")}</option><option value="site">{t("On-premises site")}</option></select></Field>
          <Field title={erEndpoint === 'hub' ? t("Hub") : t("On-premises site")}>
            {erEndpoint === 'hub' ? (
              <select key="hub" name="endpoint" required value={selectedErHubId} onChange={(e) => setSelectedErHubId(e.target.value)}>{hubOptions}</select>
            ) : (
              <select key="site" name="endpoint" required defaultValue={erLink?.siteId ?? request.siteId ?? topology.sites[0]?.id}>{siteOptions}</select>
            )}
          </Field>
          {erEndpoint === 'hub' && (() => {
            const loc = topology.erLocations?.find((l) => l.id === selectedErLocationId)
            const targetHub = topology.hubs.find((h) => h.id === selectedErHubId)
            if (!loc || !targetHub) return null
            const compat = evaluateErSkuRegionalCompatibility(loc.sku ?? 'Standard', loc.peeringLocation ?? loc.name, targetHub.region)
            return !compat.allowed ? <p role="alert" className="notice error">{compat.reason}</p> : null
          })()}
          {onOpenErLocationInfo && (() => {
            const loc = topology.erLocations?.find((l) => l.id === selectedErLocationId)
            const targetHub = erEndpoint === 'hub' ? topology.hubs.find((h) => h.id === selectedErHubId) : undefined
            return (
              <button type="button" onClick={() => onOpenErLocationInfo(loc?.peeringLocation ?? loc?.name, loc?.sku ?? 'Standard', targetHub?.region, loc?.id)}>
                {t("Show ER Location Info")}
              </button>
            )
          })()}
          <label className="checkbox-field"><input type="checkbox" name="enabled" defaultChecked={erLink?.enabled ?? true} />{t("Connection enabled")}</label>
          {erEndpoint === 'site' ? <>
            <label className="checkbox-field"><input type="checkbox" name="learnSiteRoutes" defaultChecked={erLink?.learnSiteRoutes ?? true} />{t("Advertise site-originated and learned routes")}</label>
            <p className="muted">{t("Provider ASN 12076 is added automatically. Each site attachment represents an independent private-peering circuit; other ER circuits are not advertised to it.")}</p>
          </> : <>
            <label className="checkbox-field"><input type="checkbox" name="propagateDefaultRoute" defaultChecked={erLink?.propagateDefaultRoute ?? false} />{t("Propagate default route (0.0.0.0/0)")}</label>
            <p className="muted">{t("This attachment imports site advertisements from the location and exports selected Azure, VPN and NVA routes. ER-learned routes and default routes are not exported unless default-route propagation is enabled. Configure advertisements on site attachments and route maps on the hub/site.")}</p>
          </>}
        </>}
        {request.kind === 'p2sClient' && <>
          <Field title={t('P2S gateway')}><select aria-label={t('P2S gateway')} value={clientGatewayId} onChange={event => setClientGatewayId(event.target.value)} required>{topology.p2sGateways?.map(gateway => <option key={gateway.id} value={gateway.id}>{gateway.name}</option>)}</select></Field>
          <Field title={t('P2S connection configuration')}><select key={clientGatewayId} name="p2sConfig" required defaultValue={p2sClient?.configurationId}>{clientGateway?.configurations.map(config => <option key={config.id} value={config.id}>{config.name}</option>)}</select></Field>
          <Field title={t('Assigned client IPv4')}><input name="p2sAddress" required defaultValue={p2sClient?.address ?? ''} /></Field>
          <label className="checkbox-field"><input name="p2sConnected" type="checkbox" defaultChecked={p2sClient?.connected ?? true} />{t('Declared connected client')}</label>
          <Field title={t('Client route evidence')}><select value={clientRouteStatus} onChange={event => setClientRouteStatus(event.target.value as typeof clientRouteStatus)}>
            <option value="predicted">{t('Predicted from hub routes (assumption)')}</option><option value="configured">{t('Manually declared installed routes')}</option><option value="observed">{t('Observed installed routes')}</option><option value="unknown">{t('Unknown / not assessed')}</option>
          </select></Field>
          {clientRouteStatus !== 'predicted' && <Field title={t('Client installed IPv4 routes')}><textarea name="p2sRoutes" defaultValue={p2sClient?.routes.prefixes.join(', ') ?? ''} /></Field>}
          {clientRouteStatus === 'observed' && <Field title={t('Client route capture timestamp')}><input name="p2sCapturedAt" required defaultValue={p2sClient?.routes.capturedAt ?? ''} placeholder="2026-11-30T12:00:00Z" /></Field>}
          <p className="muted">{t('Select the connected hub explicitly. Profiles, authentication, geographic selection and OS route metrics are not simulated.')}</p>
        </>}
        {request.kind === 'hub' && <>
          <Suspense fallback={null}><P2sGatewayEditor hubId={hub?.id ?? hubStatic.id} gateway={p2sGateway} onChange={gateway => { setDirty(true); setP2sGateway(gateway) }} /></Suspense>
          {wans.length > 0 ? <Field title={t('Virtual WAN scope')}><select name="wan" required value={selectedWanId} onChange={event => { setSelectedWanId(event.target.value); setMoveConfirmed(false) }}>
            <option value="" disabled>{t('Select a VWAN')}</option>{wans.map(wan => <option key={wan.id} value={wan.id}>{wan.name}</option>)}</select></Field>
            : <p>{t('Creating this hub also creates its first VWAN.')}</p>}
          {movingWan && <fieldset><legend>{t('VWAN membership change')}</legend>
            <p>{t('Previous backbone peers')}: {wanPeers(hubWanId(hub!))}</p>
            <p>{t('New backbone peers')}: {wanPeers(selectedWanId)}</p>
            <p>{t('Dependent spoke, branch and P2S routes will be recalculated. This is a simulator design edit, not an Azure resource move.')}</p>
            {!!topology.interWanVpns?.some(vpn => vpn.aHubId === hub!.id || vpn.bHubId === hub!.id) && <p>{t('This hub has an inter-WAN VPN declaration. A move placing both endpoints in one VWAN is rejected.')}</p>}
            <label className="checkbox-field"><input type="checkbox" checked={moveConfirmed} onChange={event => setMoveConfirmed(event.target.checked)} required />{t('Confirm VWAN membership change')}</label>
          </fieldset>}
          {topology.interWanVpns?.filter((vpn) => [vpn.aHubId, vpn.bHubId].includes(request.id ?? '')).map((vpn) => <fieldset key={vpn.id}>
            <legend>Inter-WAN S2S VPN: {vpn.name}</legend>
            <p>A: {topology.hubs.find((entry) => entry.id === vpn.aHubId)?.name} → B: {topology.hubs.find((entry) => entry.id === vpn.bHubId)?.name}</p>
            <label className="checkbox-field"><input type="checkbox" name={`vpn-enabled-${vpn.id}`} defaultChecked={vpn.enabled} />S2S tunnel enabled</label>
            <Field title="VPN model provenance"><select name={`vpn-status-${vpn.id}`} aria-label="VPN model provenance" defaultValue={vpn.status}><option value="configured">Manually configured assumptions</option><option value="unknown">Unknown / not assessed</option></select></Field>
            <Field title="A to B IPv4 export prefixes"><input name={`vpn-a-${vpn.id}`} aria-label="A to B IPv4 export prefixes" defaultValue={vpn.aToB.join(', ')} /></Field>
            <Field title="B to A IPv4 export prefixes"><input name={`vpn-b-${vpn.id}`} aria-label="B to A IPv4 export prefixes" defaultValue={vpn.bToA.join(', ')} /></Field>
            <p className="muted">{t('Exports selected Default-table routes contained in these prefixes. Empty means no export. P2S forwarding requires explicit clients and client routes. Authentication and managed-gateway BGP sessions are not assessed.')}</p>
          </fieldset>)}
          <Field title={t("Region")}><AzureRegionSelect name="region" required={!hub} defaultValue={hub?.region ?? ''} /></Field>
          <Field title={t("Routing preference")}><select name="preference" defaultValue={hub?.preference ?? 'ExpressRoute'}>{Object.entries(preferenceLabels).map(([value, name]) => <option key={value} value={value}>{t(name)}</option>)}</select></Field>
          <ErHubLearningSettings value={{ ...hubErLearning, erRouteLearningStatus: hub?.erRouteLearningStatus }}
            onChange={(patch) => { setDirty(true); setHubErLearning((current) => ({ ...current, ...patch })) }} />
          <p className="muted">{t('Standalone VWAN mode has no standalone VNet gateways; this setting is retained for fidelity but does not filter hub-to-hub or on-premises routes.')}</p>
          <InspectorSection title={t('Routing intent')} summary={hubIntentSummary || t('No routing intent policies')} initialOpen={!!hubIntentSummary}>
            <label className="checkbox-field"><input type="checkbox" name="privateIntent" aria-label={t("Private traffic routing intent")} checked={hubIntent.private}
              onChange={(event) => setHubIntent({ ...hubIntent, private: event.target.checked })} />{t("Private traffic via Azure Firewall")}</label>
            <label className="checkbox-field"><input type="checkbox" name="internetIntent" aria-label={t("Internet traffic routing intent")} checked={hubIntent.internet}
              onChange={(event) => setHubIntent({ ...hubIntent, internet: event.target.checked })} />{t("Internet traffic via Azure Firewall")}</label>
            <Field title={t("Additional private traffic prefixes")}><input name="privatePrefixes" defaultValue={hub?.routingIntent.privatePrefixes.join(', ') ?? ''} placeholder="100.64.0.0/10" /></Field>
            <p className="muted">{t("RFC1918 prefixes are included automatically with private intent. Firewall nodes and route views update when you save.")}</p>
          </InspectorSection>
          <RoutingIntentNotice hub={{ ...hubStatic, name: hub?.name ?? '', routingIntent: hubIntent }} />
          <Suspense fallback={null}><HubStaticRoutesEditor hub={{ ...hubStatic, routingIntent: hubIntent }} focusFirewall={request.focusFirewall} onChange={(owner) => {
            setDirty(true)
            setHubStatic({ id: owner.id, firewall: owner.firewall, routeTables: owner.routeTables })
          }} /></Suspense>
        </>}
        {request.kind === 'spoke' && <Field title={t("Hub")}><select name="hub" value={selectedSpokeHubId} onChange={(e) => setSelectedSpokeHubId(e.target.value)}>{hubOptions}<option value="">{t("None (standalone / behind spoke NVA)")}</option></select></Field>}
        {request.kind === 'connection' && transportValue !== 'SpokeNVA' && <Field title={t("Hub")}><select name="hub" required defaultValue={connection?.hubId ?? request.hubId ?? topology.hubs[0]?.id}>{hubOptions}</select></Field>}
        {request.kind === 'spoke' && <>
          <Field title="Azure region (failure domain)"><input name="region" maxLength={120} defaultValue={spoke?.region ?? ''} placeholder="West Europe" /></Field>
          <p className="muted">Region is explicit, not inferred from hub attachment or ER location. Missing or unrecognized regions are unassessed in failure analysis.</p>
          <Field title={t("Prefixes")}><input name="prefixes" required defaultValue={spoke?.prefixes.join(', ') ?? ''} placeholder="10.50.0.0/16" /></Field>
          <InspectorSection title={t('Routing options')} summary={spokeRoutingSummary || t('No optional routing settings')} initialOpen={!!spokeRoutingSummary}>
            <VnetCommunityEditor value={spoke?.bgpCommunities} formField />
            {selectedSpokeHubId && <label className="checkbox-field"><input key={selectedSpokeHubId} type="checkbox" name="propagateDefaultRoute" defaultChecked={spokeDefaultRoute} />{t("Propagate default route (0.0.0.0/0)")}</label>}
          </InspectorSection>
          <p className="muted">{t('Virtual WAN stores VNet communities but does not propagate them.')}</p>
          {(nvaSpokes.length > 0 || !spoke || spoke.hubId) && <InspectorSection title={t('NVA connectivity')}
            summary={t('{0} configured NVA connections', nvaConnectionCount)} initialOpen={nvaConnectionCount > 0}>
            {nvaSpokes.length > 0 && <fieldset><legend>{t("Connected NVA spokes")}</legend>
              <p className="muted">{t("Attach this VNet behind one or more spoke BGP NVAs so those NVAs advertise its prefixes to Virtual WAN.")}</p>
              {nvaSpokes.map((nvaSpoke) => <label key={nvaSpoke.id} className="checkbox-field"><input type="checkbox" name="nvaSpokeIds" value={nvaSpoke.id} defaultChecked={spoke?.nvaSpokeIds?.includes(nvaSpoke.id) || request.nvaSpokeId === nvaSpoke.id} />{nvaSpoke.name} ({nvaSpoke.prefixes.join(', ')})</label>)}
            </fieldset>}
            {(!spoke || spoke.hubId) && <fieldset><legend>{t("BGP NVAs in this spoke")}</legend><p className="muted">{t("VNet address spaces remain system routes. Add an NVA to exchange downstream VNet or site prefixes with the hub over BGP; this is separate from integrated SD-WAN.")}</p>
              {spoke && <><p>{t("{0} configured BGP peers", topology.connections.filter((connection) => connection.spokeId === spoke.id).length)}</p><button type="button" onClick={() => onAddNva(spoke.id)}>{topology.connections.some((connection) => connection.spokeId === spoke.id && connection.transport === 'SpokeNVA') ? t("Configure BGP NVA") : t("Add BGP NVA")}</button><p className="muted">{t("Save spoke changes before adding an NVA.")}</p></>}
              {!spoke && <p className="muted">{t("Create the spoke first, then use Add BGP NVA from its menu or editor.")}</p>}
            </fieldset>}
          </InspectorSection>}
        </>}
        {request.kind === 'site' && isSpokeNva && <>
          <Field title={t("NVA ASN")}><input name="asn" type="number" required min={1} max={65534} defaultValue={site?.asn ?? 65001} /></Field>
          <fieldset><legend>{t("Spoke NVA BGP peering")}</legend>
            <Field title={t("Hosting spoke")}><select name="spoke" required value={selectedHostSpokeId} onChange={(e) => setSelectedHostSpokeId(e.target.value)}>{topology.spokes.filter((s) => Boolean(s.hubId)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field title={t("NVA BGP interface IPv4")}><input name="peerIp" defaultValue={existingNvaConn?.peerIp ?? inferredPeerIp} placeholder={inferredPeerIp || '10.50.0.4'} /></Field>
            <label className="checkbox-field"><input type="checkbox" name="propagateDefaultRoute" defaultChecked={existingNvaConn ? Boolean(existingNvaConn.propagateDefaultRoute || hostSpoke?.propagateDefaultRoute) : true} />{t("Propagate default route (0.0.0.0/0)")}</label>
            <p className="muted">{t("Optional — automatically inferred from the hosting spoke's range ({0}) if left blank. Must be an IPv4 address inside the hosting spoke.", inferredPeerIp || '.4')}</p>
            <p className="muted">{t("Use a public or private 2-byte NVA ASN, excluding Azure/IANA reserved ASNs. One logical peer represents identical advertisements to both hub router IPs (AS65515).")}</p>
            <a href="https://learn.microsoft.com/azure/virtual-wan/scenario-bgp-peering-hub#benefits-and-considerations" target="_blank" rel="noreferrer">{t("Microsoft spoke NVA BGP requirements")}</a>
          </fieldset>
          <fieldset><legend>{t("Attached downstream networks")}</legend>
            <p className="muted">{t("This NVA automatically advertises any attached downstream Azure VNets and on-premises sites over BGP to the Virtual WAN hub.")}</p>
            {topology.spokes.filter((s) => s.id !== selectedHostSpokeId).map((s) => <label key={s.id} className="checkbox-field"><input type="checkbox" name="downstreamVnets" value={s.id} defaultChecked={Boolean(selectedHostSpokeId && s.nvaSpokeIds?.includes(selectedHostSpokeId))} />{t("Azure VNet:")} {s.name} ({s.prefixes.join(', ')})</label>)}
            {topology.sites.filter((s) => s.id !== request.id && !topology.connections.some((c) => c.transport === 'SpokeNVA' && c.siteId === s.id)).map((s) => <label key={s.id} className="checkbox-field"><input type="checkbox" name="downstreamSites" value={s.id} defaultChecked={Boolean(site && topology.siteLinks.some((l) => (l.a === site.id && l.b === s.id) || (l.b === site.id && l.a === s.id)))} />{t("On-premises site:")} {s.name} (AS{s.asn}{s.prefixes.length ? ` · ${s.prefixes.join(', ')}` : ''})</label>)}
          </fieldset>
        </>}
        {request.kind === 'site' && !isSpokeNva && <>
          <Field title={t("Site ASN")}><input name="asn" type="number" required min={1} max={4294967294} defaultValue={site?.asn ?? 65001} /></Field>
          <Field title={t("Originated prefix")}><input name="prefix" defaultValue={site?.prefixes.join(', ') ?? ''} placeholder="10.80.0.0/16, 10.81.0.0/16" /></Field>
          <p className="muted">{t("One or more optional comma-separated IPv4 networks for this site. Leave blank for a transit-only site or explicit connection advertisements.")}</p>
          {connectedSite && <>
            <p className="muted">{t("A connection to")} {topology.hubs.find((h) => h.id === request.hubId)?.name}  {t("is created with site-prefix advertisements enabled.")}</p>
            <Field title={t("Connection name")}><input name="connectionName" maxLength={120} placeholder={t("Defaults to site name + connection")} /></Field>{transport}
          </>}
          {nvaSpokes.length > 0 && <fieldset><legend>{t("Connected NVA spokes")}</legend>
            <p className="muted">{t("Link this on-premises site to one or more spoke BGP NVAs so they exchange BGP routes with it.")}</p>
            {nvaSpokes.map((nvaSpoke) => {
              const peerSiteId = topology.connections.find((c) => c.transport === 'SpokeNVA' && c.spokeId === nvaSpoke.id)?.siteId
              const linked = Boolean(site && peerSiteId && topology.siteLinks.some((l) => (l.a === site.id && l.b === peerSiteId) || (l.b === site.id && l.a === peerSiteId)))
              return <label key={nvaSpoke.id} className="checkbox-field"><input type="checkbox" name="nvaSpokeIds" value={nvaSpoke.id} defaultChecked={linked || request.nvaSpokeId === nvaSpoke.id} />{nvaSpoke.name}</label>
            })}
          </fieldset>}
        </>}
        {request.kind === 'connection' && <>
          <div className="connection-configuration">
          <Field title={t("On-premises site")}><select name="site" required defaultValue={connection?.siteId ?? request.siteId ?? topology.sites[0]?.id}>{siteOptions}</select></Field>{transport}
          <label className="checkbox-field"><input type="checkbox" name="enabled" defaultChecked={connection?.enabled ?? true} />{t("Connection enabled")}</label>
          <label className="checkbox-field"><input type="checkbox" name="learnSiteRoutes" defaultChecked={connection?.learnSiteRoutes ?? true} />{t("Advertise site-originated and learned routes")}</label>
          <label className="checkbox-field"><input key={connection ? connection.id : transportValue} type="checkbox" name="propagateDefaultRoute" defaultChecked={connection ? connection.propagateDefaultRoute ?? false : transportValue !== 'ExpressRoute'} />{t("Propagate default route (0.0.0.0/0)")}</label>
          <p className="muted">{t("Advertisements are preserved. Route maps belong to the attached hub and site. Unassign their policies before retargeting a connection or making an incompatible transport change.")}</p>
          </div>
          <p className="muted">{t("Use Route maps on either endpoint to configure inbound/outbound policies for this connection.")}</p>
          <p className="muted">{t("Configure VPN static prefixes through Static routing on the site or hub. Remove or reassign site static routes before changing this VPN connection's site or transport.")}</p>
        </>}
        {transportValue === 'SpokeNVA' && request.kind === 'connection' && <fieldset><legend>{t("Spoke NVA BGP peering")}</legend>
          <Field title={t("Hosting spoke")}><select name="spoke" required defaultValue={connection?.spokeId ?? request.spokeId ?? topology.spokes[0]?.id}>{topology.spokes.filter((s) => Boolean(s.hubId)).map((spoke) => <option key={spoke.id} value={spoke.id}>{spoke.name}</option>)}</select></Field>
          <Field title={t("NVA BGP interface IPv4")}><input name="peerIp" defaultValue={connection?.peerIp ?? ''} placeholder="10.50.0.4" /></Field>
          <p className="muted">{t("Use a public or private 2-byte NVA ASN, excluding Azure/IANA reserved ASNs. The peer must be an actual NVA NIC IP in this directly attached spoke, not a loopback. One logical peer represents identical advertisements to both hub router IPs (AS65515); the app does not configure live BGP sessions.")}</p>
          <p className="muted">{t("NVA advertisements start with the NVA ASN. Add owned downstream sites or VNets to model delivery and return routing. Association, propagation and hub route maps are inherited from the hosting VNet connection; branch exchange follows the WAN setting.")}</p>
          <a href="https://learn.microsoft.com/azure/virtual-wan/scenario-bgp-peering-hub#benefits-and-considerations" target="_blank" rel="noreferrer">{t("Microsoft spoke NVA BGP requirements")}</a>
        </fieldset>}
        {item && (request.kind === 'hub' || request.kind === 'site') && <fieldset><legend>{t("Connection route maps")}</legend>
          <p>{t("Inbound/outbound policies belong to this router and are assigned per connection. Save any configuration changes before opening its policies.")}</p>
          <button type="button" onClick={() => onRouteMaps({ kind: request.kind as RouterSelection['kind'], id: item.id })}>{t("Configure route maps")}</button>
        </fieldset>}
        {item && (request.kind === 'hub' || request.kind === 'site') && <fieldset><legend>{t("S2S VPN static routing")}</legend>
          <p>{t("VPN static prefixes belong to the site and are associated with its VPN connections. Save configuration changes before opening static routing.")}</p>
          <button type="button" onClick={() => onStaticRouting({ kind: request.kind as RouterSelection['kind'], id: item.id })}>{t("Configure static routing")}</button>
        </fieldset>}
        {request.kind === 'siteLink' && <>
          <Field title={t("Site A")}><select name="a" required defaultValue={link?.a ?? request.siteId ?? topology.sites[0]?.id}>{siteOptions}</select></Field>
          <Field title={t("Site B")}><select name="b" required defaultValue={link?.b ?? topology.sites.find((s) => s.id !== (request.siteId ?? topology.sites[0]?.id))?.id}>{siteOptions}</select></Field>
          <label className="checkbox-field"><input type="checkbox" name="enabled" defaultChecked={link?.enabled ?? true} />{t("Link enabled")}</label>
          {(['aToB', 'bToA'] as const).map((direction) => <fieldset key={direction}><legend>{direction === 'aToB' ? t("Site A to Site B") : t("Site B to Site A")}</legend>
            <Field title={t("{0} export prefixes", t(direction))}><input name={`${direction}Prefixes`} defaultValue={link?.[direction].prefixes.join(', ') || '*'} /></Field>
            <Field title={t("{0} outbound prepend ASNs", t(direction))}><input name={`${direction}Prepend`} defaultValue={link?.[direction].prepend.join(' ') ?? ''} /></Field>
            <Field title={t("{0} inbound prepend ASNs", t(direction))}><input name={`${direction}Receive`} defaultValue={link?.[direction].receivePrepend?.join(' ') ?? ''} /></Field>
          </fieldset>)}
        </>}
      </>}
      {error && <p role="alert" className="notice error">{localizeDiagnostic(error)}</p>}
      <div className="row dialog-actions"><button type="button" onClick={onClose}>{t("Cancel")}</button><button className={request.deleting ? 'danger' : 'primary'}>{request.deleting ? t("Confirm deletion") : item ? t("Save changes") : t("Create object")}</button></div>
    </form>
  </CanvasOverlay>
}
