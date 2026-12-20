import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AZURE_NET_SAMPLE_GALLERY } from './sample-catalog'
import { AZURE_NET_SAMPLES } from './azure-net/samples'
import { parseAzNetTopology } from './azure-net/admission'

const read = (file: string) => readFileSync(resolve(file), 'utf8')
const guide = read('public/docs/index.html')
const catalog = AZURE_NET_SAMPLE_GALLERY
const markdown = [
  'README.md', 'docs/README.md', 'docs/README.ja.md', 'docs/routing-reference.md',
  'docs/capability-documentation-map.md', 'docs/documentation-maintenance.md',
]
const withoutCode = (text: string) => text.replace(/^```[\s\S]*?^```/gm, '')
function anchors(file: string) {
  const text = withoutCode(read(file))
  const explicit = [...text.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1])
  const counts = new Map<string, number>()
  const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map(match => {
    const slug = match[1].toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '').replace(/\s/g, '-')
    const count = counts.get(slug) ?? 0
    counts.set(slug, count + 1)
    return count ? `${slug}-${count}` : slug
  })
  return new Set([...explicit, ...headings])
}

describe('user documentation contracts', () => {
  it('resolves primary Markdown local links and anchors, including source evidence', () => {
    for (const file of markdown) {
      const links = [...withoutCode(read(file)).matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)].map(match => match[1])
      for (const link of links) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue
        const [path, fragment] = link.split('#')
        const target = path ? resolve(dirname(resolve(file)), decodeURIComponent(path)) : resolve(file)
        expect(existsSync(target), `${file}: ${link}`).toBe(true)
        if (fragment && ['.md', '.html'].includes(extname(target)) && !statSync(target).isDirectory()) {
          expect(anchors(target).has(decodeURIComponent(fragment)), `${file}: ${link}`).toBe(true)
        }
      }
    }
  })

  it('keeps bundled sample launches valid and on the correct native provider', () => {
    for (const match of guide.matchAll(/href="([^"]*\?[^"]*sample=[^"]+)"/g)) {
      const url = new URL(match[1].replaceAll('&amp;', '&'), 'https://aznet-simulator.com')
      const id = url.searchParams.get('sample')
      expect(catalog.some(entry => entry.id === id), match[1]).toBe(true)
      if (AZURE_NET_SAMPLE_GALLERY.some(entry => entry.id === id)) {
        expect(['full']).toContain(url.searchParams.get('mode'))
      }
    }
  })

  it.each(['minimal-peering-route-override', 'hub-spoke-firewall-udr', 'azure-vnet-indirect-firewall'])(
    'keeps promoted %s downloads qualified and consistent with bundled sources', id => {
      const downloaded = parseAzNetTopology(JSON.parse(read(`public/docs/samples/azure-net/${id}.json`)))
      const embedded = AZURE_NET_SAMPLES.find(sample => sample.id === id)
      if (embedded) expect(downloaded).toEqual(parseAzNetTopology(structuredClone(embedded.topology)))
      const source = resolve('samples', 'azure-net', `${id}.json`)
      if (existsSync(source)) expect(downloaded).toEqual(parseAzNetTopology(JSON.parse(read(source))))
      expect(AZURE_NET_SAMPLE_GALLERY.find(entry => entry.id === id)?.qualification.status).toBe('model-qualified')
    },
  )

  it('keeps EN/JA screenshot pairs bundled, mirrored and tied to capture provenance', () => {
    const manifest = JSON.parse(read('docs/images/captures.json')) as {
      revision: string; images: { file: string; language: string; sample: string; sha256: string }[]
    }
    expect(manifest.revision).toMatch(/^[a-f0-9]{40,64}$/)
    const declared = [...guide.matchAll(/data-src-(en|ja)="\.\/images\/([^"]+)"/g)]
      .map(match => ({ language: match[1], file: match[2] }))
    expect(declared.length).toBeGreaterThan(0)
    expect(manifest.images.map(image => image.file).sort()).toEqual(declared.map(image => image.file).sort())
    for (const image of declared) {
      const capture = manifest.images.find(entry => entry.file === image.file)!
      expect(capture.language).toBe(image.language)
      expect(catalog.some(entry => entry.id === capture.sample)
        || existsSync(resolve('public', 'docs', 'samples', `${capture.sample}.json`))).toBe(true)
      const bytes = readFileSync(resolve('docs', 'images', image.file))
      expect(bytes.equals(readFileSync(resolve('public', 'docs', 'images', image.file))), image.file).toBe(true)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(capture.sha256)
      const localizedGuide = read(`docs/README${image.language === 'ja' ? '.ja' : ''}.md`)
      expect(localizedGuide).toContain(`images/${image.file}`)
    }
  })
})
