import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile, access } from 'node:fs/promises'
import { request } from 'node:http'
import { createProductionServer } from './production-server.mjs'
import { assetGraph, initialAssetGraph } from './production-assets.mjs'

const config = JSON.parse(await readFile('dist/staticwebapp.config.json', 'utf8'))
const server = await createProductionServer({ port: 0 })
const origin = `http://127.0.0.1:${server.address().port}`
const hostStatus = (host, forwarded) => new Promise((accept, reject) => {
  const pending = request(origin, { headers: { Host: host, ...(forwarded ? { 'X-Forwarded-Host': forwarded } : {}) } }, (response) => {
    response.resume()
    response.on('end', () => accept(response.statusCode))
  })
  pending.on('error', reject)
  pending.end()
})
after(async () => {
  server.closeAllConnections()
  await new Promise((accept) => server.close(accept))
})

test('built application and auth pages identify the canonical source version', async () => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  for (const page of ['index.html', 'auth-redirect.html']) {
    const html = await readFile(`dist/${page}`, 'utf8')
    assert.ok(html.includes(`<meta name="application-version" content="${version}">`), page)
  }
})

test('serves exact dist bytes, SWA headers, asset caching and navigation exclusions', async () => {
  const response = await fetch(origin)
  assert.equal(await response.text(), await readFile('dist/index.html', 'utf8'))
  for (const [name, value] of Object.entries(config.globalHeaders)) assert.equal(response.headers.get(name), value)
  const html = await readFile('dist/index.html', 'utf8')
  const entry = html.match(/type="module"[^>]*src="([^"]+)"/)[1]
  const asset = await fetch(new URL(entry, origin))
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.match(asset.headers.get('content-type'), /^text\/javascript/)
  assert.equal((await fetch(`${origin}/workspace`)).status, 200)
  for (const path of ['/api/missing', '/.auth/missing', '/assets/missing.js', '/docs/missing', '/scripts/missing', '/missing.json', '/missing.png']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path)
  }
  const head = await fetch(`${origin}/theme-bootstrap.js`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.ok(Number(head.headers.get('content-length')) > 0)
})

test('only maps explicit test hosts and never exposes files outside dist', async () => {
  for (const host of ['vwan-simulator.com', 'www.vwan-simulator.com', 'aznet-simulator.com', 'www.aznet-simulator.com']) {
    assert.equal(await hostStatus(host), 200)
  }
  assert.equal(await hostStatus('aznet-simulator.com.evil.invalid'), 421)
  assert.equal(await hostStatus('evil.invalid', 'aznet-simulator.com'), 421)
  assert.equal((await fetch(`${origin}/..%2fpackage.json`)).status, 403)
  assert.equal((await fetch(origin, { method: 'POST' })).status, 405)
})

test('stable WAN collector URL serves the canonical public source unchanged', async () => {
  await assert.rejects(access('src/collect-azure-vwan.ps1'), { code: 'ENOENT' })
  const response = await fetch(`${origin}/scripts/collect-azure-vwan.ps1`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/plain/)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile('public/scripts/collect-azure-vwan.ps1'))
})

test('entry graph retains the measured local gzip budget without eagerly referencing workspaces or GIF encoding', async () => {
  const graph = await initialAssetGraph()
  assert.ok(graph.localGzipBytes <= 130_000, `Entry graph: ${graph.localGzipBytes} local gzip bytes`)
  assert.ok(!graph.files.some(({ path }) => /\/(?:App|AzureNetApp)-/.test(path)))
  assert.ok(!graph.files.some(({ path }) => /\/flow-gif-codec-/.test(path)))
  assert.ok(!graph.files.some(({ path }) => /\/japanese-catalog-/.test(path)))
  assert.ok(!graph.files.some(({ path }) => /\/(?:FlowExplorer|packet-flow|ha-packet-preset)-/.test(path)))
})

test('Japanese localization does not eagerly load optional gallery evidence', async () => {
  const files = await readdir('dist/assets')
  const catalog = files.find((file) => /^japanese-catalog-.*\.js$/.test(file))
  assert.ok(catalog, 'Japanese localization bundle must exist')
  const graph = await assetGraph([`/assets/${catalog}`])
  assert.ok(!graph.files.some(({ path }) => /\/(?:sample-catalog|gallery-(?:aznet|vwan)-evidence)-/.test(path)),
    'Localized startup must not pull in the English gallery catalog or evidence')
})

test('Limits remains outside the full workspace startup dependency graph', async () => {
  const files = await readdir('dist/assets')
  const workspace = files.find(file => /^AzureNetApp-.*\.js$/.test(file))
  assert.ok(workspace)
  assert.ok(files.some(file => /^LimitsView-.*\.js$/.test(file)), 'Limits must have a lazy bundle')
  const graph = await assetGraph([`/assets/${workspace}`])
  assert.ok(!graph.files.some(({ path }) => /\/LimitsView-/.test(path)), 'Limits must load only when opened')
})

test('routing helpers share their already-eager core chunks', async () => {
  const files = await readdir('dist/assets')
  const workspace = files.find(file => /^AzureNetApp-.*\.js$/.test(file))
  assert.ok(workspace)
  const graph = await assetGraph([`/assets/${workspace}`])
  assert.ok(graph.files.some(({ path }) => /\/azure-net-core-/.test(path)))
  assert.ok(!graph.files.some(({ path }) => /\/(?:route-selection|vpn-sessions|hub-routing|route-maps|coexistence|p2s|connected-groups|endpoints|udr-regions|vpn-er|failures)-/.test(path)),
    'Already-eager routing helpers must not add independent startup compression overhead')
})

test('packet endpoint resolution remains outside full workspace startup', async () => {
  const files = await readdir('dist/assets')
  const workspace = files.find(file => /^AzureNetApp-.*\.js$/.test(file))
  assert.ok(workspace)
  const graph = await assetGraph([`/assets/${workspace}`])
  assert.ok(!graph.files.some(({ path }) => /\/flow-packet-endpoint-/.test(path)))
  for (const { path } of graph.files.filter(({ path }) => path.endsWith('.js'))) {
    const source = await readFile(`dist${path}`, 'utf8')
    assert.ok(!source.includes('Choose a source and destination before adding packet details.'),
      'Packet-only endpoint resolution must load with the packet panel, not routing metadata')
  }
})

test('Firewall Policy authoring remains outside the full workspace startup dependency graph', async () => {
  const files = await readdir('dist/assets')
  const workspace = files.find(file => /^AzureNetApp-.*\.js$/.test(file))
  assert.ok(workspace)
  assert.ok(files.some(file => /^FirewallPolicyEditor-.*\.js$/.test(file)), 'Firewall Policy authoring must have a lazy bundle')
  const graph = await assetGraph([`/assets/${workspace}`])
  assert.ok(!graph.files.some(({ path }) => /\/firewall-policy-[\w-]{8}\.js$/.test(path)),
    'Already-eager Firewall Policy admission must share the core chunk rather than add a circular startup split')
  assert.ok(!graph.files.some(({ path }) => /\/(?:FirewallPolicyEditor|FirewallFilterCollectionEditor|FirewallDnatCollectionEditor|FirewallDnsBindingEditor|firewall-policy-edit|firewall-policy-messages-ja)-/.test(path)),
    'Firewall Policy authoring and its metadata must load only when opened')
  for (const { path } of graph.files.filter(({ path }) => path.endsWith('.js'))) {
    const source = await readFile(`dist${path}`, 'utf8')
    assert.ok(!source.includes('Changes affect every Firewall attached to this policy.'),
      'Editor-only localization metadata must not enter the startup graph')
    assert.ok(!source.includes('Migrate legacy Firewall declarations before attaching a policy'),
      'Editor-only migration and attachment actions must not enter the startup graph')
  }
})

test('optional Firewall control evaluation, scenarios and localization stay outside startup graphs', async () => {
  const files = await readdir('dist/assets')
  for (const prefix of ['AzureNetApp', 'japanese-catalog']) {
    const entry = files.find(file => file.startsWith(`${prefix}-`) && file.endsWith('.js'))
    assert.ok(entry)
    const graph = await assetGraph([`/assets/${entry}`])
    assert.ok(!graph.files.some(({ path }) => /\/(?:FirewallControlAssessment|firewall-control-assessment|firewall-control-messages-ja)-/.test(path)))
    for (const { path } of graph.files.filter(({ path }) => path.endsWith('.js'))) {
      const source = await readFile(`dist${path}`, 'utf8')
      assert.ok(!source.includes('Original destination IPv4') || !source.includes('Bind scenario to current request'),
        'Control scenario authoring must remain optional')
      assert.ok(!source.includes('Firewall controls: exact IPv4 address required.'),
        'Control evaluator/admission must remain optional')
      assert.ok(!source.includes('The original request must select a supported HTTPS application allow rule'),
        'Control evidence semantics must remain optional')
      assert.ok(!source.includes('Premium and TLS mode are policy-derived declared configuration.'),
        'Inspected AppGW composition must remain optional')
    }
  }
})

test('Firewall DNS evaluation and presentation remain outside startup asset graphs', async () => {
  const files = await readdir('dist/assets')
  for (const prefix of ['AzureNetApp', 'japanese-catalog']) {
    const entry = files.find(file => file.startsWith(`${prefix}-`) && file.endsWith('.js'))
    assert.ok(entry)
    const graph = await assetGraph([`/assets/${entry}`])
    assert.ok(!graph.files.some(({ path }) => /\/(?:FirewallDnsPanel|PrivateDnsDialog|firewall-dns)-/.test(path)))
    for (const { path } of graph.files.filter(({ path }) => path.endsWith('.js'))) {
      const source = await readFile(`dist${path}`, 'utf8')
      assert.ok(!source.includes('Declared fresh IPv4 A evidence only, not a live DNS lookup'),
        'DNS evaluation must not enter the startup graph')
      assert.ok(!source.includes('Save declared response'),
        'DNS authoring metadata must remain lazy')
    }
  }
})

test('Best-practice review remains outside full workspace and Japanese startup graphs', async () => {
  const files = await readdir('dist/assets')
  assert.ok(files.some(file => /^BestPracticeReview-.*\.js$/.test(file)), 'Review must have a lazy bundle')
  for (const prefix of ['AzureNetApp', 'japanese-catalog']) {
    const entry = files.find(file => file.startsWith(`${prefix}-`) && file.endsWith('.js'))
    assert.ok(entry)
    const graph = await assetGraph([`/assets/${entry}`])
    assert.ok(!graph.files.some(({ path }) => /\/(?:BestPracticeReview|best-practice-review)-/.test(path)),
      `${prefix} must not eagerly load the review or curated guidance`)
  }
})

test('embedded native samples remain a local lazy asset outside both startup graphs', async () => {
  const files = await readdir('dist/assets')
  assert.ok(files.some(file => /^samples-[\w-]+\.js$/.test(file)), 'Embedded samples must have a lazy bundle')
  for (const prefix of ['AzureNetApp', 'japanese-catalog']) {
    const entry = files.find(file => file.startsWith(`${prefix}-`) && file.endsWith('.js'))
    assert.ok(entry)
    const graph = await assetGraph([`/assets/${entry}`])
    assert.ok(!graph.files.some(({ path }) => /\/samples-[\w-]+\.js$/.test(path)), `${prefix} must not eagerly import sample data`)
  }
})

test('the production artifact contains no standalone VWAN editor bundle', async () => {
  const files = await readdir('dist/assets')
  assert.ok(files.some(file => /^AzureNetApp-.*\.js$/.test(file)))
  assert.ok(!files.some(file => /^(?:App|TopologyDiagram|AzureFilesPanel|AzureComparisonPanel)-.*\.js$/.test(file)))
})
