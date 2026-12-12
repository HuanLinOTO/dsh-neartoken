/**
 * The switches the shared picker's menu draws under the group row: service tier as
 * a second-level menu, then the endpoint and anti-degrade switches. The menu face
 * is handed in rather than imported, so this file carries no static dependency on
 * `dsh-unified-model` and the bundle loads without it.
 *
 * @module
 */
import { useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { isGemini4, isGptModel, SERVICE_TIERS, type NearTokenLinkState, type ServiceTier } from '../protocol.ts'
import type { NearTokenApi } from './api.ts'
import type { SharedPickerModule } from './unified-model.ts'
import css from './SharedPicker.module.css'

interface OptionsProps extends PropsLocale<'modelGroups'> {
  api: NearTokenApi
  session: string
  model: string
  locked: boolean
  /** The shared picker's `ExtraMenu`, which renders a row and portals its own pane. */
  menu: SharedPickerModule['ExtraMenu']
}

export function ProviderOptions({ api, session, model, locked, menu, t }: OptionsProps) {
  const ExtraMenu = menu
  const [link, setLink] = useState<NearTokenLinkState>()
  const [guard, setGuard] = useState<boolean>()
  const [tier, setTier] = useState<ServiceTier>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const disabled = locked || busy

  useEffect(() => {
    let live = true
    const fail = (error: unknown) => {
      if (live) setFailure(t('error.action', { message: String(error) }))
    }
    void api.link().then(value => { if (live) setLink(value) }, fail)
    if (isGemini4(model)) void api.guard().then(value => { if (live) setGuard(value.enabled) }, fail)
    if (isGptModel(model)) void api.serviceTier(session, model).then(value => { if (live) setTier(value.tier) }, fail)
    return () => { live = false }
  }, [api, session, model, t])

  function save(write: Promise<void>, commit: () => void) {
    setBusy(true)
    setFailure(undefined)
    void write.then(commit, error => setFailure(t('error.action', { message: String(error) })))
      .finally(() => setBusy(false))
  }

  function toggle(label: string, checked: boolean, onChange: (next: boolean) => void) {
    return (
      <div className={css.row}>
        <span>{label}</span>
        <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
      </div>
    )
  }

  return (
    <>
      {tier !== undefined && (
        <ExtraMenu label={t('menu.serviceTier')} value={t(`serviceTier.${tier}`)} disabled={disabled}>
          {SERVICE_TIERS.map(option => (
            <ExtraMenu.Item
              key={option}
              label={t(`serviceTier.${option}`)}
              checked={option === tier}
              onSelect={async () => {
                if (option === tier) return
                await api.saveServiceTier({ session, model, tier: option })
                setTier(option)
              }}
            />
          ))}
        </ExtraMenu>
      )}
      {link && toggle(t('link.label'), link.direct, direct =>
        save(api.saveLink({ direct }), () => setLink({ ...link, direct })))}
      {link && link.customSwitch !== false && toggle(t('custom.label'), link.custom, custom =>
        save(api.saveLink({ custom }), () => setLink({ ...link, custom })))}
      {guard !== undefined && toggle(t('guard.label'), guard, enabled =>
        save(api.saveGuard(enabled), () => setGuard(enabled)))}
      {failure && <div role="alert" className={css.alert}>{failure}</div>}
    </>
  )
}
