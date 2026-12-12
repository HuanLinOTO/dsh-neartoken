/**
 * The wire vocabulary the model menu and the Host share: which models carry a
 * service tier, and which body fields each tier adds.
 */
import { describe, expect, it } from 'vitest'
import { SERVICE_TIERS, isGptModel, isServiceTier, serviceTierFields } from './protocol.ts'

describe('isGptModel', () => {
  it('recognizes the family through a vendor prefix and a catalog id', () => {
    expect(isGptModel('gpt-5.2')).toBe(true)
    expect(isGptModel('openai/gpt-5.2')).toBe(true)
    expect(isGptModel('default::gpt-5.2')).toBe(true)
    expect(isGptModel(' GPT-5.2 ')).toBe(true)
    expect(isGptModel('gpt-image-2.5-flare')).toBe(true)
  })

  it('leaves other families alone', () => {
    expect(isGptModel('grok-4.6')).toBe(false)
    expect(isGptModel('claude-sonnet-4.5')).toBe(false)
    expect(isGptModel('gemini-4.5-flash')).toBe(false)
    expect(isGptModel('')).toBe(false)
  })
})

describe('isServiceTier', () => {
  it('accepts the three levels', () => {
    for (const tier of SERVICE_TIERS) expect(isServiceTier(tier)).toBe(true)
  })

  it('refuses anything else', () => {
    expect(isServiceTier('turbo')).toBe(false)
    expect(isServiceTier(undefined)).toBe(false)
    expect(isServiceTier(1)).toBe(false)
  })
})

describe('serviceTierFields', () => {
  it('adds the chosen tier as service_tier', () => {
    expect(serviceTierFields('fast')).toEqual({ service_tier: 'fast' })
    expect(serviceTierFields('ultrafast')).toEqual({ service_tier: 'ultrafast' })
  })

  it('adds nothing for the default tier, so the body stays as it was', () => {
    expect(serviceTierFields('default')).toEqual({})
    expect(serviceTierFields(undefined)).toEqual({})
  })
})
