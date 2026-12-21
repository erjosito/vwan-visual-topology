targetScope = 'resourceGroup'

param prefix string
param runId string
param location string = 'swedencentral'
param connectEr bool = false
param connectVpn bool = false
param secureHub bool = false
@description('Provision the empty Firewall ahead of the routing-intent transition, without changing route policy.')
param provisionFirewall bool = false
@description('Observed public IPv4 of the owned VPN/BGP speaker; not a traffic endpoint.')
param vpnSpeakerPublicIp string = ''
@description('Explicitly configured speaker BGP address. APIPA additionally requires matching gateway custom APIPA configuration.')
param vpnSpeakerBgpIp string = ''
@secure()
param vpnSharedKey string = ''

var labTags = {
  lab: 'true'
  created_by: 'copilot-lab'
  run_id: runId
}

resource wan 'Microsoft.Network/virtualWans@2024-05-01' existing = {
  name: '${prefix}-wan'
}
resource hub 'Microsoft.Network/virtualHubs@2024-05-01' existing = {
  name: '${prefix}-hub'
}
resource erGateway 'Microsoft.Network/expressRouteGateways@2024-05-01' existing = {
  name: '${prefix}-ergw'
}
resource vpnGateway 'Microsoft.Network/vpnGateways@2024-05-01' existing = {
  name: '${prefix}-vpngw'
}
resource circuit 'Microsoft.Network/expressRouteCircuits@2024-05-01' existing = {
  name: '${prefix}-er'
}

resource erConnection 'Microsoft.Network/expressRouteGateways/expressRouteConnections@2024-05-01' = if (connectEr) {
  parent: erGateway
  name: 'er'
  properties: {
    expressRouteCircuitPeering: {
      id: '${circuit.id}/peerings/AzurePrivatePeering'
    }
    enableInternetSecurity: false
    expressRouteGatewayBypass: false
    routingWeight: 0
  }
}

resource vpnSite 'Microsoft.Network/vpnSites@2024-05-01' = if (connectVpn) {
  name: '${prefix}-vpnsite'
  location: location
  tags: labTags
  properties: {
    virtualWan: {
      id: wan.id
    }
    vpnSiteLinks: [
      {
        name: 'link'
        properties: {
          ipAddress: vpnSpeakerPublicIp
          linkProperties: {
            linkSpeedInMbps: 50
          }
          bgpProperties: {
            asn: 65020
            bgpPeeringAddress: vpnSpeakerBgpIp
          }
        }
      }
    ]
  }
}

resource vpnConnection 'Microsoft.Network/vpnGateways/vpnConnections@2024-05-01' = if (connectVpn) {
  parent: vpnGateway
  name: 'vpn'
  properties: {
    remoteVpnSite: {
      id: vpnSite!.id
    }
    enableInternetSecurity: false
    vpnLinkConnections: [
      {
        name: 'link'
        properties: {
          vpnSiteLink: {
            id: '${vpnSite!.id}/vpnSiteLinks/link'
          }
          enableBgp: true
          sharedKey: vpnSharedKey
          vpnConnectionProtocolType: 'IKEv2'
          ipsecPolicies: [
            {
              saLifeTimeSeconds: 3600
              saDataSizeKilobytes: 102400000
              ipsecEncryption: 'AES256'
              ipsecIntegrity: 'SHA256'
              ikeEncryption: 'AES256'
              ikeIntegrity: 'SHA256'
              dhGroup: 'DHGroup14'
              pfsGroup: 'None'
            }
          ]
          usePolicyBasedTrafficSelectors: false
          vpnLinkConnectionMode: 'Default'
          connectionBandwidth: 50
        }
      }
    ]
  }
}

resource policy 'Microsoft.Network/firewallPolicies@2024-05-01' = if (secureHub || provisionFirewall) {
  name: '${prefix}-policy'
  location: location
  tags: labTags
  properties: {
    sku: {
      tier: 'Standard'
    }
  }
}

resource firewall 'Microsoft.Network/azureFirewalls@2024-05-01' = if (secureHub || provisionFirewall) {
  name: '${prefix}-fw'
  location: location
  tags: labTags
  properties: {
    sku: {
      name: 'AZFW_Hub'
      tier: 'Standard'
    }
    virtualHub: {
      id: hub.id
    }
    firewallPolicy: {
      id: policy!.id
    }
    hubIPAddresses: {
      publicIPs: {
        count: 1
      }
    }
  }
}

resource intent 'Microsoft.Network/virtualHubs/routingIntent@2024-05-01' = if (secureHub) {
  parent: hub
  name: 'private'
  properties: {
    routingPolicies: [
      {
        name: 'PrivateTrafficPolicy'
        destinations: ['PrivateTraffic']
        nextHop: firewall!.id
      }
    ]
  }
}
