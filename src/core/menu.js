/**
 * Interactive menu.
 *
 * Two levels:
 *   root   — category rows, each opens a sub-menu
 *   sub    — the commands inside one category
 *
 * Rows live here (not in commands.js) so the menu and the registry can't form
 * an import cycle. Row ids are either a command id or `cat:<name>`.
 */

const CATEGORIES = [
  {
    key: 'media',
    title: '✦ Media',
    description: 'clip · album · gif · sticker',
    rows: [
      { id: 'clip', title: 'nox clip', description: 'bundled clip as a link card' },
      { id: 'album', title: 'nox album', description: '2-10 images as one album' },
      { id: 'once', title: 'nox once', description: 'view-once image or video' },
      { id: 'sticker', title: 'nox sticker', description: 'text → sticker' },
    ],
  },
  {
    key: 'ai',
    title: '✦ AI Chat',
    description: 'chat · memory · summarising',
    rows: [
      { id: 'ai', title: 'nox ai', description: 'chat · or switch mode on/off' },
      { id: 'summarize', title: 'nox summarize', description: 'summarise any web page' },
      { id: 'aiclear', title: 'nox aiclear', description: 'forget the chat' },
      { id: 'aimodels', title: 'nox aimodels', description: 'AI status + models' },
    ],
  },
  {
    key: 'gen',
    title: '✦ AI Generate',
    description: 'image · video · voice · music',
    rows: [
      { id: 'img', title: 'nox img', description: 'generate an image' },
      { id: 'video', title: 'nox video', description: 'generate a video' },
      { id: 'tts', title: 'nox tts', description: 'text → voice note' },
      { id: 'music', title: 'nox music', description: 'AI music clip' },
      { id: 'hd', title: 'nox hd', description: 'upscale a replied image' },
      { id: 'transcribe', title: 'nox transcribe', description: 'voice note → text' },
    ],
  },
  {
    key: 'files',
    title: '✦ AI Files',
    description: 'pdf · docx · pptx · xlsx · html',
    rows: [
      { id: 'pdf', title: 'nox pdf', description: 'AI-written PDF' },
      { id: 'doc', title: 'nox doc', description: 'AI-written DOCX' },
      { id: 'slide', title: 'nox slide', description: 'AI slide deck (PPTX)' },
      { id: 'xlsx', title: 'nox xlsx', description: 'AI spreadsheet' },
      { id: 'html', title: 'nox html', description: 'AI HTML page' },
    ],
  },
  {
    key: 'broadcast',
    title: '✦ Broadcast',
    description: 'lists · announce · limits',
    rows: [
      { id: 'list', title: 'nox list', description: 'saved recipient lists' },
      { id: 'announce', title: 'nox announce', description: 'text every target' },
      { id: 'limits', title: 'nox limits', description: 'pacing in effect' },
      { id: 'send', title: 'nox send', description: 'media broadcast' },
    ],
  },
  {
    key: 'status',
    title: '✦ Status',
    description: 'bot · host · limits',
    rows: [
      { id: 'info', title: 'nox info', description: 'full status card' },
      { id: 'speed', title: 'nox speed', description: 'event-loop lag' },
      { id: 'runtime', title: 'nox runtime', description: 'uptime + memory' },
      { id: 'status', title: 'nox status', description: 'socket + session' },
      { id: 'server', title: 'nox server', description: 'host stats' },
      { id: 'limit', title: 'nox limit', description: 'rate limits' },
    ],
  },
  {
    key: 'tools',
    title: '✦ Tools',
    description: 'calc · qr · poll · notes',
    rows: [
      { id: 'calc', title: 'nox calc', description: 'calculator' },
      { id: 'qr', title: 'nox qr', description: 'QR code image' },
      { id: 'poll', title: 'nox poll', description: 'poll message' },
      { id: 'vcard', title: 'nox vcard', description: 'contact card' },
      { id: 'loc', title: 'nox loc', description: 'location pin' },
      { id: 'note', title: 'nox note', description: 'chat note' },
      { id: 'banner', title: 'nox banner', description: 'typographic banner' },
      { id: 'quote', title: 'nox quote', description: 'random quote' },
    ],
  },
  {
    key: 'group',
    title: '✦ Group',
    description: 'guards · owner',
    rows: [
      { id: 'guard', title: 'nox guard', description: 'anti-link / welcome / toxic' },
      { id: 'owner', title: 'nox owner', description: 'owner contacts' },
      { id: 'whitelist', title: 'nox whitelist', description: 'blue-tick numbers' },
    ],
  },
  {
    key: 'stealth',
    title: '✦ Stealth',
    description: 'modules · message cache',
    rows: [
      { id: 'stealth', title: 'nox stealth', description: 'the 5 modules' },
      { id: 'cache', title: 'nox cache', description: 'recover deleted messages' },
      { id: 'buttons', title: 'nox buttons', description: 'reply · link · copy demo' },
      { id: 'callme', title: 'nox callme', description: 'call button card' },
      { id: 'totalcmd', title: 'nox totalcmd', description: 'command count' },
    ],
  },
]

const CATEGORY_IDS = new Set(CATEGORIES.map((c) => `cat:${c.key}`))
const byKey = new Map(CATEGORIES.map((c) => [c.key, c]))

/** Every id the menu can return: categories + every command row. */
const ALL_IDS = new Set([
  ...CATEGORIES.flatMap((c) => c.rows.map((r) => r.id)),
  ...CATEGORY_IDS,
])

const rowsOf = (list) =>
  list.map((r) => ({ header: '', title: r.title, description: r.description, id: r.id }))

/** Root menu: one row per category. */
export function buildMenu() {
  return {
    listMessage: {
      title: 'NOX BOT',
      description: 'Pick a category below',
      footerText: 'prefix · nox',
      sections: [
        {
          title: 'MENU',
          rows: CATEGORIES.map((c) => ({
            header: '',
            title: c.title,
            description: c.description,
            id: `cat:${c.key}`,
          })),
        },
      ],
    },
  }
}

/** Sub-menu for one category. */
export function buildCategoryMenu(key) {
  const cat = byKey.get(key)
  if (!cat) return null

  return {
    listMessage: {
      title: cat.title.replace(/^✦\s*/, '').toUpperCase(),
      description: cat.description,
      footerText: 'NOX BOT',
      sections: [
        { title: cat.title.replace(/^✦\s*/, '').toUpperCase(), rows: rowsOf(cat.rows) },
        {
          title: '',
          rows: [{ header: '', title: '◂ back', description: 'main menu', id: 'cat:root' }],
        },
      ],
    },
  }
}

export const categoryKeys = () => CATEGORIES.map((c) => c.key)

/** Is this a category id (or the root marker)? */
export const isCategory = (id) => {
  const key = String(id ?? '').replace(/^cat:/, '')
  return key === 'root' || byKey.has(key)
}

/** Does this id exist in the menu at all? */
export const isMenuId = (id) => ALL_IDS.has(id)

/**
 * Extract the tapped row id. Handles native-flow replies (quick_reply and
 * single_select) as well as legacy list/button replies.
 */
export function resolveTap(msg) {
  const m = msg?.message ?? {}

  const native = m.interactiveResponseMessage?.nativeFlowResponseMessage
  if (native) {
    try {
      const parsed = JSON.parse(native.paramsJson ?? '{}')
      const id = String(parsed.id ?? parsed.selectedId ?? '')
      if (ALL_IDS.has(id)) return id
    } catch {
      /* fall through to the list handlers */
    }
  }

  const raw =
    m.listResponseMessage?.listReply?.id ??
    m.contextInfo?.listReply?.id ??
    m.buttonsResponseMessage?.selectedButtonId ??
    null

  if (!raw) return null

  let id = String(raw)
  try {
    const parsed = JSON.parse(id)
    id = String(parsed.list_reply_id ?? parsed.selectedId ?? id)
  } catch {
    /* plain id */
  }

  return ALL_IDS.has(id) ? id : null
}