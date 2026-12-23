import type { InventoryTopology } from './inventory'
import { cidr, contains, ipv4 } from './validation'

export interface SiteHostEndpoint { kind: 'site-host'; siteId: string; address: string }

export function siteHostError(topology: InventoryTopology, endpoint: SiteHostEndpoint): string | undefined {
  if (topology.version !== 2) return 'Site IP probes require a Full Hybrid topology.'
  const sites = topology.sites.filter((site) => site.id === endpoint.siteId)
  if (sites.length !== 1) return 'Choose an original site for this IP probe; site ownership is missing or ambiguous.'
  const address = ipv4(endpoint.address)
  if (address === undefined || !sites[0].prefixes.some((prefix) => cidr(prefix) && contains(prefix, address))) {
    return 'The probe IPv4 address must belong to the selected original site.'
  }
}
