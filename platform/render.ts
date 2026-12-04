import { Resvg } from '@resvg/resvg-js'
import { createFlowExportScene, flowExportOptions, flowSceneSvg } from '../src/flow-export'
import type { FlowExportOptions } from '../src/flow-export'
import { encodeFlowGif } from '../src/flow-export-gif'
import type { PlatformResult } from '../src/platform/contract'

export async function renderFlow(result: PlatformResult, assessmentId: string, input: FlowExportOptions = {}) {
  const started = performance.now()
  const cpu = process.cpuUsage()
  const options = flowExportOptions(input)
  const scene = createFlowExportScene(result, assessmentId, options)
  const raster = (svg: string) => {
    const start = performance.now()
    const initialCpu = process.cpuUsage()
    const renderer = new Resvg(svg, { font: { defaultFontFamily: 'Arial' } })
    const initialized = performance.now()
    const rendered = renderer.render()
    console.error('render-diagnostic', JSON.stringify({
      pid: process.pid, assessmentId, at: new Date().toISOString(),
      initializationMs: initialized - start, rasterMs: performance.now() - initialized, cpu: process.cpuUsage(initialCpu),
    }))
    return rendered
  }
  const bytes = options.format === 'svg'
    ? new TextEncoder().encode(flowSceneSvg(scene, 0, true))
    : options.format === 'png'
      ? new Uint8Array(raster(flowSceneSvg(scene)).asPng())
      : await encodeFlowGif(scene, async svg => new Uint8Array(raster(svg).pixels))
  console.error('render-diagnostic', JSON.stringify({
    pid: process.pid, assessmentId, phase: 'encoded', format: options.format,
    elapsedMs: performance.now() - started, cpu: process.cpuUsage(cpu),
  }))
  return {
    scene, bytes,
    mimeType: { gif: 'image/gif', svg: 'image/svg+xml', png: 'image/png' }[options.format],
    format: options.format,
  }
}
