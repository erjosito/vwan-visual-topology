import { describe, expect, it } from 'vitest'
import { opnazureHaTopology, opnHaBackend } from '../tests/fixtures/opnazure-ha-interfaces'
import { evaluateGatewayChain, type GatewayChainRequest } from './gateway-load-balancer'
import { executePlatform, validateRequest } from './platform/service'
import { validatePlatformResult } from './platform/result'

function fixture() {
  const topology = opnazureHaTopology()
  const request: GatewayChainRequest = {
    version: 1, consumer: { kind: 'load-balancer', loadBalancerId: 'OPNsense-External-LB', frontendId: 'OPNsense-External-LB-FW' },
    gateway: { id: 'gateway-lb', frontend: { id: 'gateway-frontend', owner: { kind: 'vnet', id: 'OPN-VNET' },
      subnetId: 'Untrusted-Subnet', address: '10.0.0.10' },
    ruleId: 'gateway-rule', poolId: 'gateway-pool', backend: opnHaBackend('Primary', 'Untrusted'),
    tunnels: [{ id: 'external', type: 'external', protocol: 'vxlan', vni: 801, port: 10800 },
      { id: 'internal', type: 'internal', protocol: 'vxlan', vni: 800, port: 10801 }],
    transparentForwarding: 'declared' },
  }
  return { topology, request }
}

describe('Gateway Load Balancer chain declaration', () => {
  it('preserves original identities and uses the same conditional backend in reverse', () => {
    const { topology, request } = fixture(), before = structuredClone({ topology, request })
    const result = evaluateGatewayChain(topology, request)
    expect(result).toMatchObject({ status: 'not-assessed', publicIpId: 'OPNsense-PublicIP', applianceId: 'OPNsense-Primary-nva',
      gateway: request.gateway, directions: [
        { direction: 'forward', backend: request.gateway.backend, tunnelOrder: ['external', 'internal'], conditional: true },
        { direction: 'reply', backend: request.gateway.backend, tunnelOrder: ['internal', 'external'], conditional: true },
      ] })
    expect({ topology, request }).toEqual(before)
  })

  it('rejects missing original consumers, backend ownership and tunnel identity', () => {
    const { topology, request } = fixture()
    request.consumer = { kind: 'load-balancer', loadBalancerId: 'missing', frontendId: 'missing' }
    expect(() => evaluateGatewayChain(topology, request)).toThrow('original Standard public LB')
    request.consumer = { kind: 'load-balancer', loadBalancerId: 'OPNsense-External-LB', frontendId: 'OPNsense-External-LB-FW' }
    request.gateway.backend.nicId = 'missing'
    expect(() => evaluateGatewayChain(topology, request)).toThrow('original NVA VM')
    request.gateway.backend = opnHaBackend('Primary', 'Untrusted')
    request.gateway.tunnels[1].type = 'external'
    expect(() => evaluateGatewayChain(topology, request)).toThrow('external and internal')
  })

  it('accepts an explicitly bound Standard public NIC configuration without inventing an LB', () => {
    const { topology, request } = fixture(), consumer = opnHaBackend('Secondary', 'Untrusted')
    topology.inventory!.publicIps.push({ id: 'nic-public', name: 'NIC public', sku: 'Standard', allocation: 'Static', address: '203.0.113.81' })
    topology.inventory!.nics.find((nic) => nic.id === consumer.nicId)!.ipConfigurations[0].publicIpId = 'nic-public'
    request.consumer = { kind: 'nic', ...consumer }
    expect(evaluateGatewayChain(topology, request)).toMatchObject({ consumer: request.consumer, publicIpId: 'nic-public', status: 'not-assessed' })
    topology.inventory!.publicIps.at(-1)!.sku = 'Basic'
    expect(() => evaluateGatewayChain(topology, request)).toThrow('Standard static')
  })

  it('exposes conditional chain evidence without claiming packet delivery', () => {
    const { topology, request } = fixture()
    const input = { contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology }, gatewayChain: request }
    const admitted = validateRequest(input), result = executePlatform(input)
    expect(result).toMatchObject({ status: 'not assessed', gatewayChain: { status: 'not-assessed', applianceId: 'OPNsense-Primary-nva' } })
    expect(result.packet).toBeUndefined()
    expect(validatePlatformResult(result, admitted)).toEqual(result)
    expect(executePlatform({ ...input, requirements: [] }).status).toBe('invalid')
  })
})
