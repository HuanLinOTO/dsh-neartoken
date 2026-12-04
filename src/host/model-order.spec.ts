/**
 * Model Square ordering for the native panel: every vendor's newest generation
 * leads, its older lines follow, and inside one generation the more capable
 * variant comes first. The cases are the site's own sort tests, so both surfaces
 * list a model at the same place.
 */
import { describe, expect, it } from 'vitest'
import {
  buildNewestGenerationByVendor, compareModelsByVersion, modelVariantRank, modelVendor,
  parseModelVersion, sortModelNames,
} from './model-order.ts'

/**
 * Sort names the way the panel sorts its rows.
 * @param names - model names in catalog order.
 * @returns the names in Model Square order.
 */
function sortNames(names: readonly string[]): readonly string[] {
  const newestByVendor = buildNewestGenerationByVendor(names)
  return [...names].toSorted((a, b) => compareModelsByVersion(a, b, newestByVendor))
}

describe('parseModelVersion', () => {
  it('reads a dash separated sub version and a dot separated one alike', () => {
    expect(parseModelVersion('claude-opus-5-5')).toEqual({ major: 5, minor: 5 })
    expect(parseModelVersion('gpt-6.1-sol')).toEqual({ major: 6, minor: 1 })
  })

  it('reads a version glued to the name', () => {
    expect(parseModelVersion('GLM5.2N')).toEqual({ major: 5, minor: 2 })
  })

  it('ignores a trailing release date', () => {
    expect(parseModelVersion('claude-haiku-4-5-20251001')).toEqual({ major: 4, minor: 5 })
  })

  it('answers nothing for a name without a version number', () => {
    expect(parseModelVersion('omni')).toBeUndefined()
  })
})

describe('modelVendor', () => {
  it('groups every model of a provider under the same vendor', () => {
    expect(modelVendor('claude-opus-5-5')).toBe('claude')
    expect(modelVendor('claude-haiku-4-5')).toBe('claude')
    expect(modelVendor('GLM5.2N')).toBe('glm')
    expect(modelVendor('qwen3.8-max')).toBe('qwen')
    expect(modelVendor('gpt-image-2.5-flare')).toBe('gpt')
  })
})

describe('buildNewestGenerationByVendor', () => {
  it('keeps the newest generation each provider ships', () => {
    const newest = buildNewestGenerationByVendor(['claude-opus-5-5', 'claude-opus-4-8', 'grok-4.7', 'omni'])
    expect(newest.get('claude')).toBe(5)
    expect(newest.get('grok')).toBe(4)
    expect(newest.has('omni')).toBe(false)
  })
})

describe('modelVariantRank', () => {
  it('ranks the variant keyword of a name, with the highest one winning', () => {
    expect(modelVariantRank('gpt-6-astra-basispoints')).toBe(modelVariantRank('gpt-6-astra'))
    expect(modelVariantRank('deepseek-v4-pro')).toBeGreaterThan(modelVariantRank('deepseek-v4-flash'))
    expect(modelVariantRank('gpt-6-sol')).toBeGreaterThan(modelVariantRank('gpt-6-terra'))
  })

  it('treats a name without a known variant as the standard model', () => {
    expect(modelVariantRank('glm-5.3')).toBe(modelVariantRank('glm-5.3-pro'))
    expect(modelVariantRank('glm-5.3-flash')).toBeLessThan(modelVariantRank('glm-5.3'))
  })
})

describe('compareModelsByVersion', () => {
  it('leads with every provider newest generation before its older ones', () => {
    expect(sortNames([
      'gemini-3.8-flash', 'claude-opus-4-8', 'grok-4.6', 'gemini-4-argon',
      'gpt-6-astra', 'claude-opus-5-5', 'grok-4.7',
    ])).toEqual([
      'gpt-6-astra', 'claude-opus-5-5', 'grok-4.7', 'grok-4.6',
      'gemini-4-argon', 'claude-opus-4-8', 'gemini-3.8-flash',
    ])
  })

  it('leads with the newest line of every vendor, whatever order the catalog gave', () => {
    expect(sortNames([
      'gemini-4-neon', 'claude-sonnet-4-6', 'deepseek-v4-flash', 'gpt-6.2-astra',
      'claude-opus-5-5', 'claude-fable-5-2', 'gpt-5.5', 'claude-sonnet-5-5',
    ])).toEqual([
      'gpt-6.2-astra', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5',
      'gemini-4-neon', 'deepseek-v4-flash', 'gpt-5.5', 'claude-sonnet-4-6',
    ])
  })

  it('orders claude variants mythos, fable, opus, sonnet', () => {
    expect(sortNames(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5', 'claude-mythos-5']))
      .toEqual(['claude-mythos-5', 'claude-fable-5', 'claude-opus-5-5', 'claude-sonnet-5-5'])
  })

  it('orders the GPT variants astra, sol, terra, luna', () => {
    expect(sortNames(['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-terra', 'gpt-6-astra']))
      .toEqual(['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-terra', 'gpt-6-luna'])
  })

  it('orders a pro variant ahead of a flash one of the same generation', () => {
    expect(sortNames(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash']))
      .toEqual(['deepseek-v4-pro', 'deepseek-v4.1-flash', 'deepseek-v4-flash'])
  })

  it('breaks equal variants by sub version and then by name', () => {
    expect(sortNames(['claude-fable-5', 'claude-fable-5-1'])).toEqual(['claude-fable-5-1', 'claude-fable-5'])
    expect(sortNames(['gpt-6-sol', 'gpt-6-astra', 'gpt-6-astra-basispoints']))
      .toEqual(['gpt-6-astra', 'gpt-6-astra-basispoints', 'gpt-6-sol'])
  })

  it('orders a plain model ahead of the flash model of its generation', () => {
    expect(sortNames(['glm-5.3-flash', 'glm-5.3'])).toEqual(['glm-5.3', 'glm-5.3-flash'])
  })

  it('puts names without a version last', () => {
    expect(sortNames(['omni', 'nano-banana-2.1', 'nano-banana-pro']))
      .toEqual(['nano-banana-2.1', 'nano-banana-pro', 'omni'])
  })
})

describe('sortModelNames', () => {
  it('keeps the catalog it was given untouched', () => {
    const catalog = ['grok-4.6', 'gpt-6-astra']
    expect(sortModelNames(catalog)).toEqual(['gpt-6-astra', 'grok-4.6'])
    expect(catalog).toEqual(['grok-4.6', 'gpt-6-astra'])
  })
})
