import pino from 'pino'
import { config } from '../config.js'

/** App logger — what you read. */
export const logger = config.prettyLogs
  ? pino(
      { level: config.logLevel },
      pino.transport({
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:HH:MM:ss',
          ignore: 'pid,hostname',
        },
      }),
    )
  : pino({ level: config.logLevel })

/** Baileys library logger — deliberately quiet so the terminal stays readable. */
export const baileysLogger = pino({ level: config.baileysLogLevel })
