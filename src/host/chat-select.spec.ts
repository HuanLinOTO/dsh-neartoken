/**
 * The host half's folding contract: the flat (group, model) catalog is folded
 * into one row per model with its group variants, a group name is rendered from
 * its badge prefix, and a model row routes to the group whose tier the human
 * was already using.
 */
import { describe, expect, it } from 'vitest'
import type { NearTokenRoute } from './pricing.ts'
import {
  bestVariant, displayModelName, effortFor, foldRoutes, groupBadges, groupLabel, groupName, groupRatioLabel,
  modelRouteId, ratioOf, resolveOffering, resolvePreferredOffering, splitRouteId, variantOf,
} from './chat-select.ts'

/**
 * One catalog route, spelled the way the pricing adapter mints it.
 * @param group - the group name the site publishes.
 * @param model - the bare model name.
 * @param description - the ratio caption the catalog carries.
 * @param extra - further facts the site declared for this offering.
 * @returns the route.
 */
function route(
  group: string, model: string, description = '分组倍率 1x', extra: Partial<NearTokenRoute> = {},
): NearTokenRoute {
  return {
    id: `${group}::${model}`,
    name: `${model} @ ${group}`,
    description,
    group,
    model,
    ...extra,
  }
}

/** The site's catalog order for one model offered by several families' groups. */
const astra: readonly NearTokenRoute[] = [
  route('[满血] GPT 不降智精选', 'gpt-6-astra'),
  route('[满血] GPT Pro 500 高速', 'gpt-6-astra'),
  route('[官key] GPT', 'gpt-6-astra'),
  route('[低价][备用] GPT Pro', 'gpt-6-astra'),
  route('[低价][满血] GPT Pro 2', 'gpt-6-astra'),
  route('[低价] GPT 福利', 'gpt-6-astra'),
]

describe('modelRouteId and splitRouteId', () => {
  it('spells the catalog route id the pricing adapter mints', () => {
    expect(modelRouteId('[低价] Grok', 'grok-4.6')).toBe('[低价] Grok::grok-4.6')
  })

  it('round-trips every id it mints', () => {
    expect(splitRouteId(modelRouteId('default', 'glm-5.3'))).toEqual({ group: 'default', model: 'glm-5.3' })
  })

  it('splits at the last separator, so a group may contain one', () => {
    expect(splitRouteId('a::b::c')).toEqual({ group: 'a::b', model: 'c' })
  })

  it('refuses an id with no separator or an empty side', () => {
    expect(splitRouteId('grok-4.6')).toBeUndefined()
    expect(splitRouteId('::grok-4.6')).toBeUndefined()
    expect(splitRouteId('default::')).toBeUndefined()
  })
})

describe('ratioOf and groupRatioLabel', () => {
  it('reads the multiplier out of the catalog description', () => {
    expect(ratioOf('分组倍率 0.4x')).toBe(0.4)
    expect(ratioOf('分组倍率 3x')).toBe(3)
  })

  it('reports no multiplier when the description carries none', () => {
    expect(ratioOf('分组倍率')).toBeUndefined()
    expect(ratioOf(undefined)).toBeUndefined()
  })

  it('renders the multiplier the way the catalog states it', () => {
    expect(groupRatioLabel(0.4)).toBe('0.4x')
    expect(groupRatioLabel(1)).toBe('1x')
    expect(groupRatioLabel(undefined)).toBeUndefined()
  })
})

describe('groupBadges, groupName and groupLabel', () => {
  it('splits a badge prefix off the group name', () => {
    expect(groupBadges('[低价][反重力] Claude')).toEqual(['低价', '反重力'])
    expect(groupName('[低价][反重力] Claude')).toBe('Claude')
  })

  it('renders badges and name as one line', () => {
    expect(groupLabel('[低价][满血] 国模')).toBe('低价 · 满血 · 国模')
  })

  it('leaves a group without badges alone', () => {
    expect(groupBadges('default')).toEqual([])
    expect(groupLabel('default')).toBe('default')
  })

  it('renders a group that is nothing but badges as those badges', () => {
    expect(groupLabel('[低价]')).toBe('低价')
    expect(groupName('[低价]')).toBe('')
  })
})

describe('variantOf', () => {
  it('carries the group, the multiplier and the declared capacity', () => {
    const variant = variantOf(route('[低价] Grok', 'grok-4.6', '分组倍率 0.4x', {
      contextWindow: 200_000, maxTokens: 64_000, reasoning: ['low', 'high'],
    }))
    expect(variant).toEqual({
      routeId: '[低价] Grok::grok-4.6',
      group: '[低价] Grok',
      ratio: 0.4,
      contextWindow: 200_000,
      maxTokens: 64_000,
      efforts: ['low', 'high'],
    })
  })

  it('leaves out what the site never declared', () => {
    const variant = variantOf(route('default', 'glm-5.3', '分组倍率 1x'))
    expect(variant.ratio).toBe(1)
    expect(variant.contextWindow).toBeUndefined()
    expect(variant.efforts).toEqual([])
  })

  it('carries groupRef when the route declares one', () => {
    const variant = variantOf(route('[低价] Grok', 'grok-4.6', '分组倍率 0.4x', { groupRef: '#7' }))
    expect(variant.groupRef).toBe('#7')
  })
})

describe('foldRoutes', () => {
  it('folds one row per model, keeping every group as a variant of that row', () => {
    const models = foldRoutes([
      route('[低价] Grok', 'grok-4.6', '分组倍率 0.4x'),
      route('default', 'grok-4.6', '分组倍率 1x'),
      route('default', 'glm-5.3'),
    ])
    // Both vendors lead with their own newest generation, so the later number wins.
    expect(models.map(entry => entry.model)).toEqual(['glm-5.3', 'grok-4.6'])
    expect(models[1]?.variants.map(variant => variant.group)).toEqual(['[低价] Grok', 'default'])
    expect(models[1]?.variants.map(variant => variant.ratio)).toEqual([0.4, 1])
  })

  it('keeps every group of a row in the order the site listed them', () => {
    const models = foldRoutes([
      route('default', 'glm-5.3'),
      route('[低价] Grok', 'grok-4.6'),
      route('default', 'grok-4.6'),
    ])
    expect(models.map(entry => entry.model)).toEqual(['glm-5.3', 'grok-4.6'])
    expect(models[1]?.variants.map(variant => variant.group)).toEqual(['[低价] Grok', 'default'])
  })

  it('lists the models in the Model Square order, not the catalog order', () => {
    const models = foldRoutes([
      route('default', 'claude-opus-4-8'),
      route('default', 'gpt-5.5'),
      route('default', 'gpt-6-astra'),
      route('default', 'claude-opus-5-5'),
    ])
    // Every vendor's newest generation first, then the lines that are one
    // generation behind, the higher number ahead of the lower one.
    expect(models.map(entry => entry.model))
      .toEqual(['gpt-6-astra', 'claude-opus-5-5', 'gpt-5.5', 'claude-opus-4-8'])
  })

  it('folds an empty catalog into nothing to show', () => {
    expect(foldRoutes([])).toEqual([])
  })
})

describe('bestVariant', () => {
  it('keeps the group in use when it offers the model', () => {
    const [option] = foldRoutes([route('[低价] Grok', 'grok-4.6'), route('default', 'grok-4.6')])
    const match = bestVariant(option?.variants ?? [], 'default')
    expect(match?.variant.group).toBe('default')
    expect(match?.reason).toBe('current')
  })

  it('takes the first offering when the preferred group is gone and no badge matches', () => {
    const models = foldRoutes([route('[低价] Grok', 'grok-4.6'), route('default', 'grok-4.6')])
    const match = bestVariant(models[0]?.variants ?? [], 'retired')
    expect(match?.variant.group).toBe('[低价] Grok')
    expect(match?.reason).toBe('first')
  })

  it('keeps the tier when the same model is offered under another family', () => {
    const models = foldRoutes(astra)
    expect(bestVariant(models[0]?.variants ?? [], '[低价] DeepSeek')?.variant.group).toBe('[低价] GPT 福利')
  })

  it('prefers the offering whose badge set matches exactly', () => {
    const models = foldRoutes(astra)
    const match = bestVariant(models[0]?.variants ?? [], '[低价][备用] DeepSeek')
    expect(match?.variant.group).toBe('[低价][备用] GPT Pro')
    expect(match?.reason).toBe('tier')
  })

  it('ranks a partly-shared tier above an unrelated group', () => {
    const models = foldRoutes(astra)
    const match = bestVariant(models[0]?.variants ?? [], '[满血] Claude')
    expect(match?.variant.group).toBe('[满血] GPT 不降智精选')
  })

  it('takes the first offering for a group that carries no badge', () => {
    const models = foldRoutes(astra)
    const match = bestVariant(models[0]?.variants ?? [], '默认分组')
    expect(match?.variant.group).toBe('[满血] GPT 不降智精选')
    expect(match?.reason).toBe('first')
  })

  it('answers nothing for a model offered nowhere', () => {
    expect(bestVariant([], 'default')).toBeUndefined()
  })
})

describe('effortFor', () => {
  const reasoning = variantOf(route('default', 'glm-5.3', '分组倍率 1x', { reasoning: ['low', 'high'] }))

  it('keeps the effort in use when the new offering accepts it', () => {
    expect(effortFor(reasoning, 'high')).toBe('high')
  })

  it('falls back to the first level the site publishes', () => {
    expect(effortFor(reasoning, 'max')).toBe('low')
    expect(effortFor(reasoning, undefined)).toBe('low')
  })

  it('submits no effort for a model that declares none', () => {
    expect(effortFor(variantOf(route('default', 'grok-4.6')), 'high')).toBeUndefined()
    expect(effortFor(undefined, 'high')).toBeUndefined()
  })
})
describe('displayModelName', () => {
  it('splits hyphens and capitalizes every word', () => {
    expect(displayModelName('claude-opus-5-c')).toBe('Claude Opus 5 C')
    expect(displayModelName('gemini-4-carbon')).toBe('Gemini 4 Carbon')
  })

  it('keeps the spellings the pickers use', () => {
    expect(displayModelName('gpt-5.5')).toBe('GPT 5.5')
    expect(displayModelName('glm-5.3')).toBe('GLM 5.3')
    expect(displayModelName('deepseek-v4-pro')).toBe('DeepSeek V4 Pro')
    expect(displayModelName('minimax-m2')).toBe('MiniMax M2')
  })

  it('leaves a name without hyphens as one capitalized word', () => {
    expect(displayModelName('grok')).toBe('Grok')
    expect(displayModelName('gemini-4-neon')).toBe('Gemini 4 Neon')
  })
})

describe('resolveOffering', () => {
  /** One model offered by four groups, the way the site lists it. */
  const flash: readonly NearTokenRoute[] = [
    route('[低价] DeepSeek', 'deepseek-flash', '分组倍率 0.1x', { groupRef: '#16' }),
    route('[Internal] DeepSeek Cyber', 'deepseek-flash', '分组倍率 0.2x', { groupRef: '#91' }),
    route('[低价][满血] DeepSeek 1017', 'deepseek-flash', '分组倍率 0.4x', { groupRef: '#38' }),
    route('[低价][满血] GLM', 'deepseek-flash', '分组倍率 0.5x', { groupRef: '#6' }),
  ]

  it('routes by reference when the group was renamed underneath the choice', () => {
    // The site renamed #91; the stored name is stale and the reference is not.
    const match = resolveOffering(flash, { value: '[自部署] DeepSeek UltraFast', ref: '#91' })
    expect(match?.route.group).toBe('[Internal] DeepSeek Cyber')
    expect(match?.reason).toBe('ref')
  })

  it('routes by name for a choice stored before references were kept', () => {
    const match = resolveOffering(flash, { value: '[低价][满血] DeepSeek 1017' })
    expect(match?.route.groupRef).toBe('#38')
    expect(match?.reason).toBe('group')
  })

  it('falls to the first offering once the chosen group is gone', () => {
    // Deleted, or no longer offered for this model: the menu's first row is the
    // group this conversation reaches now, not a guess at what its old tier was.
    const match = resolveOffering(flash, { value: '[自部署] 向量模型', ref: '#89' })
    expect(match?.route.group).toBe('[低价] DeepSeek')
    expect(match?.reason).toBe('first')
  })

  it('takes the first offering for a conversation that never chose', () => {
    expect(resolveOffering(flash, undefined)?.reason).toBe('first')
  })

  it('answers nothing for a model offered nowhere', () => {
    expect(resolveOffering([], { value: 'default' })).toBeUndefined()
  })
})

describe('resolvePreferredOffering', () => {
  const flash: readonly NearTokenRoute[] = [
    route('[低价] DeepSeek', 'deepseek-flash', '分组倍率 0.1x', { groupRef: '#16' }),
    route('[Internal] DeepSeek Cyber', 'deepseek-flash', '分组倍率 0.2x', { groupRef: '#91' }),
    route('[低价][满血] DeepSeek 1017', 'deepseek-flash', '分组倍率 0.4x', { groupRef: '#38' }),
  ]

  it('uses the model preferred ref when a new session has no choice', () => {
    const match = resolvePreferredOffering(flash, undefined, '#38')
    expect(match?.route.group).toBe('[低价][满血] DeepSeek 1017')
    expect(match?.reason).toBe('preferred')
  })

  it('lets a matching session choice override the model preferred ref', () => {
    const match = resolvePreferredOffering(flash, { value: 'old-name', ref: '#91' }, '#38')
    expect(match?.route.group).toBe('[Internal] DeepSeek Cyber')
    expect(match?.reason).toBe('ref')
  })

  it('falls back to the model preferred ref when the session choice belongs to another model', () => {
    const match = resolvePreferredOffering(flash, { value: '[官key] Claude', ref: '#999' }, '#38')
    expect(match?.route.group).toBe('[低价][满血] DeepSeek 1017')
    expect(match?.reason).toBe('preferred')
  })

  it('falls back to the first offering when the preferred ref is no longer available', () => {
    const match = resolvePreferredOffering(flash, undefined, '#404')
    expect(match?.route.group).toBe('[低价] DeepSeek')
    expect(match?.reason).toBe('first')
  })

  it('returns undefined when the model has no offerings', () => {
    expect(resolvePreferredOffering([], undefined, '#38')).toBeUndefined()
  })
})
