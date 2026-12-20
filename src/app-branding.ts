import type { Language } from './messages'

export const documentTitles: Record<Language, string> = {
  en: 'Azure Network Simulator (AzNetSim)',
  ja: 'Azure ネットワーク シミュレーター (AzNetSim)',
}

export function appBranding(desktop = typeof window !== 'undefined' && !!window.desktopSimulator) {
  return { name: desktop ? 'Cloudtrooper Network Simulator' : 'Azure Network Simulator', shortName: 'AzNetSim' }
}

export function appDocumentTitle(language: Language, desktop = typeof window !== 'undefined' && !!window.desktopSimulator) {
  return desktop ? appBranding(true).name : documentTitles[language]
}
