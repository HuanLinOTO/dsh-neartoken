import { describe, expect, it } from 'vitest'
import { withBillingGroups } from './billing-groups.ts'

describe('withBillingGroups', () => {
  it('expands only visible NearToken models and preserves model identity and effort choices', () => {
    const model = { id: 'gpt-6.2-astra', name: 'GPT 6.2 Astra', reasoning: { efforts: [{ id: 'high', name: 'High' }] } }
    const provider = { id: 'neartoken', name: 'NearToken', models: [model] }
    const other = { ...provider, id: 'other', name: 'Other' }
    const groups = [{ group: '[低价] GPT', ratio: '0.2x' }, { group: 'Backup' }]
    const result = withBillingGroups([provider, other], [
      { model: model.id, groups },
      { model: 'hidden', groups },
    ])
    expect(result[0]?.models).toEqual(groups.map(billingGroup => ({ ...model, billingGroup })))
    expect(result[1]).toBe(other)
    expect(withBillingGroups([provider], [])).toEqual([provider])
    const pending = withBillingGroups([provider, other], [{ model: model.id, groups }], model.id)
    expect(pending[0]?.models).toEqual([model])
    expect(pending[1]).toBe(other)
  })
})
