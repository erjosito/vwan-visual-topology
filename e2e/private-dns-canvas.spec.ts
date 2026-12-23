import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { applicationFixture } from '../tests/fixtures/application'
import { emptyPrivateDnsWorkspace } from '../src/private-dns-workspace'

async function seed(page: Page, mode: 'vwan' | 'hub-spoke' | 'full', japanese = false, dnsOnly = false) {
  const topology = applicationFixture(mode)
  const dns = emptyPrivateDnsWorkspace()
  dns.configuration.zones = ['completed-zone', 'unknown-zone', 'unlinked-zone'].map((id) => ({
    id, name: `${id}.example.internal`, recordSetCoverage: 'complete', recordSets: [],
  }))
  const owner = { kind: mode === 'vwan' ? 'spoke' as const : 'vnet' as const, id: 'original-network' }
  dns.configuration.links = [
    { id: 'completed-link', zoneId: 'completed-zone', owner, state: 'completed', resolutionPolicy: 'Default' },
    { id: 'unknown-link', zoneId: 'unknown-zone', owner, state: 'unknown', resolutionPolicy: 'unknown' },
  ]
  if (dnsOnly) {
    if (topology.version === 1) topology.spokes = []
    else topology.vnets = []
    delete topology.inventory
    topology.application = { version: 1, services: [], dnsProfiles: [] }
    dns.configuration.links = []
  }
  topology.application!.privateDns = dns
  await page.addInitScript(({ topology, mode, japanese }) => {
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(mode === 'vwan' ? topology : { sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('vwan-visual-topology:language:v1', japanese ? 'ja' : 'en')
  }, { topology, mode, japanese })
  await page.goto(`/?mode=${mode}`)
}

for (const japanese of [false, true]) {
  for (const theme of ['light', 'dark']) {
    test(`${japanese ? 'Japanese' : 'English'} ${theme}: DNS relationships have a dedicated color and non-color state cues`, async ({ page }) => {
      await seed(page, 'full', japanese)
      const completed = page.getByTestId('private-dns-link-completed-link')
      const unknown = page.getByTestId('private-dns-link-unknown-link')
      await expect(completed).toBeVisible()
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      for (const [link, state, pattern] of [
        [completed, japanese ? '完了' : 'Completed', '6px, 5px'],
        [unknown, japanese ? '不明' : 'Unknown', '2px, 7px'],
      ] as const) {
        await expect(link).toContainText(state)
        await expect(link).toHaveAccessibleName(japanese ? /DNS の可視性/ : /DNS visibility, not a packet path or proof of resolution/)
        await expect(link.locator('path')).toHaveCSS('stroke-dasharray', pattern)
        const colors = await link.evaluate(element => {
          const style = getComputedStyle(element), path = getComputedStyle(element.querySelector('path')!)
          const luminance = (color: string) => color.match(/\d+/g)!.slice(0, 3).map(Number).map(channel => {
            const value = channel / 255
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
          }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
          const contrast = (a: string, b: string) => {
            const x = luminance(a), y = luminance(b)
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
          }
          const surface = getComputedStyle(element.querySelector('rect')!).fill
          return {
            stroke: path.stroke, border: getComputedStyle(element.querySelector('rect')!).stroke,
            transport: ['--purple', '--info', '--warning', '--link'].map(token =>
              `rgb(${style.getPropertyValue(token).trim().slice(1).match(/../g)!.map(channel => parseInt(channel, 16)).join(', ')})`),
            contrast: contrast(path.stroke, surface),
            textContrast: contrast(getComputedStyle(element.querySelector('text')!).fill, surface),
          }
        })
        expect(colors.stroke).toBe(colors.border)
        expect(colors.transport).not.toContain(colors.stroke)
        expect(colors.contrast).toBeGreaterThanOrEqual(3)
        expect(colors.textContrast).toBeGreaterThanOrEqual(4.5)
      }
      await page.emulateMedia({ media: 'print' })
      await expect(completed.locator('path')).toHaveCSS('stroke', 'rgb(160, 45, 103)')
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
    })
  }
}

for (const mode of ['full'] as const) {
  test(`${mode}: DNS zones drag with attached links, history, persisted positions and the Azure icon`, async ({ page }) => {
    await seed(page, mode)
    const zone = page.getByTestId('private-dns-zone-completed-zone')
    const rect = zone.locator('rect').first()
    const path = page.getByTestId('private-dns-link-completed-link').locator('path')
    await expect(zone).toBeVisible()
    await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    const original = { x: Number(await rect.getAttribute('x')), y: Number(await rect.getAttribute('y')) }
    const originalPath = await path.getAttribute('d')
    const icon = zone.locator('image')
    await expect(icon).toHaveAttribute('href', /.+/)
    expect(await icon.evaluate(async element => {
      const image = new Image()
      image.src = element.getAttribute('href')!
      await image.decode()
      return image.naturalWidth > 0 && element.getBoundingClientRect().width > 0
    })).toBe(true)
    const box = (await rect.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 65, box.y + box.height / 2 - 45, { steps: 6 })
    await expect(path).not.toHaveAttribute('d', originalPath!)
    await page.mouse.up()
    await expect(page.getByTestId('private-dns-dialog')).toHaveCount(0)
    const moved = { x: Number(await rect.getAttribute('x')), y: Number(await rect.getAttribute('y')) }
    expect(moved.x).toBeGreaterThan(original.x)
    expect(moved.y).toBeLessThan(original.y)
    const screenshot = test.info().outputPath('private-dns-zone.png')
    await zone.screenshot({ path: screenshot })
    await test.info().attach('Private DNS zone with Azure DNS icon', { path: screenshot, contentType: 'image/png' })
    await zone.focus()
    const movedBox = (await rect.boundingBox())!
    await page.mouse.move(movedBox.x + movedBox.width / 2, movedBox.y + movedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(movedBox.x + movedBox.width / 2 + 40, movedBox.y + movedBox.height / 2, { steps: 4 })
    await expect(rect).not.toHaveAttribute('x', String(moved.x))
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(rect).toHaveAttribute('x', String(moved.x))
    await expect(page.getByTestId('private-dns-dialog')).toHaveCount(0)
    await zone.press('Enter')
    await expect(page.getByTestId('private-dns-dialog')).toBeVisible()
    await page.getByTestId('private-dns-dialog').getByRole('button', { name: 'Close', exact: true }).click()
    const edit = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Edit$/ }) })
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(rect).toHaveAttribute('x', String(original.x))
    await expect(rect).toHaveAttribute('y', String(original.y))
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(rect).toHaveAttribute('x', String(moved.x))
    await page.reload()
    await expect(rect).toHaveAttribute('x', String(moved.x))
    await expect(rect).toHaveAttribute('y', String(moved.y))
    await zone.focus()
    await zone.press('Shift+ArrowRight')
    await expect(rect).toHaveAttribute('x', String(moved.x + 20))
    await zone.press('Enter')
    await expect(page.getByTestId('private-dns-dialog')).toBeVisible()
  })
}

for (const mode of ['full'] as const) {
  test(`${mode}: global zones and declared DNS links follow atomic edits, history and reload`, async ({ page }) => {
    await seed(page, mode)
    const zones = page.locator('[data-testid^="private-dns-zone-"]')
    const links = page.locator('[data-testid^="private-dns-link-"]')
    await expect(zones).toHaveCount(3)
    await expect(links).toHaveCount(2)
    await expect(zones.first()).toContainText('Global')
    await expect(page.getByTestId('private-dns-zone-unlinked-zone')).toContainText('0 VNet links')
    await expect(page.getByTestId('private-dns-link-unknown-link')).toHaveAttribute('data-link-state', 'unknown')
    await expect(page.getByTestId('private-dns-link-unknown-link')).toContainText('Unknown')
    await expect(links.first()).toHaveAttribute('data-owner-id', 'original-network')
    await expect(links.first()).toHaveAccessibleName(/DNS visibility, not a packet path or proof of resolution/)
    await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    for (const zone of await zones.all()) {
      expect(await zone.evaluate((element) => {
        const svg = element.closest('svg')!, box = element.getBoundingClientRect(), view = svg.getBoundingClientRect()
        return box.left >= view.left && box.top >= view.top && box.right <= view.right && box.bottom <= view.bottom
      })).toBe(true)
    }
    const path = links.first().locator('path')
    const originalPath = await path.getAttribute('d')
    const owner = mode === 'vwan' ? page.getByRole('button', { name: /Select spoke Original network/ })
      : page.getByTestId('aznet-select-vnet-original-network')
    await owner.focus()
    await owner.press(mode === 'vwan' ? 'Alt+ArrowRight' : 'ArrowRight')
    await expect(path).not.toHaveAttribute('d', originalPath!)
    const unknownZone = page.getByTestId('private-dns-zone-unknown-zone')
    await expect(unknownZone).toHaveAccessibleName(/Private DNS zone unknown-zone.example.internal/)
    await unknownZone.focus()
    await unknownZone.press('Enter')
    const dialog = page.getByTestId('private-dns-dialog')
    await expect(dialog.getByRole('combobox', { name: 'Private zone', exact: true })).toHaveValue('unknown-zone')
    await dialog.getByRole('checkbox', { name: 'Original network', exact: true }).uncheck()
    await expect(links).toHaveCount(2)
    await dialog.getByRole('button', { name: 'Apply DNS changes', exact: true }).click()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(unknownZone).toBeFocused()
    await expect(links).toHaveCount(1)
    await expect(unknownZone).toContainText('0 VNet links')
    const edit = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Edit$/ }) })
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(links).toHaveCount(2)
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(links).toHaveCount(1)
    await page.reload()
    await expect(zones).toHaveCount(3)
    await expect(links).toHaveCount(1)
  })

  test(`${mode}: DNS-only documents show unlinked global zones instead of empty-canvas actions`, async ({ page }) => {
    await seed(page, mode, false, true)
    await expect(page.locator('[data-testid^="private-dns-zone-"]')).toHaveCount(3)
    await expect(page.locator('[data-testid^="private-dns-link-"]')).toHaveCount(0)
    await expect(page.getByText('Right-click the canvas to add your first hub or site.', { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('private-dns-zone-unlinked-zone')).toBeVisible()
  })
}

test('narrow Japanese canvas zone opens its manager and restores keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seed(page, 'full', true)
  const zone = page.getByTestId('private-dns-zone-unlinked-zone')
  await expect(zone).toContainText('グローバル')
  await expect(zone).toHaveAccessibleName(/プライベート DNS ゾーン unlinked-zone.example.internal/)
  await zone.focus()
  await zone.press('Space')
  const dialog = page.getByTestId('private-dns-dialog')
  await expect(dialog.getByRole('combobox', { name: 'プライベート ゾーン', exact: true })).toHaveValue('unlinked-zone')
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(zone).toBeFocused()
})
