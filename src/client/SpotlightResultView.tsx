/**
 * Clean Spotlight score visualization for a toolcall result.
 *
 * Left gutter encodes line score via color depth; kept lines carry a full-line
 * tint and left accent bar. No legend footer by design.
 */
import { useState } from 'react'
import type { SpotlightTrace } from '../protocol.ts'
import css from './SpotlightResultView.module.css'

export interface SpotlightResultViewProps {
  readonly trace: SpotlightTrace
  readonly viewAllLabel?: string
  readonly viewKeptLabel?: string
}

/**
 * Render one Spotlight-scored toolcall result with left score heatmap and
 * full-line adopted highlights.
 */
export function SpotlightResultView({
  trace,
  viewAllLabel = '全部行',
  viewKeptLabel = '仅采用',
}: SpotlightResultViewProps) {
  const [keptOnly, setKeptOnly] = useState(false)
  const savedPct = trace.totalLines > 0
    ? Math.round(((trace.totalLines - trace.keptLines) / trace.totalLines) * 100)
    : 0
  const visible = keptOnly ? trace.lines.filter(line => line.kept) : trace.lines

  return (
    <div className={css.root}>
      <div className={css.header}>
        <div className={css.headerLeft}>
          <span className={css.toolBadge}>{trace.toolName}</span>
          <span className={css.summaryText} title={trace.summary}>{trace.summary}</span>
        </div>
        <div className={css.headerRight}>
          <span className={css.meta}>
            {trace.keptLines}/{trace.totalLines} · -{savedPct}%
          </span>
          <span className={css.meta}>
            {trace.model} · {trace.thinking}
          </span>
          <div className={css.toggle}>
            <button
              type="button"
              className={keptOnly ? css.toggleBtn : `${css.toggleBtn} ${css.toggleBtnActive}`}
              onClick={() => { setKeptOnly(false) }}
            >
              {viewAllLabel}
            </button>
            <button
              type="button"
              className={keptOnly ? `${css.toggleBtn} ${css.toggleBtnActive}` : css.toggleBtn}
              onClick={() => { setKeptOnly(true) }}
            >
              {viewKeptLabel}
            </button>
          </div>
        </div>
      </div>

      <div className={css.rows}>
        {visible.map((line) => {
          const heat = line.heat ?? (line.score ?? 0)
          const clamped = Math.max(0, Math.min(1, heat))
          const alpha = line.heat === null && line.score === null
            ? '0.000'
            : (0.05 + Math.pow(clamped, 1.55) * 0.78).toFixed(3)
          const gutterStyle = {
            backgroundColor: `rgba(16, 185, 129, ${alpha})`,
            color: clamped >= 0.72 && line.heat !== null ? '#ffffff' : 'inherit',
          }
          const label = line.heat === null ? '—' : `${String(Math.round(clamped * 100))}`
          return (
            <div
              key={line.no}
              className={line.kept ? `${css.row} ${css.rowKept}` : `${css.row} ${css.rowDropped}`}
              title={line.score === null ? `why: ${line.why}` : `heat ${Math.round(clamped * 100)}% · raw ${line.score.toFixed(4)} · why ${line.why}`}
            >
              <div className={css.scoreGutter} style={gutterStyle}>
                {label}
              </div>
              <div className={css.lineNo}>{line.no}</div>
              <div className={css.lineText}>{line.text}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
