import { config } from './config.js'
import { wipeSession } from './core/auth.js'
import { logger } from './utils/logger.js'

wipeSession()
logger.info(
  { session: config.sessionDir },
  'logged out — local session removed. The number is unlinked when you also remove it from WhatsApp Business → Linked devices.',
)
