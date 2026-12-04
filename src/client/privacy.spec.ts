import { describe, expect, it } from 'vitest'
import type { PrivacyOptions } from '../privacy/rules.ts'
import type { NearTokenPrivacyState } from '../protocol.ts'
import { MARK_OPTIONS, PRIVACY_OFF, adoptPrivacyState, createRedactedRule, marksOf, prefixOf, privacyOptionsOf } from './privacy.ts'

/** Every bucket on, plus one word of the reader's own. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: ['Nightjar'], allow: [] }

/** One node the rule answered, flattened for a comparison. */
interface Answered {
  readonly start: number
  readonly end: number
  readonly kind: string
  readonly text: string
}

/**
 * Walk one text the way the registry does: front to back, one node at a time.
 * @param text - the original text.
 * @param options - the masking options in force.
 * @returns every node the rule answered, in order.
 */
function nodesOf(text: string, options: PrivacyOptions): Answered[] {
  const rule = createRedactedRule(() => options)
  const answered: Answered[] = []
  let from = 0
  for (let guard = 0; guard < 200; guard += 1) {
    const node = rule.match(text, from, { read: () => undefined })
    if (node === undefined) break
    if (node.id === 'text') throw new Error('the redacted rule never answers a plain text node')
    expect(node.start).toBeGreaterThanOrEqual(from)
    answered.push({ start: node.start, end: node.end, kind: node.data.kind, text: text.slice(node.start, node.end) })
    from = node.end
  }
  return answered
}

describe('createRedactedRule', () => {
  it('answers the span a rule found, and only that span', () => {
    expect(nodesOf('write to alice@example.com now', ALL)).toEqual([
      { start: 9, end: 26, kind: 'EMAIL', text: 'alice@example.com' },
    ])
    expect(nodesOf('DB_PASSWORD=correcthorsebattery', ALL)).toEqual([
      { start: 12, end: 31, kind: 'API_KEY', text: 'correcthorsebattery' },
    ])
  })

  it('walks several spans of different kinds in one text', () => {
    const text = 'call +8613800138000, mail bob@corp.example.cn, see /home/alice/x'
    expect(nodesOf(text, ALL).map(node => node.kind)).toEqual(['PHONE', 'EMAIL', 'PATH'])
  })

  it('answers nothing while the switch is off', () => {
    expect(nodesOf('write to alice@example.com', PRIVACY_OFF)).toEqual([])
  })

  it('reads the options on the next text after a save', () => {
    let current: PrivacyOptions = PRIVACY_OFF
    const rule = createRedactedRule(() => current)
    expect(rule.match('mail alice@example.com', 0, { read: () => undefined })).toBeUndefined()
    current = ALL
    // A new text is a new query; the cached spans of the old one never answer it.
    const node = rule.match('mail bob@example.com', 0, { read: () => undefined })
    expect(node === undefined || node.id === 'text' ? undefined : node.data.kind).toBe('EMAIL')
  })

  it('gives one span the same answer however often it is asked', () => {
    const rule = createRedactedRule(() => ALL)
    const first = rule.match('mail alice@example.com', 0, { read: () => undefined })
    const second = rule.match('mail alice@example.com', 0, { read: () => undefined })
    expect(second).toEqual(first)
  })
})

describe('prefixOf', () => {
  it('keeps the characters that identify a credential', () => {
    expect(prefixOf('API_KEY', 'sk-proj-abcdefghijklmnop1234')).toBe('sk-proj-')
    expect(prefixOf('API_KEY', 'ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('ghp_abcd')
    expect(prefixOf('API_KEY', 'AKIAIOSFODNN7EXAMPLE')).toBe('AKIAIOSF')
  })

  it('shows nothing of a value that is recognized by what follows', () => {
    expect(prefixOf('API_KEY', 'correcthorsebattery')).toBe('')
    expect(prefixOf('EMAIL', 'alice@example.com')).toBe('')
    expect(prefixOf('PATH', 'huanlin')).toBe('')
    expect(prefixOf('PRIVATE_KEY', '-----BEGIN OPENSSH PRIVATE KEY-----')).toBe('')
  })
})

describe('adoptPrivacyState', () => {
  it('adopts what the Host answered, in place', () => {
    adoptPrivacyState({
      enabled: true,
      secrets: true,
      personal: false,
      paths: true,
      words: ['Nightjar'],
      allow: ['keep.me'],
      total: 0,
      byKind: {},
    })
    expect(MARK_OPTIONS.personal).toBe(false)
    expect(MARK_OPTIONS.words).toEqual(['Nightjar'])
    expect(MARK_OPTIONS.allow).toEqual(['keep.me'])
  })

  it('leaves the marks alone when there was no answer', () => {
    const before = MARK_OPTIONS.secrets
    adoptPrivacyState(undefined)
    expect(MARK_OPTIONS.secrets).toBe(before)
  })
})

describe('marksOf', () => {
  it('bounds the marks a long span draws', () => {
    expect(marksOf({ start: 0, end: 2, kind: 'EMAIL' }).length).toBe(3)
    expect(marksOf({ start: 0, end: 200, kind: 'EMAIL' }).length).toBe(32)
  })
})

describe('privacyOptionsOf', () => {
  const state: NearTokenPrivacyState = {
    enabled: true,
    secrets: true,
    personal: false,
    paths: true,
    words: ['Nightjar'],
    allow: ['keep.me'],
    total: 0,
    byKind: {},
  }

  it('is off until the Host answered', () => {
    expect(privacyOptionsOf(undefined)).toEqual(PRIVACY_OFF)
  })

  it('is off while the switch is off', () => {
    expect(privacyOptionsOf({ ...state, enabled: false })).toEqual(PRIVACY_OFF)
  })

  it('carries the buckets and the two lists the Host reported', () => {
    expect(privacyOptionsOf(state)).toEqual({
      secrets: true,
      personal: false,
      paths: true,
      words: ['Nightjar'],
      allow: ['keep.me'],
    })
  })
})