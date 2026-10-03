import { isJidStatusBroadcast } from '@whiskeysockets/baileys'
import { patchMethod } from '../patch.js'
import { log } from '../log.js'

/**
 * MODULE 1 — GHOST STATUS VIEW
 *
 * Status (story) messages are fetched and decrypted normally, but no read
 * receipt is emitted for them, so the sender's "seen by" list stays empty.
 *
 * Enforced on all three receipt paths:
 *   sendReceipt(jid, participant, messageIds, type)
 *   sendReceipts(keys, type)
 *   readMessages(keys)
 */

let installed = false

const isStatus = (jid) => Boolean(jid) && isJidStatusBroadcast(jid)

export function installGhostStatusView(sock) {
  if (installed) return false
  installed = true

  patchMethod(sock, 'sendReceipt', (original, self, [jid, participant, ids, type]) => {
    if (isStatus(jid)) {
      log('ghost-status: receipt suppressed (status)')
      return undefined
    }
    return original.call(self, jid, participant, ids, type)
  })

  patchMethod(sock, 'sendReceipts', (original, self, [keys, type]) => {
    const allowed = (keys ?? []).filter((k) => !isStatus(k?.remoteJid))
    if (allowed.length !== (keys ?? []).length) {
      log('ghost-status: receipts suppressed (status)')
    }
    if (!allowed.length) return undefined
    return original.call(self, allowed, type)
  })

  patchMethod(sock, 'readMessages', (original, self, [keys]) => {
    const allowed = (keys ?? []).filter((k) => !isStatus(k?.remoteJid))
    if (!allowed.length) return undefined
    return original.call(self, allowed)
  })

  return true
}

export const ghostStatusState = () => ({ installed, suppressesStatusReceipts: true })