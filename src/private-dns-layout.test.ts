import { describe, expect, it } from 'vitest'
import { privateDnsZoneBoxes } from './private-dns-layout'

describe('global Private DNS canvas layout', () => {
  it('places every zone below occupied network boxes, keeping original IDs and inputs', () => {
    const zones = Array.from({ length: 5 }, (_, index) => ({ id: `zone-${index}`, name: 'example.internal' }))
    const occupied = [{ x: -40, y: 200, width: 500, height: 600 }, { x: 700, y: 40, width: 250, height: 100 }]
    const before = structuredClone({ zones, occupied })
    const boxes = privateDnsZoneBoxes(zones, occupied)
    expect(Object.keys(boxes)).toEqual(zones.map((zone) => zone.id))
    for (const [id, box] of Object.entries(boxes)) {
      expect(box.y).toBeGreaterThanOrEqual(900)
      for (const [otherId, other] of Object.entries(boxes)) {
        if (id !== otherId) expect(box.x + box.width <= other.x || other.x + other.width <= box.x
          || box.y + box.height <= other.y || other.y + other.height <= box.y).toBe(true)
      }
    }
    expect({ zones, occupied }).toEqual(before)
  })

  it('lays out DNS-only documents and leaves documents without zones unchanged', () => {
    expect(privateDnsZoneBoxes([], [{ x: 10, y: 20, width: 30, height: 40 }])).toEqual({})
    expect(privateDnsZoneBoxes([{ id: 'global-zone' }], [])['global-zone']).toEqual({ x: 80, y: 100, width: 300, height: 84 })
  })

  it('uses saved zone coordinates without repositioning other zones or mutating saved layout', () => {
    const positions = { moved: { x: -120, y: 35 }, removed: { x: 900, y: 700 } }
    const before = structuredClone(positions)
    const boxes = privateDnsZoneBoxes([{ id: 'moved' }, { id: 'automatic' }], [], positions)
    expect(boxes).toEqual({
      moved: { x: -120, y: 35, width: 300, height: 84 },
      automatic: { x: 420, y: 100, width: 300, height: 84 },
    })
    expect(positions).toEqual(before)
  })
})
