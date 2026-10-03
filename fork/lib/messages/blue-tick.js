import { patchMethod } from '../patch.js'
import { log } from '../log.js'

/**
 * MODULE 3 — SELECTIVE BLUE TICK
 *
 * Read receipts ("blue ticks") are only sent to numbers on a whitelist.
 * Everyone else stays at double ticks — which is exactly what WhatsApp does for
 * muted chats, applied per-number.
 *
 * Whitelist source, in priority order:
 *   1. RECEIPT_WHITELIST env var — comma/space separated, any format
 *   2. the runtime list below (add()/remove() from your own code)
 *
 * Set SELECTIVE_RECEIPTS=0 to disable and go back to normal read behaviour.
 */

const runtime = new Set()

export function whitelist() {
  const fromEnv = String(process.env.RECEIPT_WHITELIST ?? '')
    .split(/[,\s]+/)
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean)
  return [...new Set([...runtime, ...fromEnv])]
}

export const addToWhitelist = (n) => (runtime.add(String(n).replace(/\D/g, '')), whitelist())
export const removeFromWhitelist = (n) => (runtime.delete(String(n).replace(/\D/g, '')), whitelist())

const number = (jid = '') => jid.split(':')[0].split('@')[0]

export function selectiveEnabled() {
  return String(process.env.SELECTIVE_RECEIPTS ?? '1') !== '0'
}

let installed = false

/** Would this chat get a blue tick? */
export function shouldAcknowledge(jid) {
  if (!jid) return false
  if (!selectiveEnabled()) return true
  return whitelist().includes(number(jid))
}

export function installSelectiveBlueTick(sock) {
  if (installed) return false
  installed = true

  patchMethod(sock, 'sendReceipt', (original, self, [jid, participant, ids, type]) => {
    if (!shouldAcknowledge(jid)) {
      log(`blue-tick: suppressed for +${number(jid)}`)
      return undefined
    }
    return original.call(self, jid, participant, ids, type)
  })

  patchMethod(sock, 'sendReceipts', (original, self, [keys, type]) => {
    const allowed = (keys ?? []).filter((k) => shouldAcknowledge(k.remoteJid))
    if (!allowed.length) return undefined
    return original.call(self, allowed, type)
  })

  patchMethod(sock, 'readMessages', (original, self, [keys]) => {
    const allowed = (keys ?? []).filter((k) => shouldAcknowledge(k.remoteJid))
    if (!allowed.length) return undefined
    return original.call(self, allowed)
  })

  log(`blue-tick: active, whitelist = [${whitelist().join(', ') || 'empty'}]`)
  return true
}

export const blueTickState = () => ({
  installed,
  enabled: selectiveEnabled(),
  whitelist: whitelist(),
})