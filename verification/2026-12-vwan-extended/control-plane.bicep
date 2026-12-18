targetScope = 'resourceGroup'

@minLength(4)
@maxLength(35)
param prefix string
param runId string
param location string = 'swedencentral'

var labTags = {
  lab: 'true'
  created_by: 'copilot-lab'
  run_id: runId
}

resource wan 'Microsoft.Network/virtualWans@2024-05-01' = {
  name: '${prefix}-wan'
  location: location
  tags: labTags
  properties: {
    type: 'Standard'
    allowBranchToBranchTraffic: true
    allowVnetToVnetTraffic: true
    disableVpnEncryption: false
  }
}

resource hub 'Microsoft.Network/virtualHubs@2024-05-01' = {
  name: '${prefix}-hub'
  location: location
  tags: labTags
  properties: {
    addressPrefix: '10.247.0.0/23'
    sku: 'Standard'
    hubRoutingPreference: 'ExpressRoute'
    virtualRouterAutoScaleConfiguration: {
      minCapacity: 2
    }
    virtualWan: {
      id: wan.id
    }
  }
}

resource spokes 'Microsoft.Network/virtualNetworks@2024-05-01' = [for (cidr, i) in ['10.91.0.0/16', '10.92.0.0/16']: {
  name: '${prefix}-spoke-${i}'
  location: location
  tags: labTags
  properties: {
    addressSpace: {
      addressPrefixes: [cidr]
    }
  }
}]

resource attachments 'Microsoft.Network/virtualHubs/hubVirtualNetworkConnections@2024-05-01' = [for i in range(0, 2): {
  parent: hub
  name: 'spoke-${i}'
  properties: {
    remoteVirtualNetwork: {
      id: spokes[i].id
    }
    enableInternetSecurity: false
    routingConfiguration: {
      associatedRouteTable: {
        id: '${hub.id}/hubRouteTables/defaultRouteTable'
      }
      propagatedRouteTables: {
        ids: [
          {
            id: '${hub.id}/hubRouteTables/defaultRouteTable'
          }
        ]
        labels: ['default']
      }
    }
  }
}]

resource erGateway 'Microsoft.Network/expressRouteGateways@2024-05-01' = {
  name: '${prefix}-ergw'
  location: location
  tags: labTags
  properties: {
    autoScaleConfiguration: {
      bounds: {
        min: 1
      }
    }
    virtualHub: {
      id: hub.id
    }
  }
}

resource vpnGateway 'Microsoft.Network/vpnGateways@2024-05-01' = {
  name: '${prefix}-vpngw'
  location: location
  tags: labTags
  properties: {
    vpnGatewayScaleUnit: 1
    virtualHub: {
      id: hub.id
    }
  }
}

resource circuit 'Microsoft.Network/expressRouteCircuits@2024-05-01' = {
  name: '${prefix}-er'
  location: location
  tags: labTags
  sku: {
    name: 'Standard_MeteredData'
    tier: 'Standard'
    family: 'MeteredData'
  }
  properties: {
    allowClassicOperations: false
    serviceProviderProperties: {
      serviceProviderName: 'Megaport'
      peeringLocation: 'Stockholm'
      bandwidthInMbps: 50
    }
  }
}

output wanId string = wan.id
output hubId string = hub.id
output erGatewayId string = erGateway.id
output vpnGatewayId string = vpnGateway.id
output circuitId string = circuit.id
output spokeIds array = [for i in range(0, 2): spokes[i].id]
