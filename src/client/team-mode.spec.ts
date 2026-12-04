import { describe, expect, it } from 'vitest'
import { readTeamMode } from './slots.ts'

describe('readTeamMode', () => {
  it('reads the saved selection from a well-formed projection value', () => {
    expect(readTeamMode({ enabled: true, tasks: [], extra: 'kept-out' })).toEqual({ enabled: true })
    expect(readTeamMode({ enabled: false, tasks: [{ id: 't1' }] })).toEqual({ enabled: false })
  })

  it('returns undefined while the key is absent', () => {
    expect(readTeamMode(undefined)).toBeUndefined()
  })

  it('returns undefined for values without a boolean selection', () => {
    expect(readTeamMode(null)).toBeUndefined()
    expect(readTeamMode('enabled')).toBeUndefined()
    expect(readTeamMode({})).toBeUndefined()
    expect(readTeamMode({ enabled: 'yes' })).toBeUndefined()
    expect(readTeamMode({ enabled: 1 })).toBeUndefined()
  })
})
