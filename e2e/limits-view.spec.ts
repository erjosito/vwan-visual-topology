import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'
import { createEmptyAzNetTopology } from '../src/azure-net/model'

for (const language of ['en', 'ja'] as const) for (const preview of [true]) {
  test(`${language}: Limits is sorted, scoped, searchable and read-only in ${preview ? 'compact' : 'legacy'} UI`, async ({ page }) => {
    const topology = dualExpressRouteTopology()
    topology.vnets[0].name = topology.vnets[0].id
    topology.erLinks[0].name = topology.erLinks[0].id
    topology.erLocations[0].name = `${topology.erLinks[0].name} (peering location unknown)`
    topology.erLinks[1].name = topology.erLocations[0].name
    topology.udrTables.push({
      id: 'test-routes', name: 'Measured route table', disableBgpRoutePropagation: false,
      routes: [
        { id: 'one', name: 'One', prefix: '192.0.2.0/24', nextHopType: 'None', enabled: true },
        { id: 'two', name: 'Two', prefix: '198.51.100.0/24', nextHopType: 'None', enabled: false },
      ],
    })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(({ topology, language, preview }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
    }, { topology, language, preview })
    await page.goto('/?mode=full')
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const launch = page.getByTestId('limits-open')
    await expect(launch).toHaveCount(1)
    let opener = launch
    if (preview) {
      const actions = page.locator('.workspace-header-toggle')
      if (await actions.isVisible() && await actions.getAttribute('aria-expanded') === 'false') await actions.click()
      const view = page.locator('.presentation-group').filter({ has: page.locator('summary').filter({ hasText: language === 'ja' ? /^表示$/ : /^View$/ }) })
      await expect(view.getByTestId('limits-open')).toHaveCount(0)
      opener = page.locator('.presentation-group > summary').filter({ hasText: language === 'ja' ? /^確認$/ : /^Checks$/ })
      await opener.click()
    } else {
      await expect(launch).toBeVisible()
    }
    await expect(page.locator('.workspace-tools-panel').getByTestId('limits-open')).toHaveCount(0)

    await launch.click()
    const dialog = page.getByRole('dialog', { name: language === 'ja' ? '制限' : 'Limits', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('thead th')).toHaveText(language === 'ja'
      ? ['オブジェクト', '測定項目', '現在値', '上限値', '上限に対する割合']
      : ['Object', 'Dimension', 'Current', 'Maximum', 'Percent of maximum'])
    await expect(dialog.locator('th[aria-sort="descending"]')).toHaveCount(1)
    await expect(dialog).toContainText(language === 'ja' ? '網羅的ではありません' : 'Not comprehensive')
    await expect(dialog).toContainText('SNAT')
    await expect(dialog).toContainText(language === 'ja' ? 'トラフィック負荷' : 'traffic load')
    await expect(dialog.locator('a[href="https://aka.ms/azurelimit"]')).toHaveCount(1)
    const percentages = await dialog.locator('tbody tr[data-percent]').evaluateAll(rows => rows.map(row => Number(row.getAttribute('data-percent'))))
    expect(percentages.length).toBeGreaterThan(5)
    expect(percentages).toEqual([...percentages].sort((a, b) => b - a))
    const routes = dialog.locator('tr[data-dimension="udr-routes"]')
    await expect(routes.locator('td').nth(1)).toHaveText('2')
    await expect(routes.locator('td').nth(2)).toHaveText('1,000')
    await expect(routes.locator('td').nth(3)).toHaveText('0.2%')
    const erExports = dialog.locator('tr[data-dimension="er-azure-prefixes"][data-object-id="azure-a"]')
    await expect(erExports.locator('th')).toHaveText('azure-a(peering location unknown)')
    await expect(erExports.locator('th small')).toHaveText('(peering location unknown)')
    await expect(erExports.locator('th code')).toHaveCount(0)
    const sameParent = dialog.locator('tr[data-object-id="site-a"] th')
    await expect(sameParent.locator('small')).toHaveCount(0)
    await expect(sameParent.locator('code')).toHaveText('site-a')
    const distinct = dialog.locator('tr[data-object-id="azure-b"] th')
    await expect(distinct).toHaveText('Azure connection BCircuit Bazure-b')
    await expect(distinct.locator('small')).toHaveText('Circuit B')
    await expect(distinct.locator('code')).toHaveText('azure-b')
    const vnetCells = dialog.locator('tr[data-object-id="azure"] th')
    await expect(vnetCells).toHaveCount(4)
    await expect(vnetCells).toHaveText(['azure', 'azure', 'azure', 'azure'])
    await expect(erExports.locator('td').nth(1)).toHaveText('1')
    await expect(erExports.locator('td').nth(2)).toHaveText('1,000')
    await expect(erExports.locator('td').nth(3)).toHaveText('0.1%')
    const search = dialog.getByRole('searchbox')
    await search.fill('test-routes')
    await expect(dialog.locator('tbody tr')).toHaveCount(1)
    await search.fill('site-a')
    await expect(dialog.locator('tbody tr')).toHaveCount(1)
    await search.fill('azure-a')
    await expect(dialog.locator('tr[data-object-id="azure-a"]')).toHaveCount(1)
    await search.fill('nothing-matches')
    await expect(dialog.locator('tbody tr')).toHaveCount(0)
    await expect(dialog).toContainText(language === 'ja' ? '一致する測定値がありません' : 'No measurements match')
    await search.fill('')
    expect(await dialog.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return bounds.left >= 0 && bounds.right <= innerWidth
    })).toBe(true)
    if (language === 'ja') {
      const region = dialog.getByRole('region')
      await region.scrollIntoViewIfNeeded()
      expect(await region.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    }
    expect((await new AxeBuilder({ page }).include('[data-testid="limits-view"]').analyze()).violations).toEqual([])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    if (preview) await opener.click()
    await launch.click()
    await dialog.getByRole('button', { name: language === 'ja' ? '閉じる' : 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  })
}

for (const empty of [false, true]) test(`Limits distinguishes ${empty ? 'an empty design' : 'unavailable route evidence'} from healthy zero usage`, async ({ page }) => {
  const topology = empty ? createEmptyAzNetTopology() : nvaBgpTopology()
  if (!empty) topology.vnets[0].routeServer!.enabled = false
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', 'false')
    localStorage.setItem('vwan-visual-topology:language:v1', 'en')
    localStorage.setItem('aznet-workspace-tools:v1', 'open')
  }, topology)
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('limits-open').click()
  const dialog = page.getByTestId('limits-view')
  await expect(dialog).toBeVisible()
  if (empty) {
    await expect(dialog.locator('tbody tr')).toHaveCount(0)
    await expect(dialog).toContainText('No supported objects in this design.')
  } else {
    const unavailable = dialog.locator('tr[data-dimension="ars-prefixes"][data-object-id="west-source"]')
    await expect(unavailable.locator('td').nth(1)).toHaveText('Not assessed')
    await expect(unavailable.locator('td').nth(3)).toHaveText('Not assessed')
    const rows = await dialog.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-percent')))
    const firstUnknown = rows.findIndex(percent => percent === null)
    expect(firstUnknown).toBeGreaterThan(0)
    expect(rows.slice(firstUnknown).every(percent => percent === null)).toBe(true)
  }
})
