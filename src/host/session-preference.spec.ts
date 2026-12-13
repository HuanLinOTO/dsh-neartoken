/**
 * The per-conversation routing table: a choice survives a restart, carries the
 * group's stable reference beside the name, and is only ever read from disk once
 * per process.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NearTokenSessionPreferences } from './session-preference.ts'

/** The profile home each case gets to itself. */
let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'neartoken-prefs-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

/** The table under the case's own home, the way the host entry composes it. */
function table(): NearTokenSessionPreferences {
  return new NearTokenSessionPreferences({ home: () => home })
}

/** Where the table stores itself under that home. */
const file = (): string => join(home, 'neartoken-groups.json')

describe('NearTokenSessionPreferences', () => {
  it('keeps the name and the reference, and restores both after a restart', async () => {
    const first = table()
    await first.set('session-a', '[Internal] DeepSeek Cyber', '#91')
    expect(first.peekChoice('session-a')).toEqual({ value: '[Internal] DeepSeek Cyber', ref: '#91' })

    const restarted = table()
    await restarted.ensureLoaded()
    expect(restarted.peekChoice('session-a')).toEqual({ value: '[Internal] DeepSeek Cyber', ref: '#91' })
  })

  it('restores a row written before references were stored', async () => {
    await writeFile(file(), JSON.stringify({
      version: 1,
      sessions: [{ session: 'session-a', group: '[低价] DeepSeek', at: 1 }],
    }))
    const only = table()
    await only.ensureLoaded()
    expect(only.peekChoice('session-a')).toEqual({ value: '[低价] DeepSeek' })
  })

  it('reads the stored file once, so a live choice is never overwritten by it', async () => {
    await writeFile(file(), JSON.stringify({
      version: 1,
      sessions: [{ session: 'session-a', value: 'first', at: 1 }],
    }))
    const only = table()
    await only.ensureLoaded()
    await writeFile(file(), JSON.stringify({
      version: 1,
      sessions: [{ session: 'session-a', value: 'changed-on-disk', at: 2 }],
    }))
    await only.ensureLoaded()
    expect(only.peek('session-a')).toBe('first')
  })

  it('lets a conversation that keeps routing outlive the eviction that follows it', async () => {
    // A full table: the next save is what evicts somebody.
    const rows = Array.from({ length: 50 }, (_unused, index) => ({
      session: `session-${index}`,
      value: `group-${index}`,
      at: index + 1,
    }))
    await writeFile(file(), JSON.stringify({ version: 1, sessions: rows }))
    const only = table()
    await only.ensureLoaded()
    // Reading the oldest row counts as use: the next save drops its neighbour.
    expect(only.peek('session-0')).toBe('group-0')
    await only.set('session-fresh', 'group-new')
    expect(only.peek('session-0')).toBe('group-0')
    expect(only.peek('session-1')).toBeUndefined()
  })

  it('forgets a conversation when its choice is cleared', async () => {
    const only = table()
    await only.set('session-a', '[低价] DeepSeek', '#16')
    await only.clear('session-a')
    expect(only.peekChoice('session-a')).toBeUndefined()
  })
})
