import { proto } from 'nyx-baileys';

/**
 * Device identity: report the account as LID-migrated.
 *
 * ## Why
 *
 * Baileys hardcodes `lidDbMigrated: false` into every login node, with its own
 * admission of it:
 *
 *     // TODO: investigate (hard set as false atm)
 *     lidDbMigrated: false
 *
 * It is not derived from config, not in any option type, and the payload is
 * noise-encrypted before it reaches the socket, so it cannot be corrected after
 * the fact. Production clients register with `true`, having completed the LID
 * migration. A device reporting otherwise is out of step with the clients that
 * render its messages.
 *
 * The symptom that points here is unusually specific: plain `conversation` text
 * arrives, and *every* other message type — image, video, buttons, list, quoted
 * reply — fails to load on a handset while rendering on web. That is the
 * signature of a device the newer clients will not render rich messages for,
 * not of a malformed payload. The payloads here were verified minimal.
 *
 * ## How
 *
 * `proto.ClientPayload` is a shared object we already hold a reference to, so
 * its static `encode` can be wrapped without touching `node_modules`. Only nodes
 * carrying the flag are rewritten; nodes without it pass through untouched.
 *
 * ## Caveat
 *
 * This is the strongest available explanation, not a proven one. It is gated
 * behind `LID_MIGRATED=1` so it can be switched off and the two builds compared.
 * If it makes no difference on a handset, the cause is elsewhere and the flag
 * should stay off.
 */

const TARGET = 'ClientPayload'

/** True when the node carries a boolean lidDbMigrated flag. */
function carriesFlag(node) {
  return Boolean(
    node &&
      typeof node === 'object' &&
      'lidDbMigrated' in node &&
      typeof node.lidDbMigrated === 'boolean',
  )
}

/**
 * Wrap ClientPayload.encode so a false flag is reported as `value`.
 * Returns whether the wrapper went on, and where to read counters.
 */
export function patchLidMigration(value = true) {
  const payload = proto[TARGET]

  if (payload.__lidPatched) return { applied: false, stats: payload.__lidStats }

  const original = payload.encode
  const stats = { seen: 0, rewritten: 0 }

  payload.encode = function wrapped(node, writer) {
    stats.seen += 1
    if (carriesFlag(node) && node.lidDbMigrated !== value) {
      stats.rewritten += 1
      node = { ...node, lidDbMigrated: value }
    }
    return writer === undefined
      ? original.call(this, node)
      : original.call(this, node, writer)
  }

  payload.__lidPatched = true
  payload.__lidStats = stats

  return { applied: true, stats }
}

/** Encode calls inspected and nodes rewritten. Null if never applied. */
export function lidMigrationStats() {
  return proto[TARGET].__lidStats ?? null
}

/** Clear the marker so a later call re-wraps. A restart is the clean undo. */
export function unpatchLidMigration() {
  const payload = proto[TARGET]
  if (!payload.__lidPatched) return false
  delete payload.__lidPatched
  delete payload.__lidStats
  return true
}
