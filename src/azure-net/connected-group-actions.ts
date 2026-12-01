import { t } from '../i18n'
import { parseAzNetTopology } from './admission'
import type { AzNetTopology } from './model'

export type ConnectedGroupAction =
  | { kind: 'create'; x?: number; y?: number; memberVnetId?: string }
  | { kind: 'delete'; groupId: string }
  | { kind: 'move'; groupId: string; x: number; y: number }

export function applyConnectedGroupAction(
  action: ConnectedGroupAction,
  topology: AzNetTopology,
  commit: (update: (draft: AzNetTopology) => void) => boolean,
): { groupId: string; deleted: boolean } | undefined {
  const id = action.kind === 'create' ? `connected-group-${crypto.randomUUID()}` : action.groupId
  const committed = commit((draft) => {
    if (action.kind === 'create') {
      ;(draft.connectedGroups ??= []).push({
        id, name: t('Connected group {0}', (topology.connectedGroups?.length ?? 0) + 1),
        scope: 'regional', memberVnetIds: action.memberVnetId ? [action.memberVnetId] : [],
      })
    } else if (action.kind === 'delete') {
      draft.connectedGroups = draft.connectedGroups?.filter((group) => group.id !== id)
      for (const positions of Object.values(draft.layout?.positions ?? {})) if (positions) delete positions[id]
    }
    if (action.kind !== 'delete' && action.x !== undefined && action.y !== undefined) {
      const layout = draft.layout ??= { mode: 'layered', positions: {} }
      ;(layout.positions[layout.mode] ??= {})[id] = { x: action.x, y: action.y }
    }
    parseAzNetTopology(draft)
  })
  return committed && action.kind !== 'move' ? { groupId: id, deleted: action.kind === 'delete' } : undefined
}
