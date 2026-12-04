import { describe, expect, it } from 'vitest'
import type { PrivacyOptions } from '../../privacy/rules.ts'
import { maskBody } from './mask.ts'
import { PrivacyVault } from './vault.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/** Every bucket on. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

/**
 * One chat body shaped like the wire's own output.
 * @returns a fresh body, so a test may compare it before and after.
 */
function chatBody(): Record<string, unknown> {
  return {
    model: 'glm-5.3',
    prompt_cache_key: '0123456789abcdef0123456789abcdef',
    previous_response_id: 'resp_abc123',
    messages: [
      { role: 'system', content: 'you are helpful' },
      { role: 'user', content: 'write to alice@example.com about C:\\Users\\bob\\proj' },
      {
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }],
      },
    ],
    tools: [{
      type: 'function',
      function: {
        name: 'read_file',
        description: 'read a file under C:\\Users\\bob',
        parameters: { type: 'object', properties: { path: { type: 'string', description: 'the path' } } },
      },
    }],
  }
}

describe('maskBody', () => {
  it('masks the conversation text', () => {
    const result = maskBody(chatBody(), new PrivacyVault(() => KEY), ALL)
    const user = (result.body.messages as { content: string }[])[1]!
    expect(user.content).not.toContain('alice@example.com')
    expect(user.content).not.toContain('bob')
    expect(result.masked).toBeGreaterThanOrEqual(2)
  })

  it('keeps what the upstream matches against another value', () => {
    const result = maskBody(chatBody(), new PrivacyVault(() => KEY), ALL)
    expect(result.body.model).toBe('glm-5.3')
    expect(result.body.prompt_cache_key).toBe('0123456789abcdef0123456789abcdef')
    expect(result.body.previous_response_id).toBe('resp_abc123')
    const tool = (result.body.tools as { function: { name: string } }[])[0]!
    expect(tool.function.name).toBe('read_file')
  })

  it('masks a tool description but never its schema', () => {
    const result = maskBody(chatBody(), new PrivacyVault(() => KEY), ALL)
    const tool = (result.body.tools as { function: { description: string; parameters: unknown } }[])[0]!
    expect(tool.function.description).not.toContain('bob')
    expect(tool.function.parameters).toEqual({
      type: 'object',
      properties: { path: { type: 'string', description: 'the path' } },
    })
  })

  it('leaves encoded image bytes alone', () => {
    const result = maskBody(chatBody(), new PrivacyVault(() => KEY), ALL)
    const picture = (result.body.messages as { content: { image_url: { url: string } }[] }[])[2]!
    expect(picture.content[0]!.image_url.url).toBe('data:image/png;base64,iVBORw0KGgo=')
  })

  it('never mutates the body it was handed', () => {
    const original = chatBody()
    maskBody(original, new PrivacyVault(() => KEY), ALL)
    const user = (original.messages as { content: string }[])[1]!
    expect(user.content).toContain('alice@example.com')
  })
})