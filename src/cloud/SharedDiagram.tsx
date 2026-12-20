import { useState } from 'react'
import { AzureNetDiagram, type AzSelectedEntity } from '../azure-net/AzureNetDiagram'
import type { AzNetTopology } from '../azure-net/model'

const noop = () => {}
export default function SharedDiagram({ topology }: { topology: unknown }) {
  const [selected, setSelected] = useState<AzSelectedEntity>()
  return <AzureNetDiagram readOnly topology={topology as AzNetTopology} selected={selected}
    onSelect={setSelected} onClearSelection={() => setSelected(undefined)} onMoveNode={noop}
    diagnostics={[]} showDiagnosticBadges={false} onShowIssues={noop} onClearHighlights={noop} />
}
