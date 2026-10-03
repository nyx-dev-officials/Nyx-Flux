/** Tiny logger. Reads LOG_LEVEL lazily so tests and .env changes take effect. */

const currentLevel = () => String(process.env.LOG_LEVEL ?? 'info')

const emit = (msg) => {
  const level = currentLevel()
  if (level === 'silent') return
  const line = `[nox-baileys] ${msg}`
  if (level === 'debug') console.debug(line)
  else console.log(line)
}

export const log = emit
export const debug = (msg) => emit(`debug: ${msg}`)