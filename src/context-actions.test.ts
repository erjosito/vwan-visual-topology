import { describe, expect, it, vi } from 'vitest'
import { contextActionDisabled, contextActionGroup, orderContextActions, previewSubnetActions, previewVnetActions } from './context-actions'
import type { ContextAction } from './TopologyContextMenu'

describe('context menu ordering', () => {
  it('groups inspection, troubleshooting, configuration and deletion without changing original actions', () => {
    const configure = { label: '設定', onSelect: vi.fn() }
    const remove: ContextAction = { label: 'Delete', danger: true, menuGroup: 'inspect', run: vi.fn() }
    const routes: ContextAction = { label: 'Routes', selectionAction: 'inspect', run: vi.fn() }
    const warning: ContextAction = { label: 'Unknown region', menuGroup: 'troubleshoot', disabled: true }
    const path: ContextAction = { label: 'Trace', selectionAction: 'trace', run: vi.fn() }
    const detail: ContextAction = { label: 'Details', menuGroup: 'inspect', onSelect: vi.fn() }
    const targets = { label: 'Destinations', children: [{ label: 'Z', run: vi.fn() }, { label: 'A', disabled: true }] }
    const original = Object.freeze([configure, remove, routes, path, warning, detail, targets])
    const ordered = orderContextActions(original)
    expect(ordered).toEqual([routes, detail, path, warning, configure, targets, remove])
    expect(ordered.every((action) => original.includes(action))).toBe(true)
    expect(new Set(ordered).size).toBe(original.length)
    expect(ordered[5].children).toBe(targets.children)
    expect(targets.children.map((action) => action.label)).toEqual(['Z', 'A'])
    expect(contextActionDisabled(ordered[3])).toBe(true)
    expect(contextActionGroup(remove)).toBe('danger')
    ordered[0].run?.()
    ordered[1].onSelect?.()
    ordered[6].run?.()
    expect(routes.run).toHaveBeenCalledOnce()
    expect(detail.onSelect).toHaveBeenCalledOnce()
    expect(remove.run).toHaveBeenCalledOnce()
    expect(original).toEqual([configure, remove, routes, path, warning, detail, targets])
  })

  it('keeps restore-only menus and unclassified destination choices in their authored order', () => {
    const restore = { label: 'Restore region', onSelect: vi.fn() }
    expect(orderContextActions([restore])).toEqual([restore])
    const destinations = [{ label: 'Z' }, { label: 'A', disabled: true }]
    expect(orderContextActions(destinations)).toEqual(destinations)
    expect(orderContextActions([])).toEqual([])
  })
})

describe('preview VNet actions', () => {
  it('keeps original primary and destructive handlers and exposes the untouched full catalog', () => {
    const inspect = { label: 'Inspect routes', previewPrimary: true, onSelect: vi.fn() }
    const connect = { label: 'Connect', previewPrimary: true, allowDisabledChildren: true,
      children: [{ label: 'Existing destination', disabled: true }] }
    const advanced = { label: 'Advanced routing', children: [{ label: 'Custom table', run: vi.fn() }] }
    const remove = { label: 'Delete VNet', danger: true, run: vi.fn() }
    const actions: ContextAction[] = [advanced, inspect, connect, remove]
    const openAll = vi.fn(() => actions)
    const preview = previewVnetActions(actions, openAll)
    expect(preview).toEqual([inspect, connect, expect.objectContaining({ label: 'All VNet actions' }), remove])
    expect(preview[0]).toBe(inspect)
    expect(preview[1].children).toBe(connect.children)
    expect(contextActionDisabled(preview[1])).toBe(false)
    preview[0].onSelect?.()
    preview[2].run?.()
    preview[3].run?.()
    expect(inspect.onSelect).toHaveBeenCalledOnce()
    expect(openAll).toHaveReturnedWith(actions)
    expect(remove.run).toHaveBeenCalledOnce()
    expect(actions).toEqual([advanced, inspect, connect, remove])
  })

  describe('preview subnet actions', () => {
    it('groups original secondary handlers while keeping routes, configuration and pickers direct', () => {
      const configure = { label: 'Configure', previewPrimary: true, onSelect: vi.fn() }
      const routes = { label: 'Routes', previewPrimary: true, onSelect: vi.fn() }
      const association = { label: 'Existing table', children: [{ label: 'Associate', onSelect: vi.fn() }] }
      const policy = { label: 'Enable propagation', onSelect: vi.fn() }
      const unavailable = { label: 'Unavailable policy', disabled: true, onSelect: vi.fn() }
      const remove = { label: 'Delete', danger: true, onSelect: vi.fn() }
      const actions = [configure, routes, association, policy, unavailable, remove]
      const preview = previewSubnetActions(actions)
      expect(preview).toEqual([configure, routes, association, { label: 'Subnet policies', children: [policy, unavailable] }, remove])
      expect(preview[2]).toBe(association)
      expect(preview[3].children?.[0]).toBe(policy)
      preview[3].children?.[0].onSelect?.()
      expect(policy.onSelect).toHaveBeenCalledOnce()
      expect(contextActionDisabled(preview[3].children![1])).toBe(true)
      expect(actions).toEqual([configure, routes, association, policy, unavailable, remove])
    })

    it('omits empty groups and does not duplicate destructive primary actions', () => {
      const remove = { label: 'Delete', danger: true, previewPrimary: true, disabled: true }
      expect(previewSubnetActions([remove])).toEqual([remove])
      expect(previewSubnetActions([])).toEqual([])
      expect(contextActionDisabled(previewSubnetActions([{ label: 'Inactive', disabled: true }])[0])).toBe(true)
    })
  })

  it('does not duplicate destructive primary actions or enable disabled actions', () => {
    const remove = { label: 'Delete', previewPrimary: true, danger: true, disabled: true }
    const preview = previewVnetActions([remove], vi.fn())
    expect(preview.filter((action) => action === remove)).toHaveLength(1)
    expect(contextActionDisabled(preview[0])).toBe(true)
    expect(previewVnetActions([], vi.fn())).toHaveLength(1)
  })
})
