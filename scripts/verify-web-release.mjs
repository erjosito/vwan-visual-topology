import { createHash, randomUUID } from 'node:crypto'
import { stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { candidateVersion, validateArchivePaths, verifyCandidate } from './release-candidate.mjs'

const repository = 'erjosito/vwan-visual-topology'
export const productionOrigins = ['https://aznet-simulator.com', 'https://vwan-simulator.com']
const deploymentOnlyFiles = ['staticwebapp.config.json']
const requireValue = (condition, message) => { if (!condition) throw new Error(message) }
const hasControl = (value) => [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)

function siteBase(value) {
  requireValue(typeof value === 'string' && /^https?:\/\/[^/?#]+(?:\/[^?#]*)?$/.test(value)
    && !/[\\%\s]/.test(value) && !hasControl(value), 'Expected an HTTP(S) site base without credentials, query, fragment or encoded paths')
  const url = new URL(value)
  requireValue(!value.split('/')[2].includes('@'), 'Site credentials are not allowed')
  requireValue(url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
    'HTTP is allowed only for loopback test servers; public sites require HTTPS')
  const path = value.slice(value.indexOf('://') + 3).replace(/^[^/]+\/?/, '').replace(/\/$/, '')
  if (path) validateArchivePaths(path.split('/').map((part) => {
    requireValue(part.length > 0, 'Empty site base path segment')
    return part
  }))
  requireValue(!value.includes('//', value.indexOf('://') + 3), 'Empty site base path segment')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

async function checkFile(base, entry, mode, token) {
  const url = new URL(entry.path.split('/').map(encodeURIComponent).join('/'), base)
  if (mode === 'cache-busted') url.searchParams.set('release-proof', token)
  const result = {
    path: entry.path || '/', mode, requestUrl: url.href, checkedAt: new Date().toISOString(),
    expectedSha256: entry.sha256, expectedBytes: entry.bytes, matched: false,
  }
  try {
    const response = await fetch(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit',
      headers: { 'accept-encoding': 'identity' }, signal: AbortSignal.timeout(20000),
    })
    Object.assign(result, {
      status: response.status, contentType: response.headers.get('content-type'),
      etag: response.headers.get('etag'), cacheControl: response.headers.get('cache-control'),
      age: response.headers.get('age'), location: response.headers.get('location'),
    })
    const hash = createHash('sha256')
    const html = []
    let bytes = 0
    for await (const chunk of response.body ?? []) {
      bytes += chunk.length
      result.actualBytes = bytes
      requireValue(bytes <= entry.bytes, 'Response exceeds candidate file size')
      hash.update(chunk)
      if (entry.path === '' || entry.path === 'index.html') html.push(chunk)
    }
    result.actualBytes = bytes
    result.actualSha256 = hash.digest('hex')
    if (entry.path === '' || entry.path === 'index.html') {
      result.applicationVersion = Buffer.concat(html).toString('utf8')
        .match(/<meta name="application-version" content="([^"]+)">/)?.[1] ?? null
    }
    result.matched = response.status === 200 && result.actualSha256 === entry.sha256
    if (!result.matched) result.error = response.status !== 200 ? `HTTP ${response.status}` : 'Payload checksum mismatch'
  } catch (error) {
    result.error = `${result.status && result.status !== 200 ? `HTTP ${result.status}: ` : ''}${error.message}${error.cause?.code ? ` (${error.cause.code})` : ''}`
  }
  return result
}

export async function verifyWebRelease(directory, expected, { origins = productionOrigins, cacheBust = false } = {}) {
  requireValue(expected?.repository === repository && expected.target === 'web', 'Expected this repository and web target')
  requireValue(/^[a-f0-9]{40}$/.test(expected.sourceSha ?? '') && /^[1-9]\d*$/.test(expected.runId ?? '')
    && Number.isSafeInteger(expected.runAttempt) && expected.runAttempt > 0, 'Expected exact source SHA, run ID and attempt')
  candidateVersion(expected.version)
  requireValue(Array.isArray(origins) && origins.length > 0 && origins.length <= 8, 'Expected one to eight explicit site bases')
  const bases = origins.map(siteBase)
  requireValue(new Set(bases).size === bases.length, 'Duplicate site bases')
  const manifest = await verifyCandidate(resolve(directory), expected)
  requireValue(manifest.version === expected.version && manifest.packageVersion === expected.version, 'Candidate version mismatch')
  const names = Object.keys(manifest.files)
  validateArchivePaths(names)
  for (const name of names) {
    requireValue(!/[?#%]/.test(name) && !hasControl(name) && name.split('/').every(Boolean),
      `Unsafe public payload path: ${name}`)
  }
  const entries = await Promise.all(names.filter((name) => !deploymentOnlyFiles.includes(name)).map(async (name) => ({
    path: name, sha256: manifest.files[name], bytes: (await stat(resolve(directory, 'payload', name))).size,
  })))
  entries.unshift({ ...entries.find((entry) => entry.path === 'index.html'), path: '' })
  const report = {
    schema: 1, startedAt: new Date().toISOString(),
    candidate: {
      repository: manifest.repository, target: manifest.target, sourceSha: manifest.sourceSha,
      runId: manifest.runId, runAttempt: manifest.runAttempt, version: manifest.version,
      packageVersion: manifest.packageVersion,
    },
    localCandidateValidated: true, localFileCount: names.length, deploymentOnlyFiles,
    provenance: 'Local candidate identity and payload checksums only; authenticated CI qualification, archive digest and promotion receipt are not checked.',
    requestPolicy: { timeoutMs: 20000, concurrency: 8, redirects: 'rejected', retries: 0, cacheBust },
    sites: [], matched: false,
  }
  const token = `${manifest.runId}-${manifest.runAttempt}-${randomUUID()}`
  for (const base of bases) {
    const requests = entries.flatMap((entry) => (cacheBust ? ['ordinary', 'cache-busted'] : ['ordinary']).map((mode) => ({ entry, mode })))
    const results = new Array(requests.length)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(8, requests.length) }, async () => {
      while (next < requests.length) {
        const index = next++
        const { entry, mode } = requests[index]
        results[index] = await checkFile(base, entry, mode, token)
      }
    }))
    report.sites.push({ base, matched: results.every((result) => result.matched), results })
  }
  report.matched = report.sites.every((site) => site.matched)
  report.completedAt = new Date().toISOString()
  return report
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'source-sha': { type: 'string' }, 'run-id': { type: 'string' },
      'run-attempt': { type: 'string' }, version: { type: 'string' },
      origin: { type: 'string', multiple: true }, report: { type: 'string' },
      'cache-bust': { type: 'boolean', default: false },
    },
  })
  requireValue(positionals.length === 1 && /^[1-9]\d*$/.test(values['run-attempt'] ?? ''),
    'Usage: node scripts/verify-web-release.mjs <candidate-directory> --source-sha <SHA> --run-id <ID> --run-attempt <N> --version <version> [--origin <site-base>] [--cache-bust] [--report <new-file.json>]')
  const report = await verifyWebRelease(positionals[0], {
    repository, target: 'web', sourceSha: values['source-sha'], runId: values['run-id'],
    runAttempt: Number(values['run-attempt']), version: values.version,
  }, { origins: values.origin, cacheBust: values['cache-bust'] })
  if (values.report) await writeFile(values.report, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' })
  console.log(`Candidate ${report.candidate.version} source=${report.candidate.sourceSha} CI=${report.candidate.runId}/${report.candidate.runAttempt}`)
  for (const site of report.sites) {
    const failures = site.results.filter((result) => !result.matched)
    console.log(`${site.matched ? 'MATCH' : 'MISMATCH'} ${site.base}: ${site.results.length - failures.length}/${site.results.length} GETs match`)
    for (const result of failures.slice(0, 10)) console.error(`  ${result.mode} ${result.path}: ${result.error}`)
    if (failures.length > 10) console.error(`  ... ${failures.length - 10} more failures (use --report for all results)`)
  }
  console.log(report.provenance)
  if (!report.matched) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
