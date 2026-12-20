/**
 * Call-context extraction and OMP probe selection from DSH's live session
 * history (`exec.agent.session.deriveMessages()`).
 *
 * @module
 */
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** Longest text one CallContext field carries (matches OMP `CONTEXT_FIELD_CHARS`). */
export const CONTEXT_FIELD_CHARS = 2_000

/** Up to this many earlier shell/program commands are carried in `state.commands`. */
const CONTEXT_COMMANDS = 3

/**
 * OMP completion-style probe when no explicit call intent is available.
 * Whiskers measures attention from this tail onto each item.
 */
export const SHAPE_PROBE = 'The most important line in this output is: '

/** OMP intent-grounded probe when `intent` is non-empty (`{intent}` sits in the measured tail). */
export const SHAPE_INTENT_PROBE = 'To get {intent}, the key line is: '

/** Select the OMP probe matching whether `intent` is present. */
export function shapeProbeFor(intent: string): string {
  return intent.trim() !== '' ? SHAPE_INTENT_PROBE : SHAPE_PROBE
}

/** What the agent is doing at one tool call, sent as Spotlight's `state` and `source`. */
export interface CallContext {
  /** First user message of the session (the task). */
  readonly task: string
  /** Assistant text immediately before this call (tail-truncated). */
  readonly said: string
  /** Explicit call intent / description when present; empty otherwise. */
  readonly intent: string
  /** Up to three earlier shell/program commands, oldest first. */
  readonly commands: readonly string[]
  /** Command, code, `read <path>`, or `tool {args}` that produced the output. */
  readonly source: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cutStart(text: string): string {
  return text.length > CONTEXT_FIELD_CHARS ? text.slice(0, CONTEXT_FIELD_CHARS) : text
}

function cutEnd(text: string): string {
  return text.length > CONTEXT_FIELD_CHARS ? text.slice(text.length - CONTEXT_FIELD_CHARS) : text
}

/** Extract plain text blocks from a DSH `Message`. */
export function messageTexts(message: Message): string[] {
  const out: string[] = []
  for (const block of message.content) {
    if (block.type === 'text' && block.text !== '') out.push(block.text)
  }
  return out
}

function isHumanUserMessage(message: Message): boolean {
  if (message.role !== 'user') return false
  const sourceKind = (message.source as { readonly kind?: string } | undefined)?.kind
  // Prefer authentic human user turns over injected instruction/context messages.
  return sourceKind === undefined || sourceKind === 'user' || sourceKind === 'human'
}

/** Format `tool {args}` for Spotlight `source` (excluding description/intent fields). */
export function callSummary(tool: string, args: unknown): string {
  if (!isRecord(args)) return tool
  const rest: Record<string, unknown> = {}
  let hasArgs = false
  for (const key of Object.keys(args)) {
    if (key === 'i' || key === 'intent' || key === 'description') continue
    rest[key] = args[key]
    hasArgs = true
  }
  if (!hasArgs) return tool
  try {
    return `${tool} ${JSON.stringify(rest)}`
  } catch {
    return tool
  }
}

/** Extract the explicit intent/description field from tool arguments, if present. */
export function callIntent(args: unknown): string {
  if (!isRecord(args)) return ''
  for (const key of ['i', 'intent', 'description']) {
    const val = args[key]
    if (typeof val === 'string' && val.trim() !== '') return val.trim()
  }
  return ''
}

/** What the call itself wrote (command, code, edit text) for single-call seen-dedup. */
export function callCommand(tool: string, args: unknown): string | undefined {
  if (tool === 'read') return undefined
  if ((tool === 'bash' || tool === 'pwsh') && isRecord(args) && typeof args.command === 'string') {
    return args.command
  }
  if (tool === 'run_code' && isRecord(args) && typeof args.code === 'string') {
    return args.code
  }
  if (tool === 'edit' && isRecord(args)) {
    const texts: string[] = []
    if (typeof args.new_string === 'string') texts.push(args.new_string)
    if (typeof args.input === 'string') texts.push(args.input)
    if (texts.length > 0) return texts.join('\n')
  }
  return callSummary(tool, args)
}

/** Build the Spotlight `source` string for one tool execution. */
export function callSource(tool: string, args: unknown): string {
  if (tool === 'read' && isRecord(args) && typeof args.file_path === 'string') {
    const offset = typeof args.offset === 'number' ? args.offset : undefined
    const limit = typeof args.limit === 'number' ? args.limit : undefined
    const range = offset !== undefined && limit !== undefined
      ? `:${String(offset)}-${String(offset + limit - 1)}`
      : offset !== undefined
        ? `:${String(offset)}-`
        : ''
    return `read ${args.file_path}${range}`
  }
  if ((tool === 'bash' || tool === 'pwsh') && isRecord(args) && typeof args.command === 'string') {
    return args.command
  }
  if (tool === 'run_code' && isRecord(args) && typeof args.code === 'string') {
    return args.code
  }
  return callSummary(tool, args)
}

/** Read derived session messages safely from `exec.agent.session`. */
export function readSessionMessages(exec: ToolExecution): readonly Message[] {
  const session = (exec.agent as { session?: { deriveMessages?: () => Message[] } } | undefined)?.session
  if (typeof session?.deriveMessages !== 'function') return []
  try {
    return session.deriveMessages()
  } catch {
    return []
  }
}

/** Read the session id safely from `exec.agent.session`. */
export function readSessionId(exec: ToolExecution): string | undefined {
  const session = (exec.agent as { session?: { id?: string; header?: { id?: string } } } | undefined)?.session
  return session?.header?.id ?? session?.id
}

function toolCallCommandText(block: Extract<ContentBlock, { type: 'tool-call' }>): string | undefined {
  let args: unknown
  try {
    args = JSON.parse(block.arguments)
  } catch {
    return undefined
  }
  if (!isRecord(args)) return undefined
  if ((block.name === 'bash' || block.name === 'pwsh') && typeof args.command === 'string') {
    return args.command
  }
  if (block.name === 'run_code' && typeof args.code === 'string') {
    return args.code
  }
  return undefined
}

/**
 * Build OMP-equivalent {@link CallContext} from DSH's derived message history
 * and the current {@link ToolExecution}.
 */
export function buildCallContext(exec: ToolExecution, messages: readonly Message[]): CallContext {
  let task = ''
  let fallbackUserTask = ''
  for (const message of messages) {
    if (message.role !== 'user') continue
    const text = messageTexts(message).join('\n').trim()
    if (text === '') continue
    if (fallbackUserTask === '') fallbackUserTask = text
    if (isHumanUserMessage(message)) {
      task = text
      break
    }
  }
  if (task === '') task = fallbackUserTask

  let callIndex = messages.length
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (
      message.role === 'assistant'
      && message.content.some(block => block.type === 'tool-call' && block.id === exec.callId)
    ) {
      callIndex = i
      break
    }
  }

  let said = ''
  const commands: string[] = []
  for (let i = Math.min(callIndex, messages.length - 1); i >= 0; i--) {
    const message = messages[i]!
    if (message.role !== 'assistant') continue
    const turnCommands: string[] = []
    const turnText: string[] = []
    const turnReasoning: string[] = []
    for (const block of message.content) {
      if (block.type === 'tool-call') {
        if (block.id === exec.callId) break
        const cmd = toolCallCommandText(block)
        if (cmd !== undefined) turnCommands.push(cmd)
      } else if (block.type === 'text') {
        turnText.push(block.text)
      } else if (block.type === 'reasoning') {
        turnReasoning.push(block.text)
      }
    }
    if (i === callIndex || (callIndex === messages.length && said === '')) {
      const joinedText = turnText.join('').trim()
      const joinedReasoning = turnReasoning.join('\n').trim()
      if (joinedText !== '') said = joinedText
      else if (joinedReasoning !== '') said = joinedReasoning
    }
    for (let j = turnCommands.length - 1; j >= 0 && commands.length < CONTEXT_COMMANDS; j--) {
      commands.push(cutStart(turnCommands[j]!))
    }
    if (commands.length >= CONTEXT_COMMANDS) break
  }
  commands.reverse()

  const intent = callIntent(exec.arguments)
  const source = callSource(exec.name, exec.arguments)

  return {
    task: cutStart(task),
    said: cutEnd(said),
    intent: cutStart(intent),
    commands,
    source: cutStart(source),
  }
}
