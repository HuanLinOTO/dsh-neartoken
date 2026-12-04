/**
 * A tap's answer must not carry a `refresh` effect.
 *
 * The App carries that effect out inside the invoke that returned it: it
 * re-reads the view, and a view read starts a new generation of the surface.
 * The answer is then judged as belonging to a surface that no longer exists and
 * the input that sent it states 「未保存，请重试」 over a write that landed. Ask
 * for the redraw on this channel instead, once the answer is in — see
 * models-panel's redrawView, which debounces the ask behind the latest tap.
 *
 * Ask the App to fetch this panel's view again a moment after a read starts.
 *
 * A panel's first read starts from `data`, which the bridge calls while it
 * builds the view response — before the App has subscribed to the panel's
 * stream. A `refresh` fired inside that window reaches no subscriber, and the
 * panel would stay on its skeleton until it was reopened. One delayed ask lands
 * after the subscription exists; the idempotent fetch costs one small response.
 * @param refresh - the panel's redraw channel, when the host wired one.
 * @param panelId - the panel to have refetched.
 * @param delayMs - how long to wait for the subscription; 1.2 s covers a phone
 * frame plus the response round trip.
 */
export function scheduleRedraw(
  refresh: ((panelId: string) => void) | undefined,
  panelId: string,
  delayMs = 1_200,
): void {
  if (refresh === undefined) return
  const timer = setTimeout(() => { refresh(panelId) }, delayMs)
  // A pending timer must not keep the host process alive on its own.
  ;(timer as unknown as { unref?: () => void }).unref?.()
}
