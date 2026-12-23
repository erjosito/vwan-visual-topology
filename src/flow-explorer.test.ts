import { describe, expect, it } from 'vitest'
import { createEmptyAzNetTopology } from './azure-net/model'
import { getAzNetEndpoints } from './azure-net/endpoints'
import { azContextEndpointKey, azEndpointContext, contextPacketEndpoints, packetEndpointContext } from './flow-explorer'
import { flowPacketEndpoint } from './flow-packet-endpoint'

function topology() {
  const result = createEmptyAzNetTopology()
  result.vnets = [{
    id: 'network', name: 'Network', region: 'swedencentral', role: 'standalone',
    prefixes: ['10.0.0.0/16'], subnets: [{ id: 'app', name: 'App', prefix: '10.0.1.0/24' }],
    gateways: [], appliances: [],
  }]
  return result
}

describe('Flow packet endpoint refinement', () => {
  it('refines original site selections to owned IP probes without choosing workload inventory', () => {
    const network = topology()
    network.sites = [{ id: 'branch', name: 'Branch', asn: 65001, prefixes: ['172.22.1.0/24'] },
      { id: 'overlapping', name: 'Other site', asn: 65002, prefixes: ['172.22.1.0/24'] }]
    const options = getAzNetEndpoints(network)
    const context = azEndpointContext(network, options.find((option) => option.key === 'site:branch:172.22.1.0/24'))
    const resolution = flowPacketEndpoint(network, context, '172.22.1.10')
    expect(resolution.endpoint).toEqual({ kind: 'site-host', siteId: 'branch', address: '172.22.1.10' })
    expect(contextPacketEndpoints(network, context)).toEqual([])
    const restored = packetEndpointContext(network, resolution.endpoint)
    expect(azContextEndpointKey(network, options, restored)).toBe('site:branch:172.22.1.0/24')
    expect(flowPacketEndpoint(network, restored).endpoint).toEqual(resolution.endpoint)
    for (const address of ['not-an-ip', '172.21.1.10']) {
      expect(flowPacketEndpoint(network, context, address)).toMatchObject({
        endpoint: undefined, reason: 'The probe IPv4 address must belong to the selected original site.',
      })
    }
    network.sites = []
    expect(flowPacketEndpoint(network, context, '172.22.1.10').endpoint).toBeUndefined()
  })

  it('uses a hypothetical address only for an empty subnet and honors explicit overrides', () => {
    const network = topology()
    const option = getAzNetEndpoints(network).find((candidate) => candidate.ref.kind === 'subnet')!
    const context = azEndpointContext(network, option)

    expect(flowPacketEndpoint(network, context)).toMatchObject({
      endpoint: { kind: 'subnet-host', owner: { kind: 'vnet', id: 'network' }, subnetId: 'app', address: '10.0.1.4' },
      provenance: 'Hypothetical address', hypothetical: true,
    })
    expect(flowPacketEndpoint(network, context, '10.0.1.20').endpoint).toMatchObject({ address: '10.0.1.20' })

    network.inventory = {
      workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
      nics: [{ id: 'nic', name: 'NIC', owner: { kind: 'vnet', id: 'network' },
        ipConfigurations: [{ id: 'ip', name: 'IP', subnetId: 'app', privateIp: '10.0.1.4' }] }],
      publicIps: [],
    }
    expect(flowPacketEndpoint(network, context).endpoint).toBeUndefined()
    expect(flowPacketEndpoint(network, context).reason).toContain('has workload inventory')
  })

  it('requires an exact known IP configuration for packet refinement', () => {
    const network = topology()
    network.inventory = {
      workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
      nics: [{ id: 'nic', name: 'NIC', owner: { kind: 'vnet', id: 'network' },
        ipConfigurations: [{ id: 'ip', name: 'IP', subnetId: 'app' }] }],
      publicIps: [],
    }

    expect(flowPacketEndpoint(network, {
      owner: { kind: 'vnet', id: 'network' }, subnetId: 'app', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip',
    })).toMatchObject({
      provenance: 'unknown',
      reason: 'The selected workload IP address is unknown, so packet checks are unavailable.',
    })
    network.inventory.nics[0].ipConfigurations[0].privateIp = '10.0.1.10'
    const option = getAzNetEndpoints(network).find((candidate) => candidate.group === 'named-workload')
    expect(flowPacketEndpoint(network, azEndpointContext(network, option)).endpoint)
      .toEqual({ kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' })
  })
})
