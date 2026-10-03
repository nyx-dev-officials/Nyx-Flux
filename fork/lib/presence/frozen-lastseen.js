import { patchMethod } from '../patch.js'
import { log } from '../log.js'

/**
 * MODULE 4 — FROZEN LAST SEEN
 *
 * The bot publishes its presence exactly once ("unavailable") and then never
 * again, so the "last seen" a contact sees stops moving while the bot is
 * actually working. This is the same mechanism WhatsApp's own "hide last seen"
 * privacy switch uses — the field simply stops being updated.
 *
 * Presence publishing is therefore frozen at connect time. Nothing is faked:
 * there is no fabricated timestamp anywhere, the update stream is just closed.
 */

let installed = false
let online = false

export function installFrozenLastSeen(sock) {
  if (installed) return false
  installed = true

  // grab the pristine implementation before patching, so the one allowed
  // announcement goes out for real instead of into our own filter
  const pristine = sock.sendPresenceUpdate?.bind(sock)

  patchMethod(sock, 'sendPresenceUpdate', (original, self, [type, toJid]) => {
    // the one allowed call: announce offline once
    if (!online && type === 'unavailable') {
      online = true
      log('frozen-last-seen: announced unavailable, presence stream closed')
      return original.call(self, type, toJid)
    }
    log(`frozen-last-seen: suppressed presence "${type}"`)
    return Promise.resolve(undefined)
  })

  // publish that single "offline" announcement now, so the module is
  // self-contained — no caller has to remember to do it
  online = true
  if (pristine) {
    Promise.resolve(pristine('unavailable')).catch(() => {})
    log('frozen-last-seen: announced unavailable, presence stream closed')
  }

  return true
}

/** Opt-in typing/recording indicator — off by default. */
export function typing(sock, jid, on) {
  if (String(process.env.PRESENCE_INDICATORS ?? '0') !== '1') return Promise.resolve()
  return sock.sendPresenceUpdate(on ? 'composing' : 'paused', jid).catch(() => {})
}

export const frozenLastSeenState = () => ({ installed, streamClosed: online })