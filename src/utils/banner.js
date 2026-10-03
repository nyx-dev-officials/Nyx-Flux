/**
 * Terminal banner — NYX-style wordmark, built from letter blocks so every
 * column lines up no matter what the font does.
 */

const N = ['███╗   ██╗', '████╗  ██║', '██╔██╗ ██║', '██║╚██╗██║', '██║ ╚████║', '╚═╝  ╚═══╝']
const O = [' ██████╗ ', '██╔═══██╗', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ ']
const X = ['██╗  ██╗', '╚██╗██╔╝', ' ╚███╔╝ ', ' ██╔██╗ ', '██╔╝ ╚██╗', '╚═╝  ╚═╝']
const B = ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔══██╗', '██████╔╝', '╚═════╝ ']
const T = ['████████╗', '╚══██╔══╝', '   ██║   ', '   ██║   ', '   ██║   ', '   ╚═╝   ']

function block(rows) {
  const width = Math.max(...rows.map((r) => [...r].length))
  return rows.map((r) => r.padEnd(width))
}

function merge(...letters) {
  const blocks = letters.map(block)
  return Array.from({ length: 6 }, (_, i) => blocks.map((b) => b[i]).join(' '))
}

const ART = [...merge(N, O, X), ...merge(B, O, T)]
const SUBTITLE = 'W H A T S A P P   B O T   ·   N O X   C O M M A N D S'

const dim = (line) => `\x1b[90m${line}\x1b[0m`

export function printBanner() {
  console.log()
  for (const line of ART) console.log('  ' + dim(line))
  console.log('  ' + dim(SUBTITLE))
  console.log()
}
