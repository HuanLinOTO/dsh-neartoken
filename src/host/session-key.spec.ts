import { describe, expect, it } from 'vitest'
import { resolveLineageChoice, sessionLineageOf } from './session-key.ts'

describe('sessionLineageOf', () => {
  it('returns an empty chain for undefined or empty session ids', () => {
    expect(sessionLineageOf(undefined)).toEqual([])
    expect(sessionLineageOf('')).toEqual([])
  })

  it('returns only the session itself when no parent lookup is given', () => {
    expect(sessionLineageOf('s-1')).toEqual(['s-1'])
  })

  it('walks subagent ancestors from child to root', () => {
    const parents: Record<string, string | undefined> = {
      grandchild: 'child',
      child: 'root',
    }
    expect(sessionLineageOf('grandchild', id => parents[id])).toEqual(['grandchild', 'child', 'root'])
  })

  it('stops on cycles without looping', () => {
    const parents: Record<string, string | undefined> = {
      a: 'b',
      b: 'a',
    }
    expect(sessionLineageOf('a', id => parents[id])).toEqual(['a', 'b'])
  })

  it('stops on self-references and empty parent ids', () => {
    expect(sessionLineageOf('a', () => 'a')).toEqual(['a'])
    expect(sessionLineageOf('a', () => '')).toEqual(['a'])
  })
})

describe('resolveLineageChoice', () => {
  it('prefers the closest session in the lineage', () => {
    const values = new Map<string, string>([
      ['root', 'root-group'],
      ['child', 'child-group'],
    ])
    expect(resolveLineageChoice(['grandchild', 'child', 'root'], id => values.get(id))).toBe('child-group')
  })

  it('returns undefined when no session in the lineage has a value', () => {
    expect(resolveLineageChoice(['child', 'root'], () => undefined)).toBeUndefined()
  })
})
