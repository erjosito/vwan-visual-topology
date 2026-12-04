export interface DnsCanvasBox {
  x: number
  y: number
  width: number
  height: number
}

export function privateDnsZoneBoxes(zones: readonly { id: string }[], occupied: readonly DnsCanvasBox[]): Record<string, DnsCanvasBox> {
  const x = Math.min(80, ...occupied.map((box) => box.x))
  const y = Math.max(0, ...occupied.map((box) => box.y + box.height)) + 100
  return Object.fromEntries(zones.map((zone, index) => [zone.id, {
    x: x + index % 3 * 340, y: y + Math.floor(index / 3) * 112, width: 300, height: 84,
  }]))
}
