import {
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
} from '@whiskeysockets/baileys'

/**
 * Real WhatsApp buttons.
 *
 * Three families, all confirmed working in Baileys:
 *  1. nativeFlowMessage — quick_reply / cta_url / cta_copy / single_select
 *     (modern buttons; wrapped in viewOnceMessage the way WhatsApp itself does)
 *  2. templateMessage hydrated — url / call / quickReply buttons
 *  3. legacy buttonsMessage — plain quick replies, max 3
 */

const media = async (sock, url) => {
  if (!url) return {}
  try {
    return await prepareWAMessageMedia({ image: { url } }, { upload: sock.waUploadToServer })
  } catch {
    return {}
  }
}

/**
 * Modern buttons. `buttons` is a list of
 *   { name: 'quick_reply' | 'cta_url' | 'cta_copy' | 'single_select', params: {...} }
 */
export async function sendNativeFlow(sock, jid, { body, footer, headerImage, buttons, quote }) {
  const { message } = await generateWAMessageFromContent(
    jid,
    {
      viewOnceMessage: {
        message: {
          messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
          },
          interactiveMessage: proto.Message.InteractiveMessage.create({
            body: proto.Message.InteractiveMessage.Body.create({ text: body }),
            footer: proto.Message.InteractiveMessage.Footer.create({ text: footer }),
            header: proto.Message.InteractiveMessage.Header.create({
              hasMediaAttachment: Boolean(headerImage),
              ...(await media(sock, headerImage)),
            }),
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
}

export const quickReply = (displayText, id) => ({
  name: 'quick_reply',
  params: { display_text: displayText, id },
})

export const ctaUrl = (displayText, url, merchantUrl = url) => ({
  name: 'cta_url',
  params: { display_text: displayText, url, merchant_url: merchantUrl },
})

export const ctaCopy = (displayText, code) => ({
  name: 'cta_copy',
  params: { display_text: displayText, id: code, copy_code: code },
})

export const singleSelect = (title, sections) => ({
  name: 'single_select',
  params: { title, sections },
})

/** url / call / quickReply buttons in one card (templateMessage). */
export async function sendHydrated(sock, jid, { text, footer, url, urlText, call, callText, buttons, quote }) {
  const templateButtons = []
  if (url) {
    templateButtons.push({
      index: templateButtons.length + 1,
      urlButton: { displayText: urlText ?? 'Open', url },
    })
  }
  if (call) {
    templateButtons.push({
      index: templateButtons.length + 1,
      callButton: { displayText: callText ?? 'Call', phoneNumber: call },
    })
  }
  for (const b of buttons ?? []) {
    templateButtons.push({
      index: templateButtons.length + 1,
      quickReplyButton: { displayText: b.displayText, id: b.id },
    })
  }

  return sock.sendMessage(jid, {
    text,
    footer,
    templateButtons,
    ...(quote ? { contextInfo: { key: quote } } : {}),
  })
}

/** Legacy quick replies — three max, works everywhere. */
export async function sendQuickReplies(sock, jid, { text, footer, buttons }) {
  return sock.sendMessage(jid, {
    text,
    footer,
    buttons: buttons.map((b) => ({
      buttonId: b.id,
      buttonText: { displayText: b.displayText },
    })),
  })
}
