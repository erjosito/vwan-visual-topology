import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseAzNetTopology } from '../../src/azure-net/admission'
import { importAzNetCapture, compareAzNetWithObservations } from '../../src/azure-net/azure-import'
import { simulateAzNet, traceAzNetPair } from '../../src/azure-net/engine'
import type { AzNetTopology } from '../../src/azure-net/model'
import { azP2sClientRoutes } from '../../src/azure-net/p2s'
import { azureObjectId } from '../../src/azure-identity'

const directory = process.env.P2S_EVIDENCE_DIR
assert(directory, 'Set P2S_EVIDENCE_DIR to a private evidence directory')
mkdirSync(directory, { recursive: true })
const save = (name: string, value: unknown) => {
  assert(/^[a-z0-9][a-z0-9.-]*\.json$/i.test(name), 'Output artifact must be a local JSON basename')
  writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + '\n')
}
const archivePath = join(directory, 'evidence.json')
const archive = existsSync(archivePath) ? JSON.parse(readFileSync(archivePath, 'utf8')) : undefined
function artifactText(name: string): string {
  assert(/^(?:[a-z0-9][a-z0-9.-]*[\\/])*[a-z0-9][a-z0-9.-]*\.json$/i.test(name),
    'Input artifact must be a relative JSON path without traversal')
  if (!archive) return readFileSync(join(directory!, name), 'utf8')
  assert.equal(archive.version, 1)
  const key = name.replaceAll('\\', '/')
  assert(Object.hasOwn(archive.artifacts, key), `Missing archived artifact: ${key}`)
  return JSON.stringify(archive.artifacts[key], null, 2) + '\n'
}
const artifact = (name: string) => JSON.parse(artifactText(name).replace(/^\uFEFF/, ''))
execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'src', 'package.json', 'package-lock.json'])
const source = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  version: JSON.parse(readFileSync('package.json', 'utf8')).version as string,
  engine: 'unified Full Hybrid',
}
const operation = process.argv[2]
if (operation === 'predict' || operation === 'predict-sequential') {
  assert(!archive, 'Never regenerate frozen predictions from a historical evidence archive')
}

function authored(): AzNetTopology {
  return {
    version: 2, kind: 'azure-network-topology', name: 'Issue282 bounded P2S static inter-WAN qualification',
    wans: ['a', 'b'].map(side => ({
      id: `wan-${side}`, name: `wan-${side}`, allowBranchToBranchTraffic: true,
    })),
    vwanHubs: ['a', 'b'].map((side, index) => ({
      id: `hub-${side}`, name: `hub-${side}`, wanId: `wan-${side}`,
      region: 'swedencentral', prefix: `10.246.${index * 2}.0/23`,
      preference: 'ExpressRoute', routingIntent: { private: false, internet: false },
    })),
    vnets: ['local', 'remote'].map((role, index) => ({
      id: role, name: role, prefixes: [`10.${242 + index}.1.0/24`],
      region: 'swedencentral', role: 'spoke',
      subnets: [{ id: `${role}-subnet`, name: 'workload', prefix: `10.${242 + index}.1.0/24` }],
      gateways: [], appliances: [], vwanHubAttachment: {
        hubId: index ? 'hub-b' : 'hub-a', enabled: true,
        hubRouting: { status: 'configured', associatedTableId: 'defaultRouteTable',
          propagatedTableIds: ['defaultRouteTable'], labels: ['default'] },
      },
    })),
    interWanVpns: [{
      id: 'static-s2s', name: 'Two managed gateways, static exports, BGP disabled',
      aHubId: 'hub-a', bHubId: 'hub-b', enabled: true, status: 'configured',
      aToB: ['10.242.1.0/24', '172.27.40.0/24'], bToA: ['10.243.1.0/24'],
    }],
    p2sGateways: [{
      id: 'p2s-a', name: 'p2s-a', hubId: 'hub-a', enabled: true, status: 'configured',
      configurations: [{ id: 'users', name: 'users', pools: ['172.27.40.0/24'],
        hubRouting: { status: 'configured', associatedTableId: 'defaultRouteTable',
          propagatedTableIds: ['defaultRouteTable'], labels: ['default'] } }],
    }],
    p2sClients: [{
      id: 'isolated-client', name: 'Isolated Linux OpenVPN client',
      gatewayId: 'p2s-a', configurationId: 'users', address: '172.27.40.4',
      connected: true, routes: { status: 'predicted', prefixes: [] },
    }],
    sites: [], siteLinks: [], erLocations: [], erLinks: [], vpnConnections: [],
    vnetPeerings: [], udrTables: [],
  }
}

function measure(topology: AzNetTopology) {
  const admitted = parseAzNetTopology(topology)
  const simulation = simulateAzNet(admitted)
  const client = admitted.p2sClients![0]
  return {
    clientRoutes: azP2sClientRoutes(admitted, simulation, client),
    hubTables: simulation.vwanHubTables,
    flows: admitted.vnets.map(vnet => {
      const address = vnet.prefixes[0].replace('0/24', '4')
      const pair = traceAzNetPair(admitted, simulation,
        { kind: 'p2sClient', clientId: client.id }, client.address,
        { kind: 'subnet', vnetId: vnet.id, subnetId: vnet.subnets[0].id }, address)
      return { destination: vnet.name, address, forward: pair.forward.status,
        reverse: pair.reverse.status, pair }
    }),
  }
}

function guest(name: string) {
  const command = artifact(name)
  assert.equal(command.properties.instanceView.executionState, 'Succeeded', name)
  assert.equal(command.properties.instanceView.exitCode, 0, name)
  const witness = JSON.parse(command.properties.instanceView.output)
  assert(Array.isArray(witness.interfaces) && Array.isArray(witness.mainRoutes), name)
  assert(Array.isArray(witness.freshTcpProbes) && witness.freshTcpProbes.length === 3,
    `${name}: Exactly three independent TCP probes required`)
  return witness
}

if (operation === 'predict') {
  assert(!existsSync(join(directory, 'prediction-pre-observation.json')), 'Never overwrite frozen predictions')
  const topology = parseAzNetTopology(authored())
  const baseline = measure(topology)
  for (const flow of baseline.flows) {
    assert.equal(flow.forward, 'delivered', JSON.stringify(flow.pair))
    assert.equal(flow.reverse, 'delivered', JSON.stringify(flow.pair))
  }
  const negative = structuredClone(topology)
  negative.interWanVpns![0].aToB = ['10.242.1.0/24']
  const withdrawn = measure(negative)
  const remote = withdrawn.flows.find(flow => flow.destination === 'remote')!
  assert.equal(remote.forward, 'delivered')
  assert.notEqual(remote.reverse, 'delivered')
  const local = withdrawn.flows.find(flow => flow.destination === 'local')!
  assert.equal(local.forward, 'delivered')
  assert.equal(local.reverse, 'delivered')
  const disconnected = structuredClone(topology)
  disconnected.p2sClients![0].connected = false
  for (const flow of measure(disconnected).flows) assert.notEqual(flow.forward, 'delivered')
  const result = {
    source, createdAt: new Date().toISOString(),
    caveats: ['Predictions, not live qualification.', 'Assigned client address is provisional until observed.',
      'Authentication, gateway instance selection, IPv6 and OS route limits are not simulated.'],
    baseline, missingDirectionalPoolExport: withdrawn, disconnected: measure(disconnected),
  }
  save('authored-pre-observation.json', topology)
  save('prediction-pre-observation.json', result)
  save('prediction-pre-observation.sha256.json', {
    sha256: createHash('sha256').update(JSON.stringify(result, null, 2) + '\n').digest('hex'),
    source, createdAt: result.createdAt,
  })
  console.log(JSON.stringify({ operation, source, baseline: baseline.flows.map(
    ({ destination, address, forward, reverse }) => ({ destination, address, forward, reverse })),
  withdrawn: withdrawn.flows.map(
    ({ destination, address, forward, reverse }) => ({ destination, address, forward, reverse })) }))
} else if (operation === 'predict-sequential') {
  assert(!existsSync(join(directory, 'prediction-sequential.json')), 'Never overwrite frozen predictions')
  const crossWan = parseAzNetTopology(authored())
  const sameWan = structuredClone(crossWan)
  sameWan.vnets.find(vnet => vnet.id === 'remote')!.vwanHubAttachment!.hubId = 'hub-a'
  sameWan.interWanVpns![0].enabled = false
  const negative = structuredClone(crossWan)
  negative.interWanVpns![0].aToB = ['10.242.1.0/24']
  const results = [
    { phase: 'same-wan', topology: sameWan, measurement: measure(sameWan) },
    { phase: 'static-interwan', topology: crossWan, measurement: measure(crossWan) },
    { phase: 'missing-pool-export', topology: negative, measurement: measure(negative) },
    { phase: 'restore', topology: crossWan, measurement: measure(crossWan) },
  ]
  for (const result of results) {
    const flow = result.measurement.flows.find(flow => flow.destination === 'remote')!
    assert.equal(flow.forward, 'delivered')
    assert.equal(flow.reverse === 'delivered', result.phase !== 'missing-pool-export')
  }
  const result = {
    source, createdAt: new Date().toISOString(),
    adaptation: 'One healthy workload is attached sequentially to access WAN then remote WAN. No simultaneous local+remote packet qualification.',
    gradedEndpoint: '10.243.1.4 only; the failed 10.242.1.4 VM is not a live endpoint.',
    results,
  }
  save('prediction-sequential.json', result)
  save('prediction-sequential.sha256.json', {
    source, createdAt: result.createdAt,
    sha256: createHash('sha256').update(JSON.stringify(result, null, 2) + '\n').digest('hex'),
  })
  console.log(JSON.stringify({ operation, phases: results.map(({ phase, measurement }) => ({
    phase, flows: measurement.flows.filter(flow => flow.destination === 'remote')
      .map(({ destination, address, forward, reverse }) => ({ destination, address, forward, reverse })),
  })) }))
} else if (operation === 'compare-guests') {
  const predictionText = artifactText('prediction-sequential.json')
  const identity = artifact('prediction-sequential.sha256.json')
  assert.equal(createHash('sha256').update(predictionText).digest('hex'), identity.sha256)
  const frozen = JSON.parse(predictionText)
  assert.deepEqual(frozen.source, source, 'Qualify the exact pre-observation source')
  const phases = artifact('phase-manifest.json')
  assert.deepEqual(phases.map((phase: { phase: string }) => phase.phase),
    frozen.results.map((phase: { phase: string }) => phase.phase))
  const results = phases.map((phase: {
    phase: string, client: string, remote: string, workloadPackets: string,
    clientPackets: string, topologySnapshot: string, stability: string, packetIntent: string,
  }) => {
    const prediction = frozen.results.find((item: { phase: string }) => item.phase === phase.phase)
    const client = guest(phase.client)
    const remote = guest(phase.remote)
    const clientInterface = client.interfaces.find((item: { name: string }) => item.name === 'tun0')
    assert.equal(clientInterface?.ipv4.length, 1)
    const clientIp: string = clientInterface.ipv4[0]
    assert.match(clientIp, /^172\.27\.40\.\d+$/)
    assert.equal(client.hostname, 'p2s-client')
    assert.equal(remote.hostname, 'p2s-remote')
    assert.equal(client.target, '10.243.1.4')
    assert.equal(remote.target, clientIp)
    assert.equal(client.routeGet[0].dev, 'tun0')
    assert.equal(client.routeGet[0].prefsrc, clientIp)
    assert.equal(client.tunnelEvidence.initializationCompleted, true)
    assert.equal(client.tunnelEvidence.authFailed, false)
    const topology: AzNetTopology = structuredClone(prediction.topology)
    const stability = artifact(phase.stability)
    assert.equal(stability.stable, true)
    assert(stability.consecutive.length >= 3)
    for (const observation of stability.consecutive) {
      assert.deepEqual(observation.failures, [])
      assert.deepEqual(observation.signature, stability.consecutive.at(-1).signature)
    }
    const firstScope = stability.consecutive[0].scope
    const lastScope = stability.consecutive.at(-1).scope
    assert(Date.parse(lastScope.startedAt) - Date.parse(firstScope.startedAt) >= 60_000)
    const packetIntent = artifact(phase.packetIntent)
    assert.equal(packetIntent.stability, phase.stability)
    const scopeAgeMs = Date.parse(packetIntent.startedAt) - Date.parse(lastScope.completedAt)
    assert(Number.isFinite(scopeAgeMs) && scopeAgeMs >= 0 && scopeAgeMs <= 900_000,
      `${phase.phase}: stale scoped evidence at packet-phase start`)
    const snapshot = stability.consecutive.at(-1).directory
    const configuration = (name: string) => artifact(join(snapshot, name))
    const selectedPath = (scope: string, kind: string, suffix: string) => {
      const routes = stability.consecutive.at(-1).signature[scope]
      assert(Array.isArray(routes) && routes.length > 0, `Missing selected route: ${scope}`)
      for (const route of routes) {
        assert.equal(route.nextHopType, kind)
        assert(Array.isArray(route.nextHops) && route.nextHops.length > 0)
        for (const nextHop of route.nextHops) assert(nextHop.toLowerCase().endsWith(suffix))
      }
    }
    if (phase.phase === 'same-wan') {
      selectedPath('hubAWorkload', 'Virtual Network Connection',
        '/virtualhubs/hub-a/hubvirtualnetworkconnections/remote-sequential')
      assert.deepEqual(stability.consecutive.at(-1).signature.hubBWorkload, [])
    } else {
      selectedPath('hubAWorkload', 'VPN_S2S_Gateway', '/vpngateways/s2s-a')
      selectedPath('hubBWorkload', 'Virtual Network Connection',
        '/virtualhubs/hub-b/hubvirtualnetworkconnections/remote-sequential')
    }
    const hubA = configuration('hub-a.json')
    const hubB = configuration('hub-b.json')
    assert.notEqual(hubA.properties.virtualWan.id, hubB.properties.virtualWan.id)
    const p2s = configuration('p2s-gateway.json')
    const users = p2s.properties.p2SConnectionConfigurations.find((item: { name: string }) => item.name === 'users')
    assert.deepEqual(users.properties.vpnClientAddressPool.addressPrefixes,
      topology.p2sGateways![0].configurations[0].pools)
    const allAttachments = ['a', 'b'].flatMap(side =>
      configuration(`hub-${side}-attachments.json`).value
        .map((item: { properties: { provisioningState: string, remoteVirtualNetwork: { id: string } } }) => ({ side, item })))
    assert(!allAttachments.some(({ item }) =>
      item.properties.remoteVirtualNetwork.id.toLowerCase().endsWith('/vnet-client')))
    assert.deepEqual(configuration('vnet-client-configuration.json').properties.virtualNetworkPeerings, [])
    const outsideRoutes = stability.consecutive.at(-1).signature.outsideNicWorkload
    assert(outsideRoutes.length > 0)
    for (const route of outsideRoutes) assert.equal(route.nextHopType, 'None')
    const attachments = allAttachments.filter(({ item }) =>
      item.properties.remoteVirtualNetwork.id.toLowerCase().endsWith('/vnet-remote'))
    assert.equal(attachments.length, 1)
    assert.equal(attachments[0].side, phase.phase === 'same-wan' ? 'a' : 'b')
    assert.equal(attachments[0].item.properties.provisioningState, 'Succeeded')
    if (phase.phase !== 'same-wan') {
      assert.deepEqual(configuration('site-remote-a.json').properties.addressSpace.addressPrefixes,
        topology.interWanVpns![0].aToB)
      assert.deepEqual(configuration('site-remote-b.json').properties.addressSpace.addressPrefixes,
        topology.interWanVpns![0].bToA)
      for (const side of ['a', 'b']) {
        assert.equal(configuration(`s2s-${side}.json`).properties.bgpSettings.asn, 65515)
        const connection = configuration(`connection-${side}.json`)
        assert.equal(connection.properties.provisioningState, 'Succeeded')
        assert(connection.links.every((link: { properties: { enableBgp: boolean } }) =>
          link.properties.enableBgp === false))
        assert(connection.links.some((link: { properties: { connectionStatus: string } }) =>
          link.properties.connectionStatus === 'Connected'))
      }
    }
    topology.p2sClients![0].address = clientIp
    topology.p2sClients![0].routes = {
      status: 'observed', capturedAt: client.at,
      prefixes: client.mainRoutes.filter((route: { dev: string }) => route.dev === 'tun0')
        .map((route: { dst: string }) => route.dst.includes('/') ? route.dst : `${route.dst}/32`),
    }
    const installedPrefixes = topology.p2sClients![0].routes.prefixes
    const predictedPrefixes: string[] = prediction.measurement.clientRoutes.prefixes
    assert.equal(prediction.measurement.clientRoutes.complete, true)
    for (const prefix of predictedPrefixes) {
      assert(installedPrefixes.includes(prefix), `${phase.phase}: predicted client route not installed: ${prefix}`)
    }
    const measurement = measure(topology)
    const flow = measurement.flows.find(item => item.destination === 'remote')!
    const expected = prediction.measurement.flows.find((item: { destination: string }) => item.destination === 'remote')
    assert.equal(flow.forward, expected.forward)
    assert.equal(flow.reverse, expected.reverse)
    const roundtripExpected = flow.forward === 'delivered' && flow.reverse === 'delivered'
    for (const [witness, identity] of [[client, 'p2s-remote'], [remote, 'p2s-client']] as const) {
      for (const probe of witness.freshTcpProbes) {
        assert.equal(probe.ok, roundtripExpected, `${phase.phase}: live TCP/model disagreement`)
        if (probe.ok) assert.equal(probe.identity, identity)
      }
    }
    const packets = (name: string) => {
      const command = artifact(name)
      assert.equal(command.properties.instanceView.executionState, 'Succeeded')
      assert.equal(command.properties.instanceView.exitCode, 0)
      const result = JSON.parse(command.properties.instanceView.output)
      assert(result.totalPackets > 0, `${phase.phase}: packet witness absent`)
      return result
    }
    const workloadPackets = packets(phase.workloadPackets)
    const clientPackets = packets(phase.clientPackets)
    const sentSyn = (line: string) => line.includes(`${clientIp}.`)
      && line.includes('> 10.243.1.4.8080: Flags [S]')
    assert(workloadPackets.handshakePackets.some(sentSyn), 'Workload must observe actual client SYN ingress')
    assert(clientPackets.handshakePackets.some(sentSyn), 'Client tunnel must observe actual SYN egress')
    if (roundtripExpected) {
      for (const capture of [workloadPackets, clientPackets]) {
        for (const key of ['clientSyn', 'workloadSyn', 'clientSynAck', 'workloadSynAck']) {
          assert(capture.handshakeCounts[key] >= 3, `${phase.phase}: incomplete independent TCP handshake`)
        }
      }
    } else {
      assert(workloadPackets.handshakeCounts.clientSyn >= 3)
      assert(workloadPackets.handshakeCounts.workloadSynAck >= 3, 'Healthy workload must emit SYN-ACK replies')
      assert.equal(clientPackets.handshakeCounts.workloadSynAck, 0, 'Return replies must not reach tunnel')
      assert(workloadPackets.handshakeCounts.workloadSyn >= 3, 'Workload must independently initiate TCP')
      assert.equal(clientPackets.handshakeCounts.workloadSyn, 0, 'Independent reverse SYN must not arrive')
      assert.equal(client.localEndpointHealthy, true)
      assert.equal(remote.localEndpointHealthy, true)
    }
    save(phase.topologySnapshot, topology)
    return {
      phase: phase.phase, clientIp, clientWitnessAt: client.at, workloadWitnessAt: remote.at,
      nativeModel: { forward: flow.forward, reverse: flow.reverse },
      liveRoundtrip: { clientInitiated: client.freshTcpProbes.map((p: { ok: boolean }) => p.ok),
        workloadInitiated: remote.freshTcpProbes.map((p: { ok: boolean }) => p.ok) },
      actualClientRoutes: client.mainRoutes, clientTunnelEvidence: client.tunnelEvidence,
      clientRouteComparison: {
        predictedPrefixes, installedPrefixes,
        missingPredictedPrefixes: predictedPrefixes.filter(prefix => !installedPrefixes.includes(prefix)),
        additionalInstalledPrefixes: installedPrefixes.filter(prefix => !predictedPrefixes.includes(prefix)),
        boundary: 'Required modeled workload prefixes checked, not equality with the complete OS tunnel RIB.',
      },
      workloadPackets, clientPackets, measurement,
      configurationEvidence: { stability: phase.stability, snapshot, firstScope, lastScope,
        packetIntent: phase.packetIntent, scopeAgeSecondsAtPacketStart: scopeAgeMs / 1000 },
      nativeTopology: phase.topologySnapshot,
    }
  })
  save('live-model-comparison.json', { source, predictionSha256: identity.sha256, results,
    boundary: 'Explicit native configuration plus independently observed client ownership/routes. Structural Azure capture is evaluated separately; it never invents connected clients or static-branch completeness.' })
  console.log(JSON.stringify({ operation, source, phases: results.map(({ phase, nativeModel, liveRoundtrip }: {
    phase: string, nativeModel: unknown, liveRoundtrip: unknown,
  }) => ({ phase, nativeModel, liveRoundtrip })) }))
} else if (operation === 'import') {
  assert.deepEqual(artifact('prediction-sequential.sha256.json').source, source,
    'Replay the capture against the qualified source, not a later checkout')
  const a = artifact('capture-a.json')
  const b = artifact('capture-b.json')
  assert.equal(a.complete, true)
  assert.equal(b.complete, true)
  assert.equal(a.wan.type, 'Standard')
  assert.equal(b.wan.type, 'Standard')
  const prefix = a.hubs[0].id.slice(0, a.hubs[0].id.indexOf('/providers/'))
  const baseline = artifact('interwan-stability.json')
  assert.equal(baseline.stable, true)
  const snapshot = baseline.consecutive.at(-1).directory
  const exportsFromSite = (name: string): string[] =>
    artifact(join(snapshot, name)).properties.addressSpace.addressPrefixes
  const declared = {
    kind: 'azure-vwan-federation', version: 1, name: 'Issue282 live separate WAN captures',
    captures: [a, b], interWanVpns: [{
      ...authored().interWanVpns![0],
      aHubId: `${prefix}/providers/Microsoft.Network/virtualHubs/hub-a`,
      bHubId: `${prefix}/providers/Microsoft.Network/virtualHubs/hub-b`,
      aToB: exportsFromSite('site-remote-a.json'),
      bToA: exportsFromSite('site-remote-b.json'),
    }],
  }
  const result = importAzNetCapture(declared)
  assert.equal(result.topology.wans?.length, 2)
  assert.equal(result.topology.vwanHubs.length, 2)
  assert.equal(result.topology.vnets.length, 2)
  assert.equal(result.topology.p2sGateways?.length, 1)
  assert.deepEqual(result.topology.p2sGateways![0].configurations[0].pools, ['172.27.40.0/24'])
  assert.equal(result.topology.p2sClients?.length ?? 0, 0)
  assert.deepEqual(parseAzNetTopology(JSON.parse(JSON.stringify(result.topology))), result.topology)
  const comparison = result.observations
    ? compareAzNetWithObservations(result.topology, simulateAzNet(result.topology), result.observations)
    : null
  assert(comparison, 'Observed route snapshots must survive import')
  assert.equal(comparison.totalMatchedRoutes, 0)
  assert.equal(comparison.totalMismatchedRoutes, 0)
  assert.equal(comparison.totalUnknownRoutes, 7, 'Incomplete branch/next-hop evidence must not become false parity')
  save('federated-capture.json', declared)
  save('imported-native.json', result.topology)
  save('imported-comparison.json', { source, comparison, warnings: result.warnings,
    configurationSnapshot: snapshot,
    interWanExports: 'Explicit native configuration derived independently from deployed static VPN site prefixes.',
    liveClientOwnership: 'Not inferred by collector. Must be attached separately from guest witnesses.' })
  console.log(JSON.stringify({ operation, wans: 2, hubs: 2, vnets: 2, p2sGateways: 1,
    matchedRoutes: comparison.totalMatchedRoutes, mismatchedRoutes: comparison.totalMismatchedRoutes,
    unknownRoutes: comparison.totalUnknownRoutes,
    gatewayId: result.topology.p2sGateways![0].id,
    expectedHubId: azureObjectId('hub', declared.interWanVpns[0].aHubId) }))
} else {
  throw new Error('Use predict, predict-sequential, compare-guests or import')
}
