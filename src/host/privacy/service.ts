/**
 * The privacy feature as the rest of the plugin uses it: one switch, one value
 * table, one report per conversation.
 *
 * The table lives for the life of the process; the counts are per conversation,
 * because that is what a reader asks about ("what did this conversation send
 * masked?"). Nothing here writes a value anywhere: the report carries kinds and
 * counts, never the strings.
 *
 * @module
 */
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { PrivacyKind, PrivacyOptions } from '../../privacy/rules.ts'
import { maskBody as maskRequest } from './mask.ts'
import { restoreStream as restoreChunks } from './restore.ts'
import { PrivacyVault } from './vault.ts'

/** Which rules run, as the plugin configuration states them. */
export interface PrivacySettings {
  readonly enabled: boolean
  readonly secrets: boolean
  readonly personal: boolean
  readonly paths: boolean
  readonly words: readonly string[]
  readonly allow: readonly string[]
}

/** What one conversation has sent masked, for the settings page and the badge. */
export interface PrivacyReport {
  /** Whether the switch is on right now. */
  readonly enabled: boolean
  /** How many spans this conversation masked since the process started. */
  readonly total: number
  /** The same count per kind; kinds never masked are absent. */
  readonly byKind: Readonly<Record<string, number>>
}

/** Facts the service reads at call time. */
export interface PrivacyDeps {
  /** The switch and the rule buckets the reader chose. */
  settings: () => PrivacySettings
  /** The secret placeholders are derived with; stable across restarts. */
  key: () => Promise<string>
}

/** How many conversations keep a report before the oldest is dropped. */
const MAX_REPORTS = 64

/** Per-conversation counts, in the order the conversations were first seen. */
interface SessionCounts {
  readonly byKind: Map<PrivacyKind, number>
}

/** The privacy feature: mask on the way out, restore on the way back. */
export class PrivacyService {
  /** The values this process has masked, in both directions. */
  private readonly vault: PrivacyVault

  /** Counts per conversation key. */
  private readonly sessions = new Map<string, SessionCounts>()

  /** The derivation secret, once {@link ready} resolved it. */
  private key = ''

  /** The in-flight key read, so concurrent requests share one. */
  private resolution: Promise<void> | undefined

  /**
   * @param deps - the switch and the derivation secret.
   */
  constructor(private readonly deps: PrivacyDeps) {
    this.vault = new PrivacyVault(() => this.key)
  }

  /**
   * Whether anything would be masked right now.
   * @returns true when the switch is on and at least one rule bucket is.
   */
  enabled(): boolean {
    const settings = this.deps.settings()
    return settings.enabled && (settings.secrets || settings.personal || settings.paths || settings.words.length > 0)
  }

  /**
   * Resolve the derivation secret, once.
   * @returns after {@link PrivacyService} can derive placeholders.
   */
  async ready(): Promise<void> {
    this.resolution ??= this.deps.key()
      .then((value) => { this.key = value })
      .catch((error: unknown) => {
        // A failed read is retried on the next request rather than disabling the
        // feature for the life of the process.
        this.resolution = undefined
        throw error
      })
    await this.resolution
  }

  /**
   * Mask one request body.
   * @param body - the body a wire built.
   * @param sessionKey - the conversation the request belongs to, for the report.
   * @returns the body to send and how many spans it masked.
   */
  maskBody(body: Record<string, unknown>, sessionKey: string | undefined): BodyMasked {
    if (!this.enabled()) return { body, masked: 0 }
    const result = maskRequest(body, this.vault, this.options())
    this.record(sessionKey, result.kinds)
    return { body: result.body, masked: result.masked }
  }

  /**
   * Mask one string that leaves through another door (a picture prompt, a search).
   * @param text - the string to mask.
   * @param sessionKey - the conversation it belongs to, when there is one.
   * @returns the masked string.
   */
  maskText(text: string, sessionKey: string | undefined): string {
    if (!this.enabled()) return text
    const result = this.vault.mask(text, this.options())
    this.record(sessionKey, result.spans.map(span => span.kind))
    return result.text
  }

  /**
   * Wrap one chunk stream so the values masked on the way out come back.
   * @param source - the wire's own stream.
   * @returns the restoring stream.
   */
  restore(source: AsyncGenerator<StreamChunk>): AsyncGenerator<StreamChunk> {
    return restoreChunks(source, this.vault)
  }

  /**
   * What one conversation has sent masked.
   * @param sessionKey - the conversation, or undefined for the running total.
   * @returns the counts by kind.
   */
  report(sessionKey: string | undefined): PrivacyReport {
    // No key asks for the running total; a key asks for that conversation alone,
    // and one that never sent anything is zero rather than everyone's count.
    const source = sessionKey === undefined ? this.vault.maskCounts() : this.sessions.get(sessionKey)?.byKind
    const byKind: Record<string, number> = {}
    let total = 0
    if (source === undefined) return { enabled: this.enabled(), total, byKind }
    for (const [kind, count] of source) {
      if (count <= 0) continue
      byKind[kind] = count
      total += count
    }
    return { enabled: this.enabled(), total, byKind }
  }

  /**
   * The rule buckets in force.
   * @returns the options one mask pass reads.
   */
  private options(): PrivacyOptions {
    const settings = this.deps.settings()
    return {
      secrets: settings.secrets,
      personal: settings.personal,
      paths: settings.paths,
      words: settings.words,
      allow: settings.allow,
    }
  }

  /**
   * Add one pass's kinds to a conversation's counts.
   * @param sessionKey - the conversation; a request without one is only totalled.
   * @param kinds - what the pass masked.
   */
  private record(sessionKey: string | undefined, kinds: readonly PrivacyKind[]): void {
    if (sessionKey === undefined || kinds.length === 0) return
    let entry = this.sessions.get(sessionKey)
    if (entry === undefined) {
      entry = { byKind: new Map() }
      this.sessions.set(sessionKey, entry)
      while (this.sessions.size > MAX_REPORTS) {
        const oldest = this.sessions.keys().next()
        if (oldest.done === true) break
        this.sessions.delete(oldest.value)
      }
    }
    for (const kind of kinds) entry.byKind.set(kind, (entry.byKind.get(kind) ?? 0) + 1)
  }
}

/** What {@link PrivacyService.maskBody} answers. */
export interface BodyMasked {
  /** The body to serialize and send. */
  readonly body: Record<string, unknown>
  /** How many spans it masked. */
  readonly masked: number
}