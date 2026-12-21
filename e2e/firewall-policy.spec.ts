import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { applicationFirewallTopology, applicationFirewallRequest, applicationFirewallRemoteTopology } from '../tests/fixtures/application-firewall'
import { applicationHttpFirewallTopology } from '../tests/fixtures/application-http-firewall'
import { executePlatform } from '../src/platform/service'
import { resolveFirewallPolicy } from '../src/firewall-policy'
import { migrateFirewallPolicy } from '../src/firewall-policy-edit'
import type { AzNetTopology } from '../src/azure-net/model'
import { loadLanguage, translate } from '../src/messages'
import '../src/firewall-policy-messages-ja'
import '../src/firewall-control-messages-ja'
import '../src/packet-messages-ja'
import '../src/application-messages-ja'
import '../src/network-detail-messages-ja'
import { revealInDisclosures, runWorkspaceHistory } from './document-action-helpers'
import { closeNetworkConfiguration, openNetworkConfiguration } from './packet-trace-helpers'

async function prepare(page: Page, topology: AzNetTopology, language: 'en' | 'ja' = 'en') {
  await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
  await page.addInitScript(({ topology, language }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', language)
  }, { topology, language })
  await page.goto('/?mode=full')
}
async function openFromFirewallRow(page: Page, language: 'en' | 'ja' = 'en', index = 0) {
  await page.getByTestId('aznet-select-vnet-proxy').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  const configure = page.getByTestId('aznet-vnet-config-proxy').getByRole('button', { name: translate(language, 'Configure Firewall Policy'), exact: true, includeHidden: true }).nth(index)
  await revealInDisclosures(configure)
  await configure.click()
  const editor = page.getByTestId('network-configuration-dialog').getByTestId('firewall-policy-editor')
  await expect(editor).toBeVisible()
  return editor
}
const read = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)

for (const language of ['en', 'ja'] as const) {
  test(`${language}: control declarations and request-bound scenarios never grant inspected forwarding`, async ({ page }) => {
    await loadLanguage(language)
    const t = (text: string) => translate(language, text)
    const topology = migrateFirewallPolicy(applicationFirewallTopology(), 'firewall')
    resolveFirewallPolicy(topology, 'firewall')!.dnsProxy = { enabled: false, configuration: 'complete', servers: [] }
    await prepare(page, topology, language)
    const editor = await openFromFirewallRow(page, language)
    const settings = editor.getByTestId('firewall-policy-settings')
    await settings.getByRole('combobox', { name: t('Firewall SKU'), exact: true }).selectOption('Premium')
    await settings.getByRole('combobox', { name: t('Threat intelligence mode'), exact: true }).selectOption('deny')
    await settings.getByRole('combobox', { name: t('IDPS mode'), exact: true }).selectOption('deny')
    await settings.getByRole('combobox', { name: t('TLS inspection mode'), exact: true }).selectOption('enabled')
    await settings.getByRole('combobox', { name: t('Threat intelligence allowlist state'), exact: true }).selectOption('none')
    await settings.getByRole('combobox', { name: t('IDPS bypass state'), exact: true }).selectOption('none')
    await settings.getByRole('button', { name: t('Save policy settings'), exact: true }).click()
    const collections = editor.getByTestId('firewall-filter-collections')
    await collections.getByRole('button', { name: t('Edit collection'), exact: true }).click()
    await collections.getByRole('button', { name: t('Edit rule'), exact: true }).click()
    await collections.getByRole('combobox', { name: t('Application-rule TLS inspection'), exact: true }).selectOption('true')
    await collections.getByRole('button', { name: t('Save rule'), exact: true }).click()
    const saved = await read(page), policy = resolveFirewallPolicy(saved, 'firewall')!
    expect(policy).toMatchObject({ sku: 'Premium', tlsInspection: 'enabled', idps: 'deny', threatIntelligence: 'deny',
      assessment: { threatIntelligenceAllowlist: 'none', idpsBypass: 'none' } })
    expect(policy.collections[0].rules[0]).toHaveProperty('terminateTls', true)
    expect(JSON.stringify(policy)).not.toMatch(/certificate|keyVault|managedIdentity|privateKey/i)
    await closeNetworkConfiguration(page, language)
    await page.getByTestId('network-detail-dialog').getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    expect(resolveFirewallPolicy(await read(page), 'firewall')!.collections[0].rules[0]).not.toHaveProperty('terminateTls')
    await runWorkspaceHistory(page, 'Redo')
    expect(await read(page)).toEqual(saved)
    await page.reload()
    await openFromFirewallRow(page, language)
    await closeNetworkConfiguration(page, language)
    await openNetworkConfiguration(page, language)
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('firewall-proxy')
    await panel.getByLabel(t('Original client or resolver'), { exact: true }).selectOption({
      label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]',
    })
    const scenario = panel.getByTestId('firewall-control-scenario')
    await scenario.locator('summary').first().click()
    await scenario.getByRole('combobox', { name: t('Threat indicator scenario'), exact: true }).selectOption('matched')
    await scenario.getByRole('combobox', { name: t('IDPS signature scenario'), exact: true }).selectOption('matched')
    await scenario.getByLabel(t('Supplied signature ID'), { exact: true }).fill('supplied-signature')
    await scenario.getByRole('combobox', { name: t('Assumed effective signature action'), exact: true }).selectOption('deny')
    await scenario.getByRole('combobox', { name: t('Assumed payload visibility'), exact: true }).selectOption('plaintext')
    await scenario.getByRole('button', { name: t('Bind scenario to current request'), exact: true }).click()
    const run = panel.getByRole('button', { name: t('Inspect application contract'), exact: true })
    await run.click()
    const tls = panel.getByTestId('firewall-control-tls-inspection'), ti = panel.getByTestId('firewall-control-threat-intelligence')
    await expect(tls).toContainText(`${t('Configuration')}: ${t('satisfied')}`)
    await expect(tls).toContainText(`${t('Certificate trust')}: ${t('not-assessed')}`)
    await expect(ti).toContainText(`${t('Conditional action')}: ${t('deny')}`)
    await expect(panel.getByTestId('firewall-control-idps')).toContainText(`${t('Conditional action')}: ${t('not-assessed')}`)
    await expect(panel.getByTestId('firewall-control-assessment')).toContainText('scenario-assumption')
    await expect(panel.getByTestId('application-connection-client-to-proxy')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
    await panel.getByLabel(t('TCP source port'), { exact: true }).fill('49153')
    await expect(panel.getByTestId('firewall-control-assessment')).toHaveCount(0)
    await run.click()
    await expect(ti).toContainText(`${t('Conditional action')}: ${t('not-assessed')}`)
    await scenario.getByRole('button', { name: t('Bind scenario to current request'), exact: true }).click()
    await run.click()
    await expect(ti).toContainText(`${t('Conditional action')}: ${t('deny')}`)
    await scenario.getByRole('button', { name: t('Remove control scenario'), exact: true }).click()
    await expect(panel.getByTestId('firewall-control-assessment')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

for (const language of ['en', 'ja'] as const) {
  for (const kind of ['external', 'vpn', 'er'] as const) {
    test(`${language}: public/hybrid ${kind} DNS binding authoring preserves endpoint and separate proxy evidence`, async ({ page }) => {
      await loadLanguage(language)
      const t = (text: string) => translate(language, text), topology = applicationFirewallRemoteTopology(kind)
      resolveFirewallPolicy(topology, 'firewall')!.dnsBindings = []
      await prepare(page, topology, language)
      const editor = await openFromFirewallRow(page, language)
      const bindings = editor.getByTestId('firewall-dns-bindings')
      await bindings.getByLabel(t('DNS binding ID'), { exact: true }).fill('declared-remote-answer')
      await bindings.getByLabel(t('DNS hostname'), { exact: true }).fill('app.example.test')
      await bindings.getByRole('combobox', { name: t('DNS backend kind'), exact: true }).selectOption(kind === 'external' ? 'external' : 'site')
      if (kind !== 'external') await bindings.getByRole('combobox', { name: t('Original backend site'), exact: true }).selectOption('branch-original')
      await bindings.getByLabel(t('Declared backend IPv4'), { exact: true }).fill(kind === 'external' ? '203.0.113.80' : '10.250.0.10')
      await bindings.getByRole('button', { name: t('Save DNS binding'), exact: true }).click()
      const saved = await read(page)
      expect(resolveFirewallPolicy(saved, 'firewall')!.dnsBindings[0].backend).toEqual(kind === 'external'
        ? { kind: 'external', address: '203.0.113.80' } : { kind: 'site', siteId: 'branch-original', address: '10.250.0.10' })
      await page.reload()
      const reopened = await openFromFirewallRow(page, language)
      await reopened.getByRole('button', { name: t('Edit DNS binding'), exact: true }).click()
      await expect(reopened.getByLabel(t('Declared backend IPv4'), { exact: true })).toHaveValue(kind === 'external' ? '203.0.113.80' : '10.250.0.10')
      expect(await read(page)).toEqual(saved)
      await closeNetworkConfiguration(page, language)
      await openNetworkConfiguration(page, language)
      const panel = page.getByTestId('application-flow-panel')
      await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('firewall-proxy')
      await panel.getByLabel(t('Original client or resolver'), { exact: true }).selectOption({
        label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]',
      })
      await panel.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
      await expect(panel.getByTestId('application-connection-client-to-proxy')).toBeVisible()
      const upstream = panel.getByTestId('application-connection-proxy-to-backend')
      await expect(upstream).toBeVisible()
      await expect(upstream).toContainText(kind === 'external' ? '198.51.100.20' : '10.250.0.10')
      if (kind !== 'external') await expect(upstream.getByTestId('firewall-instance-returns')).toContainText('59')
      const result = executePlatform({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology: saved }, application: applicationFirewallRequest() })
      expect(result.application?.configuration).toBe('satisfied')
      expect(result.application?.availability).toBe('not-assessed')
      expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
    })
  }
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: Firewall policy cloning keeps unattached selection, independent subeditors and explicit attachment after reload`, async ({ page }) => {
    test.setTimeout(120000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await loadLanguage(language)
    const t = (text: string) => translate(language, text)
    const topology = migrateFirewallPolicy(applicationHttpFirewallTopology('dnat'), 'firewall')
    const source = structuredClone(resolveFirewallPolicy(topology, 'firewall')!)
    await prepare(page, topology, language)
    let editor = await openFromFirewallRow(page, language)
    await editor.getByTestId('firewall-policy-settings').getByLabel(t('Policy name'), { exact: true }).fill('Unsaved source name')
    await editor.getByRole('button', { name: t('Clone policy'), exact: true }).click()
    const cloned = await read(page), copy = cloned.inventory!.firewallPolicies![1]
    expect(copy).toEqual({ ...source, id: copy.id, name: t('Copy of {0}').replace('{0}', source.name) })
    expect(cloned.inventory!.firewallPolicyAttachments).toEqual(topology.inventory!.firewallPolicyAttachments)
    await expect(editor.getByTestId('firewall-policy-attached')).toContainText(source.id)
    await expect(editor.getByTestId('firewall-policy-selected')).toContainText(copy.id)
    await expect(editor.getByText(t('This policy is unattached. Editing it does not change any Firewall attachment.'), { exact: true })).toBeVisible()
    await closeNetworkConfiguration(page, language)
    await page.getByTestId('network-detail-dialog').getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    expect((await read(page)).inventory!.firewallPolicies).toEqual([source])
    await runWorkspaceHistory(page, 'Redo')
    expect((await read(page)).inventory!.firewallPolicies).toEqual([source, copy])
    await page.keyboard.press('Escape')
    editor = await openFromFirewallRow(page, language)
    const selector = editor.getByRole('combobox', { name: t('Policy to edit'), exact: true })
    await selector.selectOption(source.id)
    await editor.getByRole('button', { name: t('Clone policy'), exact: true }).click()
    const second = (await read(page)).inventory!.firewallPolicies![2]
    expect(second.id).not.toBe(copy.id)
    expect(second.name).not.toBe(copy.name)
    await selector.selectOption(copy.id)
    const settings = editor.getByTestId('firewall-policy-settings')
    await settings.getByLabel(t('Policy name'), { exact: true }).fill('Discard this unsaved edit')
    await selector.selectOption(source.id)
    await expect(editor.getByTestId('firewall-policy-settings').getByLabel(t('Policy name'), { exact: true })).toHaveValue(source.name)
    await selector.selectOption(copy.id)
    await expect(settings.getByLabel(t('Policy name'), { exact: true })).toHaveValue(copy.name)
    await settings.getByLabel(t('Policy name'), { exact: true }).fill('Independent edited policy')
    await settings.getByRole('button', { name: t('Save policy settings'), exact: true }).click()
    const filters = editor.getByTestId('firewall-filter-collections')
    await filters.getByRole('button', { name: t('Edit collection'), exact: true }).click()
    await filters.getByRole('combobox', { name: t('Collection action'), exact: true }).selectOption('deny')
    await filters.getByRole('button', { name: t('Save collection'), exact: true }).click()
    const dns = editor.getByTestId('firewall-dns-bindings')
    await dns.getByRole('button', { name: t('Edit DNS binding'), exact: true }).click()
    await dns.getByLabel(t('DNS hostname'), { exact: true }).fill('copy.example.test')
    await dns.getByRole('button', { name: t('Save DNS binding'), exact: true }).click()
    const dnat = editor.getByTestId('firewall-dnat-collections')
    await dnat.getByRole('button', { name: t('Edit DNAT collection'), exact: true }).click()
    const rules = dnat.getByTestId('router-dnat-editor')
    await rules.locator('summary').click()
    await rules.getByRole('button', { name: t('Edit DNAT rule'), exact: true }).click()
    await rules.getByLabel(t('DNAT backend port'), { exact: true }).fill('9443')
    await rules.getByRole('button', { name: t('Save DNAT rule'), exact: true }).click()
    await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toHaveCount(0)
    const edited = await read(page)
    expect(edited.inventory!.firewallPolicies![0]).toEqual(source)
    expect(edited.inventory!.firewallPolicyAttachments).toEqual(topology.inventory!.firewallPolicyAttachments)
    expect(edited.inventory!.firewallPolicies![1]).toMatchObject({ name: 'Independent edited policy',
      dnsProxy: source.dnsProxy, dnsBindings: [expect.objectContaining({ host: 'copy.example.test' })],
      collections: expect.arrayContaining([expect.objectContaining({ action: 'deny' }),
        expect.objectContaining({ type: 'dnat', rules: [expect.objectContaining({ translatedPort: 9443 })] })]) })
    expect((await new AxeBuilder({ page }).include('[data-testid="firewall-policy-editor"]').analyze()).violations).toEqual([])
    expect(await page.getByTestId('network-configuration-dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await page.reload()
    editor = await openFromFirewallRow(page, language)
    await expect(editor.getByTestId('firewall-policy-attached')).toContainText(source.id)
    await editor.getByRole('combobox', { name: t('Policy to edit'), exact: true }).selectOption(copy.id)
    expect(await read(page)).toEqual(edited)
    await editor.getByRole('button', { name: t('Attach selected policy'), exact: true }).click()
    const attached = await read(page)
    expect(attached.inventory!.firewallPolicyAttachments).toEqual([{ applianceId: 'firewall', policyId: copy.id }])
    expect(attached.inventory!.firewallPolicies).toEqual(edited.inventory!.firewallPolicies)
    await expect(editor.getByTestId('firewall-policy-attached')).toContainText(copy.id)
    await expect(editor.getByRole('button', { name: t('Detach policy'), exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })

  test(`${language}: Firewall row migrates original policy, configures DNS/SNAT and preserves proxy evidence`, async ({ page }) => {
    await loadLanguage(language)
    const t = (text: string) => translate(language, text)
    const topology = applicationFirewallTopology(), original = structuredClone(topology.application!.services[0].firewallProxy!)
    await prepare(page, topology, language)
    const editor = await openFromFirewallRow(page, language)
    await editor.getByRole('button', { name: t('Migrate existing Firewall configuration'), exact: true }).click()
    const settings = editor.getByTestId('firewall-policy-settings')
    await expect(settings.getByRole('combobox', { name: t('DNS proxy state'), exact: true })).toHaveValue('unknown')
    const migrated = await read(page)
    expect(migrated.inventory!.firewallPolicies![0].collections).toEqual(original.collections)
    expect(migrated.inventory!.firewallPolicies![0].dnsBindings).toEqual(original.dnsBindings)
    const inspect = async () => executePlatform({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology: await read(page) }, application: applicationFirewallRequest() })
    expect((await inspect()).application!.configuration).toBe('not-assessed')
    await settings.getByRole('combobox', { name: t('DNS proxy state'), exact: true }).selectOption('enabled')
    await settings.getByRole('combobox', { name: t('DNS server configuration'), exact: true }).selectOption('complete')
    await settings.getByLabel(t('DNS servers (comma-separated IPv4; blank uses Azure DNS)'), { exact: true }).fill('invalid')
    await settings.getByRole('button', { name: t('Save policy settings'), exact: true }).click()
    await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toContainText('DNS servers must be unique IPv4 addresses')
    await settings.getByLabel(t('DNS servers (comma-separated IPv4; blank uses Azure DNS)'), { exact: true }).fill('10.92.0.10')
    await settings.getByRole('combobox', { name: t('SNAT configuration'), exact: true }).selectOption('complete')
    await settings.getByLabel(t('Firewall private/shared SNAT exclusions'), { exact: true }).fill('0.0.0.0/0')
    await settings.getByRole('button', { name: t('Save policy settings'), exact: true }).click()
    await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toHaveCount(0)
    const result = await inspect()
    expect(result.application!.configuration).toBe('satisfied')
    const policy = (await read(page)).inventory!.firewallPolicies![0]
    expect(policy.dnsProxy).toEqual({ enabled: true, configuration: 'complete', servers: ['10.92.0.10'] })
    expect(policy.snat.privateRanges).toEqual(['0.0.0.0/0'])
    expect(result.application!.connections).toHaveLength(2)
    expect(result.application!.connections![1].forward.steps.some(step => step.before.sourceAddress === '10.92.1.4')).toBe(true)
    const filters = editor.getByTestId('firewall-filter-collections')
    await filters.getByRole('button', { name: t('Edit collection'), exact: true }).click()
    await filters.getByRole('button', { name: t('Edit rule'), exact: true }).click()
    await filters.getByLabel(t('Target FQDNs (comma-separated)'), { exact: true }).fill('different.example.test')
    await filters.getByRole('button', { name: t('Save rule'), exact: true }).click()
    expect((await inspect()).application!.configuration).toBe('not-assessed')
    await filters.getByLabel(t('Target FQDNs (comma-separated)'), { exact: true }).fill('*')
    await filters.getByRole('button', { name: t('Save rule'), exact: true }).click()
    expect((await inspect()).application!.configuration).toBe('satisfied')
    await filters.getByRole('button', { name: t('New collection'), exact: true }).click()
    await filters.getByLabel(t('Collection ID'), { exact: true }).fill('network-first')
    await filters.getByRole('button', { name: t('Save collection'), exact: true }).click()
    await filters.getByLabel(t('Rule ID'), { exact: true }).fill('network-allow')
    await filters.getByRole('button', { name: t('Save rule'), exact: true }).click()
    expect((await inspect()).application!.configuration).toBe('not-assessed')
    await filters.getByRole('combobox', { name: t('Collection action'), exact: true }).selectOption('deny')
    await filters.getByRole('button', { name: t('Save collection'), exact: true }).click()
    const denied = (await inspect()).application!
    expect(denied.configuration).toBe('not-assessed')
    expect(denied.decisions.find(decision => decision.kind === 'firewall-policy')?.evidence).toMatchObject({
      collectionId: 'network-first', ruleId: 'network-allow', ruleType: 'network', action: 'deny',
    })
    expect((await new AxeBuilder({ page }).include('[data-testid="firewall-policy-editor"]').analyze()).violations).toEqual([])
    expect(await page.getByTestId('network-configuration-dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    const saved = await read(page)
    await page.reload()
    await openFromFirewallRow(page, language)
    expect(await read(page)).toEqual(saved)
  })
}

test('Firewall policy cloning rejects incompatible copied public IPs without changing either attachment', async ({ page }) => {
  const topology = migrateFirewallPolicy(applicationHttpFirewallTopology('dnat'), 'firewall')
  const vnet = topology.vnets.find(entry => entry.id === 'proxy')!
  vnet.subnets.push({ id: 'second-firewall-subnet', name: 'AzureFirewallSubnet', prefix: '10.92.3.0/26' })
  vnet.appliances.push({ ...vnet.appliances[0], id: 'second-firewall', name: 'Second Firewall',
    subnetId: 'second-firewall-subnet', privateIp: '10.92.3.4' })
  await prepare(page, topology)
  let editor = await openFromFirewallRow(page)
  await editor.getByRole('button', { name: 'Clone policy', exact: true }).click()
  const cloned = await read(page), copy = cloned.inventory!.firewallPolicies![1]
  await closeNetworkConfiguration(page)
  await page.getByTestId('network-detail-dialog').getByRole('button', { name: 'Close VNet detail', exact: true }).click()
  editor = await openFromFirewallRow(page, 'en', 1)
  await editor.getByRole('combobox', { name: 'Policy to edit', exact: true }).selectOption(copy.id)
  await editor.getByRole('button', { name: 'Attach selected policy', exact: true }).click()
  await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toContainText('uniquely associated')
  expect(await read(page)).toEqual(cloned)
  await expect(editor.getByTestId('firewall-policy-attached')).toHaveText('Attached policy: No attached policy')
})

test('canonical policy appears in the application tracer with matched rules and separate proxy connections', async ({ page }) => {
  const topology = migrateFirewallPolicy(applicationFirewallTopology(), 'firewall')
  resolveFirewallPolicy(topology, 'firewall')!.dnsProxy = { enabled: true, configuration: 'complete', servers: [] }
  await prepare(page, topology)
  await openFromFirewallRow(page)
  await closeNetworkConfiguration(page)
  await openNetworkConfiguration(page)
  const panel = page.getByTestId('application-flow-panel')
  await panel.getByLabel('Application operation', { exact: true }).selectOption('firewall-proxy')
  await panel.getByLabel('Original client or resolver', { exact: true }).selectOption({
    label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]',
  })
  await panel.getByRole('button', { name: 'Inspect application contract', exact: true }).click()
  await expect(panel.getByTestId('application-decisions').getByRole('heading', {
    name: 'Configuration: satisfied · Application availability: not-assessed', exact: true,
  })).toBeVisible()
  await expect(panel.getByTestId('application-decisions')).toContainText('original-https-rule')
  await expect(panel.getByTestId('application-connection-client-to-proxy')).toBeVisible()
  await expect(panel.getByTestId('application-connection-proxy-to-backend')).toBeVisible()
  await expect(panel.getByTestId('application-connection-proxy-to-backend')).toContainText('10.92.1.4')
  await expect(panel.getByTestId('firewall-instance-returns').locator('summary')).toContainText('59')
})

test('new reusable policy attaches, detaches and keeps independent rules without legacy duplication', async ({ page }) => {
  const topology = applicationFirewallTopology()
  delete topology.application
  await prepare(page, topology)
  const editor = await openFromFirewallRow(page)
  await editor.getByLabel('Policy name', { exact: true }).fill('Reusable filters')
  await editor.getByRole('button', { name: 'Create and attach policy', exact: true }).click()
  const filters = editor.getByTestId('firewall-filter-collections')
  await filters.getByLabel('Collection ID', { exact: true }).fill('network')
  await filters.getByRole('button', { name: 'Save collection', exact: true }).click()
  await filters.getByLabel('Rule ID', { exact: true }).fill('allow-private')
  await filters.getByLabel('Destination IPv4 prefixes', { exact: true }).fill('10.0.0.0/8')
  await filters.getByRole('button', { name: 'Save rule', exact: true }).click()
  const policyId = (await read(page)).inventory!.firewallPolicies![0].id
  await editor.getByRole('button', { name: 'Detach policy', exact: true }).click()
  expect((await read(page)).inventory!.firewallPolicyAttachments).toHaveLength(0)
  await editor.getByRole('combobox', { name: 'Reuse existing policy', exact: true }).selectOption(policyId)
  await editor.getByRole('button', { name: 'Attach policy', exact: true }).click()
  expect((await read(page)).inventory!.firewallPolicies![0].collections[0].rules[0].id).toBe('allow-private')
  expect((await read(page)).inventory!.routerSnatPolicies ?? []).toHaveLength(0)
  expect((await read(page)).inventory!.routerDnatPolicies ?? []).toHaveLength(0)
  const dnat = editor.getByTestId('firewall-dnat-collections')
  await dnat.getByLabel('DNAT collection ID', { exact: true }).fill('new-dnat')
  await dnat.getByRole('button', { name: 'Save DNAT collection', exact: true }).click()
  await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toHaveCount(0)
  const rules = dnat.getByTestId('router-dnat-editor')
  await rules.locator('summary').click()
  await rules.getByLabel('DNAT public IPv4 frontends (comma-separated; ? means unknown)', { exact: true }).fill('203.0.113.12')
  await rules.getByRole('button', { name: 'Save DNAT frontends', exact: true }).click()
  await rules.getByLabel('DNAT rule name', { exact: true }).fill('Private workload')
  await rules.getByLabel('DNAT original backend', { exact: true }).selectOption(JSON.stringify(['workload', 'backend-vm', 'backend-nic', 'backend-ip']))
  await rules.getByRole('button', { name: 'Save DNAT rule', exact: true }).click()
  await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toHaveCount(0)
  expect((await read(page)).inventory!.firewallPolicies![0]).toMatchObject({ dnat: 'declared',
    collections: expect.arrayContaining([expect.objectContaining({ id: 'new-dnat', rules: [expect.objectContaining({ name: 'Private workload' })] })]) })
})

test('structured DNAT editing migrates the original target and retains collection identity', async ({ page }) => {
  const topology = applicationHttpFirewallTopology('dnat')
  await prepare(page, topology)
  const editor = await openFromFirewallRow(page)
  await editor.getByRole('button', { name: 'Migrate existing Firewall configuration', exact: true }).click()
  const dnat = editor.getByTestId('firewall-dnat-collections')
  await dnat.getByRole('button', { name: 'Edit DNAT collection', exact: true }).click()
  const original = (await read(page)).inventory!.firewallPolicies![0].collections.find(collection => collection.type === 'dnat')!
  const rules = dnat.getByTestId('router-dnat-editor')
  await rules.locator('summary').click()
  await rules.getByRole('button', { name: 'Edit DNAT rule', exact: true }).click()
  await rules.getByLabel('DNAT backend port', { exact: true }).fill('8443')
  await rules.getByRole('button', { name: 'Save DNAT rule', exact: true }).click()
  const saved = (await read(page)).inventory!.firewallPolicies![0].collections.find(collection => collection.type === 'dnat')!
  expect(saved.id).toBe(original.id)
  expect(saved.rules[0]).toMatchObject({ translatedPort: 8443, target: original.rules[0].target })
  await page.reload()
  await openFromFirewallRow(page)
  expect((await read(page)).inventory!.firewallPolicies![0].collections.find(collection => collection.type === 'dnat')).toEqual(saved)
})
