import fs from 'node:fs'
import path from 'node:path'

/**
 * AI mode: a per-chat switch. While it's on, plain messages ("please make a pdf
 * about X") are routed to the right generator — no prefix needed.
 *
 * Guardrails that matter here: every inbound message can trigger an outbound
 * message, so this mode carries its own cooldown and hourly cap.
 */

const FILE = path.join('data', 'aimode.json')

// Tunable: default is deliberately slow so a chatty group can't turn the bot
// into a spammer. Lower it if you're using AI mode in private chats.
const COOLDOWN_MS = Number(process.env.AIMODE_COOLDOWN_MS) || 8_000
const CALLS_PER_HOUR = Number(process.env.AIMODE_CALLS_PER_HOUR) || 20

let cache = null
let lastAt = new Map() // chat -> timestamp
let hourly = new Map() // chat -> [timestamps]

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

export const isAiMode = (chat) => Boolean(load()[chat])

export function setAiMode(chat, on) {
  const db = load()
  if (on) db[chat] = { since: new Date().toISOString() }
  else delete db[chat]
  persist()
  return on
}

/** Returns null when allowed, or a reason string when it should be refused. */
export function aiModeGate(chat) {
  const now = Date.now()
  if (now - (lastAt.get(chat) ?? 0) < COOLDOWN_MS) return 'slow down a moment'

  const hourAgo = now - 3_600_000
  const hits = (hourly.get(chat) ?? []).filter((t) => t > hourAgo)
  if (hits.length >= CALLS_PER_HOUR) return `hourly cap reached (${CALLS_PER_HOUR}/h)`

  hits.push(now)
  hourly.set(chat, hits)
  lastAt.set(chat, now)
  return null
}

export const aiModeLimits = () => ({
  cooldownSec: COOLDOWN_MS / 1000,
  perHour: CALLS_PER_HOUR,
})

/**
 * Chance of answering unaddressed group chatter, as a percentage.
 *
 * A bot that replies to every line of a group conversation reads as a bot. A
 * person answers what is directed at them, some of the rest, and ignores the
 * remainder — so this only governs messages that are clearly *not* addressed.
 * In a DM every message is for us, and a mention or reply-to-us is always
 * answered. It gates replies down, never up, so it cannot talk over someone.
 */
const GROUP_CHATTER_CHANCE = Number(process.env.AIMODE_GROUP_CHANCE ?? 18)

/** Is this message meant for us? */
export function isAddressedToUs(msg, ourJid) {
  const mine = (ourJid ?? '').split(':')[0]
  if (!mine) return true // unknown identity: don't guess, assume addressed

  const ctx =
    msg?.message?.extendedTextMessage?.contextInfo ??
    msg?.message?.imageMessage?.contextInfo ??
    msg?.message?.videoMessage?.contextInfo ??
    msg?.message?.documentMessage?.contextInfo ??
    null

  const mentions = ctx?.mentionedJid ?? []
  if (mentions.some((j) => (j ?? '').split(':')[0] === mine)) return true

  // Quoting one of our messages identifies the original author on the quote.
  const quotedBy =
    ctx?.quotedMessage?.senderKeyDistributionMessage?.senderKey ?? ctx?.participant
  if (quotedBy && (quotedBy ?? '').split(':')[0] === mine) return true

  const text =
    msg?.message?.conversation ?? msg?.message?.extendedTextMessage?.text ?? ''
  return /\?\s*$/.test(String(text).trim())
}

/**
 * Should we answer at all?
 *
 * `{ answer: false, why }` means stay silent. Silence is the common case for
 * group chatter, so the reason is returned for the log rather than swallowed.
 */
export function shouldRespond({ msg, chat, ourJid }) {
  const isGroup = chat?.endsWith?.('@g.us') ?? false
  if (!isGroup) return { answer: true }

  if (isAddressedToUs(msg, ourJid)) return { answer: true }
  if (Math.random() * 100 < GROUP_CHATTER_CHANCE) return { answer: true }

  return { answer: false, why: 'group-chatter' }
}

export const groupChatterChance = () => GROUP_CHATTER_CHANCE