import { chromium, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4191'
const viewport = { width: 1440, height: 1000 }
const manifest = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  capturedAt: new Date().toISOString(),
  viewport,
  images: [],
}
const browser = await chromium.launch()
let language = 'en'
const labels = {
  'Highlight preferred routes': '優先ルートを強調表示', 'BGP table': 'BGP テーブル',
  'Open path explorer': 'パス エクスプローラーを開く', 'Destination node': '宛先ノード',
  'Destination prefix': '宛先プレフィックス', 'Show preferred path': '優先パスを表示',
  Checks: '確認', File: 'ファイル', 'Check routing': 'ルーティングを診断',
  'Review routing issues': 'ルーティングの問題を確認', 'Filter routing issues': 'ルーティングの問題を絞り込み',
  'Azure files': 'Azure ファイル',
  'Close workspace controls': 'ワークスペースの操作を閉じる', 'Fit view': '全体を表示',
}
const text = value => language === 'ja' ? labels[value] ?? value : value

async function action(page, object, command) {
  if (language === 'ja') object = object.startsWith('Select hub ')
    ? `ハブ ${object.slice(11)} を選択` : `スポーク ${object.slice(13)} を選択`
  await page.getByLabel(object, { exact: true }).last().focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: text(command), exact: true }).click()
}

async function command(page, menu, name) {
  const group = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: new RegExp(`^${text(menu)}$`) }) })
  await group.locator('summary').click()
  await group.getByRole('button', { name: text(name), exact: true }).click()
}

async function trace(page, source, target, prefix) {
  await action(page, `Select spoke ${source}`, 'Open path explorer')
  await page.getByLabel(text('Destination node'), { exact: true }).selectOption(target)
  await page.getByLabel(text('Destination prefix'), { exact: true }).selectOption(prefix)
  await page.getByRole('button', { name: text('Show preferred path'), exact: true }).click()
  await expect(page.locator('.flow-result').first()).toBeVisible()
  await page.locator('.flow-result details > summary').first().click()
}

const scenes = [
  { file: '01-hub-routing-preferences', sample: 'hub-routing-preferences',
    setup: page => action(page, 'Select hub West Europe Hub (ER Preference)', 'Highlight preferred routes') },
  { file: '02-secured-hub-routing-intent', sample: 'secured-hub-routing-intent',
    setup: page => action(page, 'Select hub East US Secured Hub', 'Highlight preferred routes') },
  { file: '03-spoke-bgp-nva-transit', sample: 'spoke-bgp-nva-transit',
    setup: page => trace(page, 'AI Shared Services VNet (Downstream)', 'site:site-chicago-partner', '172.30.0.0/16') },
  { file: '04-three-hub-all-features', sample: 'three-hub-all-features-asymmetric' },
  { file: '05-effective-routes-modal', sample: 'hub-routing-preferences', setup: async page => {
    await action(page, 'Select hub West Europe Hub (ER Preference)', 'BGP table')
    await expect(page.getByRole('dialog')).toBeVisible()
  } },
  { file: '06-routing-diagnostics-asymmetric', sample: 'three-hub-all-features-asymmetric', setup: async page => {
    await command(page, 'Checks', 'Check routing')
    await expect(page.getByRole('button', { name: text('Review routing issues'), exact: true })).toBeVisible({ timeout: 60000 })
    await page.getByRole('button', { name: text('Review routing issues'), exact: true }).click()
    await page.getByLabel(text('Filter routing issues'), { exact: true }).fill('Amsterdam')
    await expect(page.locator('[data-finding-id]').first()).toBeVisible()
  } },
  { file: '07-trace-flow-canvas', sample: 'three-hub-all-features-asymmetric',
    setup: page => trace(page, 'EMEA ERP Spoke', 'site:site-ams-dc', '10.110.0.0/16') },
  { file: '08-azure-files-export-import', sample: 'hub-routing-preferences', setup: async page => {
    await command(page, 'File', 'Azure files')
    await expect(page.getByRole('dialog')).toBeVisible()
  } },
  { file: '09-peering-override', sample: 'minimal-peering-route-override', native: true },
  { file: '10-gateway-return', sample: 'hub-spoke-firewall-udr', native: true },
  { file: '11-indirect-return', sample: 'azure-vnet-indirect-firewall', native: true },
]

try {
  for (const scene of scenes) {
    for (language of ['en', 'ja']) {
      const context = await browser.newContext({ viewport, colorScheme: 'light', reducedMotion: 'reduce' })
      try {
        await context.addInitScript(lang => localStorage.setItem('vwan-visual-topology:language:v1', lang), language)
        const page = await context.newPage()
        await page.goto(`${baseURL}/?sample=${scene.sample}&ui=new${scene.native ? '&mode=full' : ''}`)
        await expect(page.getByTestId(scene.native ? 'aznet-app' : 'vwan-app')).toBeVisible()
        await expect(page.locator('.presentation-group > summary').first()).toBeVisible()
        const selector = page.locator('header [data-language-selector]')
        await selector.locator('xpath=ancestor::details[1]').locator('summary').click()
        await selector.selectOption(language)
        await page.keyboard.press('Escape')
        const closeTools = page.getByRole('button', { name: text('Close workspace controls'), exact: true })
        if (await closeTools.isVisible()) await closeTools.click()
        await page.getByRole('button', { name: text('Fit view'), exact: true }).click()
        await scene.setup?.(page)
        await expect(page.locator('html')).toHaveAttribute('lang', language)
        await page.evaluate(() => document.fonts.ready)
        const name = `${scene.file}${language === 'ja' ? '.ja' : ''}.png`
        const bytes = await page.screenshot({ animations: 'disabled' })
        for (const directory of ['docs', resolve('public', 'docs')]) {
          await mkdir(resolve(directory, 'images'), { recursive: true })
          await writeFile(resolve(directory, 'images', name), bytes)
        }
        manifest.images.push({
          file: name, language, sample: scene.sample,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        })
        console.log(`Captured ${name}`)
      } finally {
        await context.close()
      }
    }
  }
  await writeFile(resolve('docs', 'images', 'captures.json'), `${JSON.stringify(manifest, null, 2)}\n`)
} finally {
  await browser.close()
}
