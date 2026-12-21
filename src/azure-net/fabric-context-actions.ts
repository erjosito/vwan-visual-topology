import { t } from '../i18n'
import type { VirtualWan } from '../model'
import type { ContextAction } from '../TopologyContextMenu'
import type { AzRouteMapSelection, AzSelectedEntity } from './AzureNetDiagram'
import type { AzEndpointOption } from './endpoints'
import type { AzErCircuitSku, AzNetTopology } from './model'

interface FabricContextBindings {
  topology: AzNetTopology
  wanScopes: VirtualWan[]
  setSelected: (entity: AzSelectedEntity) => boolean
  setActiveTab: (tab: 'editor' | null) => void
  addVwanHub: (x?: number, y?: number, wanId?: string) => void
  removeWan: (id: string) => void
  openRoutingMatrix: (wanId: string) => void
  openHubConnections: (id: string, focusFirewall?: boolean) => void
  setCapabilitiesHubId: (id: string) => void
  attachVnetToHub: (vnetId: string, hubId: string) => void
  setRouteMapInspection: (selection: AzRouteMapSelection | undefined) => void
  setRouteMapSiteId: (id: string | undefined) => void
  setRouteMapArsId: (id: string | undefined) => void
  setRouteMapHubId: (id: string | undefined) => void
  inspectRoutes: (entity: AzSelectedEntity) => void
  commitTopology: (mutate: (draft: AzNetTopology) => void) => boolean
  setErLocationModalState: (state: {
    open: boolean; hasOpened?: boolean; targetLocationId?: string; locationName?: string; sku?: AzErCircuitSku
  }) => void
  deleteErLocationById: (id: string) => void
  deleteSiteById: (id: string) => void
  pathContextActions: (anchors: AzEndpointOption[]) => ContextAction[]
  endpointOptions: AzEndpointOption[]
}

export function fabricContextMenuSpec({
  topology, wanScopes, setSelected, setActiveTab, addVwanHub, removeWan, openHubConnections, openRoutingMatrix,
  setCapabilitiesHubId, attachVnetToHub, setRouteMapInspection, setRouteMapSiteId,
  setRouteMapArsId, setRouteMapHubId, inspectRoutes, commitTopology, setErLocationModalState,
  deleteErLocationById, deleteSiteById, pathContextActions, endpointOptions,
}: FabricContextBindings, target: AzSelectedEntity | { kind: 'canvas'; svgX: number; svgY: number }): {
  title: string; actions: ContextAction[]
} | null {
  if (target.kind === 'wan') {
    const wan = wanScopes.find((entry) => entry.id === target.wanId)
    if (!wan) return null
    return { title: wan.name, actions: [
      { label: t('Association and propagation'), menuGroup: 'inspect', onSelect: () => openRoutingMatrix(wan.id) },
      { label: t('Configure Virtual WAN'), onSelect: () => { if (setSelected(target)) setActiveTab('editor') } },
      { label: t('Add hub to this WAN'), onSelect: () => addVwanHub(undefined, undefined, wan.id) },
      { label: t('Delete Virtual WAN'), danger: true, onSelect: () => removeWan(wan.id) },
    ] }
  }
  if (target.kind === 'vwan-hub') {
    const hub = topology.vwanHubs.find((h) => h.id === target.hubId)
    if (!hub) return null
    return {
      title: `Virtual WAN Hub · ${hub.name}`,
      actions: [
        { label: t('Configure virtual hub'), onSelect: () => openHubConnections(hub.id) },
        ...(hub.wanId && topology.wans?.length === 2 && !topology.interWanVpns?.length
          && topology.vwanHubs.some((other) => other.wanId && other.wanId !== hub.wanId) ? [{
          label: t('Create inter-WAN VPN'), children: topology.vwanHubs.filter((other) => other.wanId && other.wanId !== hub.wanId).map((other) => ({
            label: other.name, onSelect: () => {
              const id = `interwan-${crypto.randomUUID()}`
              if (commitTopology((draft) => {
                draft.interWanVpns = [{ id, name: `${hub.name} / ${other.name}`, aHubId: hub.id, bHubId: other.id,
                  enabled: true, status: 'configured', aToB: [], bToA: [] }]
              }) && setSelected({ kind: 'inter-wan-vpn', linkId: id })) setActiveTab('editor')
            },
          })),
        }] : []),
        { label: t(hub.firewall ? 'Configure Azure Firewall' : 'Add Azure Firewall'), onSelect: () => openHubConnections(hub.id, true) },
        { label: t('Gateway capabilities (modeled)'), onSelect: () => setCapabilitiesHubId(hub.id) },
        {
          label: t('Connect to spoke'), allowDisabledChildren: true,
          children: topology.vnets.length ? topology.vnets.map((vnet) => ({
            label: vnet.vwanHubAttachment
              ? t('{0} (connected to {1})', vnet.name, topology.vwanHubs.find((entry) => entry.id === vnet.vwanHubAttachment!.hubId)?.name ?? vnet.vwanHubAttachment.hubId)
              : vnet.name,
            disabled: !!vnet.vwanHubAttachment && vnet.vwanHubAttachment.hubId !== hub.id,
            onSelect: () => { if (!vnet.vwanHubAttachment) attachVnetToHub(vnet.id, hub.id) },
          })) : [{ label: t('No VNets. Add a VNet first.'), disabled: true }],
        },
        {
          label: t('Edit Hub Route Maps'),
          onSelect: () => { setActiveTab(null); setRouteMapInspection(undefined); setRouteMapSiteId(undefined); setRouteMapArsId(undefined); setRouteMapHubId(hub.id) },
        },
        {
          label: t('Inspect Virtual WAN Hub BGP table'),
          menuGroup: 'inspect',
          onSelect: () => {
            inspectRoutes({ kind: 'vwan-hub', hubId: hub.id })
          },
        },
        {
          label: hub.routingIntent.private
            ? 'Disable Private Traffic Routing Intent'
            : 'Enable Private Traffic Routing Intent',
          onSelect: () => {
            commitTopology((draft) => {
              const h = draft.vwanHubs.find((x) => x.id === hub.id)
              if (h) h.routingIntent.private = !h.routingIntent.private
            })
          },
        },
        {
          label: hub.routingIntent.internet
            ? 'Disable Internet Traffic Routing Intent'
            : 'Enable Internet Traffic Routing Intent',
          onSelect: () => {
            commitTopology((draft) => {
              const h = draft.vwanHubs.find((x) => x.id === hub.id)
              if (h) h.routingIntent.internet = !h.routingIntent.internet
            })
          },
        },
        {
          label: 'Set Hub Routing Preference',
          children: (['ExpressRoute', 'VPN', 'ASPath'] as const).map((pref) => ({
            label: `${pref}${hub.preference === pref ? ' (Current)' : ''}`,
            onSelect: () => {
              commitTopology((draft) => {
                const h = draft.vwanHubs.find((x) => x.id === hub.id)
                if (h) h.preference = pref
              })
            },
          })),
        },
        {
          label: 'Delete Virtual WAN Hub',
          danger: true,
          onSelect: () => {
            commitTopology((draft) => {
              draft.vwanHubs = draft.vwanHubs.filter((h) => h.id !== hub.id)
              if (draft.interWanVpns) draft.interWanVpns = draft.interWanVpns.filter((link) => link.aHubId !== hub.id && link.bHubId !== hub.id)
              draft.erLinks = draft.erLinks.filter((l) => !(l.targetKind === 'vwan-hub' && l.targetId === hub.id))
              draft.vpnConnections = draft.vpnConnections.filter((c) => !(c.targetKind === 'vwan-hub' && c.targetId === hub.id))
              for (const vnet of draft.vnets) {
                if (vnet.vwanHubAttachment?.hubId === hub.id) vnet.vwanHubAttachment = undefined
              }
            })
          },
        },
      ],
    }
  }
  if (target.kind === 'inter-wan-vpn') {
    const vpn = topology.interWanVpns?.find((link) => link.id === target.linkId)
    if (!vpn) return null
    return { title: vpn.name, actions: [
      { label: t('Configure inter-WAN VPN'), onSelect: () => { if (setSelected(target)) setActiveTab('editor') } },
      { label: t(vpn.enabled ? 'Disable inter-WAN VPN' : 'Enable inter-WAN VPN'), onSelect: () => commitTopology((draft) => {
        draft.interWanVpns!.find((link) => link.id === vpn.id)!.enabled = !vpn.enabled
      }) },
      { label: t('Delete inter-WAN VPN'), danger: true, onSelect: () => commitTopology((draft) => {
        draft.interWanVpns = draft.interWanVpns?.filter((link) => link.id !== vpn.id)
      }) },
    ] }
  }
  if (target.kind === 'p2s-gateway' || target.kind === 'p2s-client') {
    const client = target.kind === 'p2s-client' ? topology.p2sClients?.find(client => client.id === target.clientId) : undefined
    const gateway = topology.p2sGateways?.find(gateway => gateway.id === (target.kind === 'p2s-gateway' ? target.gatewayId : client?.gatewayId))
    if (!gateway) return null
    return { title: client?.name ?? gateway.name, actions: [
      { label: t(client ? 'Configure P2S client' : 'Configure P2S gateway'), onSelect: () => { if (setSelected(target)) setActiveTab('editor') } },
      ...(client ? pathContextActions(endpointOptions.filter(endpoint => endpoint.ref.kind === 'p2sClient' && endpoint.ref.clientId === client.id)) : []),
      { label: t(client ? client.connected ? 'Disconnect P2S client' : 'Connect P2S client' : gateway.enabled ? 'Disable P2S gateway' : 'Enable P2S gateway'),
        onSelect: () => commitTopology(draft => {
          if (client) draft.p2sClients!.find(value => value.id === client.id)!.connected = !client.connected
          else draft.p2sGateways!.find(value => value.id === gateway.id)!.enabled = !gateway.enabled
        }) },
      { label: t(client ? 'Delete P2S client' : 'Remove P2S gateway'), danger: true, onSelect: () => commitTopology(draft => {
        if (client) draft.p2sClients = draft.p2sClients?.filter(value => value.id !== client.id)
        else draft.p2sGateways = draft.p2sGateways?.filter(value => value.id !== gateway.id)
      }) },
    ] }
  }
  if (target.kind === 'er-global-reach-link') {
    const gr = (topology.erGlobalReachLinks ?? []).find((l) => l.id === target.linkId)
    if (!gr) return null
    const locA = topology.erLocations.find((l) => l.id === gr.locationAId)
    const locB = topology.erLocations.find((l) => l.id === gr.locationBId)
    return {
      title: `ExpressRoute Global Reach · ${locA?.name ?? gr.locationAId} ↔ ${locB?.name ?? gr.locationBId}`,
      actions: [
        {
          label: gr.enabled ? 'Disable Global Reach Link' : 'Enable Global Reach Link',
          onSelect: () => {
            commitTopology((draft) => {
              const l = (draft.erGlobalReachLinks ?? []).find((x) => x.id === gr.id)
              if (l) l.enabled = !l.enabled
            })
          },
        },
        {
          label: 'Delete Global Reach Link',
          danger: true,
          onSelect: () => {
            commitTopology((draft) => {
              draft.erGlobalReachLinks = (draft.erGlobalReachLinks ?? []).filter(
                (x) => x.id !== gr.id,
              )
            })
          },
        },
      ],
    }
  }
  if (target.kind === 'er-location') {
    const loc = topology.erLocations.find((l) => l.id === target.locationId)
    if (!loc) return null
    const currentSku: AzErCircuitSku = loc.sku ?? 'Standard'
    return {
      title: `ER location · ${loc.name} (${currentSku})`,
      actions: [
        {
          label: t('Inspect ExpressRoute Location BGP table'),
          menuGroup: 'inspect',
          onSelect: () => {
            inspectRoutes({ kind: 'er-location', locationId: loc.id })
          },
        },
        {
          label: 'Show ER Location Info & Providers...',
          menuGroup: 'inspect',
          onSelect: () => {
            setErLocationModalState({
              open: true,
              hasOpened: true,
              targetLocationId: loc.id,
              locationName: loc.peeringLocation ?? loc.name,
              sku: currentSku,
            })
          },
        },
        {
          label: 'Configure ER Location & Labels',
          onSelect: () => {
            setSelected({ kind: 'er-location', locationId: loc.id })
            setActiveTab('editor')
          },
        },
        {
          label: 'Set Circuit SKU (Local / Standard / Premium)',
          children: (['Local', 'Standard', 'Premium'] as const).map((skuOption) => ({
            label: `${currentSku === skuOption ? '✓ ' : ''}ER ${skuOption}`,
            onSelect: () => {
              commitTopology((draft) => {
                const l = draft.erLocations.find((x) => x.id === loc.id)
                if (l) l.sku = skuOption
              })
            },
          })),
        },
        {
          label: loc.globalReachEnabled
            ? 'Disable ExpressRoute Global Reach (Intra-Location)'
            : 'Enable ExpressRoute Global Reach (Intra-Location)',
          onSelect: () => {
            commitTopology((draft) => {
              const l = draft.erLocations.find((x) => x.id === loc.id)
              if (l) l.globalReachEnabled = !l.globalReachEnabled
            })
          },
        },
        {
          label: 'Establish ExpressRoute Global Reach to...',
          children: topology.erLocations
            .filter(
              (other) =>
                other.id !== loc.id &&
                !(topology.erGlobalReachLinks ?? []).some(
                  (gr) =>
                    (gr.locationAId === loc.id && gr.locationBId === other.id) ||
                    (gr.locationAId === other.id && gr.locationBId === loc.id),
                ),
            )
            .map((other) => ({
              label: `ER location: ${other.name}`,
              onSelect: () => {
                commitTopology((draft) => {
                  draft.erGlobalReachLinks = draft.erGlobalReachLinks ?? []
                  draft.erGlobalReachLinks.push({
                    id: `ergr-${loc.id}-${other.id}-${Date.now().toString(36).slice(-3)}`,
                    name: `${loc.name}-gr-${other.name}`,
                    locationAId: loc.id,
                    locationBId: other.id,
                    enabled: true,
                  })
                })
              },
            })),
        },
        {
          label: 'Connect ExpressRoute to...',
          children: [
            ...topology.sites
              .filter(
                (site) =>
                  !topology.erLinks.some(
                    (l) =>
                      l.locationId === loc.id &&
                      l.targetKind === 'site' &&
                      l.targetId === site.id,
                  ),
              )
              .map((site) => ({
                label: `Site: ${site.name} (ASN ${site.asn})`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.erLinks.push({
                      id: `erlink-${loc.id}-${site.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${loc.name}-to-${site.name}`,
                      locationId: loc.id,
                      targetKind: 'site',
                      targetId: site.id,
                      enabled: true,
                    })
                  })
                },
              })),
            ...topology.vnets
              .flatMap((v) =>
                v.gateways
                  .filter((g) => g.kind === 'ExpressRoute')
                  .map((g) => ({ vnet: v, gw: g })),
              )
              .filter(
                ({ gw }) =>
                  !topology.erLinks.some(
                    (l) =>
                      l.locationId === loc.id &&
                      l.targetKind === 'vnet-gateway' &&
                      l.targetId === gw.id,
                  ),
              )
              .map(({ vnet, gw }) => ({
                label: `VNet ER Gateway: ${vnet.name} (${gw.name})`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.erLinks.push({
                      id: `erlink-${loc.id}-${gw.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${loc.name}-to-${gw.name}`,
                      locationId: loc.id,
                      targetKind: 'vnet-gateway',
                      targetId: gw.id,
                      enabled: true,
                    })
                  })
                },
              })),
            ...topology.vwanHubs
              .filter(
                (hub) =>
                  !topology.erLinks.some(
                    (l) =>
                      l.locationId === loc.id &&
                      l.targetKind === 'vwan-hub' &&
                      l.targetId === hub.id,
                  ),
              )
              .map((hub) => ({
                label: `vWAN Hub: ${hub.name}`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.erLinks.push({
                      id: `erlink-${loc.id}-${hub.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${loc.name}-to-${hub.name}`,
                      locationId: loc.id,
                      targetKind: 'vwan-hub',
                      targetId: hub.id,
                      enabled: true,
                    })
                  })
                },
              })),
          ],
        },
        {
          label: 'Delete ExpressRoute Location',
          danger: true,
          onSelect: () => deleteErLocationById(loc.id),
        },
      ],
    }
  }
  if (target.kind === 'site') {
    const site = topology.sites.find((s) => s.id === target.siteId)
    if (!site) return null
    return {
      title: `On-Premises Site · ${site.name} (ASN ${site.asn})`,
      actions: [
        { label: 'Manage Site Route Maps', onSelect: () => { setActiveTab(null); setRouteMapInspection(undefined); setRouteMapHubId(undefined); setRouteMapArsId(undefined); setRouteMapSiteId(site.id) } },
        ...pathContextActions(endpointOptions.filter((e) => e.ref.kind === 'site' && e.ref.siteId === site.id)),
        {
          label: 'Inspect Site BGP Route Table',
          menuGroup: 'inspect',
          onSelect: () => {
            inspectRoutes({ kind: 'site', siteId: site.id })
          },
        },
        {
          label: 'Connect Site to...',
          children: [
            ...topology.erLocations
              .filter(
                (loc) =>
                  !topology.erLinks.some(
                    (l) =>
                      l.locationId === loc.id &&
                      l.targetKind === 'site' &&
                      l.targetId === site.id,
                  ),
              )
              .map((loc) => ({
                label: `ExpressRoute location: ${loc.name}`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.erLinks.push({
                      id: `erlink-${loc.id}-${site.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${loc.name}-to-${site.name}`,
                      locationId: loc.id,
                      targetKind: 'site',
                      targetId: site.id,
                      enabled: true,
                    })
                  })
                },
              })),
            ...topology.vnets
              .flatMap((v) =>
                v.gateways
                  .filter((g) => g.kind === 'Vpn')
                  .map((g) => ({ vnet: v, gw: g })),
              )
              .filter(
                ({ gw }) =>
                  !topology.vpnConnections.some(
                    (c) =>
                      c.siteId === site.id &&
                      c.targetKind === 'vnet-gateway' &&
                      c.targetId === gw.id,
                  ),
              )
              .map(({ vnet, gw }) => ({
                label: `S2S VPN to VNet GW: ${vnet.name} (${gw.name})`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.vpnConnections.push({
                      id: `vpn-${site.id}-${gw.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${site.name}-to-${gw.name}`,
                      siteId: site.id,
                      targetKind: 'vnet-gateway',
                      targetId: gw.id,
                      bgpEnabled: true,
                      enabled: true,
                    })
                  })
                },
              })),
            ...topology.vnets
              .flatMap((v) => v.appliances.map((a) => ({ vnet: v, app: a })))
              .filter(
                ({ app }) =>
                  !topology.vpnConnections.some(
                    (c) =>
                      c.siteId === site.id &&
                      c.targetKind === 'appliance' &&
                      c.targetId === app.id,
                  ),
              )
              .map(({ vnet, app }) => ({
                label: `S2S VPN to NVA/Firewall: ${vnet.name} (${app.name})`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.vpnConnections.push({
                      id: `vpn-${site.id}-${app.id}-${Date.now().toString(36).slice(-3)}`,
                      name: `${site.name}-to-${app.name}`,
                      siteId: site.id,
                      targetKind: 'appliance',
                      targetId: app.id,
                      bgpEnabled: Boolean(app.bgpEnabled),
                      enabled: true,
                    })
                  })
                },
              })),
            ...topology.vwanHubs.flatMap((hub) => (['VPN', 'SDWAN'] as const)
              .filter((transport) => !topology.vpnConnections.some((connection) => connection.siteId === site.id
                && connection.targetKind === 'vwan-hub' && connection.targetId === hub.id && (connection.transport ?? 'VPN') === transport))
              .map((transport) => ({
                label: `${transport === 'SDWAN' ? 'SD-WAN' : 'S2S VPN'} to vWAN Hub: ${hub.name}`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.vpnConnections.push({
                      id: crypto.randomUUID(),
                      name: `${site.name}-to-${hub.name}`,
                      siteId: site.id,
                      targetKind: 'vwan-hub',
                      targetId: hub.id,
                      bgpEnabled: true,
                      enabled: true,
                      transport,
                      propagateDefaultRoute: true,
                    })
                  })
                },
              }))),
            ...topology.sites
              .filter(
                (other) =>
                  other.id !== site.id &&
                  !topology.siteLinks.some(
                    (l) =>
                      (l.siteAId === site.id && l.siteBId === other.id) ||
                      (l.siteAId === other.id && l.siteBId === site.id),
                  ),
              )
              .map((other) => ({
                label: `Site-to-Site WAN Link: ${other.name}`,
                onSelect: () => {
                  commitTopology((draft) => {
                    draft.siteLinks.push({
                      id: `sitelink-${site.id}-${other.id}`,
                      name: `${site.name}-to-${other.name}`,
                      siteAId: site.id,
                      siteBId: other.id,
                      enabled: true,
                    })
                  })
                },
              })),
          ],
        },
        {
          label: 'Configure Site & Labels',
          onSelect: () => {
            setSelected({ kind: 'site', siteId: site.id })
            setActiveTab('editor')
          },
        },
        {
          label: 'Delete On-Premises Site',
          danger: true,
          onSelect: () => deleteSiteById(site.id),
        },
      ],
    }
  }
  if (target.kind === 'er-link') {
    const link = topology.erLinks.find((l) => l.id === target.linkId)
    if (!link) return null
    const loc = topology.erLocations.find((l) => l.id === link.locationId)
    const label = link.targetKind === 'site' ? 'ExpressRoute Link' : 'ER connection'
    const configure = () => {
      setSelected({ kind: 'er-link', linkId: link.id })
      setActiveTab('editor')
    }
    return {
      title: `${label} · ${link.name}`,
      actions: [
        { label: `Configure ${label} (${loc?.name ?? link.locationId})`, onSelect: configure },
        {
          label: `${link.enabled ? 'Disable' : 'Enable'} ${label}`,
          onSelect: () => {
            commitTopology((draft) => {
              const l = draft.erLinks.find((x) => x.id === link.id)
              if (l) l.enabled = !l.enabled
            })
          },
        },
        ...(link.targetKind === 'site' ? [] : [{
          label: 'Set Routing Weight',
          onSelect: configure,
        }]),
        {
          label: `Delete ${label}`,
          danger: true,
          onSelect: () => {
            commitTopology((draft) => {
              draft.erLinks = draft.erLinks.filter((l) => l.id !== link.id)
            })
          },
        },
      ],
    }
  }
  if (target.kind === 'vpn-connection') {
    const conn = topology.vpnConnections.find((c) => c.id === target.connectionId)
    if (!conn) return null
    return {
      title: `${conn.transport === 'SDWAN' ? 'SD-WAN' : 'S2S VPN'} Connection · ${conn.name}`,
      actions: [
        {
          label: conn.enabled ? 'Disable VPN Connection' : 'Enable VPN Connection',
          onSelect: () => {
            commitTopology((draft) => {
              const c = draft.vpnConnections.find((x) => x.id === conn.id)
              if (c) c.enabled = !c.enabled
            })
          },
        },
        {
          label: conn.bgpEnabled ? 'Switch to Static Routing (BGP Off)' : 'Enable BGP on VPN Connection',
          disabled: conn.transport === 'SDWAN',
          onSelect: () => {
            commitTopology((draft) => {
              const c = draft.vpnConnections.find((x) => x.id === conn.id)
              if (c && c.transport !== 'SDWAN') c.bgpEnabled = !c.bgpEnabled
            })
          },
        },
        {
          label: 'Configure VPN Connection',
          onSelect: () => {
            setSelected({ kind: 'vpn-connection', connectionId: conn.id })
            setActiveTab('editor')
          },
        },
        {
          label: 'Delete VPN Connection',
          danger: true,
          onSelect: () => {
            commitTopology((draft) => {
              draft.vpnConnections = draft.vpnConnections.filter((c) => c.id !== conn.id)
            })
          },
        },
      ],
    }
  }
  if (target.kind === 'site-link') {
    const sLink = topology.siteLinks.find((l) => l.id === target.siteLinkId)
    if (!sLink) return null
    return {
      title: `Site-to-Site Link · ${sLink.name}`,
      actions: [
        {
          label: sLink.enabled ? 'Disable Site-to-Site Link' : 'Enable Site-to-Site Link',
          onSelect: () => {
            commitTopology((draft) => {
              const l = draft.siteLinks.find((x) => x.id === sLink.id)
              if (l) l.enabled = !l.enabled
            })
          },
        },
        {
          label: 'Delete Site-to-Site Link',
          danger: true,
          onSelect: () => {
            commitTopology((draft) => {
              draft.siteLinks = draft.siteLinks.filter((l) => l.id !== sLink.id)
            })
          },
        },
      ],
    }
  }
  return null
}
