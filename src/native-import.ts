import { validateTopology } from './validation'
import { t } from './i18n'

export function prepareNativeImport(input: unknown) {
  const candidate = structuredClone(input)
  const unresolved: { id: string; name: string }[] = []
  if (candidate && typeof candidate === 'object' && 'spokes' in candidate && Array.isArray(candidate.spokes)) {
    for (const spoke of candidate.spokes) {
      if (spoke && typeof spoke === 'object' && Array.isArray(spoke.prefixes)
        && !spoke.prefixes.length && spoke.addressSpaceStatus === undefined) {
        spoke.addressSpaceStatus = 'unknown'
        unresolved.push({ id: spoke.id, name: spoke.name })
      }
    }
  }
  return { topology: validateTopology(candidate), unresolved }
}

export function confirmNativeImport(unresolved: { id: string; name: string }[]) {
  return !unresolved.length || window.confirm([
    t('These VNets have no address space:'),
    ...unresolved.slice(0, 20).map(spoke => `${spoke.name} (${spoke.id})`),
    ...(unresolved.length > 20 ? [t('And {0} more.', unresolved.length - 20)] : []),
    '',
    t('Load them with address space explicitly marked unknown? No prefixes will be invented or VNets removed. Routing coverage will be incomplete until their addresses are supplied. The original file will not be overwritten.'),
  ].join('\n'))
}
