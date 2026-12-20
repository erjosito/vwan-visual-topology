import type { WorkspaceDocument } from './workspace-documents'

const metadata = new Set(['version', 'kind', 'name', 'subtitle', 'warningAcknowledgements', 'bestPracticeAcknowledgements', 'allowBranchToBranchTraffic', 'layout'])
const nativeCollections = ['vnets', 'vnetPeerings', 'udrTables', 'vwanHubs', 'erLocations', 'erLinks', 'sites', 'vpnConnections', 'siteLinks']
const vwanCollections = ['hubs', 'sites', 'spokes', 'siteLinks', 'connections']

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function emptyResources(value: unknown): boolean {
  if (value === undefined) return true
  if (Array.isArray(value)) return value.length === 0
  if (!object(value)) return false
  return Object.entries(value).every(([key, entry]) => key === 'version' ? entry === 1
    : key === 'coverage' ? entry === 'complete' || entry === 'partial' : emptyResources(entry))
}

export function isResourceFreeTopology(value: unknown): boolean {
  if (!object(value)) return false
  const required = value.version === 2 && value.kind === 'azure-network-topology' ? nativeCollections
    : value.version === 1 ? vwanCollections : undefined
  if (!required?.every(key => Array.isArray(value[key]))) return false
  // Count stored resources, including non-canvas collections and forward-compatible fields.
  return Object.entries(value).every(([key, entry]) => metadata.has(key) || emptyResources(entry))
}

export function isEmptyWorkspaceDocument(document: WorkspaceDocument): boolean {
  if (document.hasPendingConfiguration() || document.capture !== undefined) return false
  if (document.history) return document.history.recoveryAcknowledged && !document.history.pendingUrlSample
    && isResourceFreeTopology(document.history.topology)
  const raw = document.association.getItem('aznet-visual-topology:v1')
  if (raw === null) return false
  const stored: unknown = JSON.parse(raw)
  return isResourceFreeTopology(object(stored) && 'topology' in stored ? stored.topology : stored)
}
