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
import type { NearTokenApi } from './api.ts'
import { badgeOf, isGroupedProvider } from './groups.ts'
import { GroupTag } from './group-tags.tsx'
import { ProviderOptions } from './ProviderOptions.tsx'
import { type BillingSnapshot, billingSnapshot, withBillingGroups } from './billing-groups.ts'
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
  const [billing, setBilling] = useState<BillingSnapshot>()
  const [active, setActive] = useState<{ model: string; group: string }>()
  const generation = useRef(0)
  const [catalogError, setCatalogError] = useState<string>()
  const [groupError, setGroupError] = useState<string>()
  const [revision, setRevision] = useState(0)
  const provider = groups.find(group => isGroupedProvider(group.id))
  const model = current && isGroupedProvider(current.provider) ? current.model : undefined

  useEffect(() => {
    setCatalogError(undefined)
    if (!provider) {
      setBilling(undefined)
      return
    }
    let live = true
    api.models().then(result => {
      if (live) setBilling(billingSnapshot(provider, result.models))
    }, error => {
      if (live) setCatalogError(String(error))
    })
    return () => { live = false }
  }, [api, provider, revision])

  useEffect(() => {
    setActive(undefined)
    setGroupError(undefined)
    if (!provider || !model) return
    let live = true
    const read = generation.current
    const route = decodeRoute(model)
    async function readGroup() {
      if (route.group && route.model) {
        await api.saveGroup({ session: sessionId, model: route.model, group: route.group, remember: false })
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
      if (live && read === generation.current) setGroupError(String(error))
    })
    return () => { live = false }
  }, [api, directory, sessionId, model, provider, revision])

  const snapshot = billing?.provider === provider ? billing : undefined
  const group = model && active?.model === model ? active.group : undefined
  const unresolved = !!model && !!provider && active?.model !== model
  const loading = (!!provider && !snapshot && !catalogError) || (unresolved && !groupError)
  const error = catalogError ?? groupError
  const missing = snapshot?.incomplete || (model && snapshot && !unresolved
    && !snapshot.byModel.get(model)?.some(entry => entry.group === group))
  const failure = error ? t('group.failed', { message: error })
    : missing ? t('group.incomplete') : null
  const catalog = useMemo(() => ({
    groups: withBillingGroups(groups, snapshot, group ? undefined : model),
    failures: state.failures,
  }), [groups, snapshot, state.failures, group, model])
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
      showGroup={!model || !!group}
      loading={loading}
      renderTag={(tag, providerId) => isGroupedProvider(providerId) ? <GroupTag {...badgeOf(tag.text)} /> : undefined}
      disabled={locked}
      error={failure}
      onReload={retry}
      onChange={saveGroup}
      extra={[
        loading && <span key="loading" role="status" className={css.row}>{t('group.loading')}</span>,
        failure && <button key="retry" type="button" role="menuitem" onClick={retry} className={css.retry}>
          {failure} · {t('action.reload')}
        </button>,
        model && <ProviderOptions key={model} api={api} session={sessionId} model={model} t={t} locked={locked || !!state.pending} menu={shared.ExtraMenu} />,
      ]}
    />
  )
}
