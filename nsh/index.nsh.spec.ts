import { expect, it, vi } from 'vitest'
import type { Controller } from './shared/controller'
import manifest from '../nsh.json'
import activate from './index.nsh'

// Only replace the NSH renderer. Both targets run the production plugin, including
// its asynchronous controller, through the external onEnabled entry point.
const platform = vi.hoisted(() => ({ idiom: 'desktop' }))
vi.mock('nsh', () => ({
  platform,
  computed: (read: () => unknown) => read,
  signal<T>(value: T) {
    return Object.assign(() => value, { set(next: T) { value = next } })
  },
}))
vi.mock('./shared/badge', () => ({ ProviderBadge: vi.fn() }))
vi.mock('./app', () => ({ NearTokenDetails: vi.fn(), GroupEntry: vi.fn(), GroupPane: vi.fn() }))

function mount(idiom: string) {
  platform.idiom = idiom
  const slots = vi.fn()
  const commands = vi.fn()
  const tui = vi.fn()
  const cleanup: (() => void)[] = []
  const refresh = vi.fn(async () => {})
  const request = vi.fn(async (path: string, options: { method: string; body?: unknown }) => {
    if (options.method === 'POST') return null
    switch (path) {
      case '/neartoken/status': return { configured: true, baseURL: 'site' }
      case '/neartoken/link': return { baseURL: 'site', directBaseURL: 'direct' }
      case '/neartoken/usage': return { available: false, reason: 'unsupported' }
      case '/neartoken/images': return { models: [], selection: {} }
      case '/neartoken/spotlight': return { models: [] }
      case '/neartoken/models': return {
        models: [{ model: 'a' }, { model: 'b' }],
        enabled: [],
        embeddings: [{ model: 'vector', contextWindow: 4096 }],
      }
      default: throw Error(path)
    }
  })
  const dispose = () => cleanup.splice(0).reverse().forEach(stop => stop())
  const onEnabled = vi.fn().mockReturnValue(dispose)
  const stop = activate({ onEnabled })
  expect(onEnabled).toHaveBeenCalledWith(manifest.id, expect.objectContaining({
    inject: { services: ['slots', 'providers', 'modelDirectories'] },
  }))
  const [[, plugin]] = onEnabled.mock.calls
  plugin.apply({
    isActive: () => true,
    store: {
      deviceScope: () => 'device', engineReady: () => true,
      settings: () => ({ lang: 'en' }),
    },
    effect(start: () => () => void) { cleanup.push(start()) },
    slots: { register: slots }, commands: { register: commands }, tui: { register: tui },
    services: { providers: { refresh } }, request,
  })
  const card = slots.mock.calls[0]![0]
  const state: Controller = card.inject().state
  return { stop, slots, commands, tui, request, state, refresh }
}

it('mounts native provider and group slots and never submits embeddings to the whitelist', async () => {
  const { stop, slots, request, state, refresh } = mount('desktop')
  try {
    expect(slots.mock.calls.map(([slot]) => slot.name)).toEqual([
      'settings.models.provider-card', 'settings.models.provider-detail',
      'conversation.input.model.options', 'conversation.input.model.pane',
    ])
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    const rows = state.catalog()
    expect(rows[2]).toMatchObject({
      id: 'vector', contextWindow: 4096, capability: 'embedding', readOnly: true, enabled: false,
    })
    await state.saveModels(rows.map(row => ({ ...row, enabled: row.id !== 'b' })))
    expect(request).toHaveBeenCalledWith('/neartoken/models', { method: 'POST', body: { enabled: ['a'] } })
  } finally {
    stop()
  }
  expect(state.catalog()).toEqual([])
  expect(state.active()).toBe(false)
})

it('opens the same provider from the terminal command and exposes vectors without actions', async () => {
  const { stop, slots, commands, tui, refresh } = mount('terminal')
  try {
    expect(slots).toHaveBeenCalledOnce()
    const { overlay } = tui.mock.calls[0]![0]
    expect(commands.mock.calls[0]![0]).toMatchObject({ name: 'neartoken', overlay: overlay.id })
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(overlay.choices()).toContainEqual(expect.objectContaining({
      label: 'vector · Embedding · Read only', run: undefined,
    }))
  } finally {
    stop()
  }
})
