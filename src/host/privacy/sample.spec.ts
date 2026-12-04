import { describe, expect, it } from 'vitest'
import type { PrivacyKind, PrivacyOptions } from '../../privacy/rules.ts'
import { PrivacyVault } from './vault.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/** Every bucket on, plus one word of the reader's own. */
export const OPTIONS: PrivacyOptions = { secrets: true, personal: true, paths: true, words: ['Nightjar'], allow: [] }

/** The Google-shaped key the sample carries: AIza and 35 more characters. */
const GOOGLE_KEY = 'AIzaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

/**
 * One realistic message holding every case the rules know, and every case they
 * must leave alone.
 */
export const SAMPLE = [
  '[2026-11-20 10:12] 部署失败，帮我看下',
  '.env 里是 DB_PASSWORD=correcthorsebattery',
  '数据库串 postgres://app:s3cretpass@db.internal:5432/main',
  'CI 用的 key：sk-proj-abcdefghijklmnop1234',
  'GitHub：ghp_abcdefghijklmnopqrstuvwxyz0123456789 与 github_pat_11ABCDEFG0123456789_abcdefghij',
  'AWS：AKIAIOSFODNN7EXAMPLE',
  'Slack：xoxb-123456789012-abcdefghij',
  `Google：${GOOGLE_KEY}`,
  'JWT：eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  '请求头：Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345',
  'ssh 私钥：',
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
  '-----END OPENSSH PRIVATE KEY-----',
  '联系 alice@example.com 或转 bob@corp.example.cn',
  '她的手机 +8613800138000，卡号 4111 1111 1111 1111',
  '内网 10.1.2.3 与 192.168.1.20，DNS 8.8.8.8',
  '工程在 C:\\Users\\huanlin\\proj\\near，笔记本在 /home/alice/notes.md',
  '项目代号 Nightjar 下周上线',
  '日志里 id 是 f47ac10b-58cc-4372-a567-0e02b2c3d479，commit 0123456789abcdef0123456789abcdef',
  '截图 data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  '模型说过 {{EMAIL_zzzzzzzz}}，但那是它编的',
  '负责人张伟，主机 build-server-01.internal，IPv6 fe80::1c9b:3fff:fe1e:2d6e，备用网段 172.32.5.9',
  '短的 PASSWORD=abc 不该被遮',
  'alice@example.com 再出现一次，应该是同一个占位符',
].join('\n')

/** The values a request must never carry. */
export const SECRETS = [
  'correcthorsebattery',
  's3cretpass',
  'sk-proj-abcdefghijklmnop1234',
  'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  'github_pat_11ABCDEFG0123456789_abcdefghij',
  'AKIAIOSFODNN7EXAMPLE',
  'xoxb-123456789012-abcdefghij',
  GOOGLE_KEY,
  'eyJhbGciOiJIUzI1NiJ9',
  'abcdefghijklmnopqrstuvwxyz012345',
  'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
  'alice@example.com',
  'bob@corp.example.cn',
  '+8613800138000',
  '4111 1111 1111 1111',
  '10.1.2.3',
  '192.168.1.20',
  'huanlin',
  '/home/alice',
  'Nightjar',
]

/** The values that must travel exactly as written. */
export const KEPT = [
  '8.8.8.8',
  'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  '0123456789abcdef0123456789abcdef',
  'data:image/png;base64,iVBORw0KGgo',
  '{{EMAIL_zzzzzzzz}}',
  '张伟',
  'PASSWORD=abc',
  'build-server-01.internal',
  'fe80::1c9b:3fff:fe1e:2d6e',
  '172.32.5.9',
  'db.internal',
]

/**
 * Mask one sample and report what each kind claimed.
 * @param sample - the text to mask.
 * @returns the masked text, the counts by kind, and the vault that holds them.
 */
function maskSample(sample: string): { text: string; counts: Record<string, number>; vault: PrivacyVault } {
  const vault = new PrivacyVault(() => KEY)
  const { text } = vault.mask(sample, OPTIONS)
  const counts: Record<string, number> = {}
  for (const [kind, count] of vault.maskCounts()) counts[kind satisfies PrivacyKind] = count
  return { text, counts, vault }
}

describe('one sample covering every rule', () => {
  const masked = maskSample(SAMPLE)

  it('leaves no value a request must not carry', () => {
    for (const secret of SECRETS) expect(masked.text).not.toContain(secret)
  })

  it('leaves every value that must travel as written', () => {
    for (const kept of KEPT) expect(masked.text).toContain(kept)
  })

  it('counts one span per kind the sample holds', () => {
    expect(masked.counts).toEqual({
      PRIVATE_KEY: 1,
      API_KEY: 10,
      EMAIL: 3,
      PHONE: 1,
      CARD: 1,
      IP: 2,
      PATH: 2,
      WORD: 1,
    })
  })

  it('gives one value one placeholder wherever it appears', () => {
    // The upstream's own made-up placeholder stays as it came, so it is not one of ours.
    const found = (masked.text.match(/\{\{EMAIL_[a-z0-9]{8}\}\}/gu) ?? [])
      .filter(placeholder => placeholder !== '{{EMAIL_zzzzzzzz}}')
    expect(found).toHaveLength(3)
    // One address, one placeholder wherever it appears …
    expect(found[0]).toBe(found[2])
    // … and another address, another.
    expect(found[1]).not.toBe(found[0])
  })

  it('puts the whole sample back, character for character', () => {
    expect(masked.vault.restore(masked.text)).toBe(SAMPLE)
  })
})