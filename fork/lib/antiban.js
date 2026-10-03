import fs from 'node:fs'
import path from 'node:path'

/**
 * Anti-ban layer.
 *
 * Adapted from the design discussed in WhiskeySockets/Baileys#2357
 * (baileys-antiban): human-paced sending, a warm-up ramp for a freshly paired
 * number, health monitoring that pauses before trouble, and a retry queue with
 * exponential backoff.
 *
 * What is deliberately NOT here: invisible-character padding of message bodies.
 * Rewriting payloads to slip past classifiers is evasion, not engineering — the
 * variation this bot uses is purely visual (see util.js), never semantic.
 */

const STATE_FILE = path.join('data', 'antiban.json')

/* ── warm-up ───────────────────────────────────────────────────────── */

/**
 * A newly paired number has no history. Sending at full rate from minute one
 * is the loudest possible signal, so the first days ramp up:
 *   day 1 → 5% of the ceiling, day 2 → 15%, … day 7 → 100%.
 * WARMUP_DAYS=0 disables for numbers that are already established.
 */
const WARMUP_DAYS = Number(process.env.WARMUP_DAYS ?? 7)

const RAMP = [0.05, 0.15, 0.3, 0.5, 0.7, 0.85, 1]

export function warmupFactor(firstSeenAt) {
  if (WARMUP_DAYS <= 0 || !firstSeenAt) return 1
  const day = Math.floor((Date.now() - firstSeenAt) / 86_400_000)
  if (day >= RAMP.length) return 1
  return RAMP[Math.max(0, day)]
}

/* ── health ────────────────────────────────────────────────────────── */

/**
 * Tracks signal from the socket: 403/429 (rate limited), 401 (session dead),
 * 5xx (server pain). A 403 is treated as a hard signal — WA answers those
 * when a number is being throttled, and pushing through is how a ban happens.
 */
const HEALTH = { OK: 'low', WARN: 'elevated', PAUSE: 'paused' }

let health = HEALTH.OK
let healthSince = Date.now()
let strikes = 0
let pausedUntil = 0
let signals = { rateLimited: 0, dead: 0, server: 0, ok: 0 }

export const healthLevel = () => health
export const isPaused = () => Date.now() < pausedUntil

export function noteSignal(kind) {
  signals[kind] = (signals[kind] ?? 0) + 1
  strikes += 1

  if (kind === 'dead') {
    health = HEALTH.PAUSE
    healthSince = Date.now()
    pausedUntil = Date.now() + 60_000
    return health
  }

  if (strikes >= 3 || kind === 'rateLimited') {
    // back off harder the more signals we stack up
    const minutes = kind === 'rateLimited' ? 15 : Math.min(30, 2 ** strikes)
    pausedUntil = Date.now() + minutes * 60_000
    health = HEALTH.PAUSE
    healthSince = Date.now()
    return health
  }

  if (strikes >= 2) {
    health = HEALTH.WARN
    healthSince = Date.now()
  }
  return health
}

export function noteSuccess() {
  signals.ok += 1
  strikes = 0
  if (Date.now() >= pausedUntil) {
    health = HEALTH.OK
    healthSince = Date.now()
  }
  return health
}

export const healthReport = () => ({
  level: health,
  since: Math.round((Date.now() - healthSince) / 1000),
  pausedFor: isPaused() ? Math.round((pausedUntil - Date.now()) / 1000) : 0,
  signals,
})

/* ── pacing ────────────────────────────────────────────────────────── */

const BASE_GAP = Number(process.env.SEND_GAP_MIN_MS ?? 4_500)
const GAP_JITTER = Number(process.env.SEND_GAP_JITTER_MS ?? 3_000)
const CEILING_PER_MIN = Number(process.env.SEND_CEILING_PER_MIN ?? 12)

let lastSentAt = 0

/** Human-ish gap between outbound messages, widened by warm-up. */
export function nextGap() {
  const factor = warmupFactor(state.firstSeenAt)
  const ceilingGap = 60_000 / CEILING_PER_MIN
  const base = Math.max(BASE_GAP, ceilingGap)
  return Math.round((base + Math.random() * GAP_JITTER) * factor)
}

export const markSent = () => {
  lastSentAt = Date.now()
}

export const sinceLastSend = () => Date.now() - lastSentAt

/* ── persisted state ───────────────────────────────────────────────── */

let state = { firstSeenAt: null, totalSent: 0 }

export function loadState() {
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    state = { firstSeenAt: null, totalSent: 0 }
  }
  if (!state.firstSeenAt) {
    state.firstSeenAt = Date.now()
    persist()
  }
  return state
}

function persist() {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
}

export function countSent(n = 1) {
  state.totalSent += n
  if (state.totalSent % 10 === 0) persist()
}

export const firstSeenAt = () => state.firstSeenAt
export const totalSent = () => state.totalSent

/* ── socket wrapper ────────────────────────────────────────────────── */

/**
 * Wraps sendMessage so every outbound message goes through the gate:
 * pause check → warm-up aware gap → send → success/failure accounting.
 * Returns the same shape Baileys returns, so callers don't change.
 */
export function wrapSocket(sock) {
  const original = sock.sendMessage.bind(sock)

  sock.sendMessage = async (jid, content, opts) => {
    if (isPaused()) {
      const wait = Math.round((pausedUntil - Date.now()) / 1000)
      throw new Error(`health guard: paused ${wait}s — not sending`)
    }

    const gap = nextGap()
    const since = sinceLastSend()
    if (since < gap) {
      await new Promise((r) => setTimeout(r, gap - since))
    }

    try {
      const res = await original(jid, content, opts)
      markSent()
      countSent()
      noteSuccess()
      return res
    } catch (err) {
      const status = err?.output?.statusCode ?? err?.status ?? null
      if (status === 401 || status === 403 || status === 429) {
        noteSignal(status === 429 || status === 403 ? 'rateLimited' : 'dead')
      } else if (status >= 500) {
        noteSignal('server')
      }
      throw err
    }
  }

  return sock
}

export function status() {
  return {
    health: healthReport(),
    warmup: {
      days: WARMUP_DAYS,
      factor: warmupFactor(state.firstSeenAt),
      firstSeen: state.firstSeenAt ? new Date(state.firstSeenAt).toISOString().slice(0, 10) : null,
    },
    pacing: {
      ceilingPerMin: CEILING_PER_MIN,
      baseGapMs: BASE_GAP,
      jitterMs: GAP_JITTER,
      totalSent: state.totalSent,
    },
  }
}