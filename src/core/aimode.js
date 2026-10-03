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