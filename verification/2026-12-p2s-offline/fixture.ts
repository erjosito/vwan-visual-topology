import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

export const historicalPath = 'verification/2026-12-p2s-interwan/evidence.json'
const text = readFileSync(historicalPath, 'utf8').replaceAll('\r\n', '\n')
const artifacts = JSON.parse(text).artifacts
export const historicalSha256 = createHash('sha256').update(text).digest('hex')

export function retainedStaticFederation() {
  const federation = structuredClone(artifacts['federated-capture.json'])
  const p2s = artifacts['interwan-stable-10/p2s-gateway.json']
  const capturedP2s = federation.captures.flatMap((capture: { hubs: { p2sGateway?: { id: string; scaleUnit?: number } }[] }) =>
    capture.hubs.map(hub => hub.p2sGateway)).find((gateway: { id: string } | undefined) => gateway?.id === p2s.id)
  if (!capturedP2s || p2s.properties.vpnGatewayScaleUnit !== 1) throw new Error('Retained P2S scale evidence changed.')
  capturedP2s.scaleUnit = p2s.properties.vpnGatewayScaleUnit
  const gateways = ['a', 'b'].map(side => {
    const raw = artifacts[`interwan-stable-10/s2s-${side}.json`]
    const gateway = raw.properties
    const connection = gateway.connections[0]
    const properties = connection.properties
    const site = artifacts[`interwan-stable-10/site-remote-${side === 'a' ? 'b' : 'a'}.json`]
    const routing = properties.routingConfiguration
    return {
      id: raw.id, hubId: gateway.virtualHub.id,
      publicIps: gateway.ipConfigurations.map((item: { publicIpAddress: string }) => item.publicIpAddress),
      connections: [{
        id: connection.id, siteId: properties.remoteVpnSite.id,
        sitePrefixes: site.properties.addressSpace.addressPrefixes,
        supported: gateway.provisioningState === 'Succeeded' && properties.provisioningState === 'Succeeded'
          && site.properties.provisioningState === 'Succeeded' && gateway.natRules.length === 0
          && gateway.isRoutingPreferenceInternet === false && !routing.inboundRouteMap && !routing.outboundRouteMap
          && !routing.vnetRoutes?.staticRoutes?.length && !(properties.routingWeight > 0),
        siteLinks: site.properties.vpnSiteLinks.map((link: { id: string; properties: { ipAddress: string } }) =>
          ({ id: link.id, ipAddress: link.properties.ipAddress })),
        links: properties.vpnLinkConnections.map((link: {
          properties: { vpnSiteLink: { id: string }; enableBgp: boolean; provisioningState: string;
            ingressNatRules?: unknown[]; egressNatRules?: unknown[]; usePolicyBasedTrafficSelectors: boolean; routingWeight: number };
        }) => ({
          siteLinkId: link.properties.vpnSiteLink.id, enableBgp: link.properties.enableBgp,
          status: link.properties.provisioningState,
          supported: !link.properties.ingressNatRules?.length && !link.properties.egressNatRules?.length
            && link.properties.usePolicyBasedTrafficSelectors === false && link.properties.routingWeight === 0,
        })),
        routingConfiguration: { status: 'captured', associatedTableId: routing.associatedRouteTable.id,
          propagatedTableIds: routing.propagatedRouteTables.ids.map((table: { id: string }) => table.id),
          labels: routing.propagatedRouteTables.labels },
      }],
    }
  })
  return {
    ...federation,
    staticInterWanEvidence: {
      version: 1, kind: 'azure-resource-config', complete: true,
      source: `${historicalPath}#artifacts/interwan-stable-10/{s2s-a,s2s-b,site-remote-a,site-remote-b}.json`,
      capturedAt: artifacts['interwan-stable-10/scope.json'].completedAt,
      independentOfAzureSelectedRoutes: true, gateways,
    },
  }
}

export const recordedComparisonAt = '2026-12-18T10:02:00Z'
