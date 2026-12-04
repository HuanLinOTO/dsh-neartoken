import { describe, expect, it } from 'vitest'
import type { PrivacySettings } from './service.ts'
import { PrivacyService } from './service.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/**
 * One service over a switch the test can move.
 * @param settings - the settings the service reads.
 * @returns the service and the switch behind it.
 */
function serviceOver(settings: PrivacySettings): { service: PrivacyService; move: (next: Partial<PrivacySettings>) => void } {
  let current = settings
  const service = new PrivacyService({ settings: () => current, key: async () => KEY })
  return { service, move: (next) => { current = { ...current, ...next } } }
}

/** Every bucket on. */
const ALL: PrivacySettings = { enabled: true, secrets: true, personal: true, paths: false, words: [], allow: [] }

describe('PrivacyService', () => {
  it('reports itself off until the switch and a bucket are both on', () => {
    const { service, move } = serviceOver(ALL)
    expect(service.enabled()).toBe(true)
    move({ enabled: false })
    expect(service.enabled()).toBe(false)
    move({ enabled: true, secrets: false, personal: false })
    expect(service.enabled()).toBe(false)
  })

  it('masks a body and counts it against the conversation', async () => {
    const { service } = serviceOver(ALL)
    await service.ready()
    const result = service.maskBody({ messages: [{ role: 'user', content: 'write alice@example.com' }] }, 'session-a')
    expect(result.masked).toBe(1)
    expect(service.report('session-a').total).toBe(1)
    expect(service.report('session-a').byKind.EMAIL).toBe(1)
    expect(service.report('session-b').total).toBe(0)
  })

  it('puts the value back in what it restores', async () => {
    const { service } = serviceOver(ALL)
    await service.ready()
    const masked = service.maskBody({ msg: 'write alice@example.com' }, 'session-a')
    const text = String(masked.body.msg)
    const restored: string[] = []
    async function* one(): AsyncGenerator<{ type: 'text-delta'; index: number; text: string }> {
      yield { type: 'text-delta', index: 0, text: String(text) }
    }
    for await (const chunk of service.restore(one() as never)) {
      if (chunk.type === 'text-delta') restored.push(chunk.text)
    }
    expect(restored.join('')).toBe('write alice@example.com')
  })

  it('leaves the body alone while the switch is off', async () => {
    const { service } = serviceOver({ ...ALL, enabled: false })
    await service.ready()
    expect(service.maskBody({ msg: 'write alice@example.com' }, 'session-a').masked).toBe(0)
  })
})