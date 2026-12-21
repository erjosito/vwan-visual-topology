// NEW-DEPLOYMENT STARTER ONLY: not an Azure clone or lossless topology export. Review target names and run Bicep build and Azure what-if externally before deployment.
// Creates one Standard Virtual WAN, selected hubs, and explicitly configured AZFW_Hub firewalls / routingIntent / existing-VNet connections. No VNets, gateways, ER resources, VPN/on-premises sites, NVAs, route maps, firewall policies or observed routes are created.
// Omitted simulator objects: 0 spokes, 0 sites, 0 hub/site connections, 0 site links, 0 ER locations, 0 ER attachments, 0 route maps.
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
    name: 'qualification-north'
    location: 'swedencentral'
    addressPrefix: '10.245.0.0/23'
    routingPreference: 'ExpressRoute'
  }
  {
    name: 'qualification-west'
    location: 'northeurope'
    addressPrefix: '10.246.0.0/23'
    routingPreference: 'ASPath'
  }
]
param spokeConnectionSettings array = [
  {
    hubIndex: 0
    name: 'north-blue'
    remoteVirtualNetworkId: '/subscriptions/00000000-0000-4000-8000-000000000003/resourceGroups/lab-aznetsim-vwan-20261215-3ab721ad/providers/Microsoft.Network/virtualNetworks/north-blue'
    enableInternetSecurity: false
  }
  {
    hubIndex: 0
    name: 'north-red'
    remoteVirtualNetworkId: '/subscriptions/00000000-0000-4000-8000-000000000003/resourceGroups/lab-aznetsim-vwan-20261215-3ab721ad/providers/Microsoft.Network/virtualNetworks/north-red'
    enableInternetSecurity: false
  }
  {
    hubIndex: 1
    name: 'west-blue'
    remoteVirtualNetworkId: '/subscriptions/00000000-0000-4000-8000-000000000003/resourceGroups/lab-aznetsim-vwan-20261215-3ab721ad/providers/Microsoft.Network/virtualNetworks/west-blue'
    enableInternetSecurity: false
  }
  {
    hubIndex: 1
    name: 'west-red'
    remoteVirtualNetworkId: '/subscriptions/00000000-0000-4000-8000-000000000003/resourceGroups/lab-aznetsim-vwan-20261215-3ab721ad/providers/Microsoft.Network/virtualNetworks/west-red'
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
