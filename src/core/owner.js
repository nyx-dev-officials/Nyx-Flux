/**
 * Owner list. Your numbers come first (6281802152298 is the primary owner),
 * the rest are from the contacts you shared.
 * Override with OWNER_NUMBERS in .env (comma or space separated, any format).
 */
const DEFAULT_OWNERS = [
  '6281802152298', // 👑 primary owner account
  '6288201767912', // admin grup
  '6288905164526',
  '6283831459585', // the linked bot number itself
  '447519404459',
  '79966670320',
]

const digits = (s) => String(s ?? '').replace(/\D/g, '')

export function owners() {
  const raw = String(process.env.OWNER_NUMBERS ?? '').trim()
  const list = raw ? raw.split(/[,\s]+/).map(digits).filter(Boolean) : DEFAULT_OWNERS
  return [...new Set(list)]
}

export const primaryOwner = () => owners()[0]

export function isOwner(jid = '') {
  const number = jid.split(':')[0].split('@')[0]
  return owners().includes(number)
}
