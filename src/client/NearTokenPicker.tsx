import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ModelDirectory } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { ModelSelect, type ModelSelectionValue } from 'dsh-unified-model'
import { decodeRoute } from '../host/route-id.ts'
import type { NearTokenModelEntry } from '../protocol.ts'
import type { NearTokenApi } from './api.ts'
import { badgeOf, isGroupedProvider } from './groups.ts'
import { GroupTag } from './group-tags.tsx'
import { ProviderOptions } from './ProviderOptions.tsx'
import { withBillingGroups } from './billing-groups.ts'

export interface PickerInjected {
  api: NearTokenApi
  directory: ModelDirectory
}

type Props = PropsRuntime<'conversation.input.model'> & PropsLocale<'modelGroups'> & PickerInjected

export function NearTokenPicker(props: Props) {
  return <SessionPicker key={props.sessionId} {...props} />
}

function SessionPicker({ api, directory, locked, sessionId, t }: Props) {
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
        failure && <button key="retry" type="button" role="menuitem" onClick={retry}
          className="max-w-xs px-2 py-1 text-xs text-(--dsw-alias-state-error-primary)">
          {failure} · {t('action.reload')}
        </button>,
        model && <ProviderOptions key={model} api={api} session={sessionId} model={model} t={t} locked={locked || !!state.pending} />,
      ]}
    />
  )
}
