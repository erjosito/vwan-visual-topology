import { useState } from 'react'
import { t, localizeDiagnostic } from '../i18n'
import { bicepDefaults, hubExportBlocker, spokeExportBlocker, type BicepExport, type BicepSettings } from '../bicep-export'
import type { AzNetTopology } from './model'
import { wanFileProjection } from './wan-files'
import { generateAzNetBicep } from './bicep-export'

export function WanBicepExport({ topology }: { topology: AzNetTopology }) {
  const projected = wanFileProjection(topology)
  const [settings, setSettings] = useState(() => {
    const defaults = bicepDefaults(projected)
    defaults.hubs.forEach(entry => { entry.addressPrefix = topology.vwanHubs.find(hub => hub.id === entry.hubId)?.prefix ?? entry.addressPrefix })
    return defaults
  })
  const [preview, setPreview] = useState<{ topology: AzNetTopology; settings: BicepSettings; result: BicepExport }>()
  const [error, setError] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const change = (next: BicepSettings) => { setSettings(next); setPreview(undefined); setError(''); setAcknowledged(false) }
  const current = preview?.topology === topology && preview.settings === settings ? preview.result : undefined
  return <section className="aznet-card" data-testid="aznet-wan-bicep-export">
    <h3>{t('Virtual WAN Bicep starter')}</h3>
    <p>{t('Creates one new Standard WAN, selected hubs, and optional AZFW_Hub firewalls, Routing Intent policies, and existing-VNet attachments. Infrastructure CIDRs are separate from destination prefixes. No VNets, gateways, sites, NVAs or firewall policies are created.')}</p>
    <div className="form-grid">
      <label className="field">{t('WAN deployment name')}<input value={settings.wanName} onChange={e => change({ ...settings, wanName: e.target.value })} /></label>
      <label className="field">{t('WAN Azure location')}<input value={settings.location} onChange={e => change({ ...settings, location: e.target.value })} /></label>
    </div>
    {projected.hubs.map(hub => {
      const entry = settings.hubs.find(item => item.hubId === hub.id)
      if (!entry) return <p className="notice" key={hub.id}>{t('Workspace changed. Close and reopen Azure files to include')} {hub.name}.</p>
      const edit = (values: Partial<typeof entry>) => change({ ...settings, hubs: settings.hubs.map(item => item.hubId === hub.id ? { ...item, ...values } : item) })
      const blocker = hubExportBlocker(projected, hub.id, entry)
      return <fieldset key={hub.id} style={{ minWidth: 0 }}><legend>{hub.name}</legend>
        <label><input aria-label={t('Export {0}', hub.name)} type="checkbox" checked={entry.selected} onChange={e => edit({ selected: e.target.checked })} />{t('Include this hub')}</label>
        {blocker && <p className="notice">{localizeDiagnostic(blocker)}</p>}
        {entry.selected && <>
          <div className="form-grid">
            <label className="field">{t('Deployment name')}<input aria-label={t('Deployment name for {0}', hub.name)} value={entry.name} onChange={e => edit({ name: e.target.value })} /></label>
            <label className="field">{t('Canonical Azure location')}<input aria-label={t('Azure location for {0}', hub.name)} value={entry.location} onChange={e => edit({ location: e.target.value })} /></label>
            <label className="field">{t('Hub infrastructure CIDR')}<input aria-label={t('Infrastructure CIDR for {0}', hub.name)} value={entry.addressPrefix} onChange={e => edit({ addressPrefix: e.target.value })} /></label>
            {(hub.routingIntent.private || hub.routingIntent.internet) && <>
              <label className="field">{t('Hub firewall name (AZFW_Hub)')}<input aria-label={t('Firewall name for {0}', hub.name)} value={entry.firewallName ?? ''} onChange={e => edit({ firewallName: e.target.value })} /></label>
              <label className="field">{t('Firewall tier')}<select value={entry.firewallTier ?? 'Standard'} onChange={e => edit({ firewallTier: e.target.value === 'Premium' ? 'Premium' : 'Standard' })}><option>Standard</option><option>Premium</option></select></label>
              <label className="field">{t('Existing Firewall Policy ARM ID')}<input aria-label={t('Firewall Policy ID for {0}', hub.name)} value={entry.firewallPolicyId ?? ''} onChange={e => edit({ firewallPolicyId: e.target.value })} /></label>
            </>}
          </div>
          {projected.spokes.filter(spoke => spoke.hubId === hub.id).map(spoke => {
            const attachment = settings.spokes?.find(item => item.spokeId === spoke.id)
            if (!attachment) return null
            const editSpoke = (values: Partial<typeof attachment>) => change({ ...settings, spokes: settings.spokes?.map(item => item.spokeId === spoke.id ? { ...item, ...values } : item) })
            const blocked = spokeExportBlocker(projected, spoke.id)
            return <div key={spoke.id}>
              <label><input aria-label={t('Export spoke {0}', spoke.name)} type="checkbox" checked={attachment.selected} onChange={e => editSpoke({ selected: e.target.checked })} />{t('Attach existing VNet for {0}', spoke.name)}</label>
              {blocked && <p className="notice">{localizeDiagnostic(blocked)}</p>}
              {attachment.selected && <div className="form-grid">
                <label className="field">{t('Connection deployment name')}<input aria-label={t('Connection name for {0}', spoke.name)} value={attachment.name} onChange={e => editSpoke({ name: e.target.value })} /></label>
                <label className="field">{t('Target existing VNet ARM ID')}<input aria-label={t('Target VNet ID for {0}', spoke.name)} value={attachment.existingVnetId} onChange={e => editSpoke({ existingVnetId: e.target.value })} /></label>
                <label><input type="checkbox" checked={attachment.enableInternetSecurity} onChange={e => editSpoke({ enableInternetSecurity: e.target.checked })} />{t('Enable Internet security (propagate default route)')}</label>
              </div>}
            </div>
          })}
        </>}
      </fieldset>
    })}
    <button onClick={() => {
      try { const result = generateAzNetBicep(topology, { vwan: settings }); setPreview({ topology, settings, result }); setAcknowledged(false); setError('') }
      catch (failure) { setPreview(undefined); setError(failure instanceof Error ? failure.message : 'Bicep export failed.') }
    }}>{t('Review Bicep export')}</button>
    {error && <p role="alert">{localizeDiagnostic(error)}</p>}
    {preview && !current && <p role="status">{t('Workspace changed. Review the export again before downloading.')}</p>}
    {current && <>
      <p>{current.resourceCount} {t('resources · new deployment')}</p>
      {current.warnings.map(warning => <p className="notice" key={warning}>{localizeDiagnostic(warning)}</p>)}
      <details><summary>{t('Generated Bicep')}</summary><pre className="azure-code">{current.text}</pre></details>
      <label><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />{t('I reviewed the resources, exclusions and deployment costs.')}</label>
      <button disabled={!acknowledged} onClick={() => {
        const url = URL.createObjectURL(new Blob([current.text], { type: 'text/plain;charset=utf-8' }))
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'main.bicep'; anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}>{t('Download main.bicep')}</button>
    </>}
  </section>
}
