import { useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { ExtraMenu } from 'dsh-unified-model'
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
      {failure && <div role="alert" className="max-w-xs px-2 py-1 text-xs text-(--dsw-alias-state-error-primary)">{failure}</div>}
    </>
  )
}
