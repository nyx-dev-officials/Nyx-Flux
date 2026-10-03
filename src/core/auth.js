import fs from 'node:fs'
import path from 'node:path'
import { useMultiFileAuthState } from '@whiskeysockets/baileys'
import { config } from '../config.js'

let lockPath = null

/** Multi-file auth state — Baileys reads/writes creds + keys under sessionDir. */
export async function loadAuthState() {
  fs.mkdirSync(config.sessionDir, { recursive: true })
  return useMultiFileAuthState(config.sessionDir)
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM' // exists, owned by someone else → assume alive
  }
}

/**
 * One process per session, ever. Two sockets sharing one session churn the
 * login handshake and look exactly like the anomaly WA's anti-abuse watches
 * for — so a second instance is refused with a clear message instead.
 */
export function acquireInstanceLock() {
  fs.mkdirSync(config.sessionDir, { recursive: true })
  lockPath = path.join(config.sessionDir, 'instance.lock')

  const claim = () => fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' })

  try {
    claim()
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    const pid = Number.parseInt(fs.readFileSync(lockPath, 'utf8'), 10)
    if (Number.isInteger(pid) && pidAlive(pid)) {
      throw new Error(
        `This session is already in use by another Nox Bot instance (pid ${pid}). ` +
          'Stop it first — two clients on one session is how accounts get flagged.',
      )
    }
    fs.rmSync(lockPath, { force: true }) // stale lock left by a crash
    claim()
  }

  process.once('exit', () => {
    try {
      fs.rmSync(lockPath, { force: true })
    } catch {
      /* best effort */
    }
  })
}

/** Remove the whole local session (used by logout and dead-session recovery). */
export function wipeSession() {
  fs.rmSync(config.sessionDir, { recursive: true, force: true })
}
