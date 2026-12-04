/** The wire reader for one conversation's Team mode projection. */

/** Client view of one session's Team mode; the projection's selection field. */
export interface TeamModeSnapshot {
  /** The saved selection; `false` until the first explicit enable. */
  enabled: boolean
}

/**
 * Narrow one `agentTeam` projection wire value into its mode selection.
 * @param value - the projection's whole wire value, erased by the shared store.
 * @returns the mode selection, or undefined while the key is absent or malformed.
 */
export function readTeamMode(value: unknown): TeamModeSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const enabled = (value as Record<string, unknown>)['enabled']
  return typeof enabled === 'boolean' ? { enabled } : undefined
}
