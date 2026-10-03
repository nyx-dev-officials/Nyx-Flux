/**
 * Anti-spam guardrails, defined once. The handler enforces them and the
 * `flux limit` command reports them — so the bot can never describe limits
 * it isn't actually running.
 */
export const LIMITS = Object.freeze({
  textCooldownMs: 2_000,
  tapCooldownMs: 800,
  minSendDelayMs: 800,
  maxSendDelayMs: 2_500,
  reconnectBaseMs: 1_000,
  reconnectMaxMs: 60_000,
})

export const secs = (ms) => `${(ms / 1000).toFixed(1)} s`
