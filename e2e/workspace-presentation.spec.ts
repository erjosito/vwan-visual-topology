import { downloadTopologyCopy, openWorkspaceActions, openWorkspaceTools } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createEmptyAzNetTopology, type AzNetTopology } from '../src/azure-net/model'
import { sampleHubSpokeFirewallUdr } from '../src/azure-net/samples'
import { vpnGatewayModeTopology } from '../tests/fixtures/vpn-gateway-mode'
import { azHubFirewallTopology } from '../tests/fixtures/hub-firewall'
import { readFileSync } from 'node:fs'
import { waitForWorkspaceSample } from './workspace-storage-helpers'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test.use({ storageState: { cookies: [], origins: [] } })

for (const [width, height] of [[1440, 1000], [1280, 720], [390, 844]]) for (const language of ['en', 'ja']) {
  test(`${language}: selected VNet stays unobstructed at ${width}px without panning`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology, sampleId: '' }))
    }, { topology: createEmptyAzNetTopology(), language })
    await page.goto('/?mode=full')
    await openWorkspaceTools(page, 'VNet')
    await page.getByTestId('aznet-add-vnet-btn').click()
    const node = page.locator('[data-testid^="aznet-select-vnet-"]').first()
    await expect(node).toHaveAttribute('aria-pressed', 'true')
    const svg = page.getByTestId('aznet-diagram-svg')
    const viewBox = await svg.getAttribute('viewBox')
    const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const panel = page.locator('.canvas-selection-actions')
    const unobstructed = async () => {
      const actions = await panel.boundingBox()
      const object = await node.locator('..').boundingBox()
      return !!actions && !!object && (actions.x + actions.width <= object.x || actions.x >= object.x + object.width
        || actions.y + actions.height <= object.y || actions.y >= object.y + object.height)
    }
    await expect.poll(unobstructed).toBe(true)
    const tools = page.getByRole('complementary', { name: language === 'ja' ? 'ワークスペースの操作' : 'Workspace controls', exact: true })
    if (await tools.isVisible()) await tools.locator('.workspace-tools-heading > button').click()
    await expect.poll(unobstructed).toBe(true)
    await page.setViewportSize({ width: Math.max(390, width - 160), height })
    await expect.poll(unobstructed).toBe(true)
    await expect(svg).toHaveAttribute('viewBox', viewBox!)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
    await node.focus()
    await node.press('Shift+F10')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(node).toBeFocused()
  })
}

for (const [width, height] of [[1440, 1000], [1280, 720]]) {
  test(`selection preserves populated VNet label sizes and first-subnet hit targets at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(topology => {
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology, sampleId: '' }))
    }, sampleHubSpokeFirewallUdr)
    await page.goto('/?mode=full')
    const node = page.getByRole('button', { name: /^VNet / }).first()
    const object = node.locator('..')
    const labels = object.locator('text')
    await expect(node).toBeVisible()
    const sizes = await labels.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))
    await node.focus()
    await node.press('Enter')
    const panel = page.locator('.canvas-selection-actions')
    await expect(panel).toBeVisible()
    await expect.poll(() => labels.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))).toEqual(sizes)
    await expect.poll(() => object.evaluate(element => {
      const panel = document.querySelector('.canvas-selection-actions')!.getBoundingClientRect()
      return [...element.querySelectorAll('text')].every(text => {
        const rect = text.getBoundingClientRect()
        return rect.right <= panel.left || rect.left >= panel.right || rect.bottom <= panel.top || rect.top >= panel.bottom
      })
    })).toBe(true)
    const subnet = object.locator('[data-testid^="aznet-subnet-"][role="button"]').first()
    await expect(subnet).toBeVisible()
    await expect.poll(() => subnet.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
    })).toBe(true)
  })
}

for (const language of ['en', 'ja']) for (const preview of [true]) {
  test(`${language} ${preview ? 'new' : 'legacy'}: save-status explanation stays inside the viewport`, async ({ page }) => {
    await page.addInitScript(({ language, preview }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
    }, { language, preview })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?mode=full')
    const status = page.locator('.document-artifact-details')
    await status.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(status).toHaveAttribute('open')
    const explanation = status.locator('.presentation-group-content')
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1251, height: 900 },
      { width: 1250, height: 900 }, { width: 390, height: 300 }]) {
      await page.setViewportSize(viewport)
      await expect(explanation).toBeVisible()
      await expect.poll(async () => {
        const bounds = await explanation.boundingBox()
        return !!bounds && bounds.x >= 0 && bounds.y >= 0
          && bounds.x + bounds.width <= viewport.width
          && bounds.y + bounds.height <= viewport.height
      }).toBe(true)
      expect(await explanation.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      const lastParagraph = explanation.locator(':scope > p').last()
      await lastParagraph.scrollIntoViewIfNeeded()
      const panelBounds = (await explanation.boundingBox())!
      const textBounds = (await lastParagraph.boundingBox())!
      expect(textBounds.x).toBeGreaterThanOrEqual(panelBounds.x)
      expect(textBounds.x + textBounds.width).toBeLessThanOrEqual(panelBounds.x + panelBounds.width)
      expect(textBounds.y + textBounds.height).toBeLessThanOrEqual(panelBounds.y + panelBounds.height)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await status.locator('summary').click()
    await expect(status).not.toHaveAttribute('open')
  })
}

for (const mode of ['full'] as const) {
  for (const theme of ['light', 'dark']) for (const preview of [true]) {
    test(`${mode} ${theme} ${preview ? 'new' : 'legacy'}: menu action palettes distinguish enabled and disabled commands`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.addInitScript(({ theme, preview }) => {
        localStorage.setItem('aznet-theme', theme)
        localStorage.setItem('aznet-ui-preview:v1', String(preview))
      }, { theme, preview })
      await page.goto(`/?mode=${mode}`)
      const controls = page.locator('.unified-topbar-controls, .aznet-topbar-controls')
      await expect(controls).toBeVisible()
      const assertPalettes = async () => {
        const failures = await controls.locator('button').evaluateAll(buttons => buttons.flatMap(button => {
          if (!button.checkVisibility({ checkVisibilityCSS: true })) return []
          const style = getComputedStyle(button)
          const probe = document.createElement('span')
          probe.style.color = 'var(--text-muted)'
          probe.style.backgroundColor = 'var(--surface-muted)'
          button.append(probe)
          const muted = getComputedStyle(probe)
          const mutedText = style.color === muted.color
          const disabledPalette = mutedText && style.backgroundColor === muted.backgroundColor
          probe.remove()
          return (button.disabled ? !disabledPalette || style.cursor !== 'not-allowed' : mutedText)
            ? [button.textContent?.trim()] : []
        }))
        expect(failures).toEqual([])
      }
      if (preview) {
        for (const label of ['File', 'Edit', 'View', 'Checks', 'Learn', 'Help']) {
          const group = controls.locator(':scope > .presentation-group').filter({ has: page.locator(':scope > summary', { hasText: new RegExp(`^${label}$`) }) })
          await group.locator(':scope > summary').click()
          await expect(group).toHaveAttribute('open')
          await assertPalettes()
          if (label === 'Edit') {
            await expect(group.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
            await expect(group.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled()
          }
          await page.keyboard.press('Escape')
        }
        await controls.locator(':scope > .presentation-group').filter({ has: page.locator('summary', { hasText: /^Checks$/ }) }).locator('summary').click()
      } else {
        await assertPalettes()
        if (mode !== 'vwan') await expect(controls.getByRole('button', { name: /Undo/ })).toBeDisabled()
      }
      const trace = controls.getByTestId('flow-explorer-open')
      await expect(trace).toBeEnabled()
      await expect(controls.getByTestId('packet-trace-open')).toHaveCount(0)
      const enabledColor = await controls.getByTestId('private-dns-assessment-open').evaluate(button => getComputedStyle(button).color)
      await expect(trace).toHaveCSS('color', enabledColor)
      if (preview) {
        await expect(controls.getByRole('button', { name: 'Check routing', exact: true })).toHaveCSS('color', enabledColor)
        await expect(controls.getByRole('button', { name: /^Advanced checks/ })).toHaveCSS('color', enabledColor)
      }
      await trace.hover()
      await expect(trace).toHaveCSS('color', enabledColor)
      await assertPalettes()
    })
  }
}

for (const mode of ['full'] as const) {
  for (const language of ['en', 'ja'] as const) for (const width of [1440, 390]) {
    test(`${mode} ${language} ${width}px: conventional command order keeps document, view and learning commands reachable`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 })
      await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      await page.goto(`/?mode=${mode}`)
      await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
      await openWorkspaceActions(page)
      const controls = page.locator('.unified-topbar-controls, .aznet-topbar-controls')
      const commands = controls.locator(':scope > .presentation-group > summary, :scope > button[aria-controls]')
      const labels = language === 'ja'
        ? ['ファイル', '編集', '表示', 'ツール', '確認', '学習', 'ヘルプ']
        : ['File', 'Edit', 'View', 'Tools', 'Checks', 'Learn', 'Help']
      await expect(commands).toHaveText(labels)
      if (width === 1440) {
        const boxes = await commands.evaluateAll(elements => elements.map(element => {
          const box = element.getBoundingClientRect()
          return { x: box.x, y: box.y }
        }))
        for (let index = 1; index < boxes.length; index++) {
          expect(boxes[index].x).toBeGreaterThan(boxes[index - 1].x)
          expect(Math.abs(boxes[index].y - boxes[0].y)).toBeLessThan(3)
        }
      }
      const file = controls.locator(':scope > .presentation-group').first()
      await file.locator('summary').focus()
      await page.keyboard.press('Enter')
      await expect(file.getByRole('button', { name: language === 'ja' ? '新しいトポロジ' : 'New topology', exact: true })).toBeEnabled()
      await expect(file.getByTestId('workspace-library-open')).toBeVisible()
      await expect(file.getByRole('button', { name: language === 'ja' ? '読み込み' : 'Load', exact: true })).toBeEnabled()
      await expect(file.getByRole('button', { name: language === 'ja' ? '名前を付けて保存' : 'Save As', exact: true })).toBeEnabled()
      const popup = await file.locator('.presentation-group-content').boundingBox()
      expect(popup!.x).toBeGreaterThanOrEqual(0)
      expect(popup!.x + popup!.width).toBeLessThanOrEqual(width)
      await page.keyboard.press('Escape')
      await expect(file.locator('summary')).toBeFocused()
      await expect(file).not.toHaveAttribute('open')
      await page.keyboard.press('Tab')
      const edit = controls.locator(':scope > .presentation-group').nth(1)
      await expect(edit.locator('summary')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(edit.getByRole('button', { name: language === 'ja' ? '元に戻す' : 'Undo', exact: true })).toBeDisabled()
      await expect(edit.getByRole('button', { name: language === 'ja' ? 'やり直す' : 'Redo', exact: true })).toBeDisabled()
      const learn = controls.locator(':scope > .presentation-group').nth(4)
      await learn.locator('summary').focus()
      await page.keyboard.press('Enter')
      await expect(edit).not.toHaveAttribute('open')
      await expect(learn.getByTestId('learning-open')).toHaveText(language === 'ja' ? '学習と練習' : 'Learn & practice')
      await expect(learn.getByRole('button', { name: language === 'ja' ? 'サンプル トポロジ' : 'Sample topologies', exact: true })).toBeVisible()
      if (mode !== 'vwan') await expect.poll(() => learn.locator('select option').count()).toBeGreaterThan(1)
      await page.keyboard.press('Escape')
      await file.locator('summary').click()
      await file.getByTestId('workspace-azure-button').click()
      await expect(file).not.toHaveAttribute('open')
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    })
  }
}

for (const mode of ['full'] as const) {
  test(`${mode}: Edit reuses selected configuration, deletion confirmation and history`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    const sample = mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.goto(`/?mode=${mode}&sample=${sample}`)
    await waitForWorkspaceSample(page, mode === 'vwan' ? 'vwan' : 'azure-net', sample)
    const node = mode === 'vwan' ? page.getByRole('button', { name: /^Select spoke / }).first()
      : page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / }).first()
    await node.focus()
    await node.press('Enter')
    const original = await page.evaluate(key => localStorage.getItem(key), key)
    const edit = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Edit$/ }) })
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: mode === 'vwan' ? 'Edit configuration' : 'Configure VNet & Elements', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: /Close|Cancel/ }).first().click()
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: /^Delete / }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    await node.focus()
    await node.press('Alt+ArrowRight')
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).not.toBe(original)
    const moved = await page.evaluate(key => localStorage.getItem(key), key)
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
    await edit.locator('summary').click()
    await edit.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBe(moved)
  })
}

for (const width of [1440, 390]) {
  test(`${width}px: checkbox columns stay aligned in peering, route popovers and route-table settings`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    const assertCheckboxRows = async (rows: ReturnType<Page['locator']>) => {
      const positions = await rows.evaluateAll(labels => labels.map(label => {
        const input = label.querySelector('input')!
        const box = input.getBoundingClientRect()
        const row = label.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(label)
        range.setStartAfter(input)
        const text = range.getBoundingClientRect()
        return { x: box.x, width: box.width, offset: box.x - row.x, gap: text.x - box.right }
      }))
      expect(positions.length).toBeGreaterThan(1)
      for (const position of positions) {
        expect(position.width).toBeGreaterThan(0)
        expect(position.width).toBeLessThanOrEqual(20)
        expect(Math.abs(position.offset)).toBeLessThanOrEqual(1)
        expect(position.gap).toBeGreaterThanOrEqual(4)
        expect(position.gap).toBeLessThanOrEqual(10)
        expect(Math.abs(position.x - positions[0].x)).toBeLessThanOrEqual(1)
      }
    }
    if (width === 390) await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    await page.getByTestId('aznet-peering-pill-peer-hub-app').hover({ force: true })
    const peering = page.getByTestId('aznet-peering-hover-card')
    await expect(peering).toBeVisible()
    for (const column of await peering.locator('.aznet-hover-popover-col').all()) {
      await assertCheckboxRows(column.locator('.aznet-hover-check'))
    }
    await peering.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByTestId('aznet-subnet-rt-badge-sub-app-web').hover({ force: true })
    const routes = page.getByTestId('aznet-rt-hover-card')
    await expect(routes).toBeVisible()
    await assertCheckboxRows(routes.locator('.aznet-hover-check'))
    await routes.getByRole('button', { name: 'Edit Route Table…', exact: true }).click()
    const table = page.locator('.udr-table-editor').filter({ has: page.getByRole('checkbox', { name: 'Disable Gateway routes (GWroutes:OFF)', exact: true }) })
    await expect(table).toBeVisible()
    await assertCheckboxRows(table.locator(':scope > .aznet-checkbox-row'))
    const toggle = table.getByRole('checkbox', { name: 'Disable Gateway routes (GWroutes:OFF)', exact: true })
    const checked = await toggle.isChecked()
    await toggle.focus()
    await page.keyboard.press('Space')
    await expect(toggle).toBeChecked({ checked: !checked })
  })
}

for (const [mode, preview] of [['full', true]] as const) {
  test(`${mode} ${preview ? 'preview' : 'legacy'}: Edit Route Table opens and reopens Route tables without changing subnet configuration`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.addInitScript(({ topology, preview }) => {
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, { topology: sampleHubSpokeFirewallUdr, preview })
    await page.goto(`/?mode=${mode}`)
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const before = await saved()
    const openTable = async () => {
      await page.getByTestId('aznet-subnet-rt-badge-sub-app-web').hover({ force: true })
      await page.getByTestId('aznet-rt-hover-card').getByRole('button', { name: 'Edit Route Table…', exact: true }).click()
    }
    const routes = page.getByTestId('aznet-udr-editor').locator('..')
    const subnets = page.getByTestId('aznet-subnet-security-editor').locator('..')
    const tableId = sampleHubSpokeFirewallUdr.vnets.flatMap((vnet) => vnet.subnets)
      .find((subnet) => subnet.id === 'sub-app-web')!.routeTableId!
    const card = page.getByTestId(`aznet-rt-card-${tableId}`)
    await openTable()
    await expect(routes).toHaveJSProperty('open', true)
    await expect(subnets).toHaveJSProperty('open', !preview)
    await expect(card).toBeInViewport()
    if (preview) {
      await routes.locator(':scope > summary').click()
      await expect(routes).toHaveJSProperty('open', false)
    }
    await openTable()
    await expect(routes).toHaveJSProperty('open', true)
    await expect(card).toBeInViewport()
    expect(await saved()).toEqual(before)
    await page.getByRole('button', { name: 'Close Configure selected object', exact: true }).click()
    await page.getByTestId('aznet-subnet-sub-app-web').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
    await expect(subnets).toHaveJSProperty('open', true)
    await expect(routes).toHaveJSProperty('open', !preview)
  })
}

for (const width of [1440, 390]) {
  test(`${width}px: current UI task audit creates, connects, inspects, checks and exports without a new mode`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.addInitScript(width => {
      localStorage.setItem('aznet-theme', width === 390 ? 'dark' : 'light')
    }, width)
    await page.goto('/?mode=full')
    await expect(page.locator('.document-artifact-status')).toBeVisible()
    const measurements = await page.locator('header.aznet-topbar').evaluate(header => ({
      height: header.getBoundingClientRect().height,
      visibleControls: [...header.querySelectorAll('button, select, summary')].filter(element => {
        if (!element.checkVisibility({ checkVisibilityCSS: true }) || element.closest('.workspace-tools-panel')) return false
        const box = element.getBoundingClientRect()
        return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth
      }).length,
    }))
    await info.attach('current-ui-before', { body: await page.screenshot(), contentType: 'image/png' })
    const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
    let paletteOpenActions = 0
    let headerDisclosureActions = 0
    for (let i = 0; i < 2; i++) {
      if (!await tools.isVisible()) {
        if (!await page.getByTitle('Workspace controls', { exact: true }).isVisible()) {
          await page.getByRole('button', { name: 'Workspace actions', exact: true }).click()
          headerDisclosureActions++
        }
        await page.getByTitle('Workspace controls', { exact: true }).click()
        paletteOpenActions++
      }
      await tools.getByRole('searchbox').fill('+ VNet')
      await page.getByTestId('aznet-add-vnet-btn').click()
    }
    if (await tools.isVisible()) await tools.press('Escape')
    const node = page.getByTestId('aznet-select-vnet-vnet-custom-1')
    await node.focus()
    await node.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Peer with VNet', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Spoke-VNet-2 (West Europe)', exact: true }).click()
    await node.focus()
    await node.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Effective Routes', exact: true }).click()
    await expect(page.getByTestId('aznet-effective-route-table')).toBeVisible()
    const routes = await page.getByTestId('aznet-effective-route-table').textContent()
    const checks = page.locator('.presentation-group').filter({ has: page.getByTestId('aznet-check-routing-btn') })
    await checks.locator('summary').click()
    await page.getByTestId('aznet-check-routing-btn').click()
    await expect(page.getByTestId('aznet-routing-check-status')).toBeVisible()
    const original = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await page.keyboard.press('Control+Shift+s')
    const dialog = page.getByRole('dialog', { name: 'Save As', exact: true })
    await dialog.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('download')
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const file = await download
    expect(JSON.parse(readFileSync((await file.path())!, 'utf8'))).toMatchObject(original)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(original)
    await info.attach('current-ui-task-audit', { body: JSON.stringify({ width, ...measurements, paletteOpenActions, headerDisclosureActions,
      scriptedActions: { create: 'two palette searches plus two create clicks; palette openings counted separately',
        connect: 'context menu, Peer with VNet, target (three activations)',
        inspect: 'context menu, Inspect Effective Routes (two activations)',
        check: 'Checks, Check routing (two activations)',
        export: 'Save As shortcut, destination change, Save (three activations)' },
      observedRouteTable: routes, humanParticipants: 0, timing: 'No human discovery/completion time measured' }, null, 2), contentType: 'application/json' })
  })
}

for (const language of ['en', 'ja']) for (const theme of ['light', 'dark']) {
  test(`${language} ${theme}: Help directly exposes Windows and MCP without changing the design`, async ({ page, context }, info) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    const requests: string[] = [], downloads: string[] = []
    await context.route('https://github.com/**', route => route.fulfill({ contentType: 'text/html', body: 'Platform destination' }))
    await context.route('https://apps.microsoft.com/**', route => route.fulfill({ contentType: 'text/html', body: 'Microsoft Store destination' }))
    page.on('request', request => requests.push(request.url()))
    page.on('download', download => downloads.push(download.suggestedFilename()))
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 900 })
    await page.addInitScript(({ language, theme, topology }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', theme)
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, { language, theme, topology: sampleHubSpokeFirewallUdr })
    await page.goto('/?mode=full')
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    const original = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const url = page.url()
    await openWorkspaceActions(page)
    const help = page.locator('.presentation-group').filter({
      has: page.locator('summary', { hasText: language === 'ja' ? /^ヘルプ$/ : /^Help$/ }),
    })
    await help.locator('summary').focus()
    await page.keyboard.press('Enter')
    expect(requests.some(url => url.includes('FeedbackDialog'))).toBe(false)
    await expect(help.getByRole('link', { name: text('Windows app', 'Windows アプリ'), exact: true })).toBeVisible()
    await expect(help.getByRole('link', { name: text('Windows app', 'Windows アプリ'), exact: true })).toHaveAttribute(
      'title', text('Get the Windows app from the Microsoft Store', 'Microsoft Store から Windows アプリを入手'))
    await expect(help.getByRole('link', { name: text('MCP server', 'MCP サーバー'), exact: true })).toBeVisible()
    await help.getByRole('button', { name: text('Feedback', 'フィードバック'), exact: true }).press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await help.locator('summary').focus()
    await page.keyboard.press('Enter')
    expect(downloads).toEqual([])
    expect(requests.some(url => url.startsWith('https://github.com/'))).toBe(false)
    expect(requests.some(url => url.startsWith('https://apps.microsoft.com/'))).toBe(false)
    expect((await new AxeBuilder({ page }).include('.presentation-group[open]').analyze()).violations).toEqual([])
    await help.screenshot({ path: info.outputPath(`platform-links-${language}-${theme}.png`) })
    for (const [label, target] of [
      [text('Windows app', 'Windows アプリ'), 'https://apps.microsoft.com/detail/9P76BP1MXWZ2'],
      [text('MCP server', 'MCP サーバー'), new URL(`/docs/index.html${language === 'ja' ? '?lang=ja' : ''}#mcp-server`, page.url()).href],
    ]) {
      if (!await help.getByRole('link', { name: label, exact: true }).isVisible()) await help.locator('summary').press('Enter')
      const link = help.getByRole('link', { name: label, exact: true })
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      const popup = page.waitForEvent('popup')
      await link.press('Enter')
      const opened = await popup
      await expect(opened).toHaveURL(target)
      if (target.includes('#mcp-server')) {
        await expect(opened.locator('html')).toHaveAttribute('lang', language)
        await expect(opened.locator(`#mcp-server > [data-i18n-lang="${language}"]`).first()).toBeVisible()
        await expect(opened.locator(`#mcp-server > [data-i18n-lang="${language}"]`).first()).toContainText('Node')
      }
      await opened.close()
      await expect(help.locator('summary')).toBeFocused()
    }
    expect(page.url()).toBe(url)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
    expect(downloads).toEqual([])
  })
}

for (const mode of ['full']) for (const language of ['en', 'ja']) {
  test(`${mode} ${language}: platform downloads stay in Help without occupying the empty canvas`, async ({ page }) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 900 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
    }, language)
    await page.goto(`/?mode=${mode}`)
    await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    const platforms = page.locator('.empty-workspace-platforms')
    await expect(platforms).toHaveCount(0)
    await expect(page.locator('.platform-link:visible')).toHaveCount(0)
    await openWorkspaceActions(page)
    const help = page.locator('.presentation-group').filter({
      has: page.locator('summary', { hasText: language === 'ja' ? /^ヘルプ$/ : /^Help$/ }),
    })
    await help.locator('summary').click()
    await expect(help.getByRole('link', { name: text('Windows app', 'Windows アプリ'), exact: true })).toBeVisible()
    await expect(help.getByRole('link', { name: text('MCP server', 'MCP サーバー'), exact: true })).toBeVisible()
    await help.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
    await expect(page.locator('.platform-link:visible')).toHaveCount(0)
    if (mode === 'full' && language === 'en') {
      await openWorkspaceActions(page)
      if (!await page.getByRole('complementary', { name: 'Workspace controls', exact: true }).isVisible()) {
        await page.getByTitle('Workspace controls', { exact: true }).click()
      }
      await page.getByTestId('aznet-add-vnet-btn').click()
      await expect(platforms).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: /Undo/ }).click()
      await expect(platforms).toHaveCount(0)
    }
  })
}

for (const mode of ['full']) for (const language of ['en', 'ja']) {
  test(`${mode} ${language}: empty canvas shortcuts reuse existing workflows without reserving space`, async ({ page }) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 900 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    }, language)
    await page.goto(`/?mode=${mode}`)
    const start = page.getByRole('navigation', { name: text('Start your design', 'デザインを開始'), exact: true })
    await expect(start).toBeInViewport()
    const svg = page.locator(mode === 'vwan' ? '.diagram-scroll > svg' : '.aznet-diagram-svg')
    await start.getByRole('button', { name: text('Open a design', 'デザインを開く'), exact: true }).click()
    const library = page.getByRole('dialog', { name: text('Workspace', 'ワークスペース'), exact: true })
    await expect(library).toBeVisible()
    await page.keyboard.press('Escape')
    await start.getByRole('button', { name: text('Load an example', 'サンプルを開く'), exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await start.getByRole('button', { name: text('Add a resource', 'リソースを追加'), exact: true }).click()
    const tools = page.getByRole('complementary', { name: text('Workspace controls', 'ワークスペースの操作'), exact: true })
    await expect(tools).toBeVisible()
    await tools.getByRole('button', { name: '+ VNet', exact: true }).click()
    if (mode === 'vwan') {
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
    } else {
      await expect(start).toHaveCount(0)
      await openWorkspaceActions(page)
      await page.getByRole('button', { name: text('Undo', '元に戻す'), exact: true }).click()
      await expect(start).toBeVisible()
    }
    if (await tools.isVisible()) await tools.getByRole('button', { name: text('Close workspace controls', 'ワークスペースの操作を閉じる'), exact: true }).click()
    const before = await svg.boundingBox()
    await start.getByRole('button', { name: text('Hide start actions', '開始アクションを非表示'), exact: true }).click()
    await expect(start).toHaveCount(0)
    await expect(svg).toBeFocused()
    expect(await svg.boundingBox()).toEqual(before)
  })
}

for (const mode of ['full']) for (const language of ['en', 'ja']) {
  test(`${mode} ${language}: selection exposes common actions without a context click`, async ({ page }) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-ui-preview:v1', 'true')
    }, language)
    await page.goto(`/?mode=${mode}&sample=${mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'}`)
    const node = page.getByRole('button', { name: mode === 'vwan' ? /^(Select hub |ハブ )/ : /^VNet / }).first()
    await node.focus()
    await node.press('Enter')
    const actions = page.getByRole('navigation', { name: text('Selected object actions', '選択したオブジェクトの操作'), exact: true })
    await expect(actions).toBeInViewport()
    expect(await actions.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await actions.getByRole('button', { name: text('Minimize selection actions', '選択アクションを最小化'), exact: true }).click()
    await expect(actions.getByRole('button', { name: text('Inspect routes', '経路を確認'), exact: true })).toHaveCount(0)
    await actions.getByRole('button', { name: text('Expand selection actions', '選択アクションを展開'), exact: true }).click()
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    const original = await page.evaluate(key => localStorage.getItem(key), key)
    await actions.getByRole('button', { name: text('Inspect routes', '経路を確認'), exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await actions.getByRole('button', { name: text('Trace path', 'パスを追跡'), exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
    expect((await new AxeBuilder({ page }).include('.canvas-selection-actions').analyze()).violations).toEqual([])
    await actions.getByRole('button', { name: text('All actions', 'すべての操作'), exact: true }).click()
    await expect(page.getByRole('complementary', { name: text('Workspace controls', 'ワークスペースの操作'), exact: true })).toBeVisible()
  })
}

for (const intent of ['selection', 'other-control', 'search']) {
  test(`deferred inventory actions preserve ${intent} focus intent`, async ({ page }) => {
    let release!: () => void
    const loading = new Promise<void>(resolve => { release = resolve })
    let requested = false
    await page.route('**/fabric-context-actions*', async route => {
      requested = true
      await loading
      await route.continue()
    })
    await page.setViewportSize({ width: 1024, height: 640 })
    const topology = azHubFirewallTopology()
    await page.addInitScript(topology => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('aznet-ui-preview:v1', 'false')
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    }, topology)
    try {
      await page.goto('/?mode=full')
      await openWorkspaceActions(page)
      await page.getByTitle('Workspace controls', { exact: true }).click()
      const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
      const search = tools.getByRole('searchbox')
      const hub = topology.vwanHubs[0]
      await search.fill(hub.id)
      await tools.getByRole('button', { name: `Select Virtual WAN hub: ${hub.name}`, exact: true }).click()
      await expect.poll(() => requested).toBe(true)
      await expect(search).toBeFocused()
      const close = tools.getByRole('button', { name: 'Close workspace controls', exact: true })
      if (intent === 'other-control') await close.focus()
      if (intent === 'search') await search.fill('not found')
      release()
      if (intent === 'search') await search.fill('')
      const heading = tools.locator('h3[tabindex="-1"]')
      await expect(heading).toBeVisible()
      await expect(intent === 'selection' ? heading : intent === 'other-control' ? close : search).toBeFocused()
    } finally {
      release()
    }
  })
}

for (const mode of ['full'] as const) for (const language of ['en', 'ja'] as const) {
  test(`${mode} ${language}: selection panel moves, stays bounded and can be persistently hidden`, async ({ page }) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    }, language)
    const sample = mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'
    await page.goto(`/?mode=${mode}&sample=${sample}`)
    await waitForWorkspaceSample(page, mode === 'vwan' ? 'vwan' : 'azure-net', sample)
    const nodes = page.getByRole('button', { name: mode === 'vwan' ? /^(Select spoke |スポーク )/ : /^VNet / })
    await nodes.first().focus()
    await nodes.first().press('Enter')
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    const original = await page.evaluate(key => localStorage.getItem(key), key)
    const panel = page.getByRole('navigation', { name: text('Selected object actions', '選択したオブジェクトの操作'), exact: true })
    const handle = panel.getByRole('button', { name: new RegExp(`^${text('Move selection actions', '選択アクションを移動')}:`) })
    await expect(panel).toBeVisible()
    const before = (await panel.boundingBox())!
    const grip = (await handle.boundingBox())!
    const direction = await panel.evaluate(element => element.getBoundingClientRect().top - element.offsetParent!.getBoundingClientRect().top < 100 ? 1 : -1)
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2 + 120, grip.y + grip.height / 2 + direction * 100, { steps: 5 })
    await expect.poll(async () => direction * ((await panel.boundingBox())!.y - before.y)).toBeGreaterThan(60)
    await page.mouse.up()
    await handle.focus()
    await handle.press('Home')
    const reset = (await panel.boundingBox())!
    await handle.press('ArrowUp')
    const preferred = (await panel.boundingBox())!
    await nodes.nth(1).focus()
    await nodes.nth(1).press('Enter')
    await expect.poll(async () => panel.evaluate(element => {
      const selected = element.offsetParent?.querySelector('svg [aria-pressed="true"]')?.getBoundingClientRect()
      const bounds = element.getBoundingClientRect()
      return !!selected && (bounds.right <= selected.left || bounds.left >= selected.right || bounds.bottom <= selected.top || bounds.top >= selected.bottom)
    })).toBe(true)
    expect(preferred.y).toBeLessThanOrEqual(reset.y)
    const overflow = () => panel.evaluate(element => {
      if (!(element instanceof HTMLElement) || !element.offsetParent) throw new Error('Selection panel has no positioning container')
      const bounds = element.getBoundingClientRect()
      const parent = element.offsetParent.getBoundingClientRect()
      return Math.max(parent.left - bounds.left, bounds.right - parent.right, parent.top - bounds.top, bounds.bottom - parent.bottom)
    })
    const movedGrip = (await handle.boundingBox())!
    await page.mouse.move(movedGrip.x + movedGrip.width / 2, movedGrip.y + movedGrip.height / 2)
    await page.mouse.down()
    await page.mouse.move(movedGrip.x + 2000, movedGrip.y + 2000)
    await page.mouse.up()
    await expect.poll(overflow).toBeLessThanOrEqual(1)
    await panel.getByRole('button', { name: text('Minimize selection actions', '選択アクションを最小化'), exact: true }).click()
    await panel.getByRole('button', { name: text('Expand selection actions', '選択アクションを展開'), exact: true }).click()
    await expect.poll(overflow).toBeLessThanOrEqual(1)
    await page.setViewportSize({ width: 390, height: 600 })
    await expect.poll(overflow).toBeLessThanOrEqual(1)
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
    await panel.getByRole('button', { name: text('Hide selection actions', '選択アクションを非表示'), exact: true }).click()
    await expect(panel).toHaveCount(0)
    const svg = page.locator(mode === 'vwan' ? '.diagram-scroll > svg' : 'svg.aznet-diagram-svg')
    await expect(svg).toBeFocused()
    await nodes.first().focus()
    await nodes.first().press('Enter')
    await expect(panel).toHaveCount(0)
    await nodes.first().press('Shift+F10')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await openWorkspaceActions(page)
    const view = page.locator('.presentation-group:has([data-language-selector])')
    await view.locator('summary').click()
    const visible = view.getByRole('checkbox', { name: text('Show selection actions', '選択アクションを表示'), exact: true })
    await expect(visible).not.toBeChecked()
    await visible.check()
    await page.keyboard.press('Escape')
    await expect(panel).toBeVisible()
    await view.locator('summary').click()
    await visible.uncheck()
    await page.keyboard.press('Escape')
    await page.reload()
    await nodes.first().focus()
    await nodes.first().press('Enter')
    await expect(panel).toHaveCount(0)
    await openWorkspaceActions(page)
    await view.locator('summary').click()
    await expect(visible).not.toBeChecked()
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
  })
}

test.describe('touch selection panel', () => {
  test.use({ hasTouch: true })
  test('dragging the title moves the panel without editing the selected resource', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await waitForWorkspaceSample(page, 'azure-net', 'hub-spoke-firewall-udr')
    const node = page.getByRole('button', { name: /^VNet / }).first()
    await node.focus()
    await node.press('Enter')
    const original = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const panel = page.getByRole('navigation', { name: 'Selected object actions', exact: true })
    const handle = panel.getByRole('button', { name: /^Move selection actions:/ })
    const before = (await panel.boundingBox())!, grip = (await handle.boundingBox())!
    const direction = await panel.evaluate(element => element.getBoundingClientRect().top - element.offsetParent!.getBoundingClientRect().top < 100 ? 1 : -1)
    const cdp = await context.newCDPSession(page)
    const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + direction * 80 }] })
    await expect.poll(async () => direction * ((await panel.boundingBox())!.y - before.y)).toBeGreaterThan(60)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
  })
})

test('selection actions can be hidden for the session when preference writes are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aznet-selection-actions:v1') throw new DOMException('Unavailable', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  })
  await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
  await waitForWorkspaceSample(page, 'azure-net', 'hub-spoke-firewall-udr')
  const node = page.getByRole('button', { name: /^VNet / }).first()
  await node.focus()
  await node.press('Enter')
  const panel = page.getByRole('navigation', { name: 'Selected object actions', exact: true })
  await panel.getByRole('button', { name: 'Hide selection actions', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await openWorkspaceActions(page)
  const view = page.locator('.presentation-group:has([data-language-selector])')
  await view.locator('summary').click()
  await view.getByRole('checkbox', { name: 'Show selection actions', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(panel).toBeVisible()
})

test('selected VNet peering uses the existing target menu and excludes already-connected peers', async ({ page }) => {
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: { ...topology, vnetPeerings: [] } }))
  }, sampleHubSpokeFirewallUdr)
  await page.goto('/?mode=full')
  const node = page.getByRole('button', { name: /^VNet / }).first()
  await node.focus()
  await node.press('Enter')
  const actions = page.getByRole('navigation', { name: 'Selected object actions', exact: true })
  await actions.getByRole('button', { name: 'Peer', exact: true }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(actions.getByRole('button', { name: 'Peer', exact: true })).toBeFocused()
  await actions.getByRole('button', { name: 'Peer', exact: true }).click()
  const targets = await page.getByRole('menuitem').count()
  const chosen = await page.getByRole('menuitem').first().textContent()
  await page.getByRole('menuitem').first().click()
  await expect.poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1')))!).topology.vnetPeerings.length).toBe(1)
  if (targets === 1) await expect(actions.getByRole('button', { name: 'Peer', exact: true })).toBeDisabled()
  else {
    await actions.getByRole('button', { name: 'Peer', exact: true }).click()
    await expect(page.getByRole('menuitem')).toHaveCount(targets - 1)
    await expect(page.getByRole('menuitem', { name: chosen!, exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
})

test('desktop does not promote the Windows download or MCP client', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'desktopSimulator', { value: {} }))
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await expect(page.locator('.platform-link, .empty-workspace-platforms')).toHaveCount(0)
})

for (const mode of ['full']) {
  test(`${mode}: AzNetSim brand fits wide and narrow headers`, async ({ page }) => {
    await page.goto(`/?mode=${mode}`)
    const mark = page.locator('.brand-icon, .aznet-brand-icon')
    await expect(mark).toHaveText('AzNetSim')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      if (width < 760) {
        await expect(mark).toBeHidden()
        await expect(page).toHaveTitle('Azure Network Simulator (AzNetSim)')
        continue
      }
      expect(await mark.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const bounds = (await mark.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
    }
  })
}

test.describe('subnet and gateway menu disclosure', () => {
  test.use({ hasTouch: true })
  test('preview keeps unknown-region warnings and unavailable subnet destinations at the root', async ({ page }) => {
    const topology = vpnGatewayModeTopology()
    topology.vnets[0].region = ''
    topology.vnets[0].subnets = [topology.vnets[0].subnets[0]]
    delete topology.vnets[0].routeServer
    topology.sites = []
    topology.vpnConnections = []
    await page.addInitScript((topology) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.goto('/?mode=full')
    for (const node of [page.getByTestId('aznet-subnet-gateway'), page.getByTestId('aznet-chip-vpn')]) {
      await node.focus()
      await page.keyboard.press('Shift+F10')
      await expect(page.getByRole('menuitem', { name: 'Azure region failure unassessed — set an explicit recognized region', exact: true })).toBeDisabled()
      if (await node.getAttribute('data-testid') === 'aznet-subnet-gateway') {
        await expect(page.getByRole('menuitem').first()).toHaveText('Inspect Subnet Effective Routes')
        await expect(page.getByRole('menuitem').first()).toBeFocused()
        await expect(page.getByRole('menuitem', { name: 'Open path explorer', exact: true })).toBeEnabled()
        await page.getByRole('menuitem', { name: 'Show path to', exact: true }).click()
        await expect(page.getByRole('menuitem', { name: 'All on-premises sites', exact: true })).toBeDisabled()
        await page.keyboard.press('Escape')
      }
      await page.keyboard.press('Escape')
      await expect(node).toBeFocused()
    }
  })
  for (const mode of ['full']) for (const language of ['en', 'ja']) {
    test(`${mode}: ${language} preview subnet menu keeps direct inspection and shallow original policy actions`, async ({ page }, info) => {
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      const topology = vpnGatewayModeTopology()
      topology.vnets[0].subnets[2] = { ...topology.vnets[0].subnets[2], routeTableId: 'imported',
        defaultOutboundAccess: false, internetEgressStatus: 'unknown', privateEndpointNetworkPolicies: 'Enabled',
        privateEndpoints: [{ id: 'pe', name: 'Imported endpoint', ipAddress: '10.0.1.10', serviceName: 'service.example.test' }] }
      topology.udrTables = [{ id: 'imported', name: 'Imported table', disableBgpRoutePropagation: true,
        disablePeeringRoutePropagation: true, routes: [] }]
      await page.addInitScript(({ topology, language }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('aznet-workspace-tools:v1', 'closed')
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      }, { topology, language })
      await page.goto(`/?mode=${mode}`)
      const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
      const before = await read()
      const subnet = page.getByTestId('aznet-subnet-app')
      const open = async () => { await subnet.focus(); await page.keyboard.press('Shift+F10') }
      const groupName = language === 'ja' ? 'サブネット ポリシー' : 'Subnet policies'
      await open()
      const root = page.getByRole('menu').first()
      await expect(root.getByRole('menuitem').first()).toHaveText('Inspect Subnet Effective Routes')
      await expect(root.getByRole('menuitem').first()).toBeFocused()
      await expect(root.getByRole('menuitem').last()).toHaveText('Delete Subnet')
      await expect(root.getByRole('separator')).toHaveCount(3)
      await expect(root.getByRole('menuitem', { name: 'Simulate failure of Azure region West Europe', exact: true })).toBeEnabled()
      await expect(root.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true })).toBeVisible()
      await expect(root.getByRole('menuitem', { name: 'Open path explorer', exact: true })).toBeEnabled()
      await expect(root.getByRole('menuitem', { name: 'Show path to', exact: true })).toBeEnabled()
      await expect(root.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true })).toBeVisible()
      await expect(root.getByRole('menuitem', { name: 'Route Table (Imported table)', exact: true })).toBeVisible()
      await expect(root.getByRole('menuitem', { name: 'Delete Subnet', exact: true })).toHaveClass(/danger/)
      const group = root.getByRole('menuitem', { name: groupName, exact: true })
      await group.focus()
      await page.keyboard.press('ArrowRight')
      const policies = page.getByRole('menu', { name: groupName, exact: true })
      await expect(policies.getByRole('menuitem', { name: 'Enable GWroutes Propagation on Route Table', exact: true })).toBeFocused()
      await expect(policies.locator('[aria-haspopup="menu"]')).toHaveCount(0)
      expect((await new AxeBuilder({ page }).include('.context-menu-tree').analyze()).violations).toEqual([])
      await page.keyboard.press('Escape')
      await expect(group).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(subnet).toBeFocused()
      // Touch opens the same shallow group; its handler must edit the imported table, not a copy.
      await open()
      await group.tap()
      await policies.getByRole('menuitem', { name: 'Enable GWroutes Propagation on Route Table', exact: true }).tap()
      await expect.poll(async () => (await read()).udrTables[0].disableBgpRoutePropagation).toBe(false)
      await openWorkspaceActions(page)
      await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      expect(await read()).toEqual(before)
      await open()
      await root.getByRole('menuitem', { name: 'Route Table (Imported table)', exact: true }).click()
      const association = page.getByRole('menu', { name: 'Route Table (Imported table)', exact: true })
      await expect(association.getByRole('menuitem', { name: 'Imported table (Associated)', exact: true })).toBeVisible()
      await expect(association.locator('[aria-haspopup="menu"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await info.attach('preview-subnet-menu', { body: await page.screenshot({ path: info.outputPath('preview-subnet-menu.png') }), contentType: 'image/png' })
      for (const menu of await page.getByRole('menu').all()) {
        const bounds = (await menu.boundingBox())!
        expect(bounds.x).toBeGreaterThanOrEqual(0)
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(language === 'ja' ? 390 : 1440)
      }
      await page.keyboard.press('Escape')
      await open()
      await page.getByRole('menuitem', { name: language === 'ja' ? 'VNet の詳細を開く' : 'Open VNet detail', exact: true }).click()
      const detail = page.getByTestId('network-detail-dialog')
      await detail.locator('[data-subnet-id="app"] .detail-subnet-target').focus()
      await page.keyboard.press('ContextMenu')
      await expect(detail.getByRole('menuitem').first()).toHaveText('Inspect Subnet Effective Routes')
      await expect(detail.getByRole('menuitem').first()).toBeFocused()
      await expect(detail.getByRole('menuitem').last()).toHaveText('Delete Subnet')
      await expect(detail.getByRole('menuitem', { name: groupName, exact: true })).toHaveCount(0)
      await detail.getByRole('menuitem', { name: 'Enable GWroutes Propagation on Route Table', exact: true }).click()
      await expect(detail).toHaveCount(0)
      await expect.poll(async () => (await read()).udrTables[0].disableBgpRoutePropagation).toBe(false)
      await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      expect(await read()).toEqual(before)

      await open()
      await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
      const row = page.getByTestId('aznet-subnet-row-app')
      await expect(row.getByTestId('aznet-subnet-rt-select-app')).toHaveValue('imported')
      await expect(row.getByTestId('aznet-subnet-pe-policy-app')).toHaveValue('Enabled')
      await row.locator('summary').click()
      await expect(row.getByRole('status')).toContainText(language === 'ja' ? '評価されていません' : 'Internet access is not assessed')
      expect(await read()).toEqual(before)
      await page.keyboard.press('Escape')
      // Visible Workspace controls still use the full, ungrouped source catalog.
      await subnet.click()
      await page.getByTitle(language === 'ja' ? 'ワークスペースの操作' : 'Workspace controls', { exact: true }).click()
      const tools = page.getByRole('complementary')
      await tools.getByRole('searchbox').fill('Enable GWroutes')
      await expect(tools.getByRole('button', { name: 'Enable GWroutes Propagation on Route Table', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await open()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('aznet-effective-route-table')).toBeVisible()
      await page.keyboard.press('Escape')
      await open()
      await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
      await expect(page.getByTestId('flow-explorer')).toBeVisible()
      await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue('subnet:hub:app')
      expect(await read()).toEqual(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    })

    test(`${mode}: ${language} preview gateway stays minimal with owner detail, inactive identity and restore-only faults`, async ({ page }) => {
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      const topology = vpnGatewayModeTopology()
      topology.vnets[0].gateways[0].enabled = false
      topology.vnets[0].gateways[0].activeActive = false
      await page.addInitScript(({ topology, language }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('aznet-workspace-tools:v1', 'closed')
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      }, { topology, language })
      await page.goto(`/?mode=${mode}`)
      const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      const gateway = page.getByTestId('aznet-chip-vpn')
      const open = async () => { await gateway.focus(); await page.keyboard.press('ContextMenu') }
      const bgpLabel = language === 'ja' ? 'ゲートウェイ BGP テーブルを検査' : 'Inspect Gateway BGP table'
      await expect(gateway).toHaveAttribute('data-disabled', 'true')
      await expect(gateway).toHaveAccessibleName(/OFF.*Standalone VPN.*Disabled/)
      await open()
      await expect(page.getByRole('menuitem').first()).toHaveText(bgpLabel)
      await expect(page.getByRole('menuitem').first()).toBeFocused()
      await expect(page.getByRole('menuitem', { name: bgpLabel, exact: true })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Remove Vpn Gateway', exact: true })).toHaveClass(/danger/)
      await expect(page.getByRole('menu').locator('[aria-haspopup="menu"]')).toHaveCount(0)
      await page.getByRole('menuitem', { name: bgpLabel, exact: true }).click()
      await expect(page.getByRole('table', { name: language === 'ja' ? '指定ルーターの BGP テーブル' : 'Requested router BGP table', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await open()
      const detailLabel = language === 'ja' ? 'VNet の詳細を開く' : 'Open VNet detail'
      await page.getByRole('menuitem', { name: detailLabel, exact: true }).tap()
      const detail = page.getByTestId('network-detail-dialog')
      await expect(detail).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(gateway).toBeFocused()
      await open()
      await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
      const settings = page.getByTestId('vpn-gateway-settings-vpn')
      await expect(settings.getByRole('combobox', {
        name: language === 'ja' ? 'スタンドアロン VPN ゲートウェイのモード' : 'Standalone VPN gateway mode', exact: true,
      })).toHaveValue('active-standby')
      await expect(settings).toContainText(language === 'ja' ? 'モデル化しません' : 'does not model instance failure')
      await page.keyboard.press('Escape')
      await openWorkspaceActions(page)

      await open()
      await expect(page.getByRole('menuitem', { name: detailLabel, exact: true })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')

      await page.getByTestId('aznet-vnet-hub').locator(':scope > .network-node').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Simulate failure of Azure region West Europe', exact: true }).click()
      for (const child of [gateway, page.getByTestId('aznet-subnet-app')]) {
        await child.focus()
        await page.keyboard.press('Shift+F10')
        await expect(page.getByRole('menuitem')).toHaveCount(1)
        await expect(page.getByRole('menuitem')).toHaveText('Restore Azure region West Europe')
        await page.keyboard.press('Escape')
        await expect(child).toBeFocused()
      }
      await open()
      await page.getByRole('menuitem', { name: 'Restore Azure region West Europe', exact: true }).click()
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
    })
  }
})




async function openVnetConfiguration(page: Page, mode: string, topology: AzNetTopology, section: 'vnet' | 'subnet' | false = 'vnet') {
  await page.goto(`/?mode=${mode}`)
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'inspector.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
  })
  await page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / }).first().focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  if (section === 'subnet') await page.getByTestId('aznet-subnet-security-editor')
    .locator('..').locator(':scope > summary').click()
}

for (const mode of ['full']) {
  for (const language of ['en', 'ja']) {
    test(`${mode}: ${language} configuration exposes basics before collapsed advanced sections`, async ({ page }, info) => {
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      await page.addInitScript(language => {
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      }, language)
      const topology = createEmptyAzNetTopology()
      topology.vnets = [
        { id: 'app', name: 'Application', role: 'spoke', region: 'westeurope', prefixes: ['10.0.0.0/16'],
          subnets: [{ id: 'work', name: 'Workload', prefix: '10.0.1.0/24' }], gateways: [], appliances: [] },
        { id: 'peer', name: 'Partner', role: 'spoke', region: 'westeurope', prefixes: ['10.1.0.0/16'],
          subnets: [], gateways: [], appliances: [] },
      ]
      const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
      topology.vnetPeerings = [{ id: 'peer-link', name: 'Partner link', vnetAId: 'app', vnetBId: 'peer', enabled: true, aToB: { ...flags }, bToA: { ...flags } }]
      await openVnetConfiguration(page, mode, topology, false)
      const panel = page.getByTestId('aznet-editor-scope-banner').locator('..')
      const sections = panel.locator(':scope > details.presentation-inspector-section')
      const titles = language === 'ja'
        ? ['サブネットの構成', 'VNet ピアリング', 'ルート テーブル', 'ノードのラベルと注釈']
        : ['Subnet configuration', 'VNet peerings', 'Route tables', 'Node labels and annotations']
      await expect(panel.getByRole('region', { name: language === 'ja' ? 'VNet の構成' : 'VNet configuration', exact: true })).toBeVisible()
      await expect(sections.locator(':scope > summary')).toHaveText(titles.map(title => new RegExp(title)))
      await expect(panel.locator(':scope > .presentation-inspector-section[open]')).toHaveCount(0)
      const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      await info.attach('collapsed-configuration', { body: await page.screenshot(), contentType: 'image/png' })
      for (const section of await sections.all()) {
        const summary = section.locator(':scope > summary')
        await summary.focus()
        await page.keyboard.press('Enter')
        await expect(section).toHaveAttribute('open')
        await page.keyboard.press('Space')
        await expect(section).not.toHaveAttribute('open')
      }
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      const peerings = page.getByTestId('aznet-peering-editor').locator('..')
      await peerings.locator(':scope > summary').click()
      const enabled = peerings.getByRole('checkbox', { name: 'Peering Enabled', exact: true })
      await enabled.uncheck()
      await expect(peerings).toHaveAttribute('open')
      await peerings.locator(':scope > summary').click()
      await expect(enabled).not.toBeVisible()
      await peerings.locator(':scope > summary').click()
      await expect(enabled).not.toBeChecked()
      await openWorkspaceActions(page)
      await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      expect((await new AxeBuilder({ page }).include('.presentation-inspector-section').analyze()).violations).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    })

    test(`${mode}: ${language} VNet inspector groups optional tasks without losing deferred edits`, async ({ page }, info) => {
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      await page.addInitScript(language => {
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      }, language)
      const topology = createEmptyAzNetTopology()
      topology.vnets = [{ id: 'hub', name: 'Simple VNet', role: 'hub', region: 'westeurope', prefixes: ['10.0.0.0/16'],
        subnets: [{ id: 'app', name: 'Application', prefix: '10.0.1.0/24' }], gateways: [], appliances: [] }]
      await openVnetConfiguration(page, mode, topology)
      const card = page.getByTestId('aznet-vnet-config-hub')
      const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      const advertisements = card.locator('.presentation-inspector-section').filter({
        has: page.locator('summary', { hasText: language === 'ja' ? 'ゲートウェイの経路アドバタイズ' : 'Gateway route advertisements' }),
      })
      const devices = card.locator('.presentation-inspector-section').filter({
        has: page.locator('summary', { hasText: language === 'ja' ? 'ルーティング デバイスの追加と削除' : 'Add or remove routing devices' }),
      })
      await expect(card.getByRole('textbox', { name: language === 'ja' ? 'VNet 名 Simple VNet' : 'VNet name Simple VNet', exact: true })).toBeVisible()
      await expect(card.getByTestId('aznet-vnet-region-hub')).toBeVisible()
      await expect(advertisements).not.toHaveAttribute('open')
      await expect(devices).not.toHaveAttribute('open')
      await expect(advertisements.getByRole('textbox')).not.toBeVisible()
      const groupedCount = await card.locator('button:visible, input:visible, select:visible').count()
      await info.attach('grouped-inspector', { body: await page.screenshot({ path: info.outputPath('grouped-inspector.png') }), contentType: 'image/png' })
      expect((await new AxeBuilder({ page }).include('[data-testid="aznet-vnet-config-hub"]').analyze()).violations).toEqual([])
      await advertisements.locator('summary').focus()
      await page.keyboard.press('Enter')
      const draft = advertisements.getByRole('textbox')
      await draft.fill('10.0.0.0/8')
      const maximize = page.locator('.canvas-view-toggle')
      await maximize.dispatchEvent('click')
      await expect(maximize).toHaveAttribute('aria-pressed', 'true')
      await expect(draft).toHaveValue('10.0.0.0/8')
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      await maximize.dispatchEvent('click')
      await expect(maximize).toHaveAttribute('aria-pressed', 'false')
      await expect(draft).toHaveValue('10.0.0.0/8')
      // Expanding another section must not commit an unrelated draft.
      await devices.locator('summary').dispatchEvent('click')
      await expect(draft).toHaveValue('10.0.0.0/8')
      await expect(card.getByTestId('aznet-add-fw-hub')).toBeVisible()
      const expandedCount = await card.locator('button:visible, input:visible, select:visible').count()
      expect(groupedCount).toBeLessThan(expandedCount)
      await info.attach('inspector-control-counts', { body: JSON.stringify({ mode, language, groupedCount, expandedCount }), contentType: 'application/json' })
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      await devices.locator('summary').dispatchEvent('click')
      await expect(draft).toHaveValue('10.0.0.0/8')
      await draft.press('Tab')
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].summarizedGatewayPrefixes)).toEqual(['10.0.0.0/8'])
      await openWorkspaceActions(page)
      await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      await devices.locator('summary').focus()
      await page.keyboard.press('Enter')
      await card.getByTestId('aznet-add-fw-hub').click()
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].appliances.length)).toBe(1)
      await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    })

    test(`${mode}: ${language} imported VNet settings expand and keep warnings outside disclosure`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 1000 })
      await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      const topology = vpnGatewayModeTopology()
      topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
      topology.vnets[0].gateways[0].activeActive = false
      await openVnetConfiguration(page, mode, topology)
      const card = page.getByTestId('aznet-vnet-config-hub')
      const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      await expect(card.locator('.presentation-inspector-section[open]')).toHaveCount(2)
      await expect(card.getByRole('textbox', { name: 'Advertised gateway prefixes VPN mode hub', exact: true })).toHaveValue('10.0.0.0/8')
      for (const summary of (await card.locator('.presentation-inspector-section[open] > summary').all()).reverse()) await summary.click()
      await expect(card.locator('.presentation-inspector-section[open]')).toHaveCount(0)
      const vpn = page.getByTestId('vpn-gateway-settings-vpn')
      await expect(vpn.getByRole('combobox', {
        name: language === 'ja' ? 'スタンドアロン VPN ゲートウェイのモード' : 'Standalone VPN gateway mode', exact: true,
      })).toBeVisible()
      await expect(vpn).toContainText(language === 'ja' ? 'アクティブ/アクティブ' : 'ARS route exchange requires')
      await expect(card.getByRole('combobox', { name: 'ARS Hub Routing Preference', exact: true })).toHaveValue('ASPath')
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      expect((await new AxeBuilder({ page }).include('[data-testid="aznet-vnet-config-hub"]').analyze()).violations).toEqual([])
    })
  }
}

for (const mode of ['full']) for (const language of ['en', 'ja']) {
  for (const configured of [false, true]) {
    test(`${mode}: ${language} subnet inspector preserves ${configured ? 'configured policies and unknown warnings' : 'simple defaults and deferred drafts'}`, async ({ page }, info) => {
      await page.setViewportSize({ width: configured || language === 'ja' ? 390 : 1440, height: 1000 })
      await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      const topology = createEmptyAzNetTopology()
      topology.inventory = { workloads: [], nics: [], publicIps: [] }
      topology.vnets = [{ id: 'hub', name: 'Subnet host', region: 'westeurope', role: 'hub', prefixes: ['10.0.0.0/16'],
        gateways: [], appliances: [], subnets: [{ id: 'app', name: 'Application', prefix: '10.0.1.0/24', ...(configured ? {
          defaultOutboundAccess: false, internetEgressStatus: 'unknown' as const, privateEndpointNetworkPolicies: 'Enabled' as const,
          routeTableId: 'existing', privateEndpoints: [{ id: 'pe', name: 'Existing service', ipAddress: '10.0.1.10', serviceName: 'service.example.test' }],
        } : {}) }] }]
      if (configured) topology.udrTables = [{ id: 'existing', name: 'Existing table', disableBgpRoutePropagation: true, routes: [] }]
      await openVnetConfiguration(page, mode, topology, 'subnet')
      const row = page.getByTestId('aznet-subnet-row-app')
      const section = row.locator('.presentation-inspector-section')
      const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      await expect(row.getByTestId('aznet-subnet-name-app')).toBeVisible()
      await expect(row.getByTestId('aznet-subnet-prefix-app')).toBeVisible()
      if (configured) {
        await expect(section).toHaveAttribute('open')
        await expect(row.getByTestId('aznet-subnet-outbound-app')).not.toBeChecked()
        await expect(row.getByTestId('aznet-subnet-pe-policy-app')).toHaveValue('Enabled')
        await expect(row.getByRole('textbox', { name: language === 'ja' ? 'プライベート エンドポイント名 Existing service' : 'Private endpoint name Existing service', exact: true })).toHaveValue('Existing service')
        expect((await new AxeBuilder({ page }).include('[data-testid="aznet-subnet-row-app"]').analyze()).violations).toEqual([])
        await section.locator('summary').focus()
        await page.keyboard.press('Enter')
        await expect(section).not.toHaveAttribute('open')
        await expect(row.getByTestId('aznet-subnet-outbound-app')).not.toBeVisible()
        await expect(row.getByTestId('aznet-subnet-rt-select-app')).toHaveValue('existing')
        await expect(row.getByRole('status')).toContainText(language === 'ja' ? '評価されていません' : 'Internet access is not assessed')
        await openWorkspaceActions(page)
        await section.locator('summary').click()
        await expect(row.getByTestId('aznet-subnet-outbound-app')).toBeVisible()
        await expect(row.getByTestId('aznet-subnet-pe-policy-app')).toHaveValue('Enabled')

      } else {
        await expect(section).not.toHaveAttribute('open')
        await expect(section.locator('summary')).toContainText(language === 'ja' ? '未指定' : 'Not specified')
        const groupedCount = await row.locator('button:visible, input:visible, select:visible').count()
        const prefix = row.getByTestId('aznet-subnet-prefix-app')
        await prefix.fill('10.0.2.0/24')
        await section.locator('summary').dispatchEvent('click')
        await expect(prefix).toHaveValue('10.0.2.0/24')
        const expandedCount = await row.locator('button:visible, input:visible, select:visible').count()
        expect(groupedCount).toBeLessThan(expandedCount)
        await info.attach('subnet-inspector-control-counts', { body: JSON.stringify({ mode, language, groupedCount, expandedCount }), contentType: 'application/json' })
        expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
        await section.locator('summary').dispatchEvent('click')
        await expect(prefix).toHaveValue('10.0.2.0/24')
        await prefix.press('Tab')
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].prefix)).toBe('10.0.2.0/24')
        await openWorkspaceActions(page)
        await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
        await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
        await section.locator('summary').focus()
        await page.keyboard.press('Enter')
        await row.getByTestId('aznet-subnet-pe-policy-app').selectOption('RouteTableEnabled')
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].privateEndpointNetworkPolicies)).toBe('RouteTableEnabled')
        await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
        await row.getByTestId('aznet-subnet-add-pe-app').click()
        const endpointDialog = page.getByTestId('private-endpoint-dialog')
        await endpointDialog.getByLabel(language === 'ja' ? 'プライベート エンドポイント名' : 'Private endpoint name', { exact: true }).fill('Created endpoint')
        await endpointDialog.getByLabel(language === 'ja' ? 'プライベート IPv4 アドレス' : 'Private IPv4 address', { exact: true }).fill('10.0.1.9')
        await endpointDialog.getByRole('button', { name: language === 'ja' ? '保存して閉じる' : 'Save and close', exact: true }).click()
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].privateEndpoints.length)).toBe(1)
        expect((await new AxeBuilder({ page }).include('[data-testid="aznet-subnet-row-app"]').analyze()).violations).toEqual([])
        const createdEndpoint = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].privateEndpoints[0])
        await row.getByRole('button', { name: language === 'ja' ? 'プライベート エンドポイントを編集: Created endpoint' : 'Edit private endpoint Created endpoint', exact: true }).click()
        await expect(endpointDialog.getByRole('combobox', { name: 'VNet', exact: true })).toBeDisabled()
        await expect(endpointDialog.getByRole('combobox', { name: language === 'ja' ? 'サブネット' : 'Subnet', exact: true })).toBeDisabled()
        await endpointDialog.getByLabel(language === 'ja' ? 'プライベート エンドポイント名' : 'Private endpoint name', { exact: true }).fill('Edited endpoint')
        await endpointDialog.getByRole('button', { name: language === 'ja' ? '保存して閉じる' : 'Save and close', exact: true }).click()
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].privateEndpoints)).toEqual([
          { ...createdEndpoint, name: 'Edited endpoint' },
        ])
        await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].privateEndpoints)).toEqual([createdEndpoint])
        await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
      }
      await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await info.attach('subnet-inspector', { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
}

for (const mode of ['full']) {
  for (const width of [390, 1440]) {
    test(`${mode}: account and belt stay visible at the top right at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/?mode=${mode}`)
      const status = page.getByTestId('learning-status')
      await expect(page.getByTestId('account-belt-status')).toContainText('Not signed in')
      await expect(page.getByTestId('account-belt-status')).toContainText('Sign-in unavailable')
      await expect(status).toHaveAccessibleName(/White belt/)
      await expect(status).toHaveAttribute('aria-description', /Azure routing: foundations to handover.*White belt.*0 points/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const bounds = (await page.locator('.workspace-account-status').boundingBox())!
      const header = (await page.locator('header').boundingBox())!
      expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(header.x + header.width - 16)
      expect(bounds.y).toBeLessThanOrEqual(header.y + 12)
      await status.click()
      await expect(page.getByTestId('learning-status-details')).toBeVisible()
      await page.getByRole('button', { name: 'Close learning status', exact: true }).click()
      await expect(status).toBeFocused()
    })
  }
}

for (const mode of ['full'] as const) {
  const rootId = mode === 'vwan' ? 'vwan-app' : 'aznet-app'
  const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
  const sample = mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'

  test(`${mode}: preview preserves the selected design and history while exposing every VNet action`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.addInitScript(() => {
      if (localStorage.getItem('aznet-ui-preview:v1') === null) localStorage.setItem('aznet-ui-preview:v1', 'false')
    })
    await page.goto(`/?mode=${mode}&sample=${sample}`)
    await waitForWorkspaceSample(page, mode === 'vwan' ? 'vwan' : 'azure-net', sample)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).not.toBeNull()
    const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
    const imported = mode === 'full' ? saved.topology : saved
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'advanced-design.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)),
    })
    const node = mode === 'vwan' ? page.getByRole('button', { name: /^Select spoke / }).first()
      : page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / }).first()
    await node.focus()
    await node.press('Enter')
    const selected = await node.getAttribute('aria-pressed')
    const original = await page.evaluate((key) => localStorage.getItem(key), key)
    const history = await page.getByRole('button', { name: /Undo/ }).isEnabled()
    await info.attach('current-presentation', { body: await page.screenshot(), contentType: 'image/png' })
    await node.press('Shift+F10')
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const originalActions = await menu.getByRole('menuitem').allTextContents()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
    expect(await node.getAttribute('aria-pressed')).toBe(selected)
    expect(await page.getByRole('button', { name: /Undo/ }).isEnabled()).toBe(history)
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    await info.attach('preview-presentation', { body: await page.screenshot(), contentType: 'image/png' })
    await node.focus()
    await node.press('Shift+F10')
    await expect(menu.getByRole('menuitem', { name: 'All VNet actions', exact: true })).toBeVisible()
    expect(await menu.getByRole('menuitem').count()).toBe(originalActions.length)
    await menu.getByRole('menuitem', { name: 'All VNet actions', exact: true }).click()
    const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
    const search = tools.getByRole('searchbox')
    await expect(search).toBeFocused()
    for (const label of originalActions.filter(label => label !== 'All VNet actions')) {
      await search.fill(label)
      await expect(tools.getByText(label, { exact: true }).first()).toBeVisible()
    }
    await search.fill('no-command-matches')
    await page.keyboard.press('Escape')
    await node.focus()
    await node.press('Shift+F10')
    await menu.getByRole('menuitem', { name: 'All VNet actions', exact: true }).click()
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await search.fill(mode === 'vwan' ? 'Edit configuration' : 'Configure VNet & Elements')
    await tools.getByRole('button', { name: mode === 'vwan' ? 'Edit configuration' : 'Configure VNet & Elements', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()

    await expect(page.getByRole('dialog')).toBeVisible()

    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: /Close/ }).first().click()
    await page.keyboard.press('Escape')
    const file = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^File$/ }) })
    await file.locator('summary').click()
    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    await download
    await expect(file).not.toHaveAttribute('open')
    await expect(file.locator('summary')).toBeFocused()
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    if (mode === 'full') {
      const checks = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Checks$/ }) })
      await checks.locator('summary').click()
      await expect(checks.getByRole('button', { name: /Advanced checks/ })).toBeVisible()
      await page.keyboard.press('Escape')
    } else await expect(page.getByRole('button', { name: 'Open model notes and warnings' })).toBeVisible()

    expect(await node.getAttribute('aria-pressed')).toBe(selected)
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    await node.focus()
    await node.press('Alt+ArrowRight')
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).not.toBe(original)
    const moved = await page.evaluate((key) => localStorage.getItem(key), key)

    await page.getByRole('button', { name: /Undo/ }).click()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    await page.getByRole('button', { name: /Redo/ }).click()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(moved)
    await page.getByRole('button', { name: /Undo/ }).click()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    await page.reload()
    await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
  })

  test.describe(`${mode}: touch presentation`, () => {
  test.use({ hasTouch: true })
  for (const theme of ['light', 'dark']) {
    test(`${mode}: ${theme} narrow preview menus support touch, keyboard and visible dismissal`, async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 800 })
      await page.addInitScript((theme) => {
        localStorage.setItem('aznet-theme', theme)
        localStorage.setItem('aznet-ui-preview:v1', 'true')
      }, theme)
      await page.goto(`/?mode=${mode}`)
      await expect(page.getByTestId(rootId)).toBeVisible()
      await openWorkspaceActions(page)
      await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const settings = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^View$/ }) })
      const summary = settings.locator('summary')
      await summary.tap()
      await expect(settings.getByRole('combobox', { name: 'Theme', exact: true })).toBeVisible()
      expect((await new AxeBuilder({ page }).include('.presentation-group[open]').analyze()).violations).toEqual([])
      const bounds = (await settings.locator('.presentation-group-content').boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
      await settings.getByRole('button', { name: 'Close', exact: true }).tap()
      await expect(settings).not.toHaveAttribute('open')
      await expect(summary).toBeFocused()
      await summary.press('Enter')
      await settings.getByRole('combobox', { name: 'Theme', exact: true }).focus()
      await page.keyboard.press('Escape')
      await expect(summary).toBeFocused()
      await expect(settings).not.toHaveAttribute('open')
      const explore = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Learn$/ }) })
      await explore.locator('summary').tap()
      await explore.getByRole('button', { name: 'Sample topologies', exact: true }).tap()
      await expect(explore).not.toHaveAttribute('open')
      await expect(page.getByRole('dialog')).toBeVisible()
      await info.attach('narrow-preview', { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
  })
}

test('Japanese preview and unavailable preference storage remain usable in-session', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vwan-visual-topology:language:v1', 'ja')
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    Storage.prototype.getItem = function (key) {
      if (key === 'aznet-ui-preview:v1') throw new DOMException('Unavailable', 'SecurityError')
      return get.call(this, key)
    }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aznet-ui-preview:v1') throw new DOMException('Unavailable', 'QuotaExceededError')
      set.call(this, key, value)
    }
  })
  await page.goto('/?mode=full')
  await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
  await expect(page.locator('.presentation-group > summary').filter({ hasText: 'ファイル' })).toBeVisible()
})

for (const mode of ['full']) {
  for (const preference of [null, 'false', 'true', 'invalid']) {
    test(`${mode}: presentation default and saved preference ${preference}`, async ({ page }) => {
      if (preference !== null) await page.addInitScript(value => {
        localStorage.setItem('aznet-ui-preview:v1', value)
      }, preference)
      await page.goto(`/?mode=${mode}`)
      await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
      await expect(page.locator('.presentation-group > summary').filter({ hasText: /^File$/ })).toHaveCount(1)
    })
  }
}

test('saved legacy preference opens compact menus without changing the design across reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-ui-preview:v1', 'false')
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }
  }, sampleHubSpokeFirewallUdr)
  await page.goto('/?mode=full')
  await openWorkspaceActions(page)
  const read = () => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const before = await read()
  await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
  const view = page.locator('.presentation-group:has([data-language-selector])')
  await view.locator('summary').focus()
  await page.keyboard.press('Enter')
  await view.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark')
  await page.keyboard.press('Escape')
  await expect(view.locator('summary')).toBeFocused()
  expect(await read()).toBe(before)
  await page.reload()
  await openWorkspaceActions(page)
  await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
  await expect(page.locator('.presentation-group > summary').filter({ hasText: /^File$/ })).toBeVisible()
  await view.locator('summary').click()
  await expect(view.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('dark')
  expect(await read()).toBe(before)
})

for (const mode of ['full']) {
  for (const language of ['en', 'ja']) {
    test(`${mode}: ${language} settings persist outside canvas controls and help opens local docs`, async ({ page, context }) => {
      await page.setViewportSize({ width: 390, height: 900 })
      await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      const sample = mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'
      const sampleName = mode === 'vwan'
        ? JSON.parse(readFileSync(new URL('../public/docs/samples/hub-routing-preferences.json', import.meta.url), 'utf8')).name
        : sampleHubSpokeFirewallUdr.name
      await page.goto(`/?mode=${mode}&sample=${sample}`)
      const settings = page.locator('.presentation-group').filter({
        has: page.locator('summary', { hasText: language === 'ja' ? /^表示$/ : /^View$/ }),
      })
      const help = page.locator('.presentation-group').filter({
        has: page.locator('summary', { hasText: language === 'ja' ? /^ヘルプ$/ : /^Help$/ }),
      })
      const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      await expect.poll(() => page.evaluate(key => {
        const raw = localStorage.getItem(key)
        if (!raw) return undefined
        const parsed = JSON.parse(raw)
        return (parsed.topology ?? parsed).name
      }, key)).toBe(sampleName)
      const before = await page.evaluate(key => localStorage.getItem(key), key)
      await openWorkspaceActions(page)
      const controls = page.getByRole('group', { name: language === 'ja' ? 'キャンバス コントロール' : 'Canvas controls' })
      await expect(controls.locator('select')).toHaveCount(mode === 'vwan' ? 2 : 1)
      await settings.locator('summary').click()
      const background = settings.getByRole('combobox', { name: language === 'ja' ? 'キャンバスのスタイル' : 'Canvas style', exact: true })
      const connections = settings.getByRole('combobox', { name: language === 'ja' ? '接続線のスタイル' : 'Connection style', exact: true })
      await background.selectOption('dots')
      await connections.selectOption('straight')
      await expect(page.locator('.simulator-shell')).toHaveAttribute('data-canvas-style', 'dots')
      expect((await new AxeBuilder({ page }).include('.presentation-group[open]').analyze()).violations).toEqual([])
      await page.keyboard.press('Escape')
      await expect(settings.locator('summary')).toBeFocused()
      await page.reload()
      await openWorkspaceActions(page)
      await settings.locator('summary').click()
      await expect(background).toHaveValue('dots')
      await expect(connections).toHaveValue('straight')
      await page.keyboard.press('Escape')
      await help.locator('summary').click()
      await expect(settings).not.toHaveAttribute('open')
      await expect(help.getByTestId('app-version')).toHaveText(`AzNetSim ${version}`)
      expect((await new AxeBuilder({ page }).include('.presentation-group[open]').analyze()).violations).toEqual([])
      const pending = context.waitForEvent('page')
      await help.getByRole('button', { name: language === 'ja' ? 'ドキュメント' : 'Docs', exact: true }).click()
      const docs = await pending
      await docs.waitForLoadState()
      expect(new URL(docs.url()).pathname).toBe('/docs/index.html')
      expect(new URL(docs.url()).searchParams.get('lang')).toBe(language === 'ja' ? 'ja' : null)
      await expect(docs.getByRole('heading', { level: 1 })).toBeVisible()
      await docs.close()
      await expect(help).not.toHaveAttribute('open')
      await help.locator('summary').click()
      await help.getByRole('button', { name: language === 'ja' ? 'フィードバック' : 'Feedback', exact: true }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(before)

      await expect(page.getByTestId('app-version')).toHaveText(`AzNetSim ${version}`)
      await settings.locator('summary').click()
      await expect(page.getByRole('combobox', { name: language === 'ja' ? 'キャンバスのスタイル' : 'Canvas style', exact: true })).toHaveValue('dots')
      await expect(page.getByRole('combobox', { name: language === 'ja' ? '接続線のスタイル' : 'Connection style', exact: true })).toHaveValue('straight')
    })

    test(`${mode}: ${language} routing checks share an accessible menu without hiding results`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 })
      await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      const sample = mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'
      await page.goto(`/?mode=${mode}&sample=${sample}`)
      await openWorkspaceActions(page)
      const checks = page.locator('.presentation-group').filter({
        has: page.locator('summary', { hasText: language === 'ja' ? /^確認$/ : /^Checks$/ }),
      })
      const summary = checks.locator('summary')
      await summary.focus()
      await page.keyboard.press('Enter')
      const run = checks.getByRole('button', { name: language === 'ja' ? 'ルーティングを診断' : 'Check routing', exact: true })
      const advanced = checks.getByRole('button', { name: language === 'ja' ? /詳細な診断/ : /Advanced checks/ })
      await expect(run).toBeVisible()
      await expect(advanced).toBeVisible()
      expect((await new AxeBuilder({ page }).include('.presentation-group[open]').analyze()).violations).toEqual([])
      const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      const before = await page.evaluate(key => localStorage.getItem(key), key)
      await run.click()
      await expect(checks).not.toHaveAttribute('open')
      await expect(summary).toBeFocused()
      const status = page.locator(mode === 'vwan' ? '.routing-check-status' : '[data-testid="aznet-routing-check-status"]')
      await expect(status).toBeVisible()
      await expect(status).not.toContainText(language === 'ja' ? '確認中' : 'Checking all modeled networks', { timeout: 30000 })
      await summary.click()
      await advanced.click()
      await expect(checks).not.toHaveAttribute('open')
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    })
  }
}
