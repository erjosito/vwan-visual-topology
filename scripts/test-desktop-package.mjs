import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, normalize, relative, resolve } from 'node:path'
import { extractFile, listPackage, statFile } from '@electron/asar'

const executable = process.env.DESKTOP_EXECUTABLE
assert.ok(executable, 'Set DESKTOP_EXECUTABLE to the unpacked desktop executable')
const app = dirname(resolve(executable))
const resources = join(app, 'resources')
const archive = join(resources, 'app.asar')
const readEntry = file => extractFile(archive, normalize(file))
const hash = data => createHash('sha256').update(data).digest('hex')
const files = async directory => {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? files(join(directory, entry.name)) : join(directory, entry.name)))).flat().sort()
}
const archiveFiles = listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, ''))
  .filter(file => !statFile(archive, normalize(file)).files).sort()
const inventory = archiveFiles.map(file => {
  const data = readEntry(file)
  return { file, bytes: data.length, sha256: hash(data) }
})
const unpacked = await Promise.all((await files(app)).map(async file => ({
  file: relative(app, file).replaceAll('\\', '/'), bytes: (await stat(file)).size,
})))
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const installer = join(dirname(app), `Azure-Network-Simulator-${version}-x64.exe`)
const artifacts = resolve('test-artifacts', 'desktop')
await mkdir(artifacts, { recursive: true })
await writeFile(join(artifacts, 'packaged-inventory.json'), JSON.stringify({
  version, executable: resolve(executable),
  archive: { bytes: (await stat(archive)).size, sha256: hash(await readFile(archive)) },
  installer: { bytes: (await stat(installer)).size, sha256: hash(await readFile(installer)) },
  unpackedBytes: unpacked.reduce((sum, file) => sum + file.bytes, 0), unpacked, inventory,
}, null, 2))

assert.deepEqual(archiveFiles.filter(file => file.startsWith('platform-dist/')), [
  'platform-dist/electron/main.cjs', 'platform-dist/electron/preload.cjs',
], 'Desktop ASAR must contain only the Electron entry points, not MCP bundles, duplicate workers or build metadata')
for (const file of ['platform-dist/electron/main.cjs', 'platform-dist/electron/preload.cjs', 'package.json']) {
  assert.ok(archiveFiles.includes(file), `Missing desktop entry: ${file}`)
}
for (const file of ['platform-dist/electron/main.cjs', 'platform-dist/electron/preload.cjs']) {
  assert.deepEqual(readEntry(file), await readFile(file), `Stale desktop entry: ${file}`)
}
const distFiles = await files(resolve('dist'))
assert.deepEqual(archiveFiles.filter(file => file.startsWith('dist/')),
  distFiles.map(file => relative(resolve(), file).replaceAll('\\', '/')).sort())
for (const file of distFiles) {
  const entry = relative(resolve(), file).replaceAll('\\', '/')
  assert.deepEqual(readEntry(entry), await readFile(file), `Changed web asset: ${entry}`)
}
for (const [source, destination] of [
  ['platform-dist/worker.cjs', join(resources, 'platform', 'worker.cjs')],
  ['platform/electron/azure-read.ps1', join(resources, 'desktop', 'azure-read.ps1')],
  ...(await files(resolve('public', 'scripts'))).filter(file => file.endsWith('.ps1')).map(file => [
    file, join(resources, 'collectors', relative(resolve('public', 'scripts'), file)),
  ]),
]) {
  assert.deepEqual(await readFile(destination), await readFile(source), `Missing or stale desktop resource: ${destination}`)
}
console.log(`Desktop package inventory passed: ${archiveFiles.length} ASAR files; external worker, wrapper and collectors verified`)
