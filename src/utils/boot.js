import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/**
 * Boot sequence: ASCII art + a live percentage bar, redrawn in place on a
 * single line so it doesn't scroll the terminal into soup.
 *
 * Timing note: the stages are labelled with the work they actually represent,
 * but the wait between them is fixed rather than measured — the stages that
 * take real time (network handshake) happen in connection.js, not here.
 */

const ART = String.raw`
███╗   ██╗  ██████╗ ██╗  ██╗ ██████╗ ██████╗ ██╗
████╗  ██║██╔═══██╗╚██╗██╔╝██╔═══██╗██╔══██╗███╗
██╔██╗ ██║██║   ██║ ╚███╔╝ ██║   ██║██████╔╝███████╗
██║╚██╗██║██║   ██║ ██╔██╗ ██║   ██║██╔══██╗╚════██║
██║ ╚████║╚██████╔╝██╔╝ ╚██╗╚██████╔╝██║  ██║     ██║
╚═╝  ╚═══╝ ╚═════╝ ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═╝     ╚═╝
`.trim()

const STAGES = [
  { at: 6, label: 'loading config' },
  { at: 18, label: 'reading auth state' },
  { at: 32, label: 'starting socket' },
  { at: 48, label: 'negotiating keys' },
  { at: 64, label: 'installing stealth modules' },
  { at: 79, label: 'registering commands' },
  { at: 92, label: 'opening message handler' },
  { at: 100, label: 'ready' },
]

const WIDTH = 28
const dim = (s) => `\x1b[90m${s}\x1b[0m`
const cyan = (s) => `\x1b[36m${s}\x1b[0m`
const white = (s) => `\x1b[97m${s}\x1b[0b`

export function printArt() {
  console.log()
  for (const line of ART.split('\n')) console.log('  ' + dim(line))
  console.log()
}

/**
 * Animated boot bar. `holdMs` is the pacing between redraws so the sequence is
 * readable rather than a blur.
 */
export async function bootProgress(holdMs = 130) {
  const draw = (pct, label) => {
    const filled = Math.round((pct / 100) * WIDTH)
    const bar = '█'.repeat(filled) + dim('░'.repeat(WIDTH - filled))
    const line = `  ${cyan(bar)} ${white(String(pct).padStart(3) + '%')}  ${dim(label)}`
    process.stdout.write(`\r${line}[K`)
  }

  let from = 0
  for (const stage of STAGES) {
    const steps = Math.max(1, Math.round((stage.at - from) / 4))
    for (let i = 0; i < steps; i += 1) {
      from = Math.min(stage.at, from + 1)
      draw(from, stage.label)
      await new Promise((r) => setTimeout(r, holdMs / steps))
    }
    from = stage.at
  }

  process.stdout.write('\r[K')
}

/** One-line summary after the boot completes. */
export function bootDone(extra = {}) {
  const bits = [
    `bot ${white('FLUX')}`,
    `${extra.stealth ?? 0}/5 stealth`,
    `${extra.commands ?? 0} commands`,
  ]
  console.log('  ' + bits.join(dim(' · ')))
}