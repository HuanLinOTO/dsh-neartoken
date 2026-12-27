import { resolveOffering, type OfferingMatch } from './chat-select.ts'
import type { NearTokenRoute } from './pricing.ts'
import { resolveLineageChoice } from './session-key.ts'
import type { NearTokenSessionPreferences } from './session-preference.ts'

/** The menu previews the same route the adapter uses, even on a cold start. */
export async function resolveChatGroup(
  offerings: readonly NearTokenRoute[], preferences: NearTokenSessionPreferences | undefined,
  lineage: readonly string[], inlineGroup: string | undefined, mode: 'preview' | 'request',
): Promise<OfferingMatch | undefined> {
  const model = offerings[0]?.model
  if (model === undefined) return undefined
  if (inlineGroup !== undefined) return resolveOffering(offerings, { value: inlineGroup })
  await preferences?.ensureLoaded()
  const stored = resolveLineageChoice(lineage, id => preferences?.peekChoice(id))
  const session = lineage[0]
  if (stored !== undefined || !session) return resolveOffering(offerings, stored)
  const choice = preferences?.peekModelChoice(model)
  const result = resolveOffering(offerings, choice)
  // A later pick elsewhere must not move an active conversation. Do not pin
  // subagents: they should keep following live changes in their parent.
  if (mode === 'request' && lineage.length === 1 && choice && result && result.reason !== 'first') {
    await preferences?.pinIfUnset(session, choice)
  }
  return result
}
