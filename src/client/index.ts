import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { config } from 'dsh-unified-model'
import { createNearTokenApi } from './api.ts'
import { MARK_OPTIONS, createRedactedRule } from './privacy.ts'
import { RedactedText } from './RedactedText.tsx'
import { NearTokenPicker, type PickerInjected } from './NearTokenPicker.tsx'
import { NearTokenSection, type NearTokenSectionInjected } from './NearTokenSection.tsx'
import { en, NS, zh, type GroupKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    modelGroups: GroupKey
  }
}

export const inject = ['slots', 'locale', 'uiConversation']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-neartoken-provider: dictionaries')
  const api = createNearTokenApi()
  const t = ctx.locale.bind(NS) as NearTokenSectionInjected['t']
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'neartoken',
    order: -5,
    label: () => t('account.nav'),
    locale: NS,
    inject: (): NearTokenSectionInjected => ({ api, t }),
  }, NearTokenSection))

  ctx.uiConversation.userText.register(createRedactedRule(() => MARK_OPTIONS))
  void api.privacy(undefined).catch(() => undefined)
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node',
    key: 'redacted',
    priority: 90,
    locale: NS,
  }, RedactedText))

  ctx.inject(['slots', 'modelDirectories'], (scope: ClientContext) => {
    scope.slots.inject('conversation.input.model', () => {
      const release = scope.slots.register({
        name: 'conversation.input.model',
        priority: -100,
        locale: NS,
        inject: (sessionId): PickerInjected => ({ api, directory: scope.modelDirectories.directoryFor(sessionId) }),
      }, NearTokenPicker)
      config.composer({ enable: false })
      return () => {
        release()
        config.composer({ enable: true })
      }
    })
  })
}
