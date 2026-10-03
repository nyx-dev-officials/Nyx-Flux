/**
 * Natural-language intent router for AI mode.
 *
 * "please generate a pdf about mangrove trees"  -> { command: 'pdf', args: ['mangrove trees'] }
 * "make me a sticker that says gm"              -> { command: 'sticker', args: ['gm'] }
 * "what is 17 * 23"                            -> { command: 'ai', args: [...] }  (plain chat)
 *
 * Deliberately keyword-based: predictable, free, and instant. Anything that
 * isn't a file/media request just becomes a chat prompt.
 */

const A = '(?:a|an|the)?\\s*'
const ON = '\\s*(?:about|on|of|for|with|regarding|covering|related to|explaining)?\\s*'

const RULES = [
  {
    command: 'slide',
    strip: new RegExp(`${A}(?:slide ?deck?|slides|presentation|pptx|power ?point)${ON}`, 'i'),
  },
  {
    command: 'xlsx',
    strip: new RegExp(`${A}(?:xlsx?|spreadsheet|excel|csv|data table|table)${ON}`, 'i'),
  },
  { command: 'doc', strip: new RegExp(`${A}(?:docx?|word document|word file)${ON}`, 'i') },
  { command: 'pdf', strip: new RegExp(`${A}(?:pdf|report|essay|brief|write ?-?up)${ON}`, 'i') },
  { command: 'html', strip: new RegExp(`${A}(?:html|web ?page|landing page)${ON}`, 'i') },
  {
    command: 'sticker',
    strip: new RegExp(`${A}(?:sticker|stikers?)(?:\\s+(?:that\\s+says|saying|with|with text|that says))?`, 'i'),
  },
  {
    command: 'img',
    strip: new RegExp(`${A}(?:image|picture|photo|drawing|illustration|pic|artwork|wallpaper)${ON}`, 'i'),
  },
  { command: 'qr', strip: new RegExp(`${A}(?:qr ?code|qrcode)${ON}`, 'i') },
  {
    command: 'tts',
    strip: new RegExp(`${A}(?:voice ?note|tts|voice ?over)(?:\\s+(?:saying|that says|with))?`, 'i'),
  },
  { command: 'video', strip: new RegExp(`${A}(?:video|clip|animation)${ON}`, 'i') },
]

const FILLER = new RegExp(
  '^\\s*(please|pls|can you|could you|would you|hey|ok|okay|make me|make|create|generate|' +
    'give me|i want|i need|send me|show me|can i get|do me|draw|paint|design|write)\\b[\\s,]*',
  'gi',
)

/** Strip conversational padding, keep the actual subject. */
export function cleanTopic(text) {
  let out = String(text ?? '').trim()
  let prev
  do {
    prev = out
    out = out.replace(FILLER, '')
  } while (out !== prev)
  return out.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
}

export function routeIntent(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return { command: 'ai', args: [] }

  for (const { command, strip } of RULES) {
    if (!strip.test(raw)) continue

    const topic = cleanTopic(raw.replace(strip, ' '))
    return topic ? { command, args: [topic] } : { command: 'ai', args: [] }
  }

  return { command: 'ai', args: [raw] }
}