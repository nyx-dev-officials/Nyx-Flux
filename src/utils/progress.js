import { generateWAMessageFromContent, proto } from '@whiskeysockets/baileys'
import { rule } from '../core/util.js'

/**
 * In-chat progress bar.
 *
 * WhatsApp has no progress widget, so this sends one message with a bar and
 * then edits that same message as the work advances — the recipient watches it
 * fill up in place instead of getting a wall of status lines.
 *
 * Edits are throttled (MIN_EDIT_GAP_MS). A 50ms edit loop would be ~20 edits
 * per second against WhatsApp's relay, which is exactly the machine-gun
 * pattern that gets a socket throttled; 400ms is fast enough to look live and
 * stays well inside normal edit cadence.
 */

const MIN_EDIT_GAP_MS = Number(process.env.PROGRESS_EDIT_MS) || 400

const BAR = '█'
const TRACK = '░'

export function bar(pct, width = 18) {
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return BAR.repeat(filled) + TRACK.repeat(width - filled)
}

const paint = (pct, title, label) =>
  [
    `*${title}*`,
    rule(),
    `${bar(pct)} ${String(pct).padStart(3)}%`,
    `▸ ${label}`,
  ].join('\n')

/**
 * @param sock   live socket
 * @param jid    chat to post in
 * @param title  heading, e.g. "PDF · mangroves"
 * @param stages [{ at: 20, label: 'writing' }, ...]  at = target percentage
 */
export function createProgress(sock, jid, { title, stages = [], quote } = {}) {
  const state = {
    sent: false,
    key: null,
    lastEdit: 0,
    done: false,
  }

  async function post(text) {
    const { message, key } = await generateWAMessageFromContent(
      jid,
      { conversation: text },
      { quoted: quote },
    )
    // embed the key so later edits can point back at this exact message
    if (message?.conversation !== undefined) message.conversation = text
    if (message?.message) message.message.key = key
    await sock.relayMessage(jid, message, {})
    state.key = key
    state.sent = true
  }

  async function edit(text, force = false) {
    if (!state.key || (state.done && !force)) return
    const { message } = await generateWAMessageFromContent(
      jid,
      {
        editedMessage: proto.Message.FutureProofMessage.create({
          message: { conversation: text },
        }),
      },
      {},
    )
    // edits must reuse the original key so the client rewrites in place
    if (message?.editedMessage?.message) message.editedMessage.message.key = state.key
    await sock.relayMessage(jid, message, {})
  }

  return {
    async start() {
      const first = stages[0]
      await post(paint(first?.at ?? 8, title, first?.label ?? 'starting'))
      state.lastEdit = Date.now()
      return this
    },

    /** Advance to a stage; throttled so we never spam the relay. */
    async step(index) {
      if (state.done) return
      const stage = stages[index]
      if (!stage) return

      const wait = Math.max(0, MIN_EDIT_GAP_MS - (Date.now() - state.lastEdit))
      if (wait) await new Promise((r) => setTimeout(r, wait))
      state.lastEdit = Date.now()
      await edit(paint(stage.at, title, stage.label))
    },

    /** Final edit: replace the bar with the result (or a failure note). */
    async finish(resultText) {
      if (!state.sent || state.done) return
      const wait = Math.max(0, MIN_EDIT_GAP_MS - (Date.now() - state.lastEdit))
      if (wait) await new Promise((r) => setTimeout(r, wait))
      // edit first, then mark done — otherwise the guard blocks the final frame
      state.done = true
      await edit(resultText, true)
    },
  }
}

/** Stage sets for the long commands, so callers stay one line each. */
export const STAGES = {
  document: (what) => [
    { at: 12, label: 'asking the model' },
    { at: 42, label: 'writing content' },
    { at: 70, label: `building ${what}` },
    { at: 90, label: 'rendering file' },
  ],
  image: () => [
    { at: 10, label: 'queueing prompt' },
    { at: 45, label: 'generating' },
    { at: 80, label: 'downloading result' },
  ],
  bulk: (n) => [
    { at: 8, label: 'loading list' },
    { at: 30, label: `sending to ${n}` },
    { at: 75, label: 'delivering' },
    { at: 95, label: 'finishing up' },
  ],
}
/**
 * Which commands get a live bar, and what they're called. Keyed by command id
 * so the dispatcher can wrap them without touching each command body.
 */
export const PROGRESS_TITLES = {
  pdf: (a) => `PDF · ${a.join(' ').slice(0, 40)}`,
  doc: (a) => `DOCX · ${a.join(' ').slice(0, 40)}`,
  slide: (a) => `SLIDES · ${a.join(' ').slice(0, 40)}`,
  xlsx: (a) => `SHEET · ${a.join(' ').slice(0, 40)}`,
  html: (a) => `PAGE · ${a.join(' ').slice(0, 40)}`,
  img: (a) => `IMAGE · ${a.join(' ').slice(0, 40)}`,
  video: (a) => `VIDEO · ${a.join(' ').slice(0, 40)}`,
  summarize: (a) => `SUMMARISE · ${a[0] ?? ''}`,
  announce: () => 'ANNOUNCE',
  send: (a) => `BROADCAST · ${a.join(' ').slice(0, 30)}`,
}

export const stagesFor = (name) => {
  if (name === 'img' || name === 'video') return STAGES.image()
  if (name === 'announce' || name === 'send') return STAGES.bulk('list')
  return STAGES.document(name)
}
