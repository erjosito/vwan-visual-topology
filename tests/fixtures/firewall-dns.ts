import { applicationFirewallTopology } from './application-firewall'
import { emptyPrivateDnsWorkspace } from '../../src/dns-workspace-admission'
import type { FirewallDnsRequest } from '../../src/firewall-dns'

export function firewallDnsTopology() {
  const topology = applicationFirewallTopology()
  const { applianceId: _applianceId, policyId: _policyId, ...controls } = topology.application!.services[0].firewallProxy!
  topology.inventory!.firewallPolicies = [{ ...controls, id: 'dns-policy', name: 'Declared DNS policy',
    dnsProxy: { enabled: true, configuration: 'complete', servers: ['10.93.1.4'] },
    snat: { configuration: 'complete', publicIpIds: [] } }]
  topology.inventory!.firewallPolicyAttachments = [{ applianceId: 'firewall', policyId: 'dns-policy' }]
  topology.application = { version: 1, services: [], dnsProfiles: [], privateDns: {
    ...emptyPrivateDnsWorkspace(),
    clients: [{ owner: { kind: 'vnet', id: 'client' }, dnsServers: 'custom', servers: ['10.92.1.4'] }],
    resolvers: [{ id: 'original-resolver', endpoint: { workloadId: 'backend-vm', nicId: 'backend-nic', ipConfigurationId: 'backend-ip' },
      responses: [{ id: 'original-answer', name: 'app.example.test', response: { kind: 'answered', addresses: ['10.93.1.8'], ttl: 300 } }] }],
  } }
  const allow = topology.inventory!.networkSecurityGroups![0].rules[0]
  allow.protocol = 'any'; allow.destinationPorts = ['53']
  return topology
}
export const firewallDnsRequest = (): FirewallDnsRequest => ({
  version: 1, applianceId: 'firewall', client: { kind: 'workload', workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
  clientUsesVnetDns: true, name: 'app.example.test', type: 'A', cache: 'fresh', protocol: 'udp', sourcePort: 49152,
})
