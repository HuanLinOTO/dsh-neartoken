import { describe, expect, it } from 'vitest'
import { billingSnapshot, withBillingGroups } from './billing-groups.ts'

describe('withBillingGroups', () => {
  it('expands only visible NearToken models and preserves model identity and effort choices', () => {
    const model = { id: 'gpt-6.2-astra', name: 'GPT 6.2 Astra', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }
    const provider = { id: 'neartoken', name: 'NearToken', models: [model] }
    const other = { ...provider, id: 'other', name: 'Other' }
    const groups = [{ group: '[低价] GPT', ratio: '0.2x' }, { group: 'Backup' }]
    const snapshot = billingSnapshot(provider, [
      { model: model.id, groups },
      { model: 'hidden', groups },
    ])
    const result = withBillingGroups([provider, other], snapshot)
    expect(snapshot.incomplete).toBe(false)
    expect(result[0]?.models).toEqual(groups.map(billingGroup => ({ ...model, billingGroup })))
    expect(result[1]).toBe(other)
    const pending = withBillingGroups([provider, other], snapshot, model.id)
    expect(pending[0]?.models).toEqual([])
    expect(pending[1]).toBe(other)
  })

  it('never offers a first-route caption as a single selectable price while groups load', () => {
    const model = { id: 'deepseek-flash', name: 'DeepSeek Flash @ NearToken', description: '满血 · 官Key · DeepSeek · 0.65x' }
    const provider = { id: 'neartoken', name: 'NearToken', models: [model] }
    const groups = [
      { group: '[满血][官Key] DeepSeek', ratio: '0.65x' },
      { group: '[低价] DeepSeek', ratio: '0.28x' },
      { group: '[低价][满血] DeepSeek 1017', ratio: '0.5x' },
    ]
    expect(withBillingGroups([provider], undefined)[0]?.models).toEqual([])
    const ready = billingSnapshot(provider, [{ model: model.id, groups }])
    expect(withBillingGroups([provider], ready, 'gpt-6.3-astra')[0]?.models.map(m => m.billingGroup)).toEqual(groups)
    expect(withBillingGroups([{ ...provider }], ready)[0]?.models).toEqual([])
    const empty = billingSnapshot(provider, [])
    expect(empty.incomplete).toBe(true)
    expect(withBillingGroups([provider], empty)[0]?.models).toEqual([])
  })
})
