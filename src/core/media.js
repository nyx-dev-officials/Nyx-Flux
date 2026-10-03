import fs from 'node:fs'
import path from 'node:path'
import {
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
} from 'nyx-baileys'

/**
 * Media layer — real protocol structures, built locally.
 *
 *  album        : grouped image/video set (albumMessage parent + children)
 *  viewOnce     : image/video the recipient can only open once
 *  adReply      : media with an external link card (externalAdReply)
 *  headerCard   : image-header interactive card (the button-card look)
 */

/* ── media upload helper ───────────────────────────────────────────── */

/** Local path or remote URL. Baileys uploads either to WhatsApp's CDN. */
const isRemote = (source) => /^https?:\/\//i.test(String(source ?? ''))

const read = (source) =>
  isRemote(source)
    ? throwRemoteRead(source)
    : fs.readFileSync(source).toString('base64')

/**
 * `read` is a local-file helper only. Remote media is fetched and uploaded by
 * `prepareWAMessageMedia`, which is the path that ends up with WhatsApp CDN
 * URLs — the only thing mobile clients will render.
 */
function throwRemoteRead(source) {
  throw new Error(
    `read() is for local files; "${source}" is a URL. Use upload(), which fetches and uploads it.`,
  )
}

const guessMime = (file) => {
  // Strip the query and fragment: path.extname('/clip.mp4?v=2') is '.mp4?v=2',
  // which matches nothing and silently degrades the upload to octet-stream.
  const clean = String(file ?? '').split(/[?#]/)[0]
  const ext = path.extname(clean).toLowerCase()
  return (
    {
      '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
      '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4',
      '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.webm': 'video/webm',
      '.pdf': 'application/pdf',
    }[ext] ?? 'application/octet-stream'
  )
}

const mediaFrom = (file) => {
  // A remote URL is downloaded by prepareWAMessageMedia and re-uploaded to
  // WhatsApp's CDN, so the message carries CDN URLs and renders on every
  // client. Pointing a videoMessage straight at a third-party URL does not work
  // — clients will not fetch it.
  const mime = guessMime(file)
  return { [mime.startsWith('video/') ? 'video' : 'image']: { url: file } }
}

const upload = async (sock, file, extra = {}) =>
  prepareWAMessageMedia(mediaFrom(file), {
    upload: sock.waUploadToServer,
    ...extra,
  })

/** Exported so callers can decide whether a source is fetchable. */
export { isRemote }

/* ── album ─────────────────────────────────────────────────────────── */

/**
 * WhatsApp groups 2-10 images/videos into one album. The parent carries the
 * expected counts; each child then goes out with albumParentKey pointing at it.
 * Returns the number actually sent.
 */
export async function sendAlbum(sock, jid, files, { caption } = {}) {
  const images = files.filter((f) => !guessMime(f).startsWith('video/'))
  const videos = files.filter((f) => guessMime(f).startsWith('video/'))

  if (!files.length) throw new Error('album needs at least 1 file')
  if (files.length > 10) throw new Error('album holds at most 10 items')

  // 1. parent stub so the client knows how many to expect
  const parent = await generateWAMessageFromContent(
    jid,
    {
      albumMessage: proto.Message.AlbumMessage.create({
        expectedImageCount: images.length,
        expectedVideoCount: videos.length,
      }),
    },
    {},
  )
  const parentKey = parent.key

  // relay the stub first — the client uses it to know how many items follow
  await sock.relayMessage(jid, parent.message, {})

  // 2. children, each tagged with the parent key
  let sent = 0
  for (const [i, file] of files.entries()) {
    const media = await upload(sock, file)
    const isVideo = guessMime(file).startsWith('video/')

    const child = isVideo
      ? { videoMessage: { ...media.video } }
      : { imageMessage: { ...media.image } }

    child[isVideo ? 'videoMessage' : 'imageMessage'].caption = caption
      ? String(caption).slice(0, 900)
      : ''
    child[isVideo ? 'videoMessage' : 'imageMessage'].albumParentKey = parentKey

    await sock.relayMessage(jid, child, {})
    sent += 1
  }

  return { sent, images: images.length, videos: videos.length }
}

/* ── view once ─────────────────────────────────────────────────────── */

export async function sendViewOnce(sock, jid, file, { caption } = {}) {
  const isVideo = guessMime(file).startsWith('video/')
  const media = await upload(sock, file)

  const { message } = await generateWAMessageFromContent(
    jid,
    {
      viewOnceMessage: {
        message: isVideo
          ? { videoMessage: { ...media.video, caption: caption?.slice(0, 200) } }
          : { imageMessage: { ...media.image, caption: caption?.slice(0, 200) } },
      },
    },
    {},
  )

  await sock.relayMessage(jid, message, {})
  return true
}

/* ── external ad reply (link card on media) ─────────────────────────── */

/**
 * Renders as a media post with a tappable link card underneath — the format
 * used by link-in-bio posts. The URL is a real destination the recipient
 * actually opens; nothing is impersonated.
 */
export async function sendAdReply(sock, jid, file, { title, body, url, sourceUrl } = {}) {
  if (!url) throw new Error('adReply needs a url')
  const isVideo = guessMime(file).startsWith('video/')
  const media = await upload(sock, file)

  // The card is opt-in, same gate as the branded post. With it off this sends
  // the media with the link in the caption and no contextInfo at all, so a
  // phone check isolates the media from the card in one step.
  const wantCard = process.env.BRAND_ADREPLY === '1'
  const link = sourceUrl ?? url

  const contextInfo = wantCard
    ? proto.ContextInfo.create({
        externalAdReply: proto.ContextInfo.ExternalAdReplyInfo.create({
          title: String(title ?? '').slice(0, 200),
          body: String(body ?? '').slice(0, 400),
          // Matches the media it describes. This was hardcoded to IMAGE on a
          // videoMessage, which is the kind of token mismatch a strict client
          // rejects outright.
          mediaType: isVideo ? 2 : 1,
          thumbnailUrl: (isVideo ? media.video?.thumbnailUrl : media.image?.thumbnailUrl) ?? null,
          sourceType: 'URL',
          sourceId: String(link).slice(0, 200),
          sourceUrl: link,
        }),
      })
    : undefined

  const caption = wantCard ? '' : `${body ?? ''}\n\n${link}`.trim()

  const payload = isVideo
    ? { videoMessage: { ...media.video, ...(caption ? { caption } : {}), ...(contextInfo ? { contextInfo } : {}) } }
    : { imageMessage: { ...media.image, ...(caption ? { caption } : {}), ...(contextInfo ? { contextInfo } : {}) } }

  const { message } = await generateWAMessageFromContent(jid, payload, {})

  await sock.relayMessage(jid, message, {})
  return true
}

/* ── image-header button card ──────────────────────────────────────── */

/**
 * The look from your screenshot: image at the top, body text, then buttons.
 * Uses nativeFlowMessage so the buttons are genuinely interactive
 * (quick_reply / cta_url / cta_copy), with an optional image header.
 */
export async function sendHeaderCard(
  sock,
  jid,
  { headerImage, body, footer, buttons = [] },
  { quote } = {},
) {
  const header = headerImage
    ? await prepareWAMessageMedia({ image: { url: headerImage } }, { upload: sock.waUploadToServer })
    : {}

  const { message } = await generateWAMessageFromContent(
    jid,
    {
      viewOnceMessage: {
        message: {
          messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
          interactiveMessage: proto.Message.InteractiveMessage.create({
            header: proto.Message.InteractiveMessage.Header.create({
              hasMediaAttachment: Boolean(headerImage),
              title: headerImage ? undefined : (body ?? '').slice(0, 60),
              ...header,
            }),
            body: proto.Message.InteractiveMessage.Body.create({
              text: headerImage ? body ?? '' : (body ?? '').split('\n').slice(1).join('\n'),
            }),
            footer: proto.Message.InteractiveMessage.Footer.create({ text: footer ?? '' }),
            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
              buttons: buttons.map((b) => ({
                name: b.name,
                buttonParamsJson: JSON.stringify(b.params),
              })),
            }),
          }),
        },
      },
    },
    { quoted: quote },
  )

  await sock.relayMessage(jid, message, {})
  return true
}

/* ── branded post (looping media + link card on every reply) ───────── */

/**
 * Sends text as a branded post: the looping clip plays inline (gifPlayback)
 * with an externalAdReply card underneath carrying the title and a real link.
 *
 * The media is ours and the URL is ours — this is the same card format WhatsApp
 * Business uses for link posts, not an impersonation of any account.
 */
export async function sendBrandedPost(
  sock,
  jid,
  text,
  { media, title, url, body, thumb, quote, adReply } = {},
) {
  // ── The link card is OFF by default ──────────────────────────────────
  //
  // It has now broken twice, and the symptom was identical both times: web
  // rendered it, Android and iOS refused the entire message with "this message
  // cannot be loaded". Removing the thumbnail fixed neither, so the thumbnail
  // was not the cause.
  //
  // The remaining explanation is that mobile clients validate `externalAdReply`
  // far more strictly than web does. A card that claims to be an ad reply but
  // omits the ad-attribution fields is plausible to the lenient web client and
  // invalid to the mobile ones — and a card that fails validation takes the
  // message with it, not just the card.
  //
  // So the default path sends no contextInfo at all: the clip renders, the text
  // renders, and the link rides in the text where every client renders a URL
  // correctly. Set BRAND_ADREPLY=1 to opt back in when testing on a real phone.
  const wantCard = adReply ?? process.env.BRAND_ADREPLY === '1'

  const info = wantCard
    ? proto.ContextInfo.ExternalAdReplyInfo.create({
        title: String(title ?? 'FLUX').slice(0, 120),
        body: String(body ?? text ?? '').slice(0, 220),
        mediaType: media ? 2 : 1, // VIDEO with media, IMAGE for a text card
        sourceType: 'URL',
        sourceId: String(url ?? '').slice(0, 200),
        sourceUrl: url,
        ...(thumb ? { thumbnailUrl: thumb } : {}),
      })
    : null

  // No card: put the link in the text so it is still visible and tappable.
  const caption = String(text ?? '')
  const bodyText = !wantCard && url && !caption.includes(url)
    ? `${caption}\n\n${url}`.trim()
    : caption

  const contextInfo = info
    ? proto.ContextInfo.create({
        externalAdReply: info,
        ...(quote ? { mentionedJid: undefined } : {}),
      })
    : undefined

  if (!media) {
    return sock.sendMessage(jid, {
      text: bodyText,
      ...(contextInfo ? { contextInfo } : {}),
    })
  }

  const isVideo = guessMime(media).startsWith('video/')
  const uploaded = await upload(sock, media)

  // `gifPlayback` is only truthful for a clip that actually is one.
  //
  // It tells the client "loop this inline", and a GIF is a video message with
  // NO audio track. Setting it on an mp4 that carries an audio stream produces
  // a message whose metadata contradicts its own content — and WhatsApp's
  // mobile clients reject the whole message for that, which surfaces as
  // "this message cannot be loaded" rather than as a rendering glitch. The
  // web client is lenient and shows it fine, which is why this looked like a
  // card problem when it was the media all along.
  const loops = String(media).toLowerCase().split(/[?#]/)[0].endsWith('.gif')

  const message = isVideo
    ? {
        videoMessage: {
          ...uploaded.video,
          ...(loops ? { gifPlayback: true } : {}),
          ...(bodyText ? { caption: bodyText.slice(0, 900) } : {}),
          ...(contextInfo ? { contextInfo } : {}),
        },
      }
    : {
        imageMessage: {
          ...uploaded.image,
          ...(bodyText ? { caption: bodyText.slice(0, 900) } : {}),
          ...(contextInfo ? { contextInfo } : {}),
        },
      }

  const { message: built } = await generateWAMessageFromContent(jid, message, {})
  await sock.relayMessage(jid, built, {})
  return true
}

export { guessMime, read, upload }