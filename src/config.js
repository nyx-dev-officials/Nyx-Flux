import 'dotenv/config'

const str = (v) => String(v ?? '').trim()

/** Frozen runtime configuration — the single source of truth. */
export const config = Object.freeze({
  sessionDir: str(process.env.SESSION_DIR) || './auth',
  pairingNumber: str(process.env.PAIRING_NUMBER).replace(/[^\d]/g, ''),
  logLevel: str(process.env.LOG_LEVEL) || 'info',
  baileysLogLevel: str(process.env.BAILEYS_LOG_LEVEL) || 'warn',
  prettyLogs: str(process.env.LOG_PRETTY) !== '0',

  // ── AI ──────────────────────────────────────────────────────────────
  // OpenRouter is OpenAI-compatible; any free model id works.
  // Defaults to a 1M-context free model that also reads images + audio.
  openrouterKey: str(process.env.OPENROUTER_API_KEY),
  // Verified live on the free tier: 1,000,000 ctx, ~3s replies.
  // (thinkingmachines/inkling:free is 1M too but OpenRouter locks it to
  //  coding harnesses, so it 403s inside a bot.)
  aiModel: str(process.env.AI_MODEL) || 'nvidia/nemotron-3-ultra-550b-a55b:free',
  aiMaxTokens: Number(str(process.env.AI_MAX_TOKENS)) || 1_200,
  aiTimeoutMs: Number(str(process.env.AI_TIMEOUT_MS)) || 90_000,

  // Pollinations handles images + video (no free OpenRouter model does).
  // Free key: https://enter.pollinations.ai
  pollinationsKey: str(process.env.POLLINATIONS_KEY),
  videoModel: str(process.env.VIDEO_MODEL) || 'wan-fast',

  // Branded posts: every reply carries the looping clip + a link card.
  // Off by default — set BRAND_MEDIA=1 in .env to turn it on.
  brandMedia: str(process.env.BRAND_MEDIA) === '1',
  brandFile: str(process.env.BRAND_FILE) || 'assets/videos/flux-loop.mp4',
  brandTitle: str(process.env.BRAND_TITLE) || 'FLUX',
  brandUrl: str(process.env.BRAND_URL) || 'https://nyx-devs.vercel.app',
  /**
   * Preview image for the link card on every reply.
   *
   * This is the site's own og:image, served by the site itself. It is included
   * deliberately: a card with no thumbnail renders as a blank strip, which
   * hides the destination from the person receiving it. Showing the real
   * preview is the difference between branding and something the recipient
   * cannot inspect.
   */
  brandThumb: str(process.env.BRAND_THUMB) || 'https://nyx-devs.vercel.app/opengraph-image',

  reconnect: Object.freeze({
    baseMs: 1_000,
    maxMs: 60_000,
    jitterMs: 750,
  }),
})

const PAIRING_NUMBER_RE = /^[1-9]\d{7,14}$/

/** Fail fast on impossible config instead of failing mid-handshake. */
export function validateConfig() {
  const { pairingNumber } = config
  if (pairingNumber && !PAIRING_NUMBER_RE.test(pairingNumber)) {
    throw new Error(
      `PAIRING_NUMBER "${pairingNumber}" is invalid — international format, digits only, 8-15 digits (example: 6281234567890).`,
    )
  }

  const mode = Number(str(process.env.AI_MAX_TOKENS))
  if (str(process.env.AI_MAX_TOKENS) && (!Number.isFinite(mode) || mode <= 0)) {
    throw new Error(`AI_MAX_TOKENS "${process.env.AI_MAX_TOKENS}" is not a positive number.`)
  }
}
