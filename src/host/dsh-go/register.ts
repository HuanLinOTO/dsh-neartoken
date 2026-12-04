/**
 * The dsh-go half: two panels the App draws natively from JSON views, plus the
 * two tiles that open them from the composer's plus panel.
 *
 * The bridge only exists on hosts carrying dsh-go, so everything is registered
 * inside `ctx.inject(['dshGo'], …)` — an optional ('dshGo?') inject would never
 * run, and a top-level one would keep the plugin down on every other host.
 */
import type { Context } from '@deepseek-ai/cordis'
import { accountPanel } from './account-panel.ts'
import { modelsPanel } from './models-panel.ts'
import type { DshGoDeps, DshGoService } from './types.ts'

/**
 * Register the native panels on a host that has the dsh-go bridge.
 * @param ctx - host context; the bridge is looked up inside it.
 * @param deps - what the panels may read and write.
 */
export function registerDshGo(ctx: Context, deps: DshGoDeps): void {
  ctx.inject(['dshGo'], (dshCtx) => {
    const service = (dshCtx as unknown as { dshGo?: DshGoService }).dshGo
    if (service === undefined) return
    // A panel whose structure changed (signed out, range switched) asks the App
    // to fetch its view again; that is the only way a view tree can differ.
    const wired: DshGoDeps = { ...deps, refresh: (id) => { service.refresh(id) } }
    service.panel('account', accountPanel(wired))
    service.panel('models', modelsPanel(wired))
  })
}
