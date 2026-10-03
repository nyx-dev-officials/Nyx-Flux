import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
} from 'nyx-baileys'
import qrcode from 'qrcode-terminal'
import { config } from '../config.js'
import { loadAuthState, wipeSession } from './auth.js'
import { handleUpsert } from './handler.js'
import { onParticipantsUpdate } from './hooks.js'
import { installAll } from '../../fork/lib/index.js'
import { setAttempts, setConnected, setDisconnected } from './status.js'
import { baileysLogger, logger } from '../utils/logger.js'

let sock = null
let restartTimer = null
let attempts = 0
let pairingRequested = false
let replacedStrikes = 0
let lastReplacedAt = 0
let pairingPhone = ''

/** Boot (or reboot) the socket. Safe to call again after a close. */
export async function startBot(auth) {
  // Must run before the socket exists: it wraps the login-node encoder, and the
  // login node is built and encrypted the moment the socket connects.
  if (process.env.LID_MIGRATED === '1') {
    const { patchLidMigration } = await import('./device-identity.js')
    const result = patchLidMigration(true)
    logger.info({ applied: result.applied }, 'lidDbMigrated forced to true')
  }

  const { state, saveCreds } = await loadAuthState()

  let version
  try {
    ;({ version } = await fetchLatestBaileysVersion())
  } catch {
    version = undefined // fall back to Baileys' bundled WhatsApp web version
  }

  sock = makeWASocket({
    ...(Array.isArray(version) ? { version } : {}),
    auth: state,
    logger: baileysLogger,
    // Same client fingerprint as WhatsApp on desktop Chrome — the least
    // anomalous thing we can present to WA's servers.
    browser: Browsers.windows('Chrome'),
    // Discreet presence + no bulk history pull on first connect.
    markOnlineOnConnect: false,
    syncFullHistory: false,
  })

  // honour the terminal choice: QR, or pairing code for this number
  pairingPhone = auth?.phone ?? config.pairingNumber
  pairingRequested = false

  sock.ev.on('creds.update', saveCreds)

  // Ultra-Light Baileys stealth layer — 5 modules installed on the live socket
  installAll(sock, { file: 'data/flux-cache.db' })
  sock.ev.on('groups.participants.update', (event) => {
    onParticipantsUpdate(sock, event).catch((err) =>
      logger.error({ err: err?.message }, 'participants hook failed'),
    )
  })
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    handleUpsert(sock, { messages, type }).catch((err) =>
      logger.error({ err: err?.message }, 'messages.upsert handler failed'),
    )
  })
  sock.ev.on('connection.update', (update) => {
    handleUpdate(update, state).catch((err) =>
      logger.error({ err: err?.message }, 'connection.update handler failed'),
    )
  })

  return sock
}

async function handleUpdate(update, state) {
  const { qr, connection, lastDisconnect } = update

  if (qr && !state.creds.registered) {
    await presentPairing(qr)
  }

  if (connection === 'open') {
    attempts = 0
    pairingRequested = false
    clearRestart()
    setConnected()
    setAttempts(0)
    logger.info(
      { jid: sock?.user?.id ?? 'unknown' },
      'linked to WhatsApp — session saved. FLUX is up.',
    )
  }

  if (connection === 'close') {
    await handleClose(lastDisconnect)
  }
}

async function presentPairing(qr) {
  if (pairingPhone) {
    if (pairingRequested) return
    pairingRequested = true
    try {
      const code = await sock.requestPairingCode(pairingPhone)
      printPairingCode(code)
      return
    } catch (err) {
      pairingRequested = false
      logger.warn(
        { err: err?.message },
        'pairing-code request failed — falling back to QR',
      )
    }
  }
  printQr(qr)
}

function printQr(qr) {
  console.log('\n  Link it like this: WhatsApp Business → Linked devices → Link a device\n')
  qrcode.generate(qr, { small: true })
  console.log('  Waiting for your phone to confirm… (the QR refreshes on its own)\n')
}

function printPairingCode(code) {
  const pretty = code.match(/.{1,4}/g)?.join('-') ?? code
  console.log('\n  ┌─────────────────────────────────────────────────┐')
  console.log(`  │  Pairing code:  ${pretty.padEnd(33)}│`)
  console.log('  └─────────────────────────────────────────────────┘')
  console.log('  On your phone: WhatsApp Business → Settings →')
  console.log('  Linked devices → Link with phone number → type the code.\n')
}

/**
 * Kill the dead socket completely before anyone starts a new one.
 * Without this, Baileys' old socket keeps reconnecting on its own while our
 * timer spawns a second one — two live sockets on one session make WhatsApp
 * report `conflict / replaced` (440) forever.
 */
function teardownSocket() {
  try {
    sock?.ev?.removeAllListeners?.()
  } catch {
    /* best effort */
  }
  try {
    sock?.ws?.terminate?.()
  } catch {
    /* best effort */
  }
  sock = null
}

async function handleClose(lastDisconnect) {
  const code =
    lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode
  const name = Number.isInteger(code) ? DisconnectReason[code] ?? `code ${code}` : 'unknown'

  logger.warn({ code: code ?? null }, `connection closed (${name})`)
  setDisconnected(name)

  teardownSocket()

  if (
    code === DisconnectReason.loggedOut ||
    code === DisconnectReason.badSession
  ) {
    wipeSession()
    logger.error(
      'WhatsApp reports this session as gone — local session wiped. Run `npm start` to pair again.',
    )
    process.exit(1)
  }

  if (code === DisconnectReason.connectionReplaced) {
    const now = Date.now()
    // A 440 that repeats within a minute means something else is fighting for
    // this session. Retrying fast would look like abuse, so we stop instead.
    replacedStrikes = now - lastReplacedAt < 60_000 ? replacedStrikes + 1 : 1
    lastReplacedAt = now
    if (replacedStrikes >= 2) {
      logger.error(
        'another client keeps taking over this session (440 twice in a minute). ' +
          'Close other linked devices / WhatsApp Web on this number, then run `npm start`.',
      )
      process.exit(1)
    }
  } else {
    replacedStrikes = 0
  }

  scheduleRestart(code === DisconnectReason.connectionReplaced)
}

/**
 * Exponential backoff with jitter: reconnect like a client that lost
 * signal, not like a script hammering the servers.
 */
function scheduleRestart(slow = false) {
  if (restartTimer) return
  attempts += 1
  const base = slow ? 5_000 : config.reconnect.baseMs
  const exp = Math.min(config.reconnect.maxMs, base * 2 ** (attempts - 1))
  const delay = exp + Math.floor(Math.random() * config.reconnect.jitterMs)

  logger.info({ attempt: attempts, inMs: delay }, 'reconnecting…')
  setAttempts(attempts)

  restartTimer = setTimeout(async () => {
    restartTimer = null
    try {
      await startBot()
    } catch (err) {
      logger.error({ err: err?.message }, 'restart failed')
      scheduleRestart()
    }
  }, delay)
}

function clearRestart() {
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
}
