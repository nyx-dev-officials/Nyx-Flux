import { isJidStatusBroadcast } from '@whiskeysockets/baileys'
import { config } from '../config.js'
import { logger } from '../utils/logger.js'

/**
 * Modules 1 + 3 — read-receipt policy.
 *
 * 1. Ghost status view : stories are fetched but never acknowledged, so the
 *                        sender sees no "seen by you".
 * 3. Selective blue tick: receipts go only to numbers on the whitelist.
 *                        Everyone else stays at double ticks.
 *
 * Both are enforced by wrapping the socket's own receipt functions, so the
 * decision lives in one place and applies to every path that would send a
 * receipt — including bulk `readMessages`.
 */

let installed = false

const whitelist = () =>
  new Set(
    String(process.env.RECEIPT_WHITELIST ?? '')
      .split(/[,\s]+/)
      .map((s) => s.replace(/\D/g, ''))
      .filter(Boolean),
  )

const number = (jid = '') => jid.split(':')[0].split('@')[0]

/** Would we acknowledge this chat? */
export function shouldAcknowledge(jid) {
  if (!jid) return false
  if (isJidStatusBroadcast(jid)) return false // module 1
  if (!config.selectiveReceipts) return true
  return whitelist().has(number(jid)) // module 3
}

export function installReceiptPolicy(sock) {
  if (installed) return
  installed = true

  const sendReceipt = sock.sendReceipt?.bind(sock)
  const sendReceipts = sock.sendReceipts?.bind(sock)
  const readMessages = sock.readMessages?.bind(sock)

  if (sendReceipt) {
    sock.sendReceipt = async (jid, participant, messageIds, type) => {
      if (!shouldAcknowledge(jid)) {
        logger.debug({ jid }, 'receipt suppressed')
        return
      }
      return sendReceipt(jid, participant, messageIds, type)
    }
  }

  if (sendReceipts) {
    sock.sendReceipts = async (keys, type) => {
      const allowed = (keys ?? []).filter((k) => shouldAcknowledge(k.remoteJid))
      if (!allowed.length) return
      return sendReceipts(allowed, type)
    }
  }

  if (readMessages) {
    sock.readMessages = async (keys) => {
      const allowed = (keys ?? []).filter((k) => shouldAcknowledge(k.remoteJid))
      if (!allowed.length) return
      return readMessages(allowed)
    }
  }

  logger.info({ whitelist: [...whitelist()] }, 'receipt policy installed')
}

export const receiptState = () => ({
  ghostStatusView: true,
  selectiveReceipts: config.selectiveReceipts,
  whitelisted: [...whitelist()],
})