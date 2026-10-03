import fs from 'node:fs'
import path from 'node:path'
import { LIMITS } from './limits.js'
import { logger } from '../utils/logger.js'

/**
 * Broadcast — paced, serial delivery off saved recipient lists.
 *
 * No fake broadcast chrome: this actually delivers over the socket, one
 * recipient at a time, at a human cadence drawn from the same LIMITS the
 * command handler already enforces, so bulk can never outrun the rails.
 *
 * Safety posture:
 *   dry run by default — the first call prints the target count, sends nothing
 *   explicit `confirm` required inside a short window
 *   hard cap per invocation
 *   one message at a time, jittered, never parallel
 */

const FILE = path.join('data', 'lists.json')
const MAX_PER_SEND = 50
const CONFIRM_TTL_MS = 90_000
const INTER_RECIPIENT_MS = LIMITS.maxSendDelayMs

let cache = null
const pending = new Map() // chat -> { key, at }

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

const digits = (s) => String(s ?? '').replace(/\D/g, '')

/** Accepts a bare number, +62..., or a full JID. */
export function normaliseJid(input) {
  const raw = String(input ?? '').trim()
  if (raw.includes('@')) return raw
  const n = digits(raw)
  return n ? `${n}@s.whatsapp.net` : null
}

export const listNames = () => Object.keys(load()).sort()

export function getList(name) {
  return load()[String(name ?? '').toLowerCase()] ?? null
}

export function createList(name) {
  const db = load()
  const key = String(name ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '-')
  if (!key) throw new Error('bad list name')
  db[key] ??= { name: key, targets: [], created: new Date().toISOString() }
  persist()
  return db[key]
}

export function deleteList(name) {
  const db = load()
  const key = String(name ?? '').toLowerCase()
  if (!db[key]) return false
  delete db[key]
  persist()
  return true
}

export function addTarget(listName, jid, label = '') {
  const list = createList(listName)
  const target = normaliseJid(jid)
  if (!target) throw new Error('bad number')
  if (list.targets.some((t) => t.jid === target)) return { list, added: false }
  list.targets.push({
    jid: target,
    label: String(label).slice(0, 40),
    added: new Date().toISOString(),
  })
  persist()
  return { list, added: true }
}

export function removeTarget(listName, jid) {
  const list = createList(listName)
  const target = normaliseJid(jid)
  const before = list.targets.length
  list.targets = list.targets.filter((t) => t.jid !== target)
  persist()
  return before - list.targets.length
}

export function stats() {
  const lists = Object.values(load())
  return {
    lists: lists.length,
    targets: lists.reduce((a, l) => a + l.targets.length, 0),
  }
}

/* ── payload building ──────────────────────────────────────────────── */

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** kind: text | image | video | audio | document. Others read a local file. */
export function buildPayload(kind, source, caption = '') {
  if (kind === 'text') return { text: String(source) }

  const buf = fs.readFileSync(source)
  const ext = path.extname(source).toLowerCase()
  const mime = MIME[ext] ?? 'application/octet-stream'
  const cap = caption ? { caption: String(caption).slice(0, 900) } : {}

  switch (kind) {
    case 'image': return { image: buf, mimetype: mime, ...cap }
    case 'video': return { video: buf, mimetype: mime, ...cap }
    case 'audio': return { audio: buf, mimetype: mime, ...cap }
    case 'document': return { document: buf, mimetype: mime, fileName: path.basename(source), ...cap }
    default: throw new Error(`unknown kind "${kind}"`)
  }
}

/* ── confirm handshake ─────────────────────────────────────────────── */

export const confirmKey = (kind, source, caption) =>
  `${kind}|${source}|${caption}`.slice(0, 200)

export const peekPending = (chat) => pending.get(chat) ?? null

export function checkConfirm(chat, key) {
  const p = pending.get(chat)
  if (!p) return 'no send pending — run the command once to preview it.'
  if (Date.now() - p.at > CONFIRM_TTL_MS) {
    pending.delete(chat)
    return 'that preview expired — run it again.'
  }
  if (p.key !== key) return 'preview does not match this send — run it again.'
  pending.delete(chat)
  return null
}

/* ── announce limits ───────────────────────────────────────────────── */

/**
 * Owner-facing announcement pacing. Rate-limits announce sends globally so a
 * long list can never turn the bot into a burst sender.
 * Env: ANNOUNCE_PER_HOUR, ANNOUNCE_MIN_GAP_SEC, ANNOUNCE_MAX_RECIPIENTS
 */
const ANNOUNCE = {
  maxRecipients: Number(process.env.ANNOUNCE_MAX_RECIPIENTS) || 200,
  perHour: Number(process.env.ANNOUNCE_PER_HOUR) || 3,
  minGapSec: Number(process.env.ANNOUNCE_MIN_GAP_SEC) || 60,
}

const sentLog = []

/** null = allowed, otherwise the reason it is blocked. */
export function announceGate() {
  const now = Date.now()
  const recent = sentLog.filter((t) => now - t < 3_600_000)
  if (recent.length >= ANNOUNCE.perHour) return `hourly cap reached (${ANNOUNCE.perHour}/hour)`
  if (recent.length && now - recent[recent.length - 1] < ANNOUNCE.minGapSec * 1000) {
    return `too soon — ${ANNOUNCE.minGapSec}s between announces`
  }
  sentLog.push(now)
  return null
}

export const announcementLimits = () => ({ ...ANNOUNCE })

/* ── the send loop ─────────────────────────────────────────────────── */

/** Serial and jittered on purpose: one recipient at a time, never parallel. */
export async function broadcast(sock, chat, list, payload) {
  const targets = list.targets.slice(0, Math.min(MAX_PER_SEND, ANNOUNCE.maxRecipients))
  let sent = 0
  const failed = []

  for (const [i, t] of targets.entries()) {
    try {
      await sock.sendMessage(t.jid, payload)
      sent += 1
      logger.info({ list: list.name, to: t.jid, i: i + 1, of: targets.length }, 'broadcast sent')
    } catch (err) {
      failed.push(`${t.jid.split('@')[0]}: ${String(err.message ?? err).slice(0, 60)}`)
      logger.warn({ to: t.jid, err: err?.message }, 'broadcast target failed')
    }

    if (i < targets.length - 1) {
      await sleep(INTER_RECIPIENT_MS + Math.floor(Math.random() * LIMITS.maxSendDelayMs))
    }
  }

  return { sent, failed, total: targets.length, truncated: list.targets.length > targets.length }
}

export { MAX_PER_SEND, pending }