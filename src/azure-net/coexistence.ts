import type { AzDiagnosticFinding } from './diagnostics'
import { coexistenceChecks, scalableGatewayChecks, type AzNetTopology } from './model'

export function coexistenceFindings(topology: AzNetTopology): AzDiagnosticFinding[] {
  const remediation = {
    gateway: 'Use supported non-Basic SKUs and RouteBased VPN. Connection traffic selectors are separate; changing this model does not reconfigure Azure.',
    generation: 'Use Generation1 for VpnGw1/AZ, Generation2 for VpnGw4/5/AZ; either for VpnGw2/3/AZ.',
    subnet: 'Use IPv4 GatewaySubnet /27 or shorter.',
    udr: 'Remove gateway-range/default UDRs; verify native BGP endpoints for more-specific overlaps. Sessions are not assessed.',
  }
  const errors = coexistenceChecks(topology).map(({ code, ...finding }): AzDiagnosticFinding => ({
    ...finding, category: 'gateway-coexistence', title: finding.summary,
    remediation: remediation[code],
  }))
  const scalable = scalableGatewayChecks(topology).map(({ code, ...finding }): AzDiagnosticFinding => ({
    ...finding, category: 'gateway-configuration', title: finding.summary,
    remediation: code === 'subnet' ? 'Use IPv4 GatewaySubnet /26 or shorter for ErGwScale. Resize the design explicitly; no subnet is changed automatically.'
      : 'Use a Standard public IP for ErGwScale. Missing capture evidence is unknown, not an observed Standard SKU.',
  }))
  return [...scalable, ...errors, ...topology.vnets.flatMap((vnet) => {
    const gateways = vnet.gateways.filter((gateway) => gateway.enabled)
    if (!gateways.some((gateway) => gateway.kind === 'Vpn') ||
      !gateways.some((gateway) => gateway.kind === 'ExpressRoute')) return []
    const findings: AzDiagnosticFinding[] = []
    const add = (key: string, severity: AzDiagnosticFinding['severity'], summary: string, remediation: string, subnetId?: string) =>
      findings.push({
        id: `coexistence:${vnet.id}:${key}`, category: 'gateway-coexistence', severity,
        title: key === 'scope' ? `ER/VPN route preference and transit limitations in ${vnet.name}` : summary,
        summary, remediation, vnetId: vnet.id, subnetId,
      })
    for (const gateway of gateways) {
      if (!gateway.sku?.trim()) add(`sku:${gateway.id}`, 'warning',
        `Gateway "${gateway.name}" SKU is unknown; coexistence compatibility is not established.`,
        'Record the actual SKU; verify current product support. Basic is unsupported.')
      else if (gateway.sku.trim().toLowerCase() !== 'basic' && !(gateway.kind === 'Vpn' ? /^(VpnGw[1-5](AZ)?|Standard|HighPerformance)$/ : /^(ErGw[1-3]AZ|ErGwScale|Standard|HighPerformance|UltraPerformance)$/i).test(gateway.sku))
        add(`sku:${gateway.id}`, 'warning', `Gateway "${gateway.name}" SKU "${gateway.sku}" has unassessed coexistence support.`,
          'Verify current product support; unfamiliar non-Basic SKUs are not certified.')
      if (gateway.kind === 'Vpn' && gateway.vpnType === undefined) add(`type:${gateway.id}`, 'warning',
        `VPN gateway "${gateway.name}" routing type is unknown; coexistence requires RouteBased.`,
        'Record RouteBased; connection traffic selectors are a separate setting.')
    }
    add('scope', 'info',
      'Equal-prefix Azure routes prefer ER; more-specific VPN routes still win. Return-path symmetry is not inferred.',
      'Configure site ER local preference explicitly. VPN backup covers private, not Microsoft, peering; its Internet underlay must be independent of ER (not assessed). ER-to-VPN transit requires same-VNet ARS branch-to-branch, active/active VPN ASN 65515. ARS does not provide ER-to-ER transit; use Global Reach.')
    return findings
  })]
}
