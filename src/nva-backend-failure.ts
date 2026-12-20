import { namedEndpoints, sameInventoryOwner, workloadEndpointKey, type InventoryOwner, type InventoryTopology, type WorkloadIpReference } from './inventory'
import type { ContextAction } from './TopologyContextMenu'
import type { MessageRenderer } from './messages'

export function nvaBackendFailureAction(topology: InventoryTopology, owner: InventoryOwner, applianceId: string,
  t: MessageRenderer, change: (update: (draft: InventoryTopology) => void) => void): ContextAction | undefined {
  const appliance = topology.version === 2 && owner.kind === 'vnet'
    ? topology.vnets.find(vnet => vnet.id === owner.id)?.appliances.find(device => device.id === applianceId && device.kind === 'nva-vm') : undefined
  if (!appliance) return
  const scopes = nvaBackendFailureScopes(topology, owner, applianceId)
  if (!appliance.simulatedVmFailure && scopes.some(scope => scope.simulated)) return {
    label: t('Restore {0} (LB health only)', appliance.name),
    menuGroup: 'troubleshoot',
    run: () => change(draft => setNvaBackendFailure(draft, owner, applianceId, false)),
  }
  return {
    label: t(appliance.simulatedVmFailure ? 'Restore VM {0}' : 'Simulate VM failure of {0}', appliance.name),
    description: t('Makes all VM NICs unavailable, excludes its LB backends and withdraws its BGP advertisements. Configuration is preserved; live detection, convergence and session continuity are not assessed.'),
    menuGroup: 'troubleshoot',
    run: () => change(draft => setNvaVmFailure(draft, owner, applianceId, !appliance.simulatedVmFailure)),
  }
}

export function setNvaVmFailure(topology: InventoryTopology, owner: InventoryOwner, applianceId: string, enabled: boolean) {
  const appliance = topology.version === 2 && owner.kind === 'vnet'
    ? topology.vnets.find(vnet => vnet.id === owner.id)?.appliances.find(device => device.id === applianceId && device.kind === 'nva-vm') : undefined
  if (!appliance) throw new Error('VM failure requires an original NVA VM in its owning VNet.')
  if (enabled) appliance.simulatedVmFailure = true
  else delete appliance.simulatedVmFailure
}

export function nvaBackendFailureScopes(topology: InventoryTopology, owner: InventoryOwner, applianceId: string) {
  if (topology.version !== 2 || owner.kind !== 'vnet'
    || !topology.vnets.some(vnet => vnet.id === owner.id && vnet.appliances.some(device => device.id === applianceId && device.kind === 'nva-vm'))) return []
  const endpoints = new Set(namedEndpoints(topology)
    .filter(({ workload, nic }) => workload.backingDeviceId === applianceId && sameInventoryOwner(nic.owner, owner))
    .map(({ workload, nic, config }) => workloadEndpointKey({ kind: 'workload', workloadId: workload.id, nicId: nic.id, ipConfigurationId: config.id })))
  return (topology.inventory?.loadBalancers ?? []).filter(lb => sameInventoryOwner(lb.owner, owner)).flatMap(lb => {
    const members = new Map(lb.pools.flatMap(pool => pool.members)
      .map(target => [workloadEndpointKey({ kind: 'workload', ...target }), target] as const)
      .filter(([key]) => endpoints.has(key)))
    return lb.probes.flatMap(probe => [...members].map(([key, target]) => ({
      loadBalancerId: lb.id, loadBalancerName: lb.name, probeId: probe.id, probeName: probe.name, target,
      simulated: probe.health.some(state => workloadEndpointKey({ kind: 'workload', ...state.target }) === key
        && state.simulatedNvaFailure?.applianceId === applianceId),
    })))
  })
}

export function setNvaBackendFailure(topology: InventoryTopology, owner: InventoryOwner, applianceId: string, enabled: boolean) {
  const scopes = nvaBackendFailureScopes(topology, owner, applianceId)
  if (!scopes.length) throw new Error('NVA failure requires an original LB backend and declared probe.')
  const key = (target: WorkloadIpReference) => workloadEndpointKey({ kind: 'workload', ...target })
  for (const scope of scopes) {
    const probe = topology.inventory!.loadBalancers!.find(lb => lb.id === scope.loadBalancerId)!.probes.find(probe => probe.id === scope.probeId)!
    const index = probe.health.findIndex(state => key(state.target) === key(scope.target))
    const state = probe.health[index]
    if (enabled) {
      if (state?.simulatedNvaFailure) continue
      const failed = { target: scope.target, status: 'unhealthy' as const,
        simulatedNvaFailure: { applianceId, previousStatus: state?.status ?? 'absent' as const } }
      if (index < 0) probe.health.push(failed)
      else probe.health[index] = failed
    } else if (state?.simulatedNvaFailure?.applianceId === applianceId) {
      const previous = state.simulatedNvaFailure.previousStatus
      if (previous === 'absent') probe.health.splice(index, 1)
      else {
        state.status = previous
        delete state.simulatedNvaFailure
      }
    }
  }
}
