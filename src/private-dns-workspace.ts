import { sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology } from './inventory'
import { privateDnsFail as fail, validatePrivateDnsOwner } from './dns-admission'
import { blobPrivateZone, materializePrivateDns, registration, validatePrivateDnsWorkspace, vmContext } from './dns-workspace-admission'
import type { PrivateDnsWorkspace } from './dns-workspace-admission'
import { evaluatePrivateDns } from './private-dns'
import type { PrivateDnsResult } from './private-dns'

export { blobPrivateZone, dnsPrivateEndpoints, emptyPrivateDnsWorkspace, materializePrivateDns,
  pruneDeletedPrivateDns, validatePrivateDnsWorkspace } from './dns-workspace-admission'
export type { DnsResource, PrivateDnsWorkspace, DeclaredDnsResolver, DeclaredDnsResponse } from './dns-workspace-admission'

export interface DnsTarget {
  key: string
  label: string
  name: string | null
  lookupName: string | null
  resourceId?: string
  unavailable?: string
}

export function privateDnsTargets(topology: InventoryTopology, workspace: PrivateDnsWorkspace): DnsTarget[] {
  const targets: DnsTarget[] = workspace.configuration.zones.flatMap((zone) => zone.recordSets.map((record) => {
    const name = record.name === '@' ? zone.name : `${record.name}.${zone.name}`
    return { key: JSON.stringify(['record', zone.id, record.id]), label: name, name, lookupName: name }
  }))
  for (const resource of workspace.resources) {
    const common = { key: JSON.stringify(['resource', resource.id]), resourceId: resource.id }
    if (resource.kind === 'blob') {
      targets.push({ ...common, label: `${resource.accountName} (Blob)`, name: `${resource.accountName}.blob.core.windows.net`,
        lookupName: `${resource.accountName}.${blobPrivateZone}`,
        ...(resource.state === 'unknown' ? { unavailable: 'Blob private endpoint completion is unknown.' } : {}) })
    } else if (resource.kind === 'vm') {
      const context = vmContext(topology, resource), link = registration(workspace, context.owner)
      const zone = workspace.configuration.zones.find((zone) => zone.id === link?.zoneId)
      const name = zone ? `${resource.hostLabel}.${zone.name}` : null
      targets.push({ ...common, label: `${context.workload?.name ?? resource.workloadId} (VM)`, name, lookupName: name,
        ...(!link ? { unavailable: 'Enable autoregistration on a private-zone link for this VM VNet.' }
          : resource.powerState === 'unknown' ? { unavailable: 'VM running state is unknown.' }
            : resource.powerState === 'running' && !context.primary?.privateIp ? { unavailable: 'Autoregistration needs a known primary IPv4 on a single modeled VM NIC.' } : {}) })
    } else {
      const name = resource.hostLabel === '@' ? resource.zoneName : `${resource.hostLabel}.${resource.zoneName}`
      targets.push({ ...common, label: `${name} (${resource.serverName})`, name, lookupName: null,
        unavailable: 'On-premises DNS target is modeled. Forwarding and DNS-server transport are not assessed in this slice.' })
    }
  }
  for (const resolver of workspace.resolvers ?? []) for (const response of resolver.responses) {
    if (!targets.some((target) => target.name === response.name)) targets.push({
      key: JSON.stringify(['resolver', resolver.id, response.id]), label: response.name, name: response.name, lookupName: response.name,
    })
  }
  return targets
}

export function resolvePrivateDnsTarget(topology: InventoryTopology, input: unknown, key: string, owner: InventoryOwner):
  { target: DnsTarget; result: PrivateDnsResult | null; reason: string | null;
    publicResolution: { status: 'expected'; endpoint: string; address: null } | null } {
  const workspace = validatePrivateDnsWorkspace(topology, input)
  const selected = privateDnsTargets(topology, workspace).find((target) => target.key === key)
  if (!selected) return fail('select an existing modeled DNS target')
  validatePrivateDnsOwner(topology, owner)
  const publicName = selected.name
  const blob = workspace.resources.some((resource) => resource.id === selected.resourceId && resource.kind === 'blob')
  // A linked private authority for the public service name takes precedence over its public service alias.
  const override = blob && publicName && workspace.configuration.links.some((link) => sameInventoryOwner(link.owner, owner)
    && workspace.configuration.zones.some((zone) => zone.id === link.zoneId && (publicName === zone.name || publicName.endsWith(`.${zone.name}`))))
  const target = override ? { ...selected, lookupName: publicName, unavailable: undefined } : selected
  if (target.unavailable || !target.lookupName) return { target, result: null, reason: target.unavailable ?? 'DNS name is not configured.', publicResolution: null }
  const dnsServers = workspace.clients.find((client) => sameInventoryOwner(client.owner, owner))?.dnsServers ?? 'unknown'
  const result = evaluatePrivateDns(topology, {
    version: 1, name: target.lookupName, type: 'A', cache: 'fresh', resolver: { owner, dnsServers },
    configuration: materializePrivateDns(topology, workspace),
  })
  const publicEndpoint = blob && result.steps.length === 1 && result.steps[0].code === 'no-linked-zone' ? target.name : null
  return { target, reason: null, result,
    publicResolution: publicEndpoint ? { status: 'expected', endpoint: publicEndpoint, address: null } : null }
}

export function assessPrivateDnsTarget(topology: InventoryTopology, input: unknown, key: string, owner: InventoryOwner) {
  const resolution = resolvePrivateDnsTarget(topology, input, key, owner)
  const result = resolution.result
  // A complete inventory proves absence of an initial private authority, not a public DNS response code.
  const missingPrivateAuthority = result?.steps.length === 1 && result.steps[0].code === 'no-linked-zone'
  const verdict: 'passed' | 'failed' | 'not-assessed' = result?.status === 'answered' ? 'passed'
    : result?.status === 'negative' || missingPrivateAuthority ? 'failed' : 'not-assessed'
  return { ...resolution, verdict }
}
