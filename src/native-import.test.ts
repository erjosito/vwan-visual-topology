import { describe, expect, it } from 'vitest'
import { nativeSpokeGroupingTopology } from '../tests/fixtures/spoke-grouping'
import { prepareNativeImport } from './native-import'
import { validateTopology } from './validation'
import { simulate, traceFlow } from './routing'
import { generateBicep } from './bicep-export'
import { executePlatform } from './platform/service'

describe('reviewable native imports with unknown addresses', () => {
  it('keeps strict admission and preserves every object through explicit recovery and round trips', () => {
    const input = nativeSpokeGroupingTopology()
    input.spokes[1].prefixes = []
    input.spokes[4].prefixes = []
    const original = JSON.stringify(input)
    expect(() => validateTopology(input)).toThrow(/at least one prefix.*Workload 1.*spoke-1/)
    const { topology, unresolved } = prepareNativeImport(input)
    expect(unresolved).toEqual([{ id: 'spoke-1', name: 'Workload 1' }, { id: 'spoke-4', name: 'Workload 4' }])
    expect(topology.spokes).toEqual(input.spokes.map(spoke => spoke.prefixes.length ? spoke : { ...spoke, addressSpaceStatus: 'unknown' }))
    expect(JSON.stringify(input)).toBe(original)
    expect(validateTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(prepareNativeImport(topology).unresolved).toEqual([])
    topology.spokes[1].prefixes = ['10.2.0.0/24']
    expect(validateTopology(topology).spokes[1].addressSpaceStatus).toBeUndefined()
  })

  it('does not turn unrelated invalid input into a successful recovery', () => {
    const input = nativeSpokeGroupingTopology()
    input.spokes[0].prefixes = []
    input.spokes[1].prefixes = ['not-an-address']
    expect(() => prepareNativeImport(input)).toThrow(/Invalid spoke IPv4/)
    input.spokes[1].prefixes = ['10.2.0.0/24']
    input.spokes[0].subnets = [{ id: 'unresolved-subnet', name: 'Workloads', prefix: '10.1.0.0/25' }]
    expect(() => prepareNativeImport(input)).toThrow(/unknown address space cannot contain subnet inventory/)
  })

  it('keeps unknown addresses out of routing claims and deployment exports', () => {
    const input = nativeSpokeGroupingTopology()
    input.spokes[1].prefixes = []
    const { topology } = prepareNativeImport(input)
    const simulation = simulate(topology)
    expect(simulation.warnings.join('\n')).toMatch(/Workload 1.*address space is unknown/)
    expect(simulation.hubTableCoverage?.['hub-a'].defaultRouteTable.complete).toBe(false)
    expect(simulation.tables['hub-a'].some(row => row.selected.some(route => route.siteId === 'spoke-1'))).toBe(false)
    expect(traceFlow(topology, simulation, 'hub-a', '10.3.0.4').every(path => path.status === 'unknown')).toBe(true)
    const result = executePlatform({
      contractVersion: 1, operation: 'evaluate', document: { mode: 'vwan', topology },
      requirements: [
        { id: 'known-route', kind: 'route', table: 'hub-a', prefix: '10.1.0.0/24', expectation: 'present' },
        ...(['allow', 'deny'] as const).map(expectation => ({
          id: expectation, kind: 'flow' as const, source: { kind: 'spoke' as const, id: 'spoke-0' },
          target: { kind: 'spoke' as const, id: 'spoke-2' }, sourceAddress: '10.1.0.4', destinationAddress: '10.3.0.4', expectation,
        })),
      ],
    })
    expect(result.errors).toEqual([])
    expect(result.assessments.map(assessment => assessment.outcome)).toEqual(['not assessed', 'not assessed', 'not assessed'])
    expect(() => generateBicep(topology, { wanName: 'wan', location: 'swedencentral', hubs: [] })).toThrow(/address spaces are unknown/)
  })
})
