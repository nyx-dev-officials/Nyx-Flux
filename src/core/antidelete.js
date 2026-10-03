import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from '../config.js'
import { logger } from '../utils/logger.js'

/**
 * Module 2 — Infinite anti-delete cache.
 *
 * Every message the bot sees is written to a local SQLite file keyed by its
 * message id. When someone revokes a message (protocolMessage type 0), the
 * content is still in the cache and can be read back with `flux cache`.
 *
 * Deliberate choices:
 *  - local only, nothing is ever re-sent unless AUTORESTORE=1
 *  - capped table size so it can't grow without bound
 */

const DIR = path.join('data')
const FILE = path.join(DIR, 'flux-cache.db')
const MAX_ROWS = config.antiDeleteMax ?? 20_000

let db = null

function open() {
  if (db) return db
  fs.mkdirSync(DIR, { recursive: true })
  db = new DatabaseSync(FILE)
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id        TEXT PRIMARY KEY,
      chat      TEXT NOT NULL,
      sender    TEXT,
      ts        INTEGER,
      kind      TEXT,
      body      TEXT,
      mediaUrl  TEXT,
      revoked   INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_chat ON messages(chat, ts);
    CREATE INDEX IF NOT EXISTS idx_revoked ON messages(revoked, ts);
  `)
  return db
}

const pickBody = (message = {}) =>
  message.conversation ??
  message.extendedTextMessage?.text ??
  message.imageMessage?.caption ??
  message.videoMessage?.caption ??
  message.buttonsResponseMessage?.selectedButtonId ??
  null

const pickMedia = (message = {}) =>
  message.imageMessage?.url ??
  message.videoMessage?.url ??
  message.audioMessage?.url ??
  message.stickerMessage?.url ??
  null

const pickKind = (message = {}) =>
  Object.keys(message)[0] ?? 'unknown'

/** Call on every inbound message. Cheap, idempotent (INSERT OR REPLACE). */
export function rememberMessage(msg) {
  try {
    const { id, remoteJid, participant, fromMe, timestamp } = msg.key ?? {}
    if (!id || !remoteJid) return

    open()
      .prepare(
        `INSERT OR REPLACE INTO messages (id, chat, sender, ts, kind, body, mediaUrl)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        remoteJid,
        participant ?? (fromMe ? 'me' : null),
        Number(timestamp ?? Date.now() / 1000),
        pickKind(msg.message),
        pickBody(msg.message),
        pickMedia(msg.message),
      )
  } catch (err) {
    logger.warn({ err: err?.message }, 'cache write failed')
  }
}

/** Returns the recovered row, or null. Called on revoke. */
export function recoverMessage(messageId) {
  try {
    const row = open()
      .prepare('SELECT * FROM messages WHERE id = ?')
      .get(messageId)
    if (!row) return null

    open()
      .prepare('UPDATE messages SET revoked = 1 WHERE id = ?')
      .run(messageId)
    return row
  } catch (err) {
    logger.warn({ err: err?.message }, 'cache read failed')
    return null
  }
}

/** `flux cache` — latest / by id / all revokes in this chat. */
export function listCache({ chat, id, revokesOnly = false, limit = 10 } = {}) {
  const db = open()
  if (id) {
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id)
    return row ? [row] : []
  }
  if (revokesOnly) {
    return chat
      ? db.prepare('SELECT * FROM messages WHERE revoked = 1 AND chat = ? ORDER BY ts DESC LIMIT ?').all(chat, limit)
      : db.prepare('SELECT * FROM messages WHERE revoked = 1 ORDER BY ts DESC LIMIT ?').all(limit)
  }
  return chat
    ? db.prepare('SELECT * FROM messages WHERE chat = ? ORDER BY ts DESC LIMIT ?').all(chat, limit)
    : db.prepare('SELECT * FROM messages ORDER BY ts DESC LIMIT ?').all(limit)
}

export function cacheStats() {
  const db = open()
  const total = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n
  const revoked = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE revoked = 1').get().n
  return { total, revoked }
}

/** Trim oldest rows so the cache can't grow forever. */
export function pruneCache() {
  try {
    open()
      .prepare(
        `DELETE FROM messages WHERE id IN (
           SELECT id FROM messages ORDER BY ts DESC LIMIT -1 OFFSET ?
         )`,
      )
      .run(MAX_ROWS)
  } catch {
    /* pruning is best-effort */
  }
}