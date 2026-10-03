/**
 * Socket status store. Kept separate from connection.js on purpose:
 * commands.js reads it, and connection.js owns the socket — importing
 * connection.js from commands.js would create an import cycle.
 */

let connectedAt = 0
let lastError = null
let attempts = 0

const fmt = (ms) => {
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

export const setConnected = () => {
  connectedAt = Date.now()
  lastError = null
}

export const setDisconnected = (name) => {
  lastError = name ?? 'unknown'
}

export const setAttempts = (n) => {
  attempts = n
}

export function getStatus() {
  return {
    connected: connectedAt > 0,
    connectedFor: connectedAt > 0 ? fmt(Date.now() - connectedAt) : '—',
    attempts,
    lastError,
  }
}
