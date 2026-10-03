/**
 * Message metadata that actually exists in the WhatsApp protocol.
 *
 * Grounded in the installed nyx-baileys WAProto schema (upstream
 * @whiskeysockets/baileys, re-exported through our engine):
 *
 *   forwarded         boolean  → client renders the "Forwarded" label
 *   forwardingScore   number   → client renders "Forwarded N times"
 *   businessOwnerJid  jid      → real field, links a message to a business JID
 *
 * Fields with NO slot in the protocol are listed at the bottom. They cannot be
 * wired: Baileys encodes against IContextInfo, so an unknown key is dropped on
 * the wire and WhatsApp's server strips anything it doesn't recognise.
 */

/** Pull the quoted message out of an incoming message, if there is one. */
export function quotedMessage(msg) {
  const ctx =
    msg?.message?.extendedTextMessage?.contextInfo ??
    msg?.message?.imageMessage?.contextInfo ??
    msg?.message?.videoMessage?.contextInfo ??
    msg?.message?.documentMessage?.contextInfo ??
    null
  return ctx?.quotedMessage ?? null
}

/**
 * Honest forwarding metadata.
 *
 * When the bot reposts something it received, it genuinely IS a forwarded
 * message, so `forwarded` + `forwardingScore` is exactly true. The score carries
 * the source's own count forward and adds one for our re-send — it never invents
 * a count.
 */
export function forwardingMeta(sourceMsg) {
  const ctx =
    sourceMsg?.message?.extendedTextMessage?.contextInfo ??
    sourceMsg?.message?.imageMessage?.contextInfo ??
    sourceMsg?.message?.videoMessage?.contextInfo ??
    sourceMsg?.message?.documentMessage?.contextInfo ??
    {}
  const score = Number(ctx.forwardingScore ?? 0) || 0
  return { forwarded: true, forwardingScore: score + 1 }
}

/** Same, but for a message the bot quotes rather than reposts. */
export function quoteContext(quoteKey, sourceMsg) {
  const meta = forwardingMeta(sourceMsg)
  return { key: quoteKey, ...meta }
}

/** Turn a quoted message into something we can resend. */
export function repostable(sourceMsg) {
  const m = sourceMsg?.message ?? {}
  if (m.imageMessage) {
    return { image: { url: m.imageMessage.url }, caption: m.imageMessage.caption ?? '' }
  }
  if (m.videoMessage) {
    return { video: { url: m.videoMessage.url }, caption: m.videoMessage.caption ?? '' }
  }
  if (m.documentMessage) {
    return {
      document: { url: m.documentMessage.url, mimetype: m.documentMessage.mimetype },
      fileName: m.documentMessage.fileName,
      caption: m.documentMessage.caption ?? '',
    }
  }
  if (m.stickerMessage) {
    return { sticker: { url: m.stickerMessage.url } }
  }
  return { text: m.conversation ?? m.extendedTextMessage?.text ?? '' }
}

/** Fields that have no slot in the protocol — listed so nobody hunts for them. */
export const UNSUPPORTED_METADATA = {
  smbBusinessName:
    'not in IContextInfo — Baileys encodes against the schema, so the server drops it. A real business name comes from the WhatsApp Business API, tied to the number by Meta.',
  isVerified:
    'no such field exists in the WhatsApp protocol. Verification is granted by Meta to a number, not declared in a message.',
}

export const SUPPORTED_METADATA = {
  forwarded: 'boolean — renders the "Forwarded" label',
  forwardingScore: 'number — renders "Forwarded N times" (carried from the source, +1 per re-send)',
  businessOwnerJid: 'jid — links a message to a business account',
}