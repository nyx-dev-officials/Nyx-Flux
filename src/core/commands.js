import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { isJidGroup } from '@whiskeysockets/baileys'
import { config } from '../config.js'
import { owners } from './owner.js'
import { clearNote, getNote, setNote } from './store.js'
import { buildCategoryMenu, buildMenu } from './menu.js'
import { rule, stamp, tidy } from './util.js'
import { createProgress, STAGES } from '../utils/progress.js'
import { LIMITS, secs } from './limits.js'
import { perf } from './perf.js'
import { getStatus } from './status.js'
import {
  GUARD_KEYS,
  groupSettings,
  setGroupSetting,
} from './hooks.js'
import {
  ctaCopy,
  ctaUrl,
  quickReply,
  sendHydrated,
  sendNativeFlow,
} from './wa.js'
import {
  aiConfigured,
  chat,
  clearMemory,
  historyFor,
  image,
  jsonPrompt,
  NOX_SYSTEM,
  speech,
  summarizeUrl,
  transcribe,
  video,
} from './ai.js'
import { aiModeLimits, isAiMode, setAiMode } from './aimode.js'
import { renderDocx, renderPdf, renderPptx, slug } from './render.js'
import { sendAdReply, sendAlbum, sendHeaderCard, sendViewOnce } from './media.js'

const HEADER_BANNER = 'assets/nyx-banner.png'
const CLIP = 'assets/videos/nox-clip.mp4'
import {
  addToWhitelist,
  cacheLatest,
  cacheRevoked,
  state as stealthState,
  whitelist as blueTickWhitelist,
} from '../../fork/lib/index.js'
import {
  addTarget as broadcastAdd,
  broadcast as bcBroadcast,
  buildPayload as bcBuild,
  checkConfirm as bcCheckConfirm,
  confirmKey as bcConfirmKey,
  deleteList as broadcastDelete,
  getList as broadcastGet,
  listNames as broadcastNames,
  pending as bcPending,
  removeTarget as broadcastRemove,
  stats as broadcastStats,
} from './broadcast.js'
import {
  forwardingMeta,
  quotedMessage,
  repostable,
  SUPPORTED_METADATA,
  UNSUPPORTED_METADATA,
} from './meta.js'
import { announceGate, announcementLimits } from './broadcast.js'
import {
  renderBanner,
  renderHd,
  renderHtml,
  renderQr,
  renderSticker,
  renderTextCard,
  renderXlsx,
} from './render2.js'

const require = createRequire(import.meta.url)
const baileysVersion = require('@whiskeysockets/baileys/package.json').version

const BOOT = Date.now()

export function uptime() {
  const s = Math.floor((Date.now() - BOOT) / 1000)
  const d = Math.floor(s / 86_400)
  const h = Math.floor((s % 86_400) / 3_600)
  const m = Math.floor((s % 3_600) / 60)
  if (d) return `${d}d ${h}h ${m}m`
  if (h) return `${h}h ${m}m`
  if (m) return `${m}m ${s % 60}s`
  return `${s}s`
}

/** Run a long command behind an in-chat progress bar. */
async function withProgress(sock, jid, quote, { title, stages }, work) {
  let progress
  try {
    progress = await createProgress(sock, jid, { title, stages, quote }).start()
  } catch {
    return work() // no bar, still get the result
  }

  const stages_ = stages
  let step = 1
  const advance = () => {
    if (step < stages_.length) progress.step(step++)
  }

  const timer = setInterval(advance, 900)
  try {
    const result = await work()
    clearInterval(timer)
    await progress.finish(result ?? 'done')
    return null // already delivered via the progress message
  } catch (err) {
    clearInterval(timer)
    await progress.finish(`⚠️ ${String(err.message ?? err).slice(0, 200)}`)
    return null
  }
}

const sessionLinked = () =>
  fs.existsSync(path.join(config.sessionDir, 'creds.json'))

const pathBasename = (p) => String(p ?? '').split(/[\\/]/).pop()


/** Minimal maths evaluator — shunting-yard, no eval() anywhere near a chat. */
function calculate(input) {
  const tokens = input.match(/\d+\.?\d*|[()+\-*/%^]/g) ?? []
  if (!tokens.length) return null

  const prec = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3 }
  const out = []
  const ops = []
  let prev = null

  const apply = () => {
    const b = out.pop()
    const a = out.pop()
    const op = ops.pop()
    if (a === undefined || b === undefined) throw new Error('bad expression')
    out.push(
      op === '+' ? a + b
      : op === '-' ? a - b
      : op === '*' ? a * b
      : op === '/' ? a / b
      : op === '%' ? a % b
      : a ** b,
    )
  }

  for (const t of tokens) {
    if (/^\d/.test(t)) {
      out.push(Number(t))
    } else if (t === '(') {
      ops.push(t)
    } else if (t === ')') {
      while (ops.length && ops.at(-1) !== '(') apply()
      ops.pop()
    } else {
      // unary minus at the start or right after another operator
      if (t === '-' && (prev === null || prev in prec || prev === '(')) {
        out.push(0)
      }
      while (ops.length && ops.at(-1) !== '(' && prec[ops.at(-1)] >= prec[t]) apply()
      ops.push(t)
    }
    prev = t
  }
  while (ops.length) apply()

  const result = out.pop()
  return Number.isFinite(result) ? Math.round(result * 1e6) / 1e6 : null
}

const QUOTES = [
  'Simplicity is the soul of efficiency. — Austin Freeman',
  'It always seems impossible until it is done. — Nelson Mandela',
  'The best way out is always through. — Robert Frost',
  'Done is better than perfect. — Sheryl Sandberg',
  'Discipline is choosing between what you want now and what you want most. — Abraham Lincoln',
]

/**
 * Command registry. Keys are lowercase; lookup is case-insensitive.
 * `run` returns reply text, a raw message object (menu), or nothing when it
 * already sent its own payload (buttons/quick replies).
 */
export const commands = {
  tts: {
    usage: 'nox tts <text>',
    description: 'text → voice note',
    async run({ sock, jid, args, quote }) {
      const text = args.join(' ').trim()
      if (!text) return 'usage: `nox tts <text>`'

      const { buffer } = await speech(text)
      await sock.sendMessage(jid, {
        audio: buffer,
        mimetype: 'audio/mpeg',
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  music: {
    usage: 'nox music <prompt>',
    description: 'AI-generated music clip',
    async run({ sock, jid, args, quote }) {
      const prompt = args.join(' ').trim()
      if (!prompt) return 'usage: `nox music <prompt>`'

      const { buffer } = await speech(prompt, { voice: 'alloy' })
      await sock.sendMessage(jid, {
        audio: buffer,
        mimetype: 'audio/mpeg',
        caption: `🎵 ${prompt.slice(0, 150)}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  transcribe: {
    usage: 'nox transcribe',
    description: 'reply to a voice note → text',
    async run({ sock, jid, msg }) {
      const audio = msg?.message?.audioMessage
      if (!audio) return 'reply to a voice note with `nox transcribe`'

      const buffer = await sock.downloadMediaMessage(
        audio,
        'buffer',
        {},
        { reuploadRequest: sock.waUploadToServer },
      )
      const text = await transcribe(buffer, audio.mimetype ?? 'audio/ogg')
      return text || 'nothing detected.'
    },
  },

  xlsx: {
    usage: 'nox xlsx <topic>',
    description: 'AI-written spreadsheet',
    async run({ sock, jid, args, quote }) {
      const topic = args.join(' ').trim()
      if (!topic) return 'usage: `nox xlsx <topic>`'

      const data = await jsonPrompt(
        jid,
        `Build a small data table about: ${topic}`,
        { title: topic, rows: [['Column', 'Value']] },
        'Reply with ONLY json: {"title":"...","rows":[["a","b"],["c","d"]]} — 6-10 rows, first row is the header.',
      )

      const buffer = renderXlsx(data.title ?? topic, data.rows ?? [])
      await sock.sendMessage(jid, {
        document: buffer,
        fileName: `${slug(topic)}.xlsx`,
        mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        caption: `📊 ${data.title ?? topic}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  html: {
    usage: 'nox html <topic>',
    description: 'AI-written HTML page',
    async run({ sock, jid, args, quote }) {
      const topic = args.join(' ').trim()
      if (!topic) return 'usage: `nox html <topic>`'

      const data = await jsonPrompt(
        jid,
        `Write an article about: ${topic}`,
        { title: topic, sections: [{ heading: '', body: topic }] },
        'Reply with ONLY json: {"title":"...","sections":[{"heading":"...","body":"..."}]} with 3-5 sections.',
      )

      const buffer = renderHtml(data.title ?? topic, data.sections ?? [])
      await sock.sendMessage(jid, {
        document: buffer,
        fileName: `${slug(topic)}.html`,
        mimetype: 'text/html',
        caption: `🌐 ${data.title ?? topic}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  qr: {
    usage: 'nox qr <text>',
    description: 'QR code image',
    async run({ sock, jid, args, quote }) {
      const text = args.join(' ').trim()
      if (!text) return 'usage: `nox qr <text>`'

      const buffer = await renderQr(text)
      await sock.sendMessage(jid, {
        image: buffer,
        caption: `▣ ${text.slice(0, 150)}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  sticker: {
    usage: 'nox sticker <text>',
    description: 'text → WhatsApp sticker',
    async run({ sock, jid, args, quote }) {
      const text = args.join(' ').trim()
      if (!text) return 'usage: `nox sticker <text>`'

      const card = await renderTextCard(text)
      const buffer = await renderSticker(card)
      await sock.sendMessage(jid, {
        sticker: buffer,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  hd: {
    usage: 'nox hd',
    description: 'upscale the image you replied to',
    async run({ sock, jid, msg, quote }) {
      const img = msg?.message?.imageMessage
      if (!img) return 'reply to an image with `nox hd`'

      const buffer = await sock.downloadMediaMessage(
        img,
        'buffer',
        {},
        { reuploadRequest: sock.waUploadToServer },
      )
      const out = await renderHd(buffer)
      await sock.sendMessage(jid, {
        image: out,
        caption: '🔍 upscaled',
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  poll: {
    usage: 'nox poll <question> | <a> | <b>',
    description: 'poll message',
    async run({ sock, jid, args, quote }) {
      const [question, ...options] = args.join(' ').split('|').map((s) => s.trim()).filter(Boolean)
      if (!question || options.length < 2) {
        return 'usage: `nox poll Pizza or sushi? | Pizza | Sushi`'
      }

      await sock.sendMessage(jid, {
        poll: {
          name: question,
          values: options.slice(0, 12),
          selectableCount: 1,
        },
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  vcard: {
    usage: 'nox vcard <name> <number>',
    description: 'contact card',
    async run({ sock, jid, args, quote }) {
      const [name, ...rest] = args
      const number = rest.join('').replace(/\D/g, '')
      if (!name || !number) return 'usage: `nox vcard Bian 628123456789`'

      await sock.sendMessage(jid, {
        contacts: {
          displayName: name,
          contacts: [{ displayName: name, phoneNumber: `+${number}` }],
        },
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  loc: {
    usage: 'nox loc <lat,lng> [name]',
    description: 'location pin',
    async run({ sock, jid, args, quote }) {
      const [coords, ...rest] = args
      const [lat, lng] = String(coords ?? '').split(',').map(Number)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return 'usage: `nox loc -6.2088,106.8456 Jakarta`'
      }

      await sock.sendMessage(jid, {
        location: { degreesLatitude: lat, degreesLongitude: lng, name: rest.join(' ') || 'here' },
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  summarize: {
    usage: 'nox summarize <url>',
    description: 'AI summary of any page',
    async run({ chat: chatJid, args }) {
      const url = args[0]
      if (!url) return 'usage: `nox summarize https://...`'
      if (!aiConfigured()) return 'AI is off — set OPENROUTER_API_KEY in .env'
      const summary = await summarizeUrl(chatJid, url)
      return `*${url}*\n${rule()}\n${summary.slice(0, 2_500)}`
    },
  },

  banner: {
    usage: 'nox banner <headline>',
    description: 'typographic banner image',
    async run({ sock, jid, args, quote }) {
      const headline = args.join(' ').trim()
      if (!headline) return 'usage: `nox banner Hello world`'

      const buffer = await renderBanner(headline.slice(0, 40), 'nox bot')
      await sock.sendMessage(jid, {
        image: buffer,
        caption: headline.slice(0, 200),
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  ai: {
    usage: 'nox ai [on|off] <question>',
    description: 'AI chat — or switch AI mode on/off',
    async run({ chat: chatJid, msg, args }) {
      const toggle = (args[0] ?? '').toLowerCase()

      if (toggle === 'on' || toggle === 'off') {
        const on = setAiMode(chatJid, toggle === 'on')
        const { cooldownSec, perHour } = aiModeLimits()
        return on
          ? `*AI mode ON*\n${rule()}\n◈ just type normally now — no prefix needed\n◈ i understand things like "make a pdf about X", "draw a sticker saying Y", "what is 17*23"\n◈ prefix commands (\`nox info\`) still work\n◈ limits: ${cooldownSec}s between replies, ${perHour}/hour\n\n🔓 \`nox ai off\` to close it`
          : '*AI mode OFF* — prefix mode only.'
      }

      const prompt = args.join(' ').trim()
      if (!prompt) return 'usage: `nox ai <question>`  ·  `nox ai on` to switch AI mode on'
      if (!aiConfigured()) return 'AI is off — set OPENROUTER_API_KEY in .env'

      const imageUrl = msg?.message?.imageMessage?.url ?? null
      const reply = await chat(chatJid, prompt, { imageUrl, system: NOX_SYSTEM })
      return reply.slice(0, 3_500)
    },
  },

  aiclear: {
    usage: 'nox aiclear',
    description: 'forget the AI conversation',
    run({ chat: chatJid }) {
      const cleared = clearMemory(chatJid)
      const modeOff = !isAiMode(chatJid)
      return cleared || modeOff
        ? 'AI memory cleared. AI mode is still ON — `nox ai off` to close it.'
        : 'nothing to clear.'
    },
  },

  img: {
    usage: 'nox img <prompt>',
    description: 'AI image (Pollinations)',
    async run({ sock, jid, args, quote }) {
      const prompt = args.join(' ').trim()
      if (!prompt) return 'usage: `nox img <prompt>`'

      const { buffer, mimetype } = await image(prompt)
      await sock.sendMessage(jid, {
        image: buffer,
        mimetype,
        caption: `🖼 ${prompt.slice(0, 200)}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  video: {
    usage: 'nox video <prompt>',
    description: 'AI video (needs Pollinations key)',
    async run({ sock, jid, args, quote }) {
      const prompt = args.join(' ').trim()
      if (!prompt) return 'usage: `nox video <prompt>`'

      const { buffer } = await video(prompt)
      await sock.sendMessage(jid, {
        video: buffer,
        caption: `🎬 ${prompt.slice(0, 200)}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  pdf: {
    usage: 'nox pdf <topic>',
    description: 'AI-written PDF document',
    async run({ sock, jid, args, quote }) {
      const topic = args.join(' ').trim()
      if (!topic) return 'usage: `nox pdf <topic>`'

      const data = await jsonPrompt(
        jid,
        `Write a short report about: ${topic}`,
        { title: topic, sections: [{ heading: '', body: topic }] },
        'Reply with ONLY json: {"title":"...","sections":[{"heading":"...","body":"..."}]} with 3-5 sections.',
      )

      const buffer = await renderPdf(data.title ?? topic, data.sections ?? [])
      await sock.sendMessage(jid, {
        document: buffer,
        fileName: `${slug(topic)}.pdf`,
        mimetype: 'application/pdf',
        caption: `📄 ${data.title ?? topic}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  doc: {
    usage: 'nox doc <topic>',
    description: 'AI-written DOCX document',
    async run({ sock, jid, args, quote }) {
      const topic = args.join(' ').trim()
      if (!topic) return 'usage: `nox doc <topic>`'

      const data = await jsonPrompt(
        jid,
        `Write a short document about: ${topic}`,
        { title: topic, sections: [{ heading: '', body: topic }] },
        'Reply with ONLY json: {"title":"...","sections":[{"heading":"...","body":"..."}]} with 3-5 sections.',
      )

      const buffer = await renderDocx(data.title ?? topic, data.sections ?? [])
      await sock.sendMessage(jid, {
        document: buffer,
        fileName: `${slug(topic)}.docx`,
        mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        caption: `📝 ${data.title ?? topic}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  slide: {
    usage: 'nox slide <topic>',
    description: 'AI-written slide deck (PPTX)',
    async run({ sock, jid, args, quote }) {
      const topic = args.join(' ').trim()
      if (!topic) return 'usage: `nox slide <topic>`'

      const data = await jsonPrompt(
        jid,
        `Make a presentation about: ${topic}`,
        { title: topic, slides: [{ title: topic, bullets: [topic] }] },
        'Reply with ONLY json: {"title":"...","slides":[{"title":"...","bullets":["...","..."]}]} with 5-7 slides, 3-4 short bullets each.',
      )

      const buffer = await renderPptx(data.title ?? topic, data.slides ?? [])
      await sock.sendMessage(jid, {
        document: buffer,
        fileName: `${slug(topic)}.pptx`,
        mimetype: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        caption: `📊 ${data.title ?? topic}`,
        ...(quote ? { contextInfo: { key: quote } } : {}),
      })
      return null
    },
  },

  aimodels: {
    usage: 'nox aimodels',
    description: 'AI status + free model options',
    run() {
      return [
        '*NOX BOT* — AI',
        rule,
        `◈ brain     ${config.aiModel}`,
        `◈ context   up to 1M tokens (free tier)`,
        `◈ key       ${aiConfigured() ? 'set' : 'MISSING — set OPENROUTER_API_KEY'}`,
        `◈ images    Pollinations ${config.pollinationsKey ? 'keyed' : 'free tier (rate-limited)'}`,
        `◈ video     ${config.pollinationsKey ? config.videoModel : 'needs POLLINATIONS_KEY'}`,
        '',
        `this chat: ${historyFor('x').length ? 'memory active' : 'memory starts on first use'}`,
      ].join('\n')
    },
  },

  list: {
    usage: 'nox list [add|del] …',
    description: 'saved recipient lists for broadcast',
    ownerOnly: true,
    run({ args }) {
      const [action, name, value, label] = args

      if (!action) {
        const s = broadcastStats()
        if (!s.lists) return 'no lists yet. add one: `nox list add clients 628123456789`'
        return [
          '*NOX BOT* — lists*',
          rule,
          ...broadcastNames().map((n) => {
            const l = broadcastGet(n)
            return `◈ *${n}* — ${l.targets.length} target(s)`
          }),
          '',
          `send: \`nox send @name <kind> <file|text> [caption]\``,
        ].join('\n')
      }

      if (action === 'add') {
        if (!name || !value) return 'usage: `nox list add <name> <number> [label]`'
        const { list, added } = broadcastAdd(name, value, label ?? '')
        return added
          ? `+${String(value).replace(/\D/g, '')} added to *${list.name}* (${list.targets.length} total)`
          : `already in *${list.name}*.`
      }

      if (action === 'del' || action === 'rm') {
        if (!name || !value) return 'usage: `nox list rm <name> <number>`'
        const removed = broadcastRemove(name, value)
        return removed ? `removed.` : 'was not in that list.'
      }

      if (action === 'delete') {
        if (!name) return 'usage: `nox list delete <name>`'
        return broadcastDelete(name) ? `*${name}* deleted.` : `no list called *${name}*.`
      }

      return 'actions: add · rm · delete'
    },
  },

  send: {
    usage: 'nox send @list <kind> <file|text> [caption]',
    description: 'paced broadcast to a list (owner-only)',
    ownerOnly: true,
    async run({ sock, chat: chatJid, args, quote }) {
      const [ref, kind = 'text', source, ...rest] = args
      if (!ref || !source) {
        return [
          'usage: `nox send @clients text hello everyone`',
          '       `nox send @clients image ./pic.png my caption`',
        ].join('\n')
      }

      const name = ref.replace(/^@/, '')
      const list = broadcastGet(name)
      if (!list) {
        return (
          `no list called *${name}*. add one: \`nox list add ${name} 628123456789\``
        )
      }
      if (!list.targets.length) return `*${name}* is empty.`

      const caption = rest.join(' ')
      const key = bcConfirmKey(kind, source, caption)

      // dry run unless they confirm
      if (String(args.at(-1)).toLowerCase() !== 'confirm') {
        bcPending.set(chatJid, { key, at: Date.now() })
        const kindNote = kind === 'text' ? 'text' : `file ${pathBasename(source)}`
        return [
          '*NOX BOT* — send preview*',
          rule,
          `◈ list     *${name}*`,
          `◈ payload  ${kind} · ${kindNote}`,
          ...(caption ? [`◈ caption  ${caption.slice(0, 80)}`] : []),
          `◈ targets  *${Math.min(list.targets.length, 50)}*${list.targets.length > 50 ? ' (capped at 50 per send)' : ''}`,
          '',
          `to actually send: \`nox send @${name} ${kind} ${kind === 'text' ? '"' + source.slice(0, 40) + '"' : pathBasename(source)}${caption ? ' ' + caption : ''} confirm\``,
          `preview expires in 90s.`,
        ].join('\n')
      }

      const problem = bcCheckConfirm(chatJid, key)
      if (problem) return problem

      let payload
      try {
        payload = bcBuild(kind, source, caption)
      } catch (err) {
        return `could not build payload: ${err.message}`
      }

      const report = await bcBroadcast(sock, chatJid, list, payload)

      return [
        '*NOX BOT* — sent*',
        rule,
        `◈ delivered  *${report.sent}* / ${report.total}`,
        ...(report.failed.length ? [`◈ failed    ${report.failed.slice(0, 3).join(', ')}`] : []),
        ...(report.truncated ? ['◈ note      list longer than 50 — send again for the rest'] : []),
      ].join('\n')
    },
  },

  stealth: {
    usage: 'nox stealth',
    description: 'status of the 5 stealth modules',
    ownerOnly: true,
    run() {
      const s = stealthState()
      return [
        '*NOX BOT* — stealth',
        rule,
        `◈ 1 ghost status    ${s.ghostStatusView.installed ? 'ON · status receipts suppressed' : 'off'}`,
        `◈ 2 anti-delete     ${s.antiDelete.installed ? `ON · ${s.antiDelete.messages} cached, ${s.antiDelete.revoked} revoked` : 'off'}`,
        `◈ 3 blue tick       ${s.blueTick.enabled ? `ON · whitelist ${s.blueTick.whitelist.length} number(s)` : 'off'}`,
        `◈ 4 frozen lastseen ${s.frozenLastSeen.streamClosed ? 'ON · presence stream closed' : 'off'}`,
        `◈ 5 anti-call       ${s.antiCall.enabled ? `ON · ${s.antiCall.blocked} blocked` : 'off'}`,
        '',
        `whitelist: ${s.blueTick.whitelist.map((n) => '+' + n).join(', ') || 'empty'}`,
      ].join('\n')
    },
  },

  cache: {
    usage: 'nox cache [latest|revoked]',
    description: 'recover messages from the anti-delete cache',
    async run({ jid, args }) {
      const what = (args[0] ?? 'latest').toLowerCase()
      if (what === 'revoked') {
        const rows = cacheRevoked(8)
        if (!rows.length) return 'cache: nothing deleted yet.'
        return [
          '*NOX BOT* — deleted messages*',
          rule,
          ...rows.map((r) => `◈ \`${r.id}\` ${r.body ?? `[${r.media_kind}]`}`),
        ].join('\n')
      }

      const rows = cacheLatest(jid, 8)
      if (!rows.length) return 'cache is empty for this chat.'
      return [
        '*NOX BOT* — cache (this chat)*',
        rule,
        ...rows.map((r) => `◈ \`${r.id}\` ${r.body ?? `[${r.media_kind}]`}${r.revoked_at ? ' _deleted_' : ''}`),
      ].join('\n')
    },
  },

  whitelist: {
    usage: 'nox whitelist <number>',
    description: 'numbers that still get blue ticks',
    ownerOnly: true,
    run({ args }) {
      const n = String(args[0] ?? '').replace(/\D/g, '')
      if (!n) {
        const list = blueTickWhitelist()
        return list.length
          ? `*NOX BOT* — blue tick whitelist*\n${rule()}\n${list.map((x) => `◈ +${x}`).join('\n')}`
          : 'whitelist is empty — nobody gets read receipts.'
      }
      addToWhitelist(n)
      return `+${n} added. they get blue ticks; everyone else stays at double ticks.`
    },
  },

    forward: {
    usage: 'nox forward <number>',
    description: 'repost a message you replied to (keeps "forwarded N times")',
    async run({ sock, msg, args }) {
      const to = String(args[0] ?? '').replace(/\D/g, '')
      if (!to) return 'usage: reply to a message, then `nox forward <62xxx>`'

      const source = quotedMessage(msg)
      if (!source) return 'reply to the message you want to forward first.'

      const target = `${to}@s.whatsapp.net`
      const payload = repostable(source)

      await sock.sendMessage(target, {
        ...payload,
        contextInfo: { forwarded: true, ...forwardingMeta(source) },
      })
      return `forwarded to +${to} (marked forwarded, count preserved)`
    },
  },

  meta: {
    usage: 'nox meta',
    description: 'which message metadata is real',
    run() {
      return [
        '*NOX BOT* — message metadata*',
        rule,
        '*real in the protocol:*',
        ...Object.entries(SUPPORTED_METADATA).map(([k, v]) => `◈ ${k}\n   ${v}`),
        '',
        '*no slot in the protocol:*',
        ...Object.entries(UNSUPPORTED_METADATA).map(([k]) => `◈ ${k}`),
      ].join('\n')
    },
  },

    announce: {
    usage: 'nox announce <text>',
    description: 'text every list target (owner)',
    ownerOnly: true,
    async run({ sock, args }) {
      const text = args.join(' ').trim()
      if (!text) return 'usage: `nox announce hello everyone`'

      const s = broadcastStats()
      if (!s.targets) return 'no lists yet. add targets: `nox list add clients 628123456789`'

      const blocked = announceGate()
      if (blocked) return `not now — ${blocked}`

      const lists = broadcastNames()
      let delivered = 0
      let failed = 0
      let targeted = 0

      for (const name of lists) {
        const list = broadcastGet(name)
        const report = await bcBroadcast(sock, null, list, { text })
        delivered += report.sent
        failed += report.failed.length
        targeted += report.total
      }

      return [
        '*NOX BOT* — announced*',
        rule,
        `◈ delivered  ${delivered}`,
        `◈ failed     ${failed}`,
        `◈ targeted   ${targeted} across ${lists.length} list(s)`,
      ].join('\n')
    },
  },

  limits: {
    usage: 'nox limits',
    description: 'announce + broadcast pacing in effect',
    ownerOnly: true,
    run() {
      const l = announcementLimits()
      const s = broadcastStats()
      return [
        '*NOX BOT* — limits*',
        rule,
        `◈ announce rate    ${l.perHour}/hour`,
        `◈ announce gap     ${l.minGapSec}s`,
        `◈ per send cap     ${l.maxRecipients}`,
        `◈ lists            ${s.lists}`,
        `◈ total targets    ${s.targets}`,
        '',
        'every send is serial and jittered — never a burst.',
      ].join('\n')
    },
  },

  speed: {
    usage: 'nox speed',
    description: 'event-loop lag',
    run() {
      const { lastLagMs, avgLagMs } = perf()
      const verdict = avgLagMs <= 20 ? 'smooth' : avgLagMs <= 100 ? 'normal' : 'busy'
      return [
        '*NOX BOT* — speed*',
        rule,
        `◈ loop lag  ${avgLagMs} ms avg (${verdict})`,
        `◈ last tick ${lastLagMs} ms`,
      ].join('\n')
    },
  },

  runtime: {
    usage: 'nox runtime',
    description: 'uptime + memory',
    run() {
      const mem = process.memoryUsage().rss / 1e6
      return [
        '*NOX BOT* — runtime*',
        rule,
        `◈ up       ${uptime()}`,
        `◈ memory   ${mem.toFixed(0)} MB`,
        `◈ node     ${process.version}`,
      ].join('\n')
    },
  },

  status: {
    usage: 'nox status',
    description: 'socket + session state',
    run() {
      const s = stealthState()
      const socketState = s.frozenLastSeen.streamClosed ? 'connected · presence closed' : 'connected'
      return [
        '*NOX BOT* — status*',
        rule,
        `◈ socket    ${socketState}`,
        `◈ session   ${sessionLinked() ? 'linked' : 'fresh'}`,
        `◈ stealth   ${[s.ghostStatusView.installed, s.blueTick.enabled, s.frozenLastSeen.installed, s.antiCall.enabled].filter(Boolean).length}/5 on`,
        `◈ cache     ${s.antiDelete.messages} msg · ${s.antiDelete.revoked} revoked`,
      ].join('\n')
    },
  },

  info: {
    usage: 'nox info',
    description: 'full status card',
    run({ sock }) {
      const user = sock.user ?? {}
      const number = (user.id ?? '?').split(':')[0]
      const platform = String(user.platform ?? 'unknown').replace('mdroid', 'android')
      const { avgLagMs } = perf()

      return [
        '*NOX BOT*',
        rule,
        `◈ number    +${number}`,
        `◈ name      ${user.name ?? '—'}`,
        `◈ platform  ${platform}`,
        `◈ uptime    ${uptime()}`,
        `◈ lag       ${avgLagMs} ms`,
        `◈ session   ${sessionLinked() ? 'linked' : 'fresh'}`,
        `◈ owners    ${owners().length}`,
        '',
        `runtime: node ${process.version} · baileys ${baileysVersion}`,
      ].join('\n')
    },
  },

  menu: {
    usage: 'nox menu [category]',
    description: 'button menu',
    async run({ sock, jid, quote, args }) {
      const want = String(args?.[0] ?? '').replace(/^cat:/, '')

      // a specific category → its command sheet
      if (want && want !== 'root') {
        const sub = buildCategoryMenu(want)
        if (sub) return sub
      }

      // root: image-header card, exactly the layout from your screenshot
      if (fs.existsSync(HEADER_BANNER)) {
        await sendHeaderCard(
          sock,
          jid,
          {
            headerImage: HEADER_BANNER,
            body: '*NOX BOT*\nChoose a category from the menu below.',
            footer: 'prefix · nox',
            buttons: [
              quickReply('≡  Menu', 'cat:root'),
              ctaUrl('✦  Baileys', 'https://github.com/WhiskeySockets/Baileys'),
              ctaCopy('⚡  Copy', 'nox'),
            ],
          },
          { quote },
        )
        return null
      }

      return buildMenu()
    },
  },

  clip: {
    usage: 'nox clip',
    description: 'send the bundled clip as a link-card post',
    async run({ sock, jid }) {
      if (!fs.existsSync(CLIP)) return 'clip is missing from assets/videos.'
      await sendAdReply(sock, jid, CLIP, {
        title: 'NOX BOT',
        body: 'installed · link card',
        url: 'https://github.com/WhiskeySockets/Baileys',
      })
      return null
    },
  },

  album: {
    usage: 'nox album <file> <file> …',
    description: 'send 2-10 images as one album',
    async run({ sock, jid, args }) {
      const files = args.filter((a) => fs.existsSync(a))
      if (files.length < 2) return 'usage: `nox album a.png b.png c.png` (2-10 files)'
      const r = await sendAlbum(sock, jid, files.slice(0, 10), { caption: '' })
      return `album sent — ${r.sent} item(s): ${r.images} image, ${r.videos} video`
    },
  },

  once: {
    usage: 'nox once <file>',
    description: 'send an image or video as view-once',
    async run({ sock, jid, args }) {
      const file = args.find((a) => fs.existsSync(a))
      if (!file) return 'usage: `nox once ./pic.png`'
      await sendViewOnce(sock, jid, file, { caption: '' })
      return null
    },
  },

  buttons: {
    usage: 'nox buttons',
    description: 'live button demo (reply / link / copy)',
    async run({ sock, jid }) {
      await sendNativeFlow(sock, jid, {
        body: 'Real WhatsApp buttons — tap one:',
        footer: 'Nox Bot',
        buttons: [
          quickReply('Open menu', 'menu'),
          ctaUrl('Baileys repo', 'https://github.com/WhiskeySockets/Baileys'),
          ctaCopy('Copy bot id', 'NOX-BOT'),
        ],
        quote: null,
      })
      return null
    },
  },

  callme: {
    usage: 'nox callme',
    description: 'call button card',
    async run({ sock, jid, msg }) {
      const number = (sock.user?.id ?? '').split(':')[0]
      if (!number) return 'no number available.'
      await sendHydrated(sock, jid, {
        text: `Call the bot number:`,
        footer: 'Nox Bot',
        call: number,
        callText: `Call +${number}`,
        quote: msg.key,
      })
      return null
    },
  },

  open: {
    usage: 'nox open <url>',
    description: 'url button card',
    async run({ sock, jid, msg, args }) {
      const url = args[0]
      if (!url) return 'usage: `nox open <url>`'
      await sendHydrated(sock, jid, {
        text: `Opening ${url}`,
        footer: 'Nox Bot',
        url,
        urlText: 'Open link',
        quote: msg.key,
      })
      return null
    },
  },

  copy: {
    usage: 'nox copy <text>',
    description: 'copy-to-clipboard button',
    async run({ sock, jid, args }) {
      const text = args.join(' ')
      if (!text) return 'usage: `nox copy <text>`'
      await sendNativeFlow(sock, jid, {
        body: 'Tap to copy:',
        footer: 'Nox Bot',
        buttons: [ctaCopy('Copy text', text.slice(0, 120))],
      })
      return null
    },
  },

  calc: {
    usage: 'nox calc <math>',
    description: 'calculator (+ − × ÷ ^ %)',
    run({ args }) {
      const expr = args.join(' ')
      const value = calculate(expr)
      if (value === null) return `cannot read: \`${expr}\``
      return `*${expr}*\n${rule()}\n◈ = *${value}*`
    },
  },

  quote: {
    usage: 'nox quote',
    description: 'random quote',
    run() {
      return QUOTES[Math.floor(Math.random() * QUOTES.length)]
    },
  },

  totalcmd: {
    usage: 'nox totalcmd',
    description: 'how many commands exist',
    run() {
      return `*NOX BOT*\n${rule()}\n◈ commands  *${Object.keys(commands).length}*\n◈ guards    ${GUARD_KEYS.length}`
    },
  },

  server: {
    usage: 'nox server',
    description: 'host stats',
    run() {
      const m = process.memoryUsage()
      return [
        '*NOX BOT* — server',
        rule,
        `◈ os        ${os.platform()} ${os.release().slice(0, 6)}`,
        `◈ cores     ${os.cpus().length}`,
        `◈ load      ${os.loadavg()[0].toFixed(2)}`,
        `◈ mem       ${(m.rss / 1e6).toFixed(0)} MB rss · ${(os.totalmem() / 1e9).toFixed(1)} GB total`,
        `◈ node      ${process.version}`,
      ].join('\n')
    },
  },

  guard: {
    usage: 'nox guard [on|off]',
    description: 'group guards (admin)',
    run({ jid, args, sender }) {
      if (!isJidGroup(jid)) return 'guards only work in groups.'
      const g = groupSettings(jid)
      const key = (args[0] ?? '').toLowerCase()
      const value = (args[1] ?? '').toLowerCase()

      if (!key) {
        return [
          '*NOX BOT* — guards',
          rule,
          ...GUARD_KEYS.map((k) => `◈ ${k.padEnd(10)} ${g[k] ? 'on' : 'off'}`),
          '',
          `toggle: \`nox guard ${GUARD_KEYS[0]} on\``,
        ].join('\n')
      }

      if (!GUARD_KEYS.includes(key)) return `unknown guard "${key}". try: ${GUARD_KEYS.join(', ')}`
      if (!['on', 'off'].includes(value)) return 'usage: `nox guard <name> on|off`'

      setGroupSetting(jid, key, value === 'on')
      return `*${key}* → *${value}* (this chat only)`
    },
  },

  limit: {
    usage: 'nox limit',
    description: 'rate limits in effect',
    run() {
      return [
        '*NOX BOT* — limits',
        rule,
        `◈ text reply cooldown  ${secs(LIMITS.textCooldownMs)} per chat`,
        `◈ menu tap cooldown   ${secs(LIMITS.tapCooldownMs)} per chat`,
        `◈ send pacing         ${secs(LIMITS.minSendDelayMs)}–${secs(LIMITS.maxSendDelayMs)}, one at a time`,
        `◈ reconnect backoff   ${secs(LIMITS.reconnectBaseMs)} → ${secs(LIMITS.reconnectMaxMs)} + jitter`,
        '',
        'these exist so the bot never behaves like a spammer.',
      ].join('\n')
    },
  },

  help: {
    usage: 'nox help',
    description: 'all commands',
    run() {
      return [
        '*NOX BOT* — commands',
        rule,
        ...Object.entries(commands).map(
          ([, c]) =>
            `◈ *${c.usage}* — ${c.description}${c.ownerOnly ? ' _owner only_' : ''}`,
        ),
        '',
        'prefix `nox` works in any case. anyone can use it.',
      ].join('\n')
    },
  },

  owner: {
    usage: 'nox owner',
    description: 'owner contacts',
    ownerOnly: true,
    run() {
      return [
        '*NOX BOT* — owners',
        rule,
        ...owners().map((n, i) => `${i === 0 ? '👑' : '◈'} +${n}`),
        '',
        'edit via OWNER_NUMBERS in .env',
      ].join('\n')
    },
  },

  note: {
    usage: 'nox note <text>',
    description: 'save / read / clear a chat note',
    run({ chat, args }) {
      const text = args.join(' ').trim()

      if (!text) {
        const note = getNote(chat)
        return note
          ? `*note*\n${rule()}\n◈ ${note.text}\n◈ saved ${note.at.slice(11, 19)} UTC`
          : 'no note in this chat. send: `nox note <text>`'
      }

      if (/^(clear|delete|rm|hapus)$/i.test(text)) {
        return clearNote(chat) ? 'note cleared.' : 'nothing to clear.'
      }

      setNote(chat, text.slice(0, 400))
      return 'note saved. read it with `nox note`'
    },
  },
}
