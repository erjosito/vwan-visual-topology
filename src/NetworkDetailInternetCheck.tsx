import { useState } from 'react'
import { t } from './i18n'
import './packet-messages-ja'
import type { InventoryOwner, InventoryTopology } from './inventory'
import { sameInventoryOwner } from './inventory'
import { packetEndpointOptions, tracePacket, type PacketResult } from './packet-flow'
import { PacketFlowDiagram } from './PacketFlowDiagram'
import './packet-trace.css'

export default function NetworkDetailInternetCheck({ topology, owner, subnetId }: {
  topology: InventoryTopology; owner: InventoryOwner; subnetId: string
}) {
  const options = packetEndpointOptions(topology).filter(option => {
    const nic = topology.inventory?.nics.find(nic => nic.id === option.ref.nicId)
    return nic && sameInventoryOwner(nic.owner, owner)
      && nic.ipConfigurations.some(config => config.id === option.ref.ipConfigurationId && config.subnetId === subnetId)
  })
  const [source, setSource] = useState('')
  const [address, setAddress] = useState('1.1.1.1')
  const [protocol, setProtocol] = useState<'tcp' | 'udp'>('tcp')
  const [sourcePort, setSourcePort] = useState('49152')
  const [destinationPort, setDestinationPort] = useState('443')
  const [submitted, setSubmitted] = useState<{ topology: InventoryTopology; result: PacketResult }>()
  const [error, setError] = useState('')
  const result = submitted?.topology === topology ? submitted.result : undefined
  return <div className="detail-internet-check" data-testid="internet-packet-check">
    <p>{t('Choose an original workload IP configuration. Example editable traffic: TCP 49152 to 1.1.1.1:443. Results apply only to the submitted tuple, not the whole subnet; no live traffic is sent.')}</p>
    {!options.length ? <p>{t('No named workload source is available. Hypothetical Internet SNAT is not assessed; no NIC is invented.')}</p> : <form
      onChange={() => { setSubmitted(undefined); setError('') }}
      onSubmit={event => {
        event.preventDefault()
        setSubmitted(undefined)
        try {
          const endpoint = options.find(option => option.key === source)
          if (!endpoint) throw new Error(t('Choose an original workload IP configuration.'))
          const result = tracePacket(topology, { source: endpoint.ref, target: { kind: 'external', address }, protocol,
            sourcePort: Number(sourcePort), destinationPort: Number(destinationPort) })
          setSubmitted({ topology, result })
          setError('')
        } catch (error) { setError(error instanceof Error ? error.message : t('Packet evaluation failed.')) }
      }}>
      <label>{t('Packet source')}<select aria-label={t('Packet source')} value={source} onChange={event => setSource(event.target.value)} required>
        <option value="">{t('Choose an original workload IP configuration.')}</option>
        {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
      </select></label>
      <label>{t('External IPv4 address')}<input value={address} onChange={event => setAddress(event.target.value)} required /></label>
      <label>{t('Protocol')}<select aria-label={t('Protocol')} value={protocol} onChange={event => setProtocol(event.target.value === 'udp' ? 'udp' : 'tcp')}>
        <option value="tcp">TCP</option><option value="udp">UDP</option>
      </select></label>
      <label>{t('Source port')}<input type="number" min="1" max="65535" value={sourcePort} onChange={event => setSourcePort(event.target.value)} required /></label>
      <label>{t('Destination port')}<input type="number" min="1" max="65535" value={destinationPort} onChange={event => setDestinationPort(event.target.value)} required /></label>
      <button type="submit">{t('Evaluate this packet')}</button>
    </form>}
    {error && <p role="alert">{t(error)}</p>}
    {result && <div role="status" data-testid="internet-packet-result">
      <p>{t('NSG filtering for this packet')}: <strong>{t(result.nsg?.forward.outcome ?? 'not-assessed')}</strong></p>
      <p>{t('Internet outbound mapping for this packet')}: <strong>{t(result.egress ?? 'not-assessed')}</strong></p>
      <PacketFlowDiagram topology={topology} result={result} />
    </div>}
  </div>
}
