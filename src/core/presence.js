/**
 * Module 4 — Frozen last seen.
 *
 * The bot never publishes presence updates, so contacts keep whatever "last
 * seen" they already had instead of watching it move every time the bot
 * replies. Nothing is fabricated: we stop updating the field, which is exactly
 * what WhatsApp's own "hide last seen" privacy setting does.
 */

let installed = false

export function hidePresence(sock) {
  if (installed) return
  installed = true
  // tell WA we're offline once, then stay silent forever
  sock.sendPresenceUpdate('unavailable').catch(() => {})
}

/** Typing / recording indicators, off by default — they're pure theatre. */
export function typing(sock, jid, on) {
  return sock
    .sendPresenceUpdate(on ? 'composing' : 'paused', jid)
    .catch(() => {})
}

export const presenceState = () => ({ lastSeenFrozen: true, typingIndicators: false })