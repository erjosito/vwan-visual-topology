import type { SampleGalleryEntry } from './sample-catalog'

const source = { title: 'Azure Firewall and Application Gateway for virtual networks', url: 'https://learn.microsoft.com/en-us/azure/architecture/example-scenario/gateway/firewall-application-gateway' }
const guide = 'Inspect application flow with HTTP request matching: appgw, external client 198.51.100.10, frontend public, direct ingress, HTTPS app.example.test:443, path /, source port 49152.'
const limits = 'Declared configuration only. WAF is disabled. Live health, TLS handshakes, certificate trust, IDPS and application availability are not assessed. Egress checks show route selection, not delivery.'
export const appgwTrustNote = 'Real deployments must configure trust for the certificate chain presented by an inspecting Firewall, including on AppGW when it is the TLS client. This simulator requires no CA or trusted-root import.'
const adaptation = 'Single-VNet adaptations of the Architecture Center AppGW designs, with an owned web VM and explicit NSG and Firewall Policy. Documentation public IPs and declared healthy backends are illustrative, not live Azure evidence.'
const deny = 'Change AllowHttpsFromAppGwSubnet in Web server ingress to deny, inspect again, then restore allow.'

const examples: readonly Pick<SampleGalleryEntry, 'id' | 'title' | 'summary' | 'role' | 'qualification' | 'suggestedExperiment'>[] = [
  {
    id: 'appgw-only', title: 'Basic Application Gateway',
    summary: 'Public HTTPS terminates at AppGW, which opens a separate HTTPS connection to the web server.',
    role: 'reference',
    qualification: { status: 'model-qualified', reviewedOn: '2026-12-21', sources: [source], adaptation, witnesses: [
      'Two connections qualify with independent returns and no Firewall. Backend source is 192.168.200.7; X-Forwarded-For is 198.51.100.10. Denying the backend NSG rule violates configuration.',
    ] },
    suggestedExperiment: `${guide} ${deny}`,
  },
  {
    id: 'appgw-firewall-parallel', title: 'Application Gateway in parallel with Azure Firewall',
    summary: 'Inbound HTTPS bypasses Firewall; the workload default UDR sends independently initiated Internet traffic through Firewall.',
    role: 'reference',
    qualification: { status: 'model-qualified', reviewedOn: '2026-12-21', sources: [source], adaptation, witnesses: [
      'Both inbound connections and their returns bypass Firewall. Web egress selects 0.0.0.0/0 via 192.168.100.4. Denying the backend NSG rule violates configuration.',
    ] },
    suggestedExperiment: `${guide} ${deny}`,
  },
  {
    id: 'appgw-before-firewall', title: 'Application Gateway in front of Azure Firewall',
    summary: 'Specific UDRs send the AppGW backend connection and its return through Firewall network rules without changing its source.',
    role: 'reference',
    qualification: { status: 'model-qualified', reviewedOn: '2026-12-21', sources: [source], adaptation, witnesses: [
      'The backend connection traverses Firewall in both directions, preserving AppGW source 192.168.200.7 and X-Forwarded-For 198.51.100.10. Disabling only appgw-return violates configuration.',
    ] },
    suggestedExperiment: `${guide} Disable AppGW return via Firewall in Web return and egress, inspect again, then restore the route.`,
  },
]

export const APPGW_SAMPLE_GALLERY: readonly SampleGalleryEntry[] = examples.map((entry) => ({
  ...entry, category: 'application-gateway', track: 'security-inspection', difficulty: 'intermediate', disposition: 'kept',
  purpose: 'Compare AppGW placement, separate proxy connections, source addresses and independent returns.',
  prerequisites: 'Application Gateway v2, UDRs, NSGs and Azure Firewall Policy.',
  concepts: ['HTTP reverse proxy', 'Independent return paths', 'X-Forwarded-For'],
  capabilities: ['Subnet effective routes', 'HTTP request matching'],
  limitations: [limits, appgwTrustNote],
}))
