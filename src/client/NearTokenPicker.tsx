/**
 * The group level of the composer's model menu, drawn with the shared picker.
 *
 * This is the half that needs `dsh-unified-model` mounted: its `ModelSelect` in
 * session mode reads the runtime that package's own Client plugin publishes, and
 * its `config.composer` is how the shared picker's own takeover is held off while
 * this one occupies the seat. `src/client/index.ts` resolves the module first and
 * only registers this component when the profile serves it; without it the same
 * group level is drawn through the shipped menu's extension points instead
 * (`GroupLevel.tsx`).
 *
 * @module
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ModelDirectory } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ModelSelectionValue, SharedPickerModule } from './unified-model.ts'
import { decodeRoute } from '../host/route-id.ts'
import type { NearTokenModelEntry } from '../protocol.ts'
import type { NearTokenApi } from './api.ts'
import { badgeOf, isGroupedProvider } from './groups.ts'
import { GroupTag } from './group-tags.tsx'
import { ProviderOptions } from './ProviderOptions.tsx'
import { withBillingGroups } from './billing-groups.ts'
import css from './SharedPicker.module.css'

/** What the seat hands the picker: the Host API, the session's directory, the shared module. */
export interface PickerInjected {
  api: NearTokenApi
  directory: ModelDirectory
  /** The shared picker read from the module table; present only when the profile serves it. */
  shared: SharedPickerModule
}

type Props = PropsRuntime<'conversation.input.model'> & PropsLocale<'modelGroups'> & PickerInjected

/**
 * One conversation's model seat, keyed by session so a switch remounts it.
 * @param props - the seat's runtime props plus {@link PickerInjected}.
 * @returns the shared picker, wired to NearToken's own catalog and groups.
 */
export function NearTokenPicker(props: Props) {
  return <SessionPicker key={props.sessionId} {...props} />
}

function SessionPicker({ api, directory, locked, sessionId, shared, t }: Props) {
  const { ModelSelect } = shared
  const { store } = directory
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { groups, current } = state
  const [entries, setEntries] = useState<readonly NearTokenModelEntry[]>([])
  const [active, setActive] = useState<{ model: string; group: string }>()
  const generation = useRef(0)
  const [failure, setFailure] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const provider = groups.find(group => isGroupedProvider(group.id))
  const model = current && isGroupedProvider(current.provider) ? current.model : undefined

  useEffect(() => {
    setEntries([])
    setFailure(null)
    if (!provider) return
    let live = true
    api.models().then(result => {
      if (live) setEntries(result.models)
    }, error => {
      if (live) setFailure(t('group.failed', { message: String(error) }))
    })
    return () => { live = false }
  }, [api, provider, revision, t])

  useEffect(() => {
    setActive(undefined)
    if (!provider || !model) return
    let live = true
    const read = generation.current
    const route = decodeRoute(model)
    async function readGroup() {
      if (route.group && route.model) {
        await api.saveGroup({ session: sessionId, model: route.model, group: route.group })
        const saved = directory.store.getSnapshot().current
        if (live && saved && saved.provider === provider?.id && saved.model === model) {
          const result = await directory.select({ ...saved, model: route.model })
          if (!result.ok) throw new Error(result.error.message)
        }
      } else {
        const level = await api.group(sessionId, route.model)
        if (live && read === generation.current) setActive(level)
      }
    }
    void readGroup().catch(error => {
      if (live) setFailure(t('group.failed', { message: String(error) }))
    })
    return () => { live = false }
  }, [api, directory, sessionId, model, provider, revision, t])

  const group = active?.model === model ? active?.group : undefined
  /** A model whose group the Host has not named yet: no row is ticked for it. */
  const unresolved = model !== undefined && !group
  const catalog = useMemo(() => ({
    groups: withBillingGroups(groups, entries, unresolved ? model : undefined),
    failures: state.failures,
  }), [groups, entries, state.failures, unresolved, model])
  const retry = () => setRevision(n => n + 1)

  async function saveGroup({ provider, model, group }: ModelSelectionValue) {
    if (!isGroupedProvider(provider) || group === undefined) return true
    await api.saveGroup({ session: sessionId, model, group })
    generation.current++
    setActive({ model, group })
    return true
  }

  return (
    <ModelSelect
      session={sessionId}
      catalog={catalog}
      value={current && group ? { ...current, group } : current}
      showGroup={!unresolved}
      showRatio={!unresolved}
      renderTag={(tag, providerId) => isGroupedProvider(providerId) ? <GroupTag {...badgeOf(tag.text)} /> : undefined}
      disabled={locked}
      error={failure}
      onReload={retry}
      onChange={saveGroup}
      extra={[
        failure && <button key="retry" type="button" role="menuitem" onClick={retry} className={css.retry}>
          {failure} · {t('action.reload')}
        </button>,
        model && <ProviderOptions key={model} api={api} session={sessionId} model={model} t={t} locked={locked || !!state.pending} menu={shared.ExtraMenu} />,
      ]}
    />
  )
}
