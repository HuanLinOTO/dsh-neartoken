/**
 * The group level of the composer's model menu.
 *
 * The catalog lists a model once; which group that one row reaches is a
 * per-conversation routing choice kept by the Host (see
 * `host/session-preference.ts`). These two entries draw that choice INSIDE the
 * shipped menu rather than replacing it, through the two extension points
 * `ui-model-selection` declares: a root-menu row that opens a detail pane,
 * and the pane itself. Model search, the reasoning level, and every other
 * plugin's menu contribution keep working beside them.
 *
 * @module
 */
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { IconCheckOutlineRegular, IconChevronRightOutlineRegular, StateDot, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: the session standard kit (sessionId on every entry's props).
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {
  NearTokenGroupState, NearTokenGuardState, NearTokenLinkPatch, NearTokenLinkState, NearTokenServiceTierState,
  ServiceTier,
} from '../protocol.ts'
import { SERVICE_TIERS, isGemini4, isGptModel } from '../protocol.ts'
import { isGroupedProvider, parseGroupLabel } from './groups.ts'
import { GroupTag, RatioChip } from './group-tags.tsx'
import css from './ModelGroupSelect.module.css'

/** The keyed pane these entries open; it also marks the row's own `data-model-menu-pane`. */
export const GROUP_PANE_KEY = 'neartoken-group'

/** The keyed pane the service-tier row opens. */
export const SERVICE_TIER_PANE_KEY = 'neartoken-service-tier'

/** What both entries read and write. */
export interface GroupLevelFace {
  /**
   * Read one conversation's group for one model, with every group it offers.
   * @param sessionId - the conversation the menu belongs to.
   * @param model - the bare model name in use.
   * @returns the level the pane draws.
   */
  read: (sessionId: string, model: string) => Promise<NearTokenGroupState>
  /**
   * Store one conversation's group choice.
   * @param sessionId - the conversation the choice belongs to.
   * @param model - the bare model name.
   * @param group - the group to route through from now on.
   */
  save: (sessionId: string, model: string, group: string) => Promise<void>
  /** The per-session model directory the shipped seat already reads. */
  directory: (sessionId: string) => SnapshotStore<ModelDirectoryState>
  /**
   * Re-point a selection the pre-fold catalog stored, whose id still names a
   * group (`<group>::<model>`). The catalog lists bare names now, so such an
   * id matches no row and the shipped seat would read it as "pick a model".
   * The group it named is remembered first, so the conversation keeps routing
   * where the user put it.
   * @param sessionId - the conversation holding the stale selection.
   * @param provider - the provider the selection names.
   * @param legacyId - the stored id, still carrying its group.
   * @returns whether the selection was re-pointed.
   */
  adopt: (sessionId: string, provider: string, legacyId: string) => Promise<boolean>
  /** Read the long-connection switch, the custom endpoint, and their origins. */
  readLink: () => Promise<NearTokenLinkState>
  /**
   * Store the endpoint fields a switch moved; an absent field keeps what is stored.
   * @param patch - the fields to store.
   */
  saveLink: (patch: NearTokenLinkPatch) => Promise<void>
  /** Read the anti-degradation switch. */
  readGuard: () => Promise<NearTokenGuardState>
  /**
   * Store the anti-degradation switch.
   * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
   */
  saveGuard: (enabled: boolean) => Promise<void>
  /**
   * Read one conversation's service tier for one GPT model.
   * @param sessionId - the conversation the menu belongs to.
   * @param model - the bare model name in use.
   * @returns the level the pane draws.
   */
  readTier: (sessionId: string, model: string) => Promise<NearTokenServiceTierState>
  /**
   * Store one conversation's service tier.
   * @param sessionId - the conversation the choice belongs to.
   * @param model - the bare model name.
   * @param tier - the tier to ask the site for from now on.
   */
  saveTier: (sessionId: string, model: string, tier: ServiceTier) => Promise<void>
}

/**
 * Read one failed Host call as the text a status line shows.
 * @param failure - whatever the call rejected with.
 * @returns the message, or the rejection spelled out.
 */
function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

/**
 * One group's inline rendering: badge capsules, its own name, and its ratio.
 * @param props - the group name the catalog publishes, plus the multiplier the
 * level states for it when the name does not spell one.
 * @returns the inline group value.
 */
function GroupInline({ group, ratio: stated }: { group: string; ratio?: string }) {
  const { badges, label } = parseGroupLabel(group)
  // The multiplier is a per-group fact the level states (the catalog's own
  // description carries it); a name that spells one itself still reads.
  const ratio = stated ?? ratioOfGroup(group)
  return (
    <span className={css.groupInline}>
      {badges.map(badge => <GroupTag key={badge.text} text={badge.text} tone={badge.tone} />)}
      <span className={css.groupName}>{label}</span>
      {ratio === undefined ? null : <RatioChip ratio={ratio} />}
    </span>
  )
}

/**
 * The ratio a group name states, when it states one in its own text.
 * @param group - a group name.
 * @returns the ratio caption, or undefined.
 */
function ratioOfGroup(group: string): string | undefined {
  const match = /([\d.]+)x/.exec(group)
  return match === null ? undefined : `${match[1] ?? ''}x`
}

/**
 * The dictionary key that spells one service tier in the menu.
 * @param tier - the tier in use.
 * @returns the key this plugin's dictionaries answer.
 */
function tierKey(tier: ServiceTier): 'serviceTier.default' | 'serviceTier.fast' | 'serviceTier.ultrafast' {
  if (tier === 'fast') return 'serviceTier.fast'
  if (tier === 'ultrafast') return 'serviceTier.ultrafast'
  return 'serviceTier.default'
}

/**
 * The conversation's selection, subscribed from the shared directory.
 * @param face - the level's own access to the directory.
 * @param sessionId - the conversation the entry renders for.
 * @returns the provider and model in use, or null while none is selected.
 */
function useCurrentSelection(
  face: GroupLevelFace, sessionId: string,
): { provider: string; model: string } | null {
  const store = face.directory(sessionId)
  const state = useSyncExternalStore(
    fn => store.subscribe(fn),
    () => store.getSnapshot(),
  )
  return state.current === null ? null : { provider: state.current.provider, model: state.current.model }
}

/**
 * The rows this plugin adds to the shipped model menu's root pane: the group
 * level, and the switches that describe this provider's endpoint.
 *
 * The group row states which of the model's groups the conversation routes
 * through and opens the pane below; it stays visible for a model with a single
 * group (disabled), because a reader looking for the level must not have to
 * guess whether it is missing or merely unambiguous.
 *
 * The three switches belong to this plugin's own provider and describe the
 * Host, so they are read once per menu open rather than carried in the catalog.
 * @param face - the level's own access to the Host.
 * @returns the entry component the slot registers.
 */
export function makeGroupMenuEntry(face: GroupLevelFace) {
  return function GroupMenuEntry({
    locked, openPane, sessionId, t,
  }: PropsRuntime<'conversation.input.model.options'> & PropsLocale<'modelGroups'>) {
    const current = useCurrentSelection(face, sessionId)
    const [level, setLevel] = useState<NearTokenGroupState | null>(null)
    const [link, setLink] = useState<NearTokenLinkState | null>(null)
    const [guard, setGuard] = useState<boolean | null>(null)
    /** The switch whose write is on the wire, so only it locks. */
    const [busy, setBusy] = useState<string | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    const [tier, setTier] = useState<ServiceTier | null>(null)
    const ownSeat = current !== null && isGroupedProvider(current.provider)
    const guardSeat = current !== null && isGemini4(current.model)
    // The service tier is a GPT-only level: other models carry no such field.
    const tierSeat = ownSeat && current !== null && isGptModel(current.model)

    useEffect(() => {
      // The level belongs to this plugin's own provider. A model served by
      // another provider has no groups here, and asking would answer with the
      // same-named model's groups from this plugin's catalog — a row offering
      // routing the next request would never use.
      if (current === null || !isGroupedProvider(current.provider)) {
        setLevel(null)
        return
      }
      // A selection from before the catalog folded still names its group; the
      // store update that follows re-runs this effect with the bare id.
      if (current.model.includes('::')) {
        void face.adopt(sessionId, current.provider, current.model)
        return
      }
      let live = true
      face.read(sessionId, current.model).then((next) => {
        if (live) setLevel(next)
      }, (error: unknown) => {
        // A Host that cannot answer says so: silently dropping the row leaves
        // the reader unable to tell a missing level from a failed read.
        if (live) setFailure(t('group.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [sessionId, current?.provider, current?.model, t])

    useEffect(() => {
      if (!ownSeat) {
        setLink(null)
        return
      }
      let live = true
      face.readLink().then((next) => {
        if (live) setLink(next)
      }, (error: unknown) => {
        if (live) setFailure(t('link.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [ownSeat, t])

    useEffect(() => {
      if (!guardSeat) {
        setGuard(null)
        return
      }
      let live = true
      face.readGuard().then((next) => {
        if (live) setGuard(next.enabled)
      }, (error: unknown) => {
        if (live) setFailure(t('guard.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [guardSeat, t])

    useEffect(() => {
      if (!tierSeat || current === null) {
        setTier(null)
        return
      }
      let live = true
      face.readTier(sessionId, current.model).then((next) => {
        if (live) setTier(next.tier)
      }, (error: unknown) => {
        if (live) setFailure(t('serviceTier.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [tierSeat, sessionId, current?.model, t])

    /**
     * Send one switch write, keeping the control locked until it settles.
     * @param name - the control's id, so only its own row shows progress.
     * @param run - the write.
     */
    const flip = (name: string, run: () => Promise<void>): void => {
      setBusy(name)
      setFailure(null)
      run().then(() => { setBusy(null) }, (error: unknown) => {
        setBusy(null)
        setFailure(t('group.failed', { message: messageOf(error) }))
      })
    }

    const groupRow = !ownSeat || level === null || level.groups.length === 0 ? null : (
      <button
        type="button"
        role="menuitem"
        className={css.cell}
        // The shipped menu matches this attribute to the pane key to know where
        // to return focus, so it stays spelled exactly once.
        data-model-menu-pane={GROUP_PANE_KEY}
        disabled={locked || level.groups.length < 2}
        onClick={() => { openPane({ key: GROUP_PANE_KEY, title: t('menu.group') }) }}
      >
        <span className={css.cellLabel}>{t('menu.group')}</span>
        <span className={css.cellValue}><GroupInline group={level.group} ratio={level.ratios?.[level.group]} /></span>
        {level.groups.length < 2 ? null : <IconChevronRightOutlineRegular className={css.cellChevron} />}
      </button>
    )
    // A GPT conversation asks the site for a service tier; the default tier is
    // the absence of the field, so it stays a selectable choice like any other.
    const tierRow = tierSeat && tier !== null ? (
      <button
        type="button"
        role="menuitem"
        className={css.cell}
        data-model-menu-pane={SERVICE_TIER_PANE_KEY}
        disabled={locked}
        onClick={() => { openPane({ key: SERVICE_TIER_PANE_KEY, title: t('menu.serviceTier') }) }}
      >
        <span className={css.cellLabel}>{t('menu.serviceTier')}</span>
        <span className={css.cellValue}>{t(tierKey(tier))}</span>
        <IconChevronRightOutlineRegular className={css.cellChevron} />
      </button>
    ) : null
    const directRow = ownSeat && link !== null ? (
      <div className={css.cellSwitch}>
        <span className={css.cellLabel}>{t('link.label')}</span>
        <span className={css.cellValue}>
          <Switch
            checked={link.direct}
            disabled={busy !== null || !ownSeat}
            label={t('link.label')}
            onChange={(next) => { flip('direct', async () => {
              await face.saveLink({ direct: next })
              setLink({ ...link, direct: next })
            }) }}
          />
        </span>
      </div>
    ) : null
    const customRow = ownSeat && link !== null && link.customSwitch !== false ? (
      <div className={css.cellSwitch}>
        <span className={css.cellLabel}>{t('custom.label')}</span>
        <span className={css.cellValue}>
          <Switch
            checked={link.custom}
            disabled={busy !== null}
            label={t('custom.label')}
            onChange={(next) => { flip('custom', async () => {
              await face.saveLink({ custom: next })
              setLink({ ...link, custom: next })
            }) }}
          />
        </span>
      </div>
    ) : null
    const guardRow = guardSeat && guard !== null ? (
      <div className={css.cellSwitch}>
        <span className={css.cellLabel}>{t('guard.label')}</span>
        <span className={css.cellValue}>
          <Switch
            checked={guard}
            disabled={busy !== null}
            label={t('guard.label')}
            onChange={(next) => { flip('guard', async () => {
              await face.saveGuard(next)
              setGuard(next)
            }) }}
          />
        </span>
      </div>
    ) : null
    // Nothing to add for a provider this plugin does not serve: the switches
    // and the level both belong to neartoken's own models.
    if (groupRow === null && tierRow === null && directRow === null && customRow === null && guardRow === null
      && failure === null) return null
    return (
      <>
        {groupRow}
        {tierRow}
        {directRow}
        {customRow}
        {guardRow}
        {failure === null ? null : <div className={css.linkError} role="status">{failure}</div>}
      </>
    )
  }
}

/**
 * The detail pane listing every group the model in use offers.
 *
 * A choice is a routing write, not a model selection: the model stays where it
 * is, so this pane never touches the session's stored selection and cannot
 * collide with a selection already on the wire.
 * @param face - the level's own access to the Host.
 * @returns the entry component the keyed pane slot registers.
 */
export function makeGroupPane(face: GroupLevelFace) {
  return function GroupPane({
    locked, dismiss, reportFailure, sessionId, t,
  }: PropsRuntime<'conversation.input.model.pane'> & PropsLocale<'modelGroups'>) {
    const current = useCurrentSelection(face, sessionId)
    const [level, setLevel] = useState<NearTokenGroupState | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    /** The group whose write is in flight, so its own row carries the marker. */
    const [pending, setPending] = useState<string | null>(null)
    const id = useId()
    useEffect(() => {
      // Same provider gate as the row: a pane left open across a provider
      // change must not offer groups the selection does not reach.
      if (current === null || !isGroupedProvider(current.provider)) {
        setLevel(null)
        return
      }
      // Same migration as the row: this pane can be the first thing opened.
      if (current.model.includes('::')) {
        void face.adopt(sessionId, current.provider, current.model)
        return
      }
      let live = true
      face.read(sessionId, current.model).then((next) => {
        if (live) setLevel(next)
      }, (error: unknown) => {
        if (live) setFailure(t('group.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [sessionId, current?.provider, current?.model, t])
    if (current !== null && !isGroupedProvider(current.provider)) {
      return <div className={css.empty}>{t('empty.groups')}</div>
    }
    if (level === null) {
      return <div className={css.status} role="status">{failure ?? t('group.loading')}</div>
    }
    return (
      <div role="group" aria-label={t('menu.group')} aria-busy={pending !== null}>
        {level.groups.length === 0
          ? <div className={css.empty}>{t('empty.groups')}</div>
          : level.groups.map(group => (
            <button
              key={group}
              id={`${id}-${group}`}
              type="button"
              role="menuitemradio"
              aria-checked={group === level.group}
              className={css.option + (group === level.group ? ' ' + css.selected : '')}
              disabled={locked || pending !== null}
              onClick={() => {
                setPending(group)
                setFailure(null)
                face.save(sessionId, level.model, group).then(() => {
                  // The choice is stored and the next request routes by it; the
                  // menu closes so the reader sees the model seat state it.
                  dismiss()
                }, (error: unknown) => {
                  setPending(null)
                  reportFailure(t('group.failed', { message: messageOf(error) }))
                })
              }}
            >
              <span className={css.optionCopy}><GroupInline group={group} ratio={level.ratios?.[group]} /></span>
              <span className={css.check}>
                {pending === group
                  ? <StateDot state="ongoing" />
                  : group === level.group ? <IconCheckOutlineRegular /> : null}
              </span>
            </button>
          ))}
      </div>
    )
  }
}

/**
 * The detail pane listing the service tiers one GPT model may ask for.
 *
 * A choice is a per-conversation routing fact like the group, not a model
 * selection: the model stays where it is, so this pane never touches the
 * session's stored selection.
 * @param face - the level's own access to the Host.
 * @returns the entry component the keyed pane slot registers.
 */
export function makeServiceTierPane(face: GroupLevelFace) {
  return function ServiceTierPane({
    locked, dismiss, reportFailure, sessionId, t,
  }: PropsRuntime<'conversation.input.model.pane'> & PropsLocale<'modelGroups'>) {
    const current = useCurrentSelection(face, sessionId)
    const [tier, setTier] = useState<ServiceTier | null>(null)
    const [failure, setFailure] = useState<string | null>(null)
    /** The tier whose write is in flight, so its own row carries the marker. */
    const [pending, setPending] = useState<ServiceTier | null>(null)
    const id = useId()
    useEffect(() => {
      if (current === null || !isGptModel(current.model)) {
        setTier(null)
        return
      }
      let live = true
      face.readTier(sessionId, current.model).then((next) => {
        if (live) setTier(next.tier)
      }, (error: unknown) => {
        if (live) setFailure(t('serviceTier.failed', { message: messageOf(error) }))
      })
      return () => { live = false }
    }, [sessionId, current?.model, t])
    if (current !== null && !isGptModel(current.model)) {
      return <div className={css.empty}>{t('empty.serviceTiers')}</div>
    }
    if (tier === null) {
      return <div className={css.status} role="status">{failure ?? t('serviceTier.loading')}</div>
    }
    return (
      <div role="group" aria-label={t('menu.serviceTier')} aria-busy={pending !== null}>
        {SERVICE_TIERS.map(option => (
          <button
            key={option}
            id={`${id}-${option}`}
            type="button"
            role="menuitemradio"
            aria-checked={option === tier}
            className={css.option + (option === tier ? ' ' + css.selected : '')}
            disabled={locked || pending !== null}
            onClick={() => {
              if (current === null) return
              setPending(option)
              setFailure(null)
              face.saveTier(sessionId, current.model, option).then(() => {
                // The choice is stored and the next request asks for it; the
                // menu closes so the reader sees the model seat state it.
                dismiss()
              }, (error: unknown) => {
                setPending(null)
                reportFailure(t('serviceTier.failed', { message: messageOf(error) }))
              })
            }}
          >
            <span className={css.optionCopy}>{t(tierKey(option))}</span>
            <span className={css.check}>
              {pending === option
                ? <StateDot state="ongoing" />
                : option === tier ? <IconCheckOutlineRegular /> : null}
            </span>
          </button>
        ))}
      </div>
    )
  }
}
