/**
 * Renders the same content differently every time.
 *
 * Waits are genuinely different (jittered), and the visual container varies:
 * rule style and box-drawing alternate. Nothing here changes the meaning of a
 * reply — it only stops every message looking machine-stamped.
 */

const RULES = ['─────────────────', '· · · · · · · · · ·', '━━━━━━━━━━━━━━', '— — — — — — — — —']

const PICK = (list, n = 1) =>
  Array.from({ length: n }, () => list[Math.floor(Math.random() * list.length)]).join('')

/** Choose a rule once per reply and keep it for the whole message. */
export function rule() {
  return PICK(RULES)
}

/**
 * Collapse a run of identical lines that can appear when two blocks use the
 * same rule, and normalise the trailing newline. Content is never altered.
 */
export function tidy(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n')
  const out = []
  let last = null
  for (const line of lines) {
    if (line === last && /^[·━—\s]+$/.test(line)) continue
    out.push(line.replace(/[ \t]+$/, ''))
    last = line
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()
}

/** Reply footer: shows the bot is live without repeating the same line. */
export function stamp() {
  const minute = new Date().getHours() * 60 + new Date().getMinutes()
  return `· ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}