/**
 * One conversation's own routing preference.
 *
 * The catalog advertises one row per model, so a model's group is a routing
 * choice rather than part of its identity (see `adapter.ts`). Which group a
 * conversation reaches is therefore a per-conversation fact, kept here: in
 * memory for the request path and mirrored to one JSON file so a restart does
 * not reset every conversation to the catalog's fallback.
 *
 * The same table serves the service tier a GPT conversation asks for; each
 * kind of choice keeps its own file, so a damaged one never costs the other.
 *
 * @module
 */
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** File under the profile home a table uses when its composition names none. */
const DEFAULT_STORE_FILE = 'neartoken-groups.json'

/** How many conversations keep a preference; the least recently chosen is dropped past it. */
const MAX_SESSIONS = 50

/** The stored format version; a file carrying another is ignored. */
const STORE_VERSION = 1

/** One conversation's stored choice. */
interface StoredValue {
  /** The conversation the choice belongs to. */
  readonly session: string
  /** The chosen value. */
  readonly value: string
  /**
   * The identity behind the value, when the caller knew one: a group's stable
   * reference. The value is display text the site may rename; this is what keeps
   * a conversation on the same group across a rename.
   */
  readonly ref?: string
  /** When the choice was last made, in epoch milliseconds: the eviction order. */
  readonly at: number
}

/** One conversation's choice as the request path reads it. */
export interface SessionChoice {
  /** The chosen value. */
  readonly value: string
  /** The identity behind it, when the choice recorded one. */
  readonly ref?: string
}

/** What the store reads from its composition. */
export interface NearTokenSessionPreferencesDeps {
  /** The profile home the file lives in; undefined when the composition exposes none. */
  home: () => string | undefined
  /** The file under that home; one per kind of preference. */
  file?: string
  /** Reports a failed read or write without failing the request that caused it. */
  logger?: { warn?: (message: string, error?: unknown) => void }
}

/**
 * Narrow one stored row, dropping anything a hand-edited file could break.
 * `group` is the field this table wrote before it served more than the group,
 * so a file from that version still restores.
 * @param value - one member of the `sessions` array.
 * @returns the row, or undefined when it is not one.
 */
function asStoredValue(value: unknown): StoredValue | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  const { session, at } = row
  const stored = typeof row.value === 'string' ? row.value : row.group
  if (typeof session !== 'string' || session === '') return undefined
  if (typeof stored !== 'string' || stored === '') return undefined
  const ref = typeof row.ref === 'string' && row.ref !== '' ? row.ref : undefined
  return {
    session,
    value: stored,
    ...ref === undefined ? {} : { ref },
    at: typeof at === 'number' && Number.isFinite(at) ? at : 0,
  }
}

/**
 * Read the rows out of a parsed store file.
 * @param parsed - whatever `JSON.parse` produced.
 * @returns the usable rows, in file order.
 */
function rowsOf(parsed: unknown): StoredValue[] {
  if (typeof parsed !== 'object' || parsed === null) return []
  const record = parsed as Record<string, unknown>
  if (record.version !== STORE_VERSION) return []
  const sessions: unknown = record.sessions
  if (!Array.isArray(sessions)) return []
  return sessions.flatMap((entry) => {
    const row = asStoredValue(entry)
    return row === undefined ? [] : [row]
  })
}

/** The per-conversation preferences the provider routes by. */
export class NearTokenSessionPreferences {
  /** The live choices, keyed by conversation id. */
  private readonly entries = new Map<string, StoredValue>()
  /** The live model defaults, keyed by bare model name. */
  private readonly modelEntries = new Map<string, SessionChoice>()
  /** In-flight first read; every caller waits on the same one. */
  private loading: Promise<void> | undefined
  /** Whether the stored file was read; the request path never reads it twice. */
  private loaded = false
  /** Tail of the write queue, so two saves never interleave. */
  private writing: Promise<void> = Promise.resolve()

  /** @param deps - where the file lives and where failures are reported. */
  constructor(private readonly deps: NearTokenSessionPreferencesDeps) {}

  /**
   * Read the stored file once. The request path waits on this before its first
   * {@link peek}, so a restarted process answers with the choices it saved.
   * @returns after the first read settled, whether or not it found a file.
   */
  async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    this.loading ??= this.restore().finally(() => {
      // Read once. A second read would overwrite a choice this process already
      // recorded with whatever the file said a moment earlier.
      this.loaded = true
      this.loading = undefined
    })
    return this.loading
  }

  /**
   * The value one conversation chose, as last saved.
   *
   * Synchronous by design: the request path calls this once per generation and
   * must not wait on the filesystem. Call {@link ensureLoaded} first.
   * @param session - the conversation id, when the request carries one.
   * @returns the chosen value, or undefined when this conversation chose none.
   */
  peek(session: string | undefined): string | undefined {
    return this.peekChoice(session)?.value
  }

  /**
   * The value and the identity one conversation chose, as last saved.
   *
   * Reading counts as use: it moves the conversation to the young end of the
   * eviction order, so a conversation that keeps routing is never the one
   * dropped when the table is full.
   * @param session - the conversation id, when the request carries one.
   * @returns the choice, or undefined when this conversation chose none.
   */
  peekChoice(session: string | undefined): SessionChoice | undefined {
    if (session === undefined || session === '') return undefined
    const entry = this.entries.get(session)
    if (entry === undefined) return undefined
    this.touch(session, entry)
    return entry.ref === undefined ? { value: entry.value } : { value: entry.value, ref: entry.ref }
  }

  /** Read the default choice for a model when a conversation has no override. */
  peekModelChoice(model: string): SessionChoice | undefined {
    return this.modelEntries.get(model)
  }

  /**
   * Record one conversation's choice and mirror the table to disk.
   * @param session - the conversation the choice belongs to.
   * @param value - the value to use from now on.
   * @param ref - the identity behind that value, when the caller knows one.
   * @param rememberForModel - only a manual pick updates the model default.
   * @returns after the write landed, or was found unnecessary.
   */
  async set(session: string, value: string, ref?: string, rememberForModel?: string): Promise<void> {
    if (session === '' || value === '') return
    await this.ensureLoaded()
    const choice = ref ? { value, ref } : { value }
    // Commit both changes in the same atomic write. Session eviction never
    // removes a model default or promotes a recently read session to default.
    if (rememberForModel) this.modelEntries.set(rememberForModel, choice)
    this.entries.set(session, { session, ...choice, at: Date.now() })
    this.evict()
    await this.persist()
  }

  /** Freeze a new root conversation's first default without changing any other session. */
  async pinIfUnset(session: string, choice: SessionChoice): Promise<void> {
    await this.ensureLoaded()
    if (!this.entries.has(session)) {
      this.entries.set(session, { session, ...choice, at: Date.now() })
      this.evict()
      await this.persist()
    }
  }

  /**
   * Move one entry to the young end of the eviction order.
   * @param session - the conversation that was just read.
   * @param entry - its stored row.
   */
  private touch(session: string, entry: StoredValue): void {
    this.entries.set(session, { ...entry, at: Date.now() })
  }

  /**
   * Forget one conversation's choice, when the value it named is gone.
   * @param session - the conversation to clear.
   * @returns after the write landed, or was found unnecessary.
   */
  async clear(session: string): Promise<void> {
    await this.ensureLoaded()
    if (!this.entries.delete(session)) return
    await this.persist()
  }

  /** Drop the least recently chosen rows past {@link MAX_SESSIONS}. */
  private evict(): void {
    const excess = this.entries.size - MAX_SESSIONS
    if (excess <= 0) return
    const oldest = [...this.entries.values()].sort((left, right) => left.at - right.at)
    for (const stale of oldest.slice(0, excess)) this.entries.delete(stale.session)
  }

  /** Where the table lives, when the composition exposes a profile home. */
  private path(): string | undefined {
    const home = this.deps.home()
    return typeof home === 'string' && home !== '' ? join(home, this.deps.file ?? DEFAULT_STORE_FILE) : undefined
  }

  /** Load the saved table, treating a missing or damaged file as empty. */
  private async restore(): Promise<void> {
    const path = this.path()
    if (path === undefined) return
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      // No file yet is the normal state before a first choice.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.deps.logger?.warn?.('neartoken: could not read the stored preferences', error)
      }
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (_error) {
      // A damaged table is dropped by the next save; routing falls back.
      return
    }
    for (const row of rowsOf(parsed)) this.entries.set(row.session, row)
    // Old files only contain sessions. They have no model information to infer
    // a safe default from, so wait for an explicit pick after the upgrade.
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && parsed.version === STORE_VERSION
      && 'models' in parsed && Array.isArray(parsed.models)) {
      for (const row of parsed.models) {
        if (typeof row?.model !== 'string' || !row.model || typeof row.value !== 'string' || !row.value) continue
        const ref = typeof row.ref === 'string' && row.ref !== '' ? row.ref : undefined
        this.modelEntries.set(row.model, ref ? { value: row.value, ref } : { value: row.value })
      }
    }
    this.evict()
  }

  /**
   * Mirror the live table to disk.
   *
   * Writes queue behind one another and each lands atomically: a reader (a
   * restarted process) must never open a half-written file.
   * @returns after this write landed, or was found unnecessary.
   */
  private persist(): Promise<void> {
    const write = this.writing.then(async () => {
      const path = this.path()
      if (path === undefined) return
      // The staging file sits beside the target, so the rename stays on one
      // filesystem and replaces the old table in a single step.
      const staging = `${path}.tmp`
      const sessions = [...this.entries.values()].sort((left, right) => left.at - right.at)
      const models = this.modelEntries.size === 0 ? undefined : [...this.modelEntries].map(([model, choice]) => ({ model, ...choice }))
      try {
        await writeFile(staging, JSON.stringify({ version: STORE_VERSION, sessions, models }), 'utf8')
        await rename(staging, path)
      } catch (error) {
        this.deps.logger?.warn?.('neartoken: could not store the preferences', error)
      }
    })
    this.writing = write
    return write
  }
}
