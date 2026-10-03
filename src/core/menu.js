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
      { id: 'album', title: 'flux album', description: '2-10 images as one album' },
      { id: 'once', title: 'flux once', description: 'view-once image or video' },
      { id: 'sticker', title: 'flux sticker', description: 'text → sticker' },
    ],
  },
  {
    key: 'ai',
    title: '✦ AI Chat',
    description: 'on · off · ask · memory',
    rows: [
      { id: 'on', title: 'flux on', description: 'AI mode on for this chat' },
      { id: 'off', title: 'flux off', description: 'AI mode off — prefix only' },
      { id: 'ai', title: 'flux ai <q>', description: 'one-shot question, no mode needed' },
      { id: 'summarize', title: 'flux summarize', description: 'summarise any web page' },
      { id: 'aiclear', title: 'flux aiclear', description: 'forget the chat' },
      { id: 'aimodels', title: 'flux aimodels', description: 'AI status + models' },
    ],
  },
  {
    key: 'gen',
    title: '✦ AI Generate',
    description: 'image · video · voice · music',
    rows: [
      { id: 'img', title: 'flux img', description: 'generate an image' },
      { id: 'video', title: 'flux video', description: 'generate a video' },
      { id: 'tts', title: 'flux tts', description: 'text → voice note' },
      { id: 'music', title: 'flux music', description: 'AI music clip' },
      { id: 'hd', title: 'flux hd', description: 'upscale a replied image' },
      { id: 'transcribe', title: 'flux transcribe', description: 'voice note → text' },
    ],
  },
  {
    key: 'files',
    title: '✦ AI Files',
    description: 'pdf · docx · pptx · xlsx · html',
    rows: [
      { id: 'pdf', title: 'flux pdf', description: 'AI-written PDF' },
      { id: 'doc', title: 'flux doc', description: 'AI-written DOCX' },
      { id: 'slide', title: 'flux slide', description: 'AI slide deck (PPTX)' },
      { id: 'xlsx', title: 'flux xlsx', description: 'AI spreadsheet' },
      { id: 'html', title: 'flux html', description: 'AI HTML page' },
    ],
  },
  {
    key: 'broadcast',
    title: '✦ Broadcast',
    description: 'lists · announce · limits',
    rows: [
      { id: 'list', title: 'flux list', description: 'saved recipient lists' },
      { id: 'announce', title: 'flux announce', description: 'text every target' },
      { id: 'limits', title: 'flux limits', description: 'pacing in effect' },
      { id: 'send', title: 'flux send', description: 'media broadcast' },
    ],
  },
  {
    key: 'status',
    title: '✦ Status',
    description: 'bot · host · limits',
    rows: [
      { id: 'selftest', title: 'flux selftest', description: 'message render check' },
      { id: 'info', title: 'flux info', description: 'full status card' },
      { id: 'speed', title: 'flux speed', description: 'event-loop lag' },
      { id: 'runtime', title: 'flux runtime', description: 'uptime + memory' },
      { id: 'status', title: 'flux status', description: 'socket + session' },
      { id: 'server', title: 'flux server', description: 'host stats' },
      { id: 'limit', title: 'flux limit', description: 'rate limits' },
    ],
  },
  {
    key: 'tools',
    title: '✦ Tools',
    description: 'calc · qr · poll · notes',
    rows: [
      { id: 'calc', title: 'flux calc', description: 'calculator' },
      { id: 'qr', title: 'flux qr', description: 'QR code image' },
      { id: 'poll', title: 'flux poll', description: 'poll message' },
      { id: 'vcard', title: 'flux vcard', description: 'contact card' },
      { id: 'loc', title: 'flux loc', description: 'location pin' },
      { id: 'note', title: 'flux note', description: 'chat note' },
      { id: 'banner', title: 'flux banner', description: 'typographic banner' },
      { id: 'quote', title: 'flux quote', description: 'random quote' },
    ],
  },
  {
    key: 'group',
    title: '✦ Group',
    description: 'guards · owner',
    rows: [
      { id: 'guard', title: 'flux guard', description: 'anti-link / welcome / toxic' },
      { id: 'owner', title: 'flux owner', description: 'owner contacts' },
      { id: 'whitelist', title: 'flux whitelist', description: 'blue-tick numbers' },
    ],
  },
  {
    key: 'stealth',
    title: '✦ Stealth',
    description: 'modules · message cache',
    rows: [
      { id: 'stealth', title: 'flux stealth', description: 'the 5 modules' },
      { id: 'cache', title: 'flux cache', description: 'recover deleted messages' },
      { id: 'buttons', title: 'flux buttons', description: 'reply · link · copy demo' },
      { id: 'callme', title: 'flux callme', description: 'call button card' },
      { id: 'totalcmd', title: 'flux totalcmd', description: 'command count' },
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

/**
 * Section grouping for the root menu.
 *
 * Nine categories in one flat list is a wall of text. Four labelled groups of
 * two or three is scannable — the eye finds the group before it finds the row.
 * The order here is the order they appear.
 */
const GROUPS = [
  { key: 'create', title: 'CREATE', hint: 'make something' },
  { key: 'talk', title: 'CONVERSE', hint: 'chat and look things up' },
  { key: 'reach', title: 'REACH', hint: 'broadcast and groups' },
  { key: 'system', title: 'SYSTEM', hint: 'health and controls' },
]

/** category key -> group key. Anything missing here is a bug, asserted below. */
const GROUP_OF = {
  media: 'create',
  gen: 'create',
  files: 'create',
  ai: 'talk',
  tools: 'talk',
  broadcast: 'reach',
  group: 'reach',
  status: 'system',
  stealth: 'system',
}

// A category that no group claims would silently vanish from the menu, so fail
// at module load rather than shipping a menu with a missing entry.
for (const c of CATEGORIES) {
  if (!GROUP_OF[c.key]) throw new Error(`menu: category "${c.key}" is not in any group`)
}

const rowsOf = (list) =>
  list.map((r) => ({ header: '', title: r.title, description: r.description, id: r.id }))

/** Root menu: categories grouped into labelled sections. */
export function buildMenu() {
  return {
    listMessage: {
      title: 'FLUX',
      description: 'What do you need?',
      footerText: 'Nyx · prefix: flux',
      sections: GROUPS.map((group) => {
        const members = CATEGORIES.filter((c) => GROUP_OF[c.key] === group.key);
        return {
          title: `${group.title} · ${group.hint}`,
          rows: members.map((c) => ({
            header: '',
            title: c.title,
            description: c.description,
            id: `cat:${c.key}`,
          })),
        };
      }),
    },
  }
}

/** Sub-menu for one category. */
export function buildCategoryMenu(key) {
  const cat = byKey.get(key)
  if (!cat) return null

  const name = cat.title.replace(/^✦\s*/, '').toUpperCase()

  return {
    listMessage: {
      title: name,
      description: cat.description,
      footerText: 'FLUX · Nyx',
      sections: [
        { title: `${name} COMMANDS`, rows: rowsOf(cat.rows) },
        {
          title: '',
          rows: [{ header: '', title: '◂ main menu', description: 'back to categories', id: 'cat:root' }],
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