import { useEffect, useId, useState } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { isGemini4, isGptModel, SERVICE_TIERS, type NearTokenLinkState, type ServiceTier } from '../protocol.ts'
import type { NearTokenApi } from './api.ts'

interface OptionsProps extends PropsLocale<'modelGroups'> {
  api: NearTokenApi
  session: string
  model: string
  locked: boolean
}

const row = 'flex min-h-[34px] items-center justify-between gap-3 px-2 text-[13px] leading-5'

export function ProviderOptions({ api, session, model, locked, t }: OptionsProps) {
  const id = useId()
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
      <div className={row}>
        <span>{label}</span>
        <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
      </div>
    )
  }

  return (
    <>
      {tier !== undefined && (
        <div className={row}>
          <span>{t('menu.serviceTier')}</span>
          <SegmentedControl
            id={id}
            label={t('menu.serviceTier')}
            disabled={disabled}
            value={tier}
            options={SERVICE_TIERS.map(value => ({ value, label: t(`serviceTier.${value}`) }))}
            onChange={next => save(api.saveServiceTier({ session, model, tier: next }), () => setTier(next))}
          />
        </div>
      )}
      {link && toggle(t('link.label'), link.direct, direct =>
        save(api.saveLink({ direct }), () => setLink({ ...link, direct })))}
      {link && link.customSwitch !== false && toggle(t('custom.label'), link.custom, custom =>
        save(api.saveLink({ custom }), () => setLink({ ...link, custom })))}
      {guard !== undefined && toggle(t('guard.label'), guard, enabled =>
        save(api.saveGuard(enabled), () => setGuard(enabled)))}
      {failure && <div role="alert" className="max-w-xs px-2 py-1 text-xs text-(--dsw-alias-state-error-primary)">{failure}</div>}
    </>
  )
}
