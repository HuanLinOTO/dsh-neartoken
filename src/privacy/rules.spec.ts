import { describe, expect, it } from 'vitest'
import type { PrivacyOptions } from './rules.ts'
import { findSpans, placeholderPattern } from './rules.ts'

/** Every bucket on, nothing allowed and no words of the reader's own. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

/**
 * The spans one text yields, as the substrings they cover.
 * @param text - the text to scan.
 * @param options - which rules run.
 * @returns the masked substrings, in order.
 */
function masked(text: string, options: PrivacyOptions = ALL): string[] {
  return findSpans(text, options).map(span => text.slice(span.start, span.end))
}

describe('findSpans', () => {
  it('finds an address, a phone number and a private address', () => {
    expect(masked('write to alice@example.com')).toEqual(['alice@example.com'])
    expect(masked('call 13800138000 now')).toEqual(['13800138000'])
    expect(masked('the box is 192.168.1.20')).toEqual(['192.168.1.20'])
  })

  it('finds a provider key, an assignment and a password inside a URL', () => {
    expect(masked('token sk-proj-abcdefghijklmnop1234 here')).toEqual(['sk-proj-abcdefghijklmnop1234'])
    expect(masked('DB_PASSWORD=correcthorsebattery')).toEqual(['correcthorsebattery'])
    expect(masked('postgres://app:s3cretpass@db.internal:5432/x')).toEqual(['s3cretpass'])
  })

  it('finds a private key block whole', () => {
    const block = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----'
    expect(masked(`key: ${block}`)).toEqual([block])
  })

  it('takes a card number only when its digits check out', () => {
    expect(masked('card 4111 1111 1111 1111 on file')).toEqual(['4111 1111 1111 1111'])
    expect(masked('ref 4111 1111 1111 1112 on file')).toEqual([])
  })

  it('masks only the user name inside a home directory', () => {
    expect(masked('see C:\\Users\\huanlin\\proj\\a.ts')).toEqual(['huanlin'])
    expect(masked('see /home/alice/notes.md')).toEqual(['alice'])
  })

  it('leaves encoded bytes, identifiers and an existing placeholder alone', () => {
    expect(masked('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')).toEqual([])
    expect(masked('row f47ac10b-58cc-4372-a567-0e02b2c3d479')).toEqual([])
    expect(masked('id 0123456789abcdef0123456789abcdef')).toEqual([])
    expect(masked('already {{EMAIL_k3v9x2mq}} masked')).toEqual([])
  })

  it('leaves a bucket alone when the reader turned it off', () => {
    expect(masked('alice@example.com', { ...ALL, personal: false })).toEqual([])
    expect(masked('DB_PASSWORD=correcthorsebattery', { ...ALL, secrets: false })).toEqual([])
    expect(masked('see /home/alice/notes.md', { ...ALL, paths: false })).toEqual([])
  })

  it('honours the allow list and the reader\'s own words', () => {
    expect(masked('write to alice@example.com', { ...ALL, allow: ['ALICE@example.com'] })).toEqual([])
    expect(masked('project Nightjar ships', { ...ALL, words: ['Nightjar'] })).toEqual(['Nightjar'])
  })

  it('never reports overlapping spans', () => {
    const spans = findSpans('DB_PASSWORD=correcthorsebattery for alice@example.com', ALL)
    for (let index = 1; index < spans.length; index += 1) {
      expect(spans[index]!.start).toBeGreaterThanOrEqual(spans[index - 1]!.end)
    }
  })
})

describe('placeholderPattern', () => {
  it('matches the shape a placeholder takes', () => {
    const placeholder = placeholderPattern()
    expect(placeholder.test('{{API_KEY_k3v9x2mq}}')).toBe(true)
    expect(placeholderPattern().test('{{lower_k3v9x2mq}}')).toBe(false)
    expect(placeholderPattern().test('{{API_KEY_k3v9}}')).toBe(false)
  })
})