/**
 * Message composer — ported from @innovatorssoft/baileys
 * (lib/Utils/message-composer.js) as pure functions.
 *
 * Those helpers only format strings, so they don't care which Baileys core is
 * underneath. That's the whole point of taking them here rather than swapping
 * the socket: we keep the core whose edit path works, and borrow the
 * formatting that doesn't depend on the core at all.
 *
 * Renderers: fenced code with language hints, aligned monospace tables,
 * and a local maths renderer (superscripts/subscripts/fractions/greek) so
 * LaTeX-ish input needs no network round-trip.
 */

const BOX = { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│', lt: '├', rt: '┤', tt: '┬', bt: '┴' }

/** WhatsApp renders ``` fences as monospace, but the language tag is stripped. */
export function codeBlock(code, lang = '') {
  const body = String(code ?? '').replace(/```/g, "'''")
  const label = lang ? ` ${lang}` : ''
  return `\`\`\`${label}\n${body}\n\`\`\``
}

/** Left-aligned monospace table that survives WhatsApp's proportional font. */
export function table(headers, rows) {
  const all = [headers, ...rows].map((r) => r.map((c) => String(c ?? '')))
  const widths = headers.map((_, i) =>
    Math.max(...all.map((r) => (r[i] ?? '').length)),
  )
  const pad = (s, w) => String(s).padEnd(w)
  const line = (l, m, r) => l + widths.map((w) => BOX.h.repeat(w + 2)).join(m) + r

  const row = (cells) =>
    BOX.v + cells.map((c, i) => ` ${pad(c, widths[i])} `).join(BOX.v) + BOX.v

  return [
    line(BOX.tl, BOX.tt, BOX.tr),
    row(all[0]),
    line(BOX.lt, BOX.tt, BOX.rt),
    ...all.slice(1).map(row),
    line(BOX.bl, BOX.bt, BOX.br),
  ].join('\n')
}

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', i: 'ⁱ' }
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' }
const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ',
  lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ',
  omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', Pi: 'Π',
}

const supMap = (s) => [...s].map((c) => SUP[c] ?? c).join('')
const subMap = (s) => [...s].map((c) => SUB[c] ?? c).join('')

/**
 * Local maths renderer. Handles the constructs that actually show up in chat:
 * x^2, x_1, a/b, greek names, \times \cdot \leq \geq \neq \pi and friends.
 * No network, no image round-trip.
 */
export function math(input) {
  let s = String(input ?? '')
  s = s.replace(/\\([a-zA-Z]+)/g, (whole, name) => {
    if (GREEK[name]) return GREEK[name]
    const sym = {
      times: '×', cdot: '·', div: '÷', pm: '±', leq: '≤', geq: '≥',
      neq: '≠', approx: '≈', infty: '∞', sum: '∑', prod: '∏', int: '∫',
      sqrt: '√', rightarrow: '→', leftarrow: '←', degree: '°', pi: 'π',
      to: '→', cdots: '…', dots: '…', alpha: 'α', beta: 'β', gamma: 'γ',
    }
    return sym[name] ?? whole
  })
  s = s.replace(/\^\{([^}]+)\}/g, (_, g) => supMap(g))
  s = s.replace(/\^(\w)/g, (_, c) => supMap(c))
  s = s.replace(/_\{([^}]+)\}/g, (_, g) => subMap(g))
  s = s.replace(/_(\w)/g, (_, c) => subMap(c))
  s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, (whole, a, b) => `${a}⁄${b}`)
  s = s.replace(/[{}]/g, '')
  return s
}

/** Inline monospace span (WhatsApp has no inline code style, so we use a tick). */
export const inline = (s) => `\`${String(s ?? '').replace(/`/g, "'")}\``

/** Bold/italic compose, guarding against WhatsApp's unbalanced-marker loops. */
export const bold = (s) => `*${String(s ?? '').replace(/\*/g, '')}*`
export const italic = (s) => `_${String(s ?? '').replace(/_/g, '')}_`

/** One-liner status line with aligned columns. */
export function kpi(pairs) {
  const w = Math.max(...pairs.map(([k]) => String(k).length))
  return pairs.map(([k, v]) => `${String(k).padEnd(w)}  ${v}`).join('\n')
}

export { BOX }