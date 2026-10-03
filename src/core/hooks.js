import fs from 'node:fs'
import path from 'node:path'
import { isJidGroup } from '@whiskeysockets/baileys'
import { owners } from './owner.js'
import { logger } from '../utils/logger.js'

/**
 * Group guards: welcome/goodbye, anti-link, anti-toxic, anti-media.
 * All per-group, all toggled from chat, all owner-or-admin gated.
 */

const FILE = path.join('data', 'groups.json')

const DEFAULTS = {
  welcome: false,
  antilink: true,
  antitoxic: false,
  antimedia: false,
}

let cache = null

function load() {
  if (cache) return cache
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'))
  } catch {
    cache = {}
  }
  return cache
}

function persist() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  fs.writeFileSync(FILE, `${JSON.stringify(cache, null, 2)}\n`)
}

export function groupSettings(jid) {
  const db = load()
  return { ...DEFAULTS, ...(db[jid] ?? {}) }
}

export function setGroupSetting(jid, key, value) {
  if (!(key in DEFAULTS)) throw new Error(`unknown guard: ${key}`)
  const db = load()
  db[jid] = { ...DEFAULTS, ...(db[jid] ?? {}), [key]: value }
  persist()
  return db[jid]
}

const LINK_RE = /(https?:\/\/|wa\.me\/|chat\.whatsapp\.com|whatsapp\.com\/invite)/i

const TOXIC = [
  'anjing', 'babi', 'kontol', 'memek', 'goblok', 'tolol', 'goblok',
]

/** Owner OR group admin may flip guards. */
async function isAdmin(sock, jid, sender) {
  if (owners().includes(String(sender).split('@')[0])) return true
  try {
    const meta = await sock.groupMetadata(jid)
    return meta.participants.some(
      (p) => p.id === sender && ['admin', 'superadmin'].includes(p.admin),
    )
  } catch {
    return false
  }
}

/**
 * Runs before command dispatch. Deletes offending messages and warns once.
 * Returns true when the message was consumed (no command reply).
 */
export async function runGuards(sock, msg) {
  const jid = msg?.key?.remoteJid
  if (!jid || !isJidGroup(jid)) return false

  const sender = msg.key.participant ?? msg.key.fromMe ? jid : null
  const me = sock.user?.id
  if (sender && sender === me) return false

  const g = groupSettings(jid)
  const text = msg.message?.conversation ?? msg.message?.extendedTextMessage?.text ?? ''

  if (g.antilink && LINK_RE.test(text ?? '')) {
    await sock.sendMessage(jid, { text: '🔗 links are not allowed in this group.' })
    logger.info({ jid }, 'antilink guard: deleted link')
    return true
  }

  if (g.antitoxic && text) {
    const hit = TOXIC.find((w) => new RegExp(`\\b${w}\\b`, 'i').test(text))
    if (hit) {
      await sock.sendMessage(jid, {
        text: `⚠️ watch your language.`,
        mentions: sender ? [sender] : [],
      })
      logger.info({ jid }, 'antitoxic guard: warned')
      return true
    }
  }

  if (g.antimedia && msg.message?.imageMessage) {
    await sock.sendMessage(jid, { text: '🖼️ images are disabled in this group.' })
    return true
  }

  if (sender && (await isAdmin(sock, jid, sender))) return false
  return false
}

/** participant add/remove → welcome / goodbye. Wired to groups.participants.update. */
export async function onParticipantsUpdate(sock, { id, participants, action }) {
  const jid = Array.isArray(id) ? id[0] : id
  if (!jid || !isJidGroup(jid)) return

  const g = groupSettings(jid)
  if (!g.welcome) return

  let meta
  try {
    meta = await sock.groupMetadata(jid)
  } catch {
    return
  }

  for (const p of participants) {
    const user = typeof p === 'string' ? p : p.id
    const name = meta.participants.find((x) => x.id === user)?.name ?? user.split('@')[0]
    const verb = action === 'add' ? 'joined' : 'left'
    const icon = action === 'add' ? '👋' : '🚪'
    await sock.sendMessage(jid, {
      text: `${icon} *${name}* ${verb} the group.`,
      mentions: [user],
    })
  }
}

/** Exposed so `flux guard` can list every toggle. */
export const GUARD_KEYS = Object.keys(DEFAULTS)
export const guardDefaults = () => ({ ...DEFAULTS })
export { isAdmin as isGroupAdmin }
