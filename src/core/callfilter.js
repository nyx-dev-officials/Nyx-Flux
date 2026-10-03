import { logger } from '../utils/logger.js'

/**
 * Module 5 — Anti-call filter.
 *
 * Incoming call offers are terminated immediately, so the bot's phone never
 * rings. The caller sees the call end, which is the same outcome WhatsApp's own
 * "don't ring for this account" setting produces.
 */

let handled = 0

export function installCallFilter(sock) {
  sock.ev.on('call', (calls) => {
    for (const call of calls ?? []) {
      if (call.status !== 'offer') continue
      handled += 1
      sock
        .rejectCall(call.id, call.from)
        .then(() => logger.info({ from: call.from, id: call.id }, 'incoming call rejected'))
        .catch((err) => logger.warn({ err: err?.message }, 'call reject failed'))
    }
  })
}

export const callFilterState = () => ({ installed: true, callsRejected: handled })