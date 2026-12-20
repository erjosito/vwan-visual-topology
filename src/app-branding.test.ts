import { describe, expect, it } from 'vitest'
import { appBranding, appDocumentTitle } from './app-branding'

describe('platform product branding', () => {
  it('connects the Windows Store product to the web brand in both languages', () => {
    expect(appBranding(true)).toEqual({ name: 'Cloudtrooper Network Simulator', shortName: 'AzNetSim' })
    for (const language of ['en', 'ja'] as const) {
      expect(appDocumentTitle(language, true)).toBe('Cloudtrooper Network Simulator')
    }
  })

  it('preserves the web brand and localized titles', () => {
    expect(appBranding(false)).toEqual({ name: 'Azure Network Simulator', shortName: 'AzNetSim' })
    expect(appDocumentTitle('en', false)).toBe('Azure Network Simulator (AzNetSim)')
    expect(appDocumentTitle('ja', false)).toBe('Azure ネットワーク シミュレーター (AzNetSim)')
  })
})
