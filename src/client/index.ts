/**
 * NearToken provider plugin, browser half. Registers three surfaces: the NearToken
 * settings page (sign in, account facts, sign out), the masked-text rule over the
 * reader's own words, and the group level of the composer's model menu.
 *
 * The group level has two renderings, and which one is registered depends only on
 * whether the profile mounts the optional `dsh-unified-model` plugin:
 *
 * - Mounted: the seat is replaced with that package's shared picker, so the model
 *   catalog, search, reasoning level, and session selection are the same objects
 *   `/model` and every other plugin see. Its own takeover is held off meanwhile.
 * - Not mounted: the group level is two entries in the SHIPPED model menu, through
 *   the extension points `ui-model-selection` declares. That seat is a single cell
 *   with one renderer, so replacing it would hide every other contribution to the
 *   menu — the Agent Teams toggle among them, and any plugin that wraps the shipped
 *   seat to add a reasoning slider.
 *
 * Both renderings share the SAME per-session directory the built-in picker reads
 * (`ctx.modelDirectories`), so selection state, pending markers, the /model popup,
 * and Session persistence are untouched either way. The optional module is resolved
 * before any of this is registered, so a profile without it never loads it.
 *
 * @module
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the carrier types and the ctx.modelDirectories / ctx.remote merges.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the ui-conversation SlotMap merge (the input.model seat).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: pulls the settings shell's SlotMap merge ('settings.section').
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { createNearTokenApi, subscribeSpotlightState, type NearTokenApi } from './api.ts'
import { MARK_OPTIONS, createRedactedRule } from './privacy.ts'
import { RedactedText } from './RedactedText.tsx'
import {
  GROUP_PANE_KEY, SERVICE_TIER_PANE_KEY, makeGroupMenuEntry, makeGroupPane, makeServiceTierPane,
  type GroupLevelFace,
} from './GroupLevel.tsx'
import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { NearTokenPicker, type PickerInjected } from './NearTokenPicker.tsx'
import { registerBillingDock } from './BillingDock.tsx'
import { NearTokenSection, type NearTokenSectionInjected } from './NearTokenSection.tsx'
export { SpotlightResultView, type SpotlightResultViewProps } from './SpotlightResultView.tsx'
import { makeSpotlightSidebarPanel } from './SpotlightSidebarPanel.tsx'
import { loadSharedPicker, type SharedPickerModule } from './unified-model.ts'
import { en, NS, zh, type GroupKey } from './locales.ts'

const SPOTLIGHT_TAB_ID = 'dsh-neartoken:spotlight'
const SPOTLIGHT_TAB_KIND = 'spotlight'

interface SidebarRightTabsFace {
  register(def: {
    readonly id: string
    readonly kind: string
    readonly multiple?: boolean
    readonly title: (address: string) => string
    readonly guide?: readonly {
      readonly id: string
      readonly order: number
      readonly title: () => string
      readonly description?: () => string
      readonly icon?: typeof IconSparkleRegular
    }[]
  }): () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The model menu's group level: its row, its pane, and their statuses. */
    modelGroups: GroupKey
  }
  interface SlotMap {
    'sidebar.right.pane.tab': {
      kind: 'keyed'
      scope: 'session'
      inject: { readonly sessionId?: string }
    }
  }
}

/**
 * Required services: the slot registry, the locale dictionaries, and the
 * conversation surface the masked-text rule hooks into. The model directory joins
 * through `ctx.inject` below, because a composition without it still serves the
 * settings page.
 */
export const inject = ['slots', 'locale', 'uiConversation']

/**
 * Client plugin body: register the dictionaries, add the NearToken settings page,
 * then draw the group level either through the optional shared picker or through
 * the shipped model menu's extension points.
 * @param ctx - client root context.
 * @returns a promise settling once the optional picker has been resolved.
 */
export async function apply(ctx: ClientContext): Promise<void> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-neartoken-provider: dictionaries')
  // One carrier for the page's whole life: the registration closure hands the
  // same object back on every render, so the section's load effect runs once.
  const api = createNearTokenApi()
  const t = ctx.locale.bind(NS) as NearTokenSectionInjected['t']
  // The near-token page sits between the account page (-10) and the general
  // page (0): both answer "who am I signed in as".
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'neartoken',
    order: -5,
    label: () => t('account.nav'),
    locale: NS,
    inject: (): NearTokenSectionInjected => ({ api, t }),
  }, NearTokenSection))

  // The same rule table the Host masks with, drawn as marks over the reader's own
  // text: a reader sees what a request will carry as a placeholder, and may show
  // the value again. The marks never touch the message, the copy, or the model
  // input — only what is drawn.
  // One rule over a live option set: it is in place from the first render, so no
  // query can run before there is something to answer with (the registry caches a
  // query per text), and each settings read updates that set in place.
  ctx.uiConversation.userText.register(createRedactedRule(() => MARK_OPTIONS))
  // The read that aligns those options with the Host's own buckets. The rule is
  // already in place, so this only refines what the next text is drawn with.
  void api.privacy(undefined).catch(() => undefined)
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node',
    key: 'redacted',
    // Below the shipped credential rule: a credential keeps the mask that names
    // it as one, and this rule covers what that rule does not.
    priority: 90,
    locale: NS,
  }, RedactedText))

  // Independent right-sidebar tab for Spotlight visualization (native toolcall
  // cards stay completely untouched). Controlled live by `showVisualization`.
  const SpotlightSidebarPanel = makeSpotlightSidebarPanel(api)
  let showSpotlightSidebar = false
  let tabRegistry: SidebarRightTabsFace | undefined
  let disposeSpotlightTab: (() => void) | undefined
  let disposeSpotlightBody: (() => void) | undefined
  const syncSpotlightSidebar = (): void => {
    const shouldMount = showSpotlightSidebar && tabRegistry !== undefined
    if (shouldMount && disposeSpotlightTab === undefined) {
      disposeSpotlightTab = tabRegistry!.register({
        id: SPOTLIGHT_TAB_ID,
        kind: SPOTLIGHT_TAB_KIND,
        title: () => t('spotlight.sidebarTitle'),
        guide: [{
          id: 'spotlight',
          order: 45,
          title: () => t('spotlight.sidebarTitle'),
          description: () => t('spotlight.sidebarDesc'),
          icon: IconSparkleRegular,
        }],
      })
      disposeSpotlightBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: SPOTLIGHT_TAB_ID,
        locale: NS,
        inject: (sessionId: string) => ({ sessionId }),
      }, SpotlightSidebarPanel))
    } else if (!shouldMount && disposeSpotlightTab !== undefined) {
      disposeSpotlightBody?.()
      disposeSpotlightBody = undefined
      disposeSpotlightTab()
      disposeSpotlightTab = undefined
    }
  }
  ctx.inject(['sidebarRightTabs'], (scope: ClientContext) => {
    tabRegistry = (scope as unknown as { sidebarRightTabs?: SidebarRightTabsFace }).sidebarRightTabs
    syncSpotlightSidebar()
    scope.effect(() => () => {
      tabRegistry = undefined
      syncSpotlightSidebar()
    }, 'ui-neartoken-provider: spotlight right-sidebar release')
  })
  const unsubscribeSpotlight = subscribeSpotlightState((state) => {
    showSpotlightSidebar = state.showVisualization
    syncSpotlightSidebar()
  })
  void api.spotlight().catch(() => undefined)
  ctx.effect(() => () => {
    unsubscribeSpotlight()
    disposeSpotlightBody?.()
    disposeSpotlightBody = undefined
    disposeSpotlightTab?.()
    disposeSpotlightTab = undefined
  }, 'ui-neartoken-provider: spotlight right-sidebar')

  const shared = await loadSharedPicker()
  ctx.inject(['slots', 'modelDirectories'], (scope: ClientContext) => {
    registerBillingDock(scope, api, t)
    if (shared === undefined) registerMenuLevel(scope, api)
    else registerSharedSeat(scope, api, shared)
  })
}

/**
 * Replace the composer's model seat with the shared picker.
 * @param scope - context carrying the slot registry and the model directories.
 * @param api - the NearToken Host API.
 * @param shared - the optional picker module read from the module table.
 */
function registerSharedSeat(scope: ClientContext, api: NearTokenApi, shared: SharedPickerModule): void {
  scope.slots.inject('conversation.input.model', () => {
    const release = scope.slots.register({
      name: 'conversation.input.model',
      priority: -100,
      locale: NS,
      inject: (sessionId): PickerInjected => ({
        api,
        directory: scope.modelDirectories.directoryFor(sessionId),
        shared,
      }),
    }, NearTokenPicker)
    // While this seat is up, the shared picker's own takeover stays down; the
    // moment it goes away the user's own setting answers again.
    shared.config.composer({ enable: false })
    return () => {
      release()
      shared.config.composer({ enable: true })
    }
  })
}

/**
 * Draw the group level inside the shipped model menu, changing nothing about it.
 * @param scope - context carrying the slot registry and the model directories.
 * @param api - the NearToken Host API.
 */
function registerMenuLevel(scope: ClientContext, api: NearTokenApi): void {
  const models = scope.modelDirectories
  const face: GroupLevelFace = {
    read: (sessionId, model) => api.group(sessionId, model),
    save: (sessionId, model, group) => api.saveGroup({ session: sessionId, model, group }),
    directory: sessionId => models.directoryFor(
      sessionId as Parameters<typeof models.directoryFor>[0],
    ).store,
    adopt: async (sessionId, provider, legacyId) => {
      const at = legacyId.lastIndexOf('::')
      const bare = at <= 0 ? '' : legacyId.slice(at + 2)
      if (at <= 0 || bare === '') return false
      // Remember the group the stale id named before the selection moves, so
      // the conversation keeps routing through the tier the user picked without
      // overwriting the saved model-level preferred group.
      await api.saveGroup({ session: sessionId, model: bare, group: legacyId.slice(0, at), remember: false })
      const directory = models.directoryFor(
        sessionId as Parameters<typeof models.directoryFor>[0],
      )
      const result = await directory.select({ provider, model: bare })
      return result.ok
    },
    // The three switches the menu draws beside the group: the same Host fields
    // the settings page writes, read through the same routes.
    readLink: () => api.link(),
    saveLink: patch => api.saveLink(patch),
    readGuard: () => api.guard(),
    saveGuard: enabled => api.saveGuard(enabled),
    // The service-tier level: the same table shape as the group, one file
    // further, read and written through its own routes.
    readTier: (sessionId, model) => api.serviceTier(sessionId, model),
    saveTier: (sessionId, model, tier) => api.saveServiceTier({ session: sessionId, model, tier }),
  }
  // The root-menu row: it states the group in use and opens the pane below.
  scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
    name: 'conversation.input.model.options',
    id: 'neartoken-group',
    // Ahead of any other row: a group sits as close to the model as it can.
    order: -20,
    locale: NS,
  }, makeGroupMenuEntry(face)))
  // The pane itself: every group the model in use offers.
  scope.slots.inject('conversation.input.model.pane', () => scope.slots.register({
    name: 'conversation.input.model.pane',
    key: GROUP_PANE_KEY,
    locale: NS,
  }, makeGroupPane(face)))
  // The service-tier pane: the tiers one GPT model may ask the site for.
  scope.slots.inject('conversation.input.model.pane', () => scope.slots.register({
    name: 'conversation.input.model.pane',
    key: SERVICE_TIER_PANE_KEY,
    locale: NS,
  }, makeServiceTierPane(face)))
}
