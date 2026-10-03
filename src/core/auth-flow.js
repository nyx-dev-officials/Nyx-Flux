import readline from 'node:readline'
import { config } from '../config.js'

/**
 * Terminal auth selection: [1] QR  [2] Pairing code.
 *
 * Only prompts when the session is unregistered — once linked, the saved
 * credentials are used and nothing is asked.
 */

const digits = (s) => String(s ?? '').replace(/\D/g, '')
const PHONE_RE = /^[1-9]\d{7,14}$/

const ask = (rl, question) =>
  new Promise((resolve) => rl.question(question, (a) => resolve(a.trim())))

/**
 * @param registered boolean — true when creds already exist on disk
 * @returns {Promise<'qr'|'pairing', number|null>} chosen method + phone
 */
export async function chooseAuth(registered) {
  if (registered) return { method: 'qr', phone: null } // saved session wins

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

  try {
    if (config.pairingNumber) {
      // .env already answered the question
      console.log('\n  [2] Pairing code (from PAIRING_NUMBER)')
      return { method: 'pairing', phone: config.pairingNumber }
    }

    console.log('\n  How do you want to link?')
    console.log('  [1] QR  — scan from WhatsApp → Linked devices → Link a device')
    console.log('  [2] Pairing code — enter your number, get an 8-char code')

    for (;;) {
      const answer = (await ask(rl, '\n  Choice [1/2]: ')).toLowerCase()
      if (answer === '1' || answer === 'qr') return { method: 'qr', phone: null }

      if (answer === '2' || answer === 'pr' || answer === 'pairing' || answer === 'code') {
        const phone = digits(await ask(rl, '  Number with country code (e.g. 628123456789): '))
        if (PHONE_RE.test(phone)) return { method: 'pairing', phone }

        console.log('  ⚠ invalid — digits only, country code first, 8-15 digits.')
      } else if (answer) {
        console.log('  ⚠ pick 1 or 2.')
      }
    }
  } finally {
    rl.close()
  }
}