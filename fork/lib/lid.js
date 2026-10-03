import { proto } from '@whiskeysockets/baileys'
import { logger } from '../log.js'

/**
 * LID → PN normalisation.
 *
 * WhatsApp migrated group participants to LID (privacy-preserving) JIDs.
 * A message can therefore carry a `@1234...` mention token or a participant
 * that is an LID, while the number we need is the PN. Without resolving the
 * mapping, mentions silently tag nobody.
 *
 * Two resolution paths, in order:
 *   1. groupMetadata().participants[].lid → .id
 *   2. signalRepository.lidMapping.getPNForLID()
 *
 * Cache per group for the session; participant sets change rarely.
 */

const cache = new Map() // groupJid -> Map(lid -> pn)
const TTL_MS = 10 * 60_000

const stamp = (groupJid) => {
  const hit = cache.get(groupJid)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map
  cache.set(groupJid, { at: Date.now(), map: new Map() })
  return cache.get(groupJid).map
}

export async function lidMap(sock, groupJid) {
  const map = stamp(groupJid)
  if (map.size) return map

  try {
    const meta = await sock.groupMetadata(groupJid)
    for (const p of meta?.participants ?? []) {
      if (p.lid && p.id) map.set(p.lid, p.id)
    }
  } catch {
    /* fall through to the signal repository */
  }

  if (!map.size) {
    try {
      const repo = sock.signalRepository?.lidMapping
      const decoded = groupJid.split(':')[0]
      const full = await repo?.getLIDsForPN(decoded)
      for (const lid of full ?? []) map.set(lid, decoded)
    } catch {
      /* no mapping available — leave tokens untouched */
    }
  }

  return map
}

/** Is this string a LID rather than a phone-number JID? */
const looksLikeLid = (s) => /^\d{5,}$/.test(s) && !s.startsWith('62')

/**
 * Rewrite mention tokens and participant fields from LID to PN.
 * Returns the same message object, mutated in place.
 */
export async function normaliseMentions(sock, msg) {
  const groupJid = msg?.key?.remoteJid
  if (!groupJid || !groupJid.endsWith('@g.us')) return msg

  const map = await lidMap(sock, groupJid)
  if (!map.size) return msg

  // 1. participant field
  const participant = msg.key?.participant
  if (participant && map.has(participant)) {
    msg.key.participant = map.get(participant)
  }

  // 2. contextInfo mentionedJid
  const inner = msg.message?.extendedTextMessage
  const info = inner?.contextInfo ?? msg.message?.imageMessage?.contextInfo ?? msg.message?.videoMessage?.contextInfo
  if (Array.isArray(info?.mentionedJid)) {
    info.mentionedJid = info.mentionedJid.map((j) => map.get(j) ?? j)
  }

  // 3. @<digits> tokens inside the text
  const text = inner?.text ?? msg.message?.conversation
  if (typeof text === 'string' && /@\d{5,}/.test(text)) {
    const rewritten = text.replace(/@(\d{5,})/g, (whole, digits) => {
      if (!looksLikeLid(digits)) return whole
      const pn = map.get(`${digits}@lid`)
      return pn ? `@${pn.split('@')[0]}` : whole
    })
    if (inner?.text) inner.text = rewritten
    else if (msg.message?.conversation) msg.message.conversation = rewritten
  }

  return msg
}

export const clearLidCache = () => cache.clear()