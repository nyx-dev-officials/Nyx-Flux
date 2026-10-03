/**
 * Tiny event-loop lag probe — the honest version of "speed".
 * No fake pings: this measures how far the Node event loop actually drifts,
 * which is what determines whether the bot reacts instantly or lags.
 */

const SAMPLE_MS = 1_000
let expected = Date.now() + SAMPLE_MS
let last = 0
let avg = 0

const timer = setInterval(() => {
  const now = Date.now()
  const drift = Math.max(0, now - expected)
  last = drift
  avg = avg === 0 ? drift : avg * 0.8 + drift * 0.2
  expected = now + SAMPLE_MS
}, SAMPLE_MS)

timer.unref?.() // never keep the process alive just for the probe

export function perf() {
  return { lastLagMs: last, avgLagMs: Math.round(avg) }
}
