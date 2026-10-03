import { log } from '../log.js'

/**
 * MODULE 5 — ANTI-CALL FILTER
 *
 * Incoming voice/video calls are terminated automatically, so the bot never
 * rings in someone's phone.
 *
 * Honest note on "silent": WhatsApp's protocol has no truly silent decline —
 * there are exactly two outcomes for an unanswered call (it rings out, or the
 * other side is told it was declined). `rejectCall()` is the earliest possible
 * termination, which is the closest thing to silent that exists.
 *
 * Set ANTICALL=0 to disable.
 */

let installed = false
let rejected = 0

export const callsBlocked = () => rejected

export function installAntiCall(sock) {
  if (installed) return false
  installed = true

  sock.ev.on('call', async (calls) => {
    if (String(process.env.ANTICALL ?? '1') === '0') return

    for (const call of calls ?? []) {
      if (call.status !== 'offer') continue
      try {
        await sock.rejectCall(call.id, call.from)
        rejected += 1
        log(`anti-call: terminated ${call.isVideo ? 'video' : 'voice'} call from ${call.from}`)
      } catch (err) {
        log(`anti-call: reject failed — ${err.message}`)
      }
    }
  })

  return true
}

export const antiCallState = () => ({
  installed,
  enabled: String(process.env.ANTICALL ?? '1') !== '0',
  rejected,
})