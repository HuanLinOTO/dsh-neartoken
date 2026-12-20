/**
 * Per-session shaping state: tracks already-seen line runs, hidden lines for
 * re-ask detection, folded file ranges for recovery, and conversation names/words.
 * Ported from OMP `spotlight/shape/state.ts`.
 *
 * @module
 */
import type { Message } from '@deepseek-ai/dsh-llm'
import type { CallContext } from './context.ts'
import { messageTexts } from './context.ts'
import { identifiers, norm, pairKey, WITNESS_CHARS, words } from './lines.ts'

/** Normalized lines and consecutive line pairs seen in context or prior results. */
export interface Seen {
  readonly lines: Set<string>
  readonly pairs: Set<string>
}

interface SeenKeys {
  readonly lines: string[]
  readonly pairs: string[]
}

const emptySeen = (): Seen => ({ lines: new Set(), pairs: new Set() })

function extractSeenKeys(text: string): SeenKeys {
  const lines: string[] = []
  const pairs: string[] = []
  let prev: string | undefined
  for (const line of text.split('\n')) {
    const key = norm(line)
    if (key.length >= WITNESS_CHARS) lines.push(key)
    if (prev !== undefined) pairs.push(pairKey(prev, key))
    prev = key
  }
  return { lines, pairs }
}

function addKeys(seen: Seen, keys: SeenKeys): void {
  for (const key of keys.lines) seen.lines.add(key)
  for (const pair of keys.pairs) seen.pairs.add(pair)
}

/** Per-session shaping memory. */
export interface ShapeState {
  context: Seen
  syncedMessages: number
  provisional: Seen
  readonly names: Set<string>
  readonly words: Set<string>
  readonly hidden: Set<string>
  lastCollapsed?: Set<string>
  readonly folded: Map<string, [number, number][]>
  task: string
  said: string
  calls: number
}

export function newShapeState(): ShapeState {
  return {
    context: emptySeen(),
    syncedMessages: 0,
    provisional: emptySeen(),
    names: new Set(),
    words: new Set(),
    hidden: new Set(),
    folded: new Map(),
    task: '',
    said: '',
    calls: 0,
  }
}

/** Per-call scratch tracking for seen-dedup and consecutive-collapse re-ask detection. */
export interface CallCuts {
  readonly previous?: ReadonlySet<string>
  readonly current?: Set<string>
  readonly wrote: Seen
}

/** Incrementally index derived session messages; rebuilds on compaction/shrink. */
export function syncSeen(state: ShapeState, messages: readonly Message[]): void {
  if (messages.length < state.syncedMessages) {
    state.context = emptySeen()
    state.syncedMessages = 0
  }
  for (let i = state.syncedMessages; i < messages.length; i++) {
    const msg = messages[i]!
    for (const text of messageTexts(msg)) {
      addKeys(state.context, extractSeenKeys(text))
    }
  }
  state.syncedMessages = messages.length
}

function addConversation(state: ShapeState, text: string): void {
  for (const id of identifiers(text)) state.names.add(id)
  for (const w of words(text)) state.words.add(w)
}

/** Record call metadata before shaping; returns the call's own `wrote` set and retry-chain handle. */
export function noteCall(
  state: ShapeState,
  ctx: CallContext,
  tool: string,
  command: string,
): CallCuts {
  state.calls++
  if (ctx.task !== '' && ctx.task !== state.task) {
    state.task = ctx.task
    addKeys(state.provisional, extractSeenKeys(ctx.task))
    addConversation(state, ctx.task)
  }
  if (ctx.said !== '' && ctx.said !== state.said) {
    state.said = ctx.said
    addKeys(state.provisional, extractSeenKeys(ctx.said))
    addConversation(state, ctx.said)
  }
  if (ctx.intent !== '') addConversation(state, ctx.intent)
  for (const cmd of ctx.commands) addConversation(state, cmd)
  const source = command !== '' ? command : ctx.source
  addConversation(state, source)

  const wrote = emptySeen()
  if (tool !== 'read') {
    addKeys(wrote, extractSeenKeys(source.replaceAll('\\n', '\n')))
  }

  const previous = state.lastCollapsed
  if (tool === 'edit' || tool === 'write' || tool === 'apply_patch') {
    state.lastCollapsed = undefined
    return { wrote }
  }
  const current = new Set<string>()
  state.lastCollapsed = current
  return { previous, current, wrote }
}

/** Record text actually shown to the model and clear recovered lines from `hidden`. */
export function noteShown(state: ShapeState, text: string): void {
  const keys = extractSeenKeys(text)
  addKeys(state.provisional, keys)
  if (state.hidden.size > 0) {
    for (const key of keys.lines) state.hidden.delete(key)
  }
}

const MAX_SESSION_STATES = 32

/** Bounded per-session ShapeState registry. */
export class ShapeStateRegistry {
  private readonly states = new Map<string, ShapeState>()

  get(sessionId: string): ShapeState {
    let state = this.states.get(sessionId)
    if (state !== undefined) {
      // Refresh LRU position.
      this.states.delete(sessionId)
      this.states.set(sessionId, state)
      return state
    }
    state = newShapeState()
    this.states.set(sessionId, state)
    while (this.states.size > MAX_SESSION_STATES) {
      const oldest = this.states.keys().next().value
      if (oldest === undefined) break
      this.states.delete(oldest)
    }
    return state
  }
}
