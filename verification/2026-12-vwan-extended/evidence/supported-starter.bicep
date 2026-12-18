// NEW-DEPLOYMENT STARTER ONLY: not an Azure clone or lossless topology export. Review target names and run Bicep build and Azure what-if externally before deployment.
// Creates one Standard Virtual WAN, selected hubs, and explicitly configured AZFW_Hub firewalls / routingIntent / existing-VNet connections. No VNets, gateways, ER resources, VPN/on-premises sites, NVAs, route maps, firewall policies or observed routes are created.
// Omitted simulator objects: 0 spokes, 2 sites, 0 hub/site connections, 0 site links, 0 ER locations, 0 ER attachments, 0 route maps.
// Excluded hubs: none.
// Excluded spoke attachments: none.
// Hub router minimum capacity defaults to 2 routing infrastructure units. Deployed resources incur Azure charges; quotas, regions, target resources and address ownership are not verified offline.
// Existing target ARM resource IDs (VNets and Firewall Policies) are referenced by ID only; target existence, RBAC permissions, peering state and address-space compatibility are not verified offline.
targetScope = 'resourceGroup'

param wanName string = 'qualification-wan'
param wanLocation string = 'swedencentral'
@minValue(2)
@maxValue(50)
param hubMinimumCapacity int = 2
param hubSettings array = [
  {
    name: 'qualification-hub'
    location: 'swedencentral'
    addressPrefix: '10.247.0.0/23'
    routingPreference: 'ExpressRoute'
  }
]
param securedHubSettings array = [
  {
    hubIndex: 0
    location: 'swedencentral'
    firewallName: 'qualification-hub-fw'
    firewallTier: 'Standard'
    firewallPolicyId: '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/firewallPolicies/reviewed-policy'
    publicIpCount: 1
    routingIntentName: 'qualification-hub-routing-intent'
    privateTraffic: true
    internetTraffic: false
  }
]
param spokeConnectionSettings array = [
  {
    hubIndex: 0
    name: 'spoke-a'
    remoteVirtualNetworkId: '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/a'
    enableInternetSecurity: false
  }
  {
    hubIndex: 0
    name: 'spoke-b'
    remoteVirtualNetworkId: '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/b'
    enableInternetSecurity: false
  }
]

resource wan 'Microsoft.Network/virtualWans@2024-10-01' = {
  name: wanName
  location: wanLocation
  properties: {
    type: 'Standard'
    allowBranchToBranchTraffic: true
    allowVnetToVnetTraffic: true
    disableVpnEncryption: false
  }
}

resource hubs 'Microsoft.Network/virtualHubs@2024-10-01' = [for hub in hubSettings: {
  name: hub.name
  location: hub.location
  properties: {
    addressPrefix: hub.addressPrefix
    hubRoutingPreference: hub.routingPreference
    sku: 'Standard'
    virtualRouterAutoScaleConfiguration: {
      minCapacity: hubMinimumCapacity
    }
    virtualWan: {
      id: wan.id
    }
  }
}]

resource hubFirewalls 'Microsoft.Network/azureFirewalls@2024-10-01' = [for sec in securedHubSettings: {
  name: sec.firewallName
  location: sec.location
  properties: {
    sku: {
      name: 'AZFW_Hub'
      tier: sec.firewallTier
    }
    virtualHub: {
      id: hubs[sec.hubIndex].id
    }
    hubIPAddresses: {
      publicIPs: {
        count: sec.publicIpCount
      }
    }
    firewallPolicy: {
      id: sec.firewallPolicyId
    }
  }
}]

resource hubRoutingIntents 'Microsoft.Network/virtualHubs/routingIntent@2024-10-01' = [for (sec, i) in securedHubSettings: {
  parent: hubs[sec.hubIndex]
  name: sec.routingIntentName
  properties: {
    routingPolicies: concat(
      sec.privateTraffic ? [
        {
          name: 'PrivateTrafficPolicy'
          destinations: [
            'PrivateTraffic'
          ]
          nextHop: hubFirewalls[i].id
        }
      ] : [],
      sec.internetTraffic ? [
        {
          name: 'InternetTrafficPolicy'
          destinations: [
            'Internet'
          ]
          nextHop: hubFirewalls[i].id
        }
      ] : []
    )
  }
}]

resource spokeConnections 'Microsoft.Network/virtualHubs/hubVirtualNetworkConnections@2024-10-01' = [for conn in spokeConnectionSettings: {
  parent: hubs[conn.hubIndex]
  name: conn.name
  properties: {
    remoteVirtualNetwork: {
      id: conn.remoteVirtualNetworkId
    }
    allowHubToRemoteVnetTransit: true
    allowRemoteVnetToUseHubVnetGateways: true
    enableInternetSecurity: conn.enableInternetSecurity
  }
}]




output wanResourceId string = wan.id
output hubResourceIds array = [for (hub, i) in hubSettings: hubs[i].id]
