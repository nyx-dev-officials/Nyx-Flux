import fs from 'node:fs'
import path from 'node:path'

/** Tiny JSON store — one note per chat. No DB needed for this scale. */

const FILE = path.join('data', 'notes.json')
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

export function getNote(chat) {
  return load()[chat] ?? null
}

export function setNote(chat, text) {
  load()[chat] = { text, at: new Date().toISOString() }
  persist()
}

export function clearNote(chat) {
  const db = load()
  if (!db[chat]) return false
  delete db[chat]
  persist()
  return true
}
