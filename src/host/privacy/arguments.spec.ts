import { describe, expect, it } from 'vitest'
import type { PrivacyOptions } from '../../privacy/rules.ts'
import { restoreArguments } from './arguments.ts'
import { PrivacyVault } from './vault.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/** Every bucket on. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

/** A private key as a reader would paste it: several lines, CRLF and all. */
const PRIVATE_KEY = [
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
  '-----END OPENSSH PRIVATE KEY-----',
].join('\r\n')

/**
 * A vault that has masked one value, and the placeholder it stands behind.
 * @param value - the value to mask.
 * @returns the vault and the placeholder the upstream would answer with.
 */
function masked(value: string): { vault: PrivacyVault; placeholder: string } {
  const vault = new PrivacyVault(() => KEY)
  const text = vault.mask(value, ALL).text
  if (text === value) throw new Error('the vault masked nothing')
  return { vault, placeholder: text }
}

describe('restoreArguments', () => {
  it('puts the value back into a plain argument', () => {
    const { vault, placeholder } = masked('alice@example.com')
    const restored = restoreArguments(JSON.stringify({ to: placeholder }), vault)
    expect(JSON.parse(restored)).toEqual({ to: 'alice@example.com' })
  })

  it('keeps a multi-line value intact instead of breaking the document', () => {
    const { vault, placeholder } = masked(PRIVATE_KEY)
    const restored = restoreArguments(JSON.stringify({ file_path: 'a.txt', content: placeholder }), vault)
    // The point of parsing first: a value carrying CRLF cannot make this illegal.
    expect(() => JSON.parse(restored)).not.toThrow()
    expect((JSON.parse(restored) as { content: string }).content).toBe(PRIVATE_KEY)
  })

  it('restores values nested in arrays and objects', () => {
    const { vault, placeholder } = masked('alice@example.com')
    const restored = restoreArguments(JSON.stringify({ to: [placeholder, { cc: placeholder }] }), vault)
    expect(JSON.parse(restored)).toEqual({ to: ['alice@example.com', { cc: 'alice@example.com' }] })
  })

  it('escapes a value destined for program source', () => {
    const { vault, placeholder } = masked(PRIVATE_KEY)
    const code = `const w = await tools.write({ content: "${placeholder}" })`
    const restored = restoreArguments(JSON.stringify({ code }), vault)
    const parsed = (JSON.parse(restored) as { code: string }).code
    expect(parsed).toContain('content: "-----BEGIN OPENSSH PRIVATE KEY-----')
    // The source keeps escape sequences, never a raw line break: a string
    // literal in JavaScript cannot span lines.
    expect(parsed).not.toContain('\r')
    expect(parsed).toContain('\\r\\n')
    expect(() => { return new Function(`(async () => { ${parsed} })`) }).not.toThrow()
  })

  it('leaves arguments without a placeholder exactly as they came', () => {
    const { vault } = masked('alice@example.com')
    const original = '{"code": "const x = 1",  "description":"spaced"}'
    expect(restoreArguments(original, vault)).toBe(original)
  })

  it('leaves a placeholder it does not know as it came', () => {
    const { vault } = masked('alice@example.com')
    const restored = restoreArguments('{"to":"{{EMAIL_zzzzzzzz}}"}', vault)
    expect(JSON.parse(restored)).toEqual({ to: '{{EMAIL_zzzzzzzz}}' })
  })

  it('leaves arguments that do not parse alone', () => {
    const { vault, placeholder } = masked('alice@example.com')
    const broken = `{"to": "${placeholder}`
    expect(restoreArguments(broken, vault)).toBe(broken)
  })
})
