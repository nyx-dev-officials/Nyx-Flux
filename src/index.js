import process from 'node:process'
import fs from 'node:fs'
import path from 'node:path'
import { printBanner } from './utils/banner.js'
import { config, validateConfig } from './config.js'
import { acquireInstanceLock } from './core/auth.js'
import { startBot } from './core/connection.js'
import { chooseAuth } from './core/auth-flow.js'
import { logger } from './utils/logger.js'
import { bootDone, bootProgress, printArt } from './utils/boot.js'

async function main() {
  printArt()
  await bootProgress()

  try {
    validateConfig()
  } catch (err) {
    console.error(`  ✗ ${err.message}\n`)
    process.exit(1)
  }

  try {
    acquireInstanceLock()
  } catch (err) {
    console.error(`  ✗ ${err.message}\n`)
    process.exit(1)
  }

  // [1] QR  |  [2] pairing code — only asked when there is no saved session
  const registered = fs.existsSync(path.join(config.sessionDir, 'creds.json'))
  const auth = await chooseAuth(registered)

  logger.info(
    {
      session: config.sessionDir,
      link: registered ? 'saved-session' : auth.method,
    },
    'Nox Bot starting — commands + stealth layer',
  )

  const { commands } = await import('./core/commands.js')
  bootDone({ stealth: 5, commands: Object.keys(commands).length })

  await startBot(auth)
}

main().catch((err) => {
  logger.error({ err: err?.stack ?? err?.message }, 'fatal error')
  process.exit(1)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('shutting down — session kept; run `npm start` to reconnect')
    process.exit(0)
  })
}

process.on('uncaughtException', (err) => {
  logger.error({ err: err?.stack ?? err?.message }, 'uncaught exception — exiting')
  process.exit(1)
})
