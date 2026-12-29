/**
 * What the native picker reads for one catalog route: a name that says which
 * model and which group, a caption with the multiplier and the capacity, and an
 * order that keeps a model's groups together.
 *
 * These are display decisions only; the route id stays the wire identity.
 */
import { describe, expect, it } from 'vitest'
import { effortLabel, groupOffers, modelDescription, modelLabel, ratioCaption, routeOrder } from './model-labels.ts'

/** One (group, model) offering, as `expandRoutes` mints it. */
function route(model: string, group: string, description?: string, contextWindow?: number): {
  model: string
  group: string
  description?: string
  contextWindow?: number
} {
  return {
    model,
    group,
    ...description === undefined ? {} : { description },
    ...contextWindow === undefined ? {} : { contextWindow },
  }
}

describe('modelLabel', () => {
  it('names the model first and the group second', () => {
    expect(modelLabel(route('grok-4.6', '[低价] Grok'))).toBe('grok-4.6 · [低价] Grok')
  })

  it('keeps the old " @ " spelling out of the name', () => {
    expect(modelLabel(route('glm-5.3', 'default'))).not.toContain('@')
  })
})

describe('modelDescription', () => {
  it('reports the group, the ratio, and the capacity in thousands', () => {
    expect(modelDescription(route('grok-4.6', 'default', '分组倍率 0.4x', 131_072)))
      .toBe('default · 0.4x · 上下文 128K')
  })

  it('rounds a capacity that is not a whole multiple of 1024', () => {
    expect(modelDescription(route('grok-4.6', 'default', '分组倍率 1x', 200_000)))
      .toBe('default · 1x · 上下文 195K')
  })

  it('omits the ratio and the capacity when nothing states them', () => {
    expect(modelDescription(route('brand-new-model', 'default'))).toBe('default')
  })

  it('omits only the statements that are missing', () => {
    expect(modelDescription(route('grok-4.6', 'default', undefined, 131_072)))
      .toBe('default · 上下文 128K')
    expect(modelDescription(route('grok-4.6', 'default', '分组倍率 1.2x'))).toBe('default · 1.2x')
  })

  it('ignores a zero capacity instead of showing 0K', () => {
    expect(modelDescription(route('grok-4.6', 'default', '分组倍率 1x', 0))).toBe('default · 1x')
  })
})

describe('ratioCaption', () => {
  it('reads the multiplier the description carries', () => {
    expect(ratioCaption('分组倍率 0.4x')).toBe('0.4x')
  })

  it('says nothing when the description states no ratio', () => {
    expect(ratioCaption('分组倍率')).toBeUndefined()
    expect(ratioCaption(undefined)).toBeUndefined()
  })
})

describe('groupOffers', () => {
  it('lists the groups in catalog order beside the ratio each states', () => {
    expect(groupOffers([
      { group: '[低价] DeepSeek', description: '分组倍率 0.4x' },
      { group: '[满血][官Key] DeepSeek', description: '分组倍率 1x' },
    ])).toEqual({
      groups: ['[低价] DeepSeek', '[满血][官Key] DeepSeek'],
      ratios: { '[低价] DeepSeek': '0.4x', '[满血][官Key] DeepSeek': '1x' },
    })
  })

  it('leaves a group out of the ratios when nothing states one', () => {
    expect(groupOffers([{ group: 'default' }, { group: 'promo', description: '分组倍率 0.8x' }]))
      .toEqual({ groups: ['default', 'promo'], ratios: { promo: '0.8x' } })
  })
})

describe('routeOrder', () => {
  it('groups every offering of one model together, by name then by group', () => {
    const routes = [
      route('grok-4.6', 'default'),
      route('glm-5.3', 'default'),
      route('grok-4.6', '[低价] Grok'),
      route('claude-5', 'default'),
    ]
    expect(routes.sort(routeOrder).map(entry => modelLabel(entry))).toEqual([
      'claude-5 · default',
      'glm-5.3 · default',
      'grok-4.6 · [低价] Grok',
      'grok-4.6 · default',
    ])
  })

  it('treats two entries of the same offer as equal', () => {
    expect(routeOrder(route('grok-4.6', 'default'), route('grok-4.6', 'default'))).toBe(0)
  })
})

describe('effortLabel', () => {
  it('spells every tier the site may declare in Chinese', () => {
    expect(['disabled', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(effortLabel))
      .toEqual(['关闭', '最低', '低', '中', '高', '很高', '最高'])
  })

  it('keeps a tier it does not know exactly as the site spelled it', () => {
    expect(effortLabel('turbo')).toBe('turbo')
  })
})
