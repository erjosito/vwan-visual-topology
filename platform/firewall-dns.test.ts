import { describe, expect, it } from 'vitest'
import { executePlatform } from '../src/platform/service'
import { validatePlatformResult } from '../src/platform/result'
import { createPlatformRequest } from '../src/platform/request'
import { discoverSchema, simulationRequestSchema } from './schemas'
import { firewallDnsRequest, firewallDnsTopology } from '../tests/fixtures/firewall-dns'
import { evaluateFirewallDns } from '../src/firewall-dns'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolve } from 'node:path'

const request = () => createPlatformRequest({ contractVersion: 2, operation: 'simulate',
  document: { mode: 'full', topology: firewallDnsTopology() }, firewallDns: firewallDnsRequest() })
describe('Firewall DNS platform contract', () => {
  it('preserves the shared headless result and strict worker evidence identity', () => {
    const input = request(), result = executePlatform(input)
    expect(result.errors).toEqual([])
    expect(result.firewallDns).toEqual(evaluateFirewallDns(input.document.topology, input.firewallDns))
    expect(validatePlatformResult(result, input)).toEqual(result)
    expect(() => validatePlatformResult({ ...result, firewallDns: undefined }, input)).toThrow(/DNS worker/)
    expect(() => validatePlatformResult({ ...result, simulation: undefined }, input)).toThrow(/DNS worker/)
    expect(() => validatePlatformResult({ ...result, firewallDns: { ...result.firewallDns, client: { ...input.firewallDns!.client, nicId: 'other' } } }, input)).toThrow(/DNS worker/)
  })
  it('advertises a structural DNS schema and rejects legacy/mixed/malformed requests', () => {
    expect(discoverSchema('full', 'firewall-dns').schema).toHaveProperty('properties')
    expect(simulationRequestSchema.safeParse(request()).success).toBe(true)
    expect(executePlatform({ ...request(), contractVersion: 1 }).status).toBe('invalid')
    expect(executePlatform({ ...request(), requirements: [] }).status).toBe('invalid')
    expect(executePlatform({ ...request(), operation: 'evaluate' }).status).toBe('invalid')
    const input = request()
    expect(executePlatform({ ...input, firewallDns: { ...input.firewallDns, invented: true } }).status).toBe('invalid')
  })
  it('retains the same bounded DNS evidence through a real MCP worker', async () => {
    const client = new Client({ name: 'firewall-dns-test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('platform-dist', 'mcp.cjs')], stderr: 'pipe' }))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const response = await client.callTool({ name, arguments: args })
      if (response.isError || !response.structuredContent) throw new Error(JSON.stringify(response.content))
      return response.structuredContent as Record<string, unknown>
    }
    try {
      expect(await call('get_capabilities')).toHaveProperty('firewallDns.multipleServers')
      expect(await call('get_schema', { mode: 'full', topic: 'firewall-dns' })).toHaveProperty('schema.properties')
      const input = request(), expected = executePlatform(input)
      const { handle } = await call('start_simulation', { request: input })
      let state
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle })
        if (state.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(state).toMatchObject({ status: 'finished', resultStatus: 'not assessed' })
      expect(state!.sections).toContain('firewallDns')
      let text = ''
      for (let offset = 0; offset < 1_000_000;) {
        const chunk = await call('get_evidence', { handle, section: 'firewallDns', offset, limit: 4000 })
        expect(chunk.available).toBe(true)
        text += chunk.jsonText
        if (chunk.complete) break
        offset = Number(chunk.nextOffset)
      }
      expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(expected.firewallDns)))
      await call('release_job', { handle })
    } finally { await client.close() }
  }, 15_000)
})
