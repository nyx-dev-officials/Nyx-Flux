import fs from 'node:fs'
import { commands } from './commands.js'
import { isOwner } from './owner.js'
import { buildCategoryMenu, buildMenu, isCategory, resolveTap } from './menu.js'
import { runGuards } from './hooks.js'
import { isRemote, sendBrandedPost } from './media.js'
import { LIMITS } from './limits.js'
import { aiModeGate, isAiMode, shouldRespond } from './aimode.js'
import { routeIntent } from './router.js'
import { config } from '../config.js'
import { tidy } from './util.js'
import { createProgress, PROGRESS_TITLES, stagesFor } from '../utils/progress.js'
import { logger } from '../utils/logger.js'

/** Global prefix — `flux`, any case. */
const PREFIX_RE = /^\s*flux\b/i

/**
 * Every text reply carries this tag: the #1 anti-loop guard.
 *
 * It used to be prepended to outbound text as well, which meant the guard had
 * to survive reading its own messages back. It no longer appears in output —
 * replies are plain answers, with no name stamped on them — so the guard is
 * `key.fromMe`, which is both exact and invisible.
 */
const TAG = '[flux]'

/** True when the message came from this bot. The real loop guard. */
const isSelf = (msg) => Boolean(msg?.key?.fromMe)

/** Chats the bot never answers in. */
const JUNK_JIDS = new Set([
  'status@broadcast',
  '@broadcast',
  'call@broadcast',
  'newsletter',
])

const lastReplyAt = new Map()

/** Serializes all sends so replies can never burst out in parallel. */
let sendChain = Promise.resolve()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pick = (min, max) => min + Math.floor(Math.random() * (max - min))

function extractText(message) {
  return (
    message?.conversation ??
    message?.extendedTextMessage?.text ??
    message?.imageMessage?.caption ??
    message?.videoMessage?.caption ??
    null
  )
}

/** True when this message is the bot's own outbound menu/list. */
function isOwnListEcho(msg) {
  return Boolean(msg?.key?.fromMe && msg?.message?.listMessage)
}

/**
 * One at a time, human-paced, quoting the message that triggered it.
 * Falls back to an unquoted send if the client rejects the context.
 */
function queuedSend(sock, jid, content, quoteKey) {
  // No tag in the output. The bot signs nothing; it just answers.
  const payload =
    typeof content === 'string' ? { text: tidy(content) } : content

  // branded post: text replies carry the looping clip + a link card
  if (config.brandMedia && typeof content === 'string' && payload.text) {
    // A URL is not on disk, so existsSync would always say no and the media
    // would silently never attach — leaving a text message whose only visual is
    // a card, which is exactly what mobile clients refuse to render.
    const source = config.brandFile
    const media = isRemote(source) ? source : fs.existsSync(source) ? source : null
    sendChain = sendChain
      .then(async () => {
        await sleep(pick(LIMITS.minSendDelayMs, LIMITS.maxSendDelayMs))
        await sendBrandedPost(sock, jid, payload.text, {
          media,
          title: config.brandTitle,
          url: config.brandUrl,
          body: content.slice(0, 200),
          quote: quoteKey,
        })
      })
      .catch((err) => {
        logger.warn({ jid, err: err?.message }, 'branded send failed, retrying plain')
        return sock.sendMessage(jid, payload).catch(() => {})
      })
    return sendChain
  }

  const quotable = Boolean(quoteKey) && !payload.listMessage

  sendChain = sendChain
    .then(async () => {
      await sleep(pick(LIMITS.minSendDelayMs, LIMITS.maxSendDelayMs))
      if (quotable) {
        try {
          await sock.sendMessage(jid, {
            ...payload,
            contextInfo: { key: quoteKey },
          })
          return
        } catch {
          /* client refused the quote — send it plain instead */
        }
      }
      await sock.sendMessage(jid, payload)
    })
    .catch((err) => {
      logger.warn({ jid, err: err?.message }, 'reply send failed')
    })
  return sendChain
}

/** Entry point wired to Baileys' `messages.upsert` event. */
export async function handleUpsert(sock, { messages, type }) {
  if (type !== 'notify' || !Array.isArray(messages)) return

  for (const msg of messages) {
    try {
      await maybeReply(sock, msg)
    } catch (err) {
      logger.error({ err: err?.message }, 'command dispatch failed')
    }
  }
}

async function maybeReply(sock, msg) {
  const jid = msg?.key?.remoteJid
  if (!jid || JUNK_JIDS.has(jid)) return
  if (isOwnListEcho(msg)) return

  // group guards run first and may consume the message entirely
  if (await runGuards(sock, msg)) return

  const tap = resolveTap(msg)
  const text = tap ? null : extractText(msg.message)

  // Loop guard: never react to our own messages.
  if (isSelf(msg)) return

  if (!tap) {
    if (!text) return
    // Legacy guard, kept so a message sent by an older build is still ignored.
    if (text.startsWith(TAG)) return

    // explicit prefix always wins
    if (PREFIX_RE.test(text)) return runCommand(sock, msg, jid, text)

    // otherwise: AI mode turns plain speech into actions
    if (isAiMode(jid)) return runAiMode(sock, msg, jid, text)
  }

  if (tap) return runCommand(sock, msg, jid, null, tap)
}

/** Normal `flux <cmd>` path (and menu taps). */
async function runCommand(sock, msg, jid, text, tap) {
  const parts = text ? text.trim().split(/\s+/) : []
  const raw = tap ?? parts[1]
  const name = String(raw ?? '').toLowerCase()

  const gate = tap ? LIMITS.tapCooldownMs : LIMITS.textCooldownMs
  const now = Date.now()
  if (now - (lastReplyAt.get(jid) ?? 0) < gate) return
  lastReplyAt.set(jid, now)

  const quoteKey = msg.key

  // bare "flux" (or a category id) opens the menu instead of dumping text
  if (!name || name === 'menu' || isCategory(name)) {
    await dispatch(sock, msg, jid, commands.menu, [name === 'menu' ? (parts[2] ?? '') : name], quoteKey)
    return
  }

  const command = commands[name]

  if (!command) {
    // unknown word → point at the menu, don't lecture in a wall of text
    await dispatch(sock, msg, jid, commands.menu, [], quoteKey)
    return
  }

  if (command.ownerOnly && !isOwner(jid)) {
    await queuedSend(sock, jid, 'that command is owner-only.', quoteKey)
    return
  }

  await dispatch(sock, msg, jid, command, parts.slice(2), quoteKey, name)
}

/**
 * AI mode: no prefix. Route the sentence to a generator, or fall through to
 * plain conversation. Has its own slower cadence so a chatty group can't turn
 * the bot into a spammer.
 */
async function runAiMode(sock, msg, jid, text) {
  // Speak up when addressed, stay quiet otherwise. In a group this is what
  // keeps the bot from answering every line of a conversation.
  const verdict = shouldRespond({ msg, chat: jid, ourJid: sock.user?.id })
  if (!verdict.answer) {
    logger.debug({ jid, why: verdict.why }, 'ai mode: staying quiet')
    return
  }

  const blocked = aiModeGate(jid)
  if (blocked) return

  lastReplyAt.set(jid, Date.now())
  const { command, args } = routeIntent(text)
  logger.info({ jid, route: command }, 'ai mode')

  await dispatch(sock, msg, jid, commands[command], args, msg.key, command)
}

async function dispatch(sock, msg, jid, command, args, quoteKey, name) {
  if (!command) return

  try {
    // slow commands get an in-chat bar that ends with the real result
    const titleOf = name ? PROGRESS_TITLES[name] : null
    if (titleOf) {
      const bar = await createProgress(sock, jid, {
        title: titleOf(args ?? []),
        stages: stagesFor(name),
        quote: quoteKey,
      }).start()

      const stages = stagesFor(name)
      let step = 1
      const tick = setInterval(() => {
        if (step < stages.length) bar.step(step++)
      }, 900)

      try {
        await command.run({ sock, msg, jid, chat: jid, args })
        clearInterval(tick)
        await bar.finish('done')
        return
      } catch (err) {
        clearInterval(tick)
        await bar.finish(`⚠️ ${String(err.message ?? err).slice(0, 200)}`)
        return
      }
    }

    const body = await command.run({ sock, msg, jid, chat: jid, args })

    if (body === null || body === undefined) return
    if (typeof body === 'object') {
      await queuedSend(sock, jid, body)
    } else {
      await queuedSend(sock, jid, String(body), quoteKey)
    }
  } catch (err) {
    logger.warn({ jid, err: err?.message }, 'command failed')
    await queuedSend(
      sock,
      jid,
      `⚠️ ${String(err.message ?? 'something broke').slice(0, 220)}`,
      quoteKey,
    )
  }
}