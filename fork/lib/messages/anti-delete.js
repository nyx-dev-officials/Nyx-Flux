import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { proto } from '@whiskeysockets/baileys'
import { log } from '../log.js'

/**
 * MODULE 2 — INFINITE ANTI-DELETE CACHE
 *
 * Every inbound message is written to a local SQLite cache as it arrives. When
 * someone deletes a message, WhatsApp only sends us the key and a REVOKE
 * protocol stub — the content is gone from the client. The cache still has it,
 * so the content is retrievable (and can optionally be re-posted).
 *
 * Uses node:sqlite (built into Node 22.5+), so there is no native dependency
 * to compile and no database server to run.
 *
 * Tables:
 *   messages(id PK, chat, sender, ts, body, media_kind, revoked_at)
 */

const REVOKE = proto.Message.ProtocolMessage.Type.REVOKE

let db = null
let stmt = null
let installed = false

const textOf = (m) =>
  m?.conversation ??
  m?.extendedTextMessage?.text ??
  m?.imageMessage?.caption ??
  m?.videoMessage?.caption ??
  m?.ephemeralMessage?.message?.conversation ??
  null

const mediaKind = (m) =>
  Object.keys(m ?? {}).find((k) =>
    ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage'].includes(k),
  ) ?? null

export function openCache(file = 'data/flux-cache.db') {
  if (db) return db
  const full = path.isAbsolute(file) ? file : path.join(process.cwd(), file)
  db = new DatabaseSync(full)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id         TEXT PRIMARY KEY,
      chat       TEXT NOT NULL,
      sender     TEXT,
      ts         INTEGER NOT NULL,
      body       TEXT,
      media_kind TEXT,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_chat_ts ON messages(chat, ts DESC);
  `)
  stmt = db.prepare(
    `INSERT INTO messages (id, chat, sender, ts, body, media_kind, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET body = excluded.body`,
  )
  return db
}

function remember(m) {
  if (!db) return
  const id = m?.key?.id
  const chat = m?.key?.remoteJid
  if (!id || !chat) return
  // SQLite can't bind booleans/undefined — normalise to string|null
  const sender = m.key.participant
    ? String(m.key.participant)
    : m.key.fromMe
      ? 'me'
      : null
  try {
    stmt.run(
      id,
      String(chat),
      sender,
      Math.floor(Number(m.messageTimestamp ?? Date.now() / 1000)),
      textOf(m.message) ?? null,
      mediaKind(m.message),
    )
  } catch (err) {
    log(`anti-delete: write failed — ${err.message}`)
  }
}

function markRevoked(id) {
  if (!db) return null
  try {
    db.prepare('UPDATE messages SET revoked_at = ? WHERE id = ?').run(Date.now(), id)
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) ?? null
  } catch {
    return null
  }
}

export function installAntiDelete(sock, { file = 'data/flux-cache.db', onRevoke } = {}) {
  if (installed) return false
  openCache(file)
  installed = true

  // capture on arrival
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages ?? []) remember(m)
  })

  // capture the delete event itself
  sock.ev.on('messages.update', (updates) => {
    for (const u of updates ?? []) {
      const type = u?.update?.protocolMessage?.type
      if (type !== REVOKE) continue
      const id = u.key?.id
      const row = markRevoked(id)
      if (!row) continue
      log(`anti-delete: revoke captured for ${id}`)
      onRevoke?.(row, sock)
    }
  })

  // group/system revokes arrive through appState patches too
  sock.ev.on('message-receipt.update', () => {})

  return true
}

/* ── query helpers, used by `flux cache` ─────────────────────────────── */

export function latest(chatId, limit = 10) {
  if (!db) return []
  return db
    .prepare('SELECT * FROM messages WHERE chat = ? ORDER BY ts DESC LIMIT ?')
    .all(chatId, limit)
}

export function byId(id) {
  if (!db) return null
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) ?? null
}

export function revoked(limit = 20) {
  if (!db) return []
  return db
    .prepare('SELECT * FROM messages WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC LIMIT ?')
    .all(limit)
}

export function stats() {
  if (!db) return { messages: 0, revoked: 0 }
  const a = db.prepare('SELECT COUNT(*) AS n FROM messages').get()
  const b = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE revoked_at IS NOT NULL').get()
  return { messages: a.n, revoked: b.n }
}