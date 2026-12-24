import { it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolve } from 'node:path'
import { applicationFixture } from '../tests/fixtures/application'
import { opnHaBackend, opnazureHaTopology } from '../tests/fixtures/opnazure-ha-interfaces'
import { executePlatform } from '../src/platform/service'
import type { PlatformRequest } from '../src/platform/contract'

it('preserves Gateway chain and conditional Private Resolver evidence through the built MCP worker', async () => {
  const topology = applicationFixture(), owner = { kind: 'vnet' as const, id: 'original-network' }
  topology.vnets[0].subnets.push({ id: 'inbound', name: 'Inbound', prefix: '10.1.3.0/28' })
  topology.sites.push({ id: 'site', name: 'Site', asn: 65001, prefixes: ['10.3.0.0/16'] })
  const inputs: { section: 'gatewayChain' | 'privateResolver'; topic: 'gateway-chain' | 'private-resolver'; input: PlatformRequest }[] = [
    { section: 'gatewayChain', topic: 'gateway-chain', input: {
      contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology: opnazureHaTopology() },
      gatewayChain: { version: 1, consumer: { kind: 'load-balancer', loadBalancerId: 'OPNsense-External-LB', frontendId: 'OPNsense-External-LB-FW' },
        gateway: { id: 'gateway', frontend: { id: 'gateway-frontend', owner: { kind: 'vnet', id: 'OPN-VNET' },
          subnetId: 'Untrusted-Subnet', address: '10.0.0.10' }, ruleId: 'rule', poolId: 'pool', backend: opnHaBackend('Primary', 'Untrusted'),
        tunnels: [{ id: 'external', type: 'external', protocol: 'vxlan', vni: 801, port: 10800 },
          { id: 'internal', type: 'internal', protocol: 'vxlan', vni: 800, port: 10801 }], transparentForwarding: 'declared' } },
    } },
    { section: 'privateResolver', topic: 'private-resolver', input: {
      contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology },
      privateResolver: { version: 1, name: 'app.example.test', type: 'A', cache: 'fresh',
        source: { kind: 'site', siteId: 'site', inboundEndpointId: 'endpoint' },
        configuration: { version: 1, coverage: 'complete',
          zones: [{ id: 'zone', name: 'example.test', recordSetCoverage: 'complete',
            recordSets: [{ id: 'record', name: 'app', type: 'A', ttl: 300, addresses: ['10.1.1.4'] }] }],
          links: [{ id: 'link', zoneId: 'zone', owner, state: 'completed', resolutionPolicy: 'Default' }] },
        forwarding: { coverage: 'complete', inboundEndpoints: [{ id: 'endpoint', owner, subnetId: 'inbound', address: '10.1.3.4', state: 'succeeded' }],
          rulesets: [] } },
    } },
  ]
  const client = new Client({ name: 'gateway-resolver-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('platform-dist', 'mcp.cjs')], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError || !response.structuredContent) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, unknown>
  }
  const handles: unknown[] = []
  try {
    const capabilities = await call('get_capabilities')
    for (const { section, topic, input } of inputs) {
      expect(capabilities).toHaveProperty(section)
      expect(await call('get_schema', { mode: 'full', topic })).toHaveProperty('schema')
      const expected = executePlatform(input)
      expect(expected.errors).toEqual([])
      const started = await call('start_simulation', { request: input })
      handles.push(started.handle)
      let state: Record<string, unknown> = {}
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle: started.handle })
        if (state.status === 'finished') break
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      expect(state.status).toBe('finished')
      expect(state.resultStatus).toBe('not assessed')
      expect(state.sections).toContain(section)
      let json = '', offset = 0
      for (;;) {
        const page = await call('get_evidence', { handle: started.handle, section, offset, limit: 16000 })
        if (typeof page.jsonText !== 'string' || !page.jsonText.length) throw new Error('Missing evidence page.')
        json += page.jsonText
        if (page.complete) break
        offset += page.jsonText.length
      }
      expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(expected[section])))
      await call('release_job', { handle: handles.pop() })
    }
  } finally {
    for (const handle of handles) await call('release_job', { handle })
    await client.close()
  }
}, 60_000)
