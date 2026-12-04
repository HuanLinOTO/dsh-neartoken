import { describe, expect, it } from 'vitest'
import type { PrivacyOptions } from '../../privacy/rules.ts'
import { PrivacyVault } from './vault.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/** Every bucket on. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

describe('PrivacyVault.mask', () => {
  it('gives one value the same placeholder every time', () => {
    const vault = new PrivacyVault(() => KEY)
    const first = vault.mask('write to alice@example.com', ALL).text
    const second = vault.mask('again: alice@example.com', ALL).text
    const [, placeholder] = first.split('to ')
    expect(second).toContain(placeholder!)
  })

  it('gives two values two placeholders', () => {
    const vault = new PrivacyVault(() => KEY)
    const maskedText = vault.mask('alice@example.com and bob@example.com', ALL).text
    const found = maskedText.match(/\{\{[A-Z][A-Z0-9_]*_[a-z0-9]{8}\}\}/gu) ?? []
    expect(found).toHaveLength(2)
    expect(found[0]).not.toBe(found[1])
  })

  it('changes nothing when no rule matches', () => {
    const vault = new PrivacyVault(() => KEY)
    const result = vault.mask('nothing private here', ALL)
    expect(result.text).toBe('nothing private here')
    expect(result.spans).toEqual([])
  })

  it('masks a value it masked before even where no rule finds it', () => {
    const vault = new PrivacyVault(() => KEY)
    vault.mask('DB_PASSWORD=correcthorsebattery', ALL)
    // The agent reads the value back from the answer and sends it in prose next
    // turn, where the assignment that named it is gone.
    expect(vault.mask('the password is correcthorsebattery', ALL).text)
      .not.toContain('correcthorsebattery')
  })
})

describe('PrivacyVault.restore', () => {
  it('puts the value back', () => {
    const vault = new PrivacyVault(() => KEY)
    const maskedText = vault.mask('write to alice@example.com', ALL).text
    expect(vault.restore(maskedText)).toBe('write to alice@example.com')
  })

  it('leaves a placeholder it does not know exactly as it is', () => {
    const vault = new PrivacyVault(() => KEY)
    expect(vault.restore('mail {{EMAIL_zzzzzzzz}} now')).toBe('mail {{EMAIL_zzzzzzzz}} now')
  })

  it('returns the text unchanged when nothing was ever masked', () => {
    const vault = new PrivacyVault(() => KEY)
    expect(vault.restore('plain text')).toBe('plain text')
  })
})

describe('PrivacyVault counts', () => {
  it('counts what each kind masked', () => {
    const vault = new PrivacyVault(() => KEY)
    vault.mask('alice@example.com', ALL)
    vault.mask('bob@example.com', ALL)
    expect(vault.maskCounts().get('EMAIL')).toBe(2)
  })
})