/**
 * One masked span, drawn the way a credential chip is drawn: what kind it is, the
 * characters that identify it, six dots for the rest, and the value one click away.
 *
 * Nothing here changes the message: the marks are painted over the reader's own
 * text, and copy, search and the model's input still see the original characters.
 *
 * @module
 */
import { useEffect, useState } from 'react'
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import { KIND_LABEL, KIND_LABEL_OTHER, prefixOf } from './privacy.ts'
import css from './privacy.module.css'

/** How many dots stand in for a masked value, whatever its length. */
const DOTS = 6

/** How long a copied mark stays acknowledged, in milliseconds. */
const COPIED_MS = 1_200

const svgProps = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

const EYE_OPEN = (
  <svg width="13" height="13" viewBox="0 0 24 24" {...svgProps}>
    <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

const EYE_OFF = (
  <svg width="13" height="13" viewBox="0 0 24 24" {...svgProps}>
    <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
    <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
    <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
    <path d="m2 2 20 20" />
  </svg>
)

const COPY = (
  <svg width="12" height="12" viewBox="0 0 24 24" {...svgProps}>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
)

const COPIED = <svg width="12" height="12" viewBox="0 0 24 24" {...svgProps}><path d="M20 6 9 17l-5-5" /></svg>

type RedactedProps = UserTextNodeProps<'redacted'> & PropsLocale<typeof NS>

/**
 * Draw one masked span.
 * @param props - the node, its original spelling, the interaction mode, and the locale seat.
 * @returns the pill, with the value once it is revealed.
 */
export function RedactedText({ node, raw, interactive, t }: RedactedProps) {
  // Holding the revealed value re-masks a different span that reuses this element.
  const [revealed, setRevealed] = useState<string | undefined>()
  const [copied, setCopied] = useState(false)
  const shown = interactive && revealed === raw
  const kind = node.data.kind
  const label = t(KIND_LABEL[kind] ?? KIND_LABEL_OTHER)
  const prefix = prefixOf(kind, raw)
  const action = t(shown ? 'privacy.hide' : 'privacy.reveal')

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => { setCopied(false) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [copied])

  const copy = (): void => {
    const clipboard = navigator.clipboard
    if (clipboard === undefined) return
    void clipboard.writeText(raw).then(() => { setCopied(true) }, () => { /* a refused clipboard changes nothing */ })
  }

  return (
    <span
      className={shown ? `${css.badge} ${css.badgeOn}` : css.badge}
      data-kind={kind}
      data-revealed={shown ? 'true' : 'false'}
    >
      <span className={css.kind}>{label}</span>
      {prefix === '' ? null : <span className={css.prefix}>{prefix}</span>}
      {shown
        ? <span className={css.value}>{raw}</span>
        : (
          <span className={css.dots} aria-label={label}>
            {Array.from({ length: DOTS }, (_, index) => <i key={index} />)}
          </span>
        )}
      {interactive
        ? (
          <span className={css.actions}>
            <button
              type="button"
              className={css.iconBtn}
              title={action}
              aria-label={action}
              aria-pressed={shown}
              onClick={() => { setRevealed(shown ? undefined : raw) }}
            >
              {shown ? EYE_OFF : EYE_OPEN}
            </button>
            {shown
              ? (
                <button
                  type="button"
                  className={css.iconBtn}
                  title={t('privacy.copy')}
                  aria-label={t('privacy.copy')}
                  onClick={copy}
                >
                  {copied ? COPIED : COPY}
                </button>
              )
              : null}
          </span>
        )
        : null}
    </span>
  )
}