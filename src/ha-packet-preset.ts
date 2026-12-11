import type { PacketRequest, WorkloadEndpoint } from './packet-flow'

export const haLessonPacket: PacketRequest & { source: WorkloadEndpoint; target: WorkloadEndpoint } = {
  source: { kind: 'workload', workloadId: 'client', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
  target: { kind: 'workload', workloadId: 'server', nicId: 'server-nic', ipConfigurationId: 'server-ip' },
  protocol: 'tcp', sourcePort: 49152, destinationPort: 443,
}
