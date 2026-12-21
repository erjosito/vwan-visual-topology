import { describe, expect, it } from 'vitest'
import { createEmptyAzNetTopology } from './azure-net/model'
import { getAzNetEndpoints } from './azure-net/endpoints'
import { azEndpointContext } from './flow-explorer'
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
  })
})
