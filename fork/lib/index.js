import {
  installGhostStatusView,
  ghostStatusState,
} from './socket/ghost-status.js'
import {
  installSelectiveBlueTick,
  blueTickState,
  whitelist,
  addToWhitelist,
  removeFromWhitelist,
  shouldAcknowledge,
} from './messages/blue-tick.js'
import {
  installAntiDelete,
  latest as cacheLatest,
  byId as cacheById,
  revoked as cacheRevoked,
  stats as cacheStats,
} from './messages/anti-delete.js'
import {
  installFrozenLastSeen,
  frozenLastSeenState,
  typing,
} from './presence/frozen-lastseen.js'
import {
  installAntiCall,
  antiCallState,
  callsBlocked,
} from './calls/anti-call.js'
import { log } from './log.js'

export {
  installGhostStatusView,
  ghostStatusState,
  installSelectiveBlueTick,
  blueTickState,
  whitelist,
  addToWhitelist,
  removeFromWhitelist,
  shouldAcknowledge,
  installAntiDelete,
  cacheLatest,
  cacheById,
  cacheRevoked,
  installFrozenLastSeen,
  frozenLastSeenState,
  typing,
  installAntiCall,
  antiCallState,
  callsBlocked,
}

export { log }

/**
 * Install all five stealth modules on a live socket.
 * Idempotent per process: each module self-guards, so reconnects are safe.
 */
export function installAll(sock, options = {}) {
  const active = [
    installGhostStatusView(sock),
    installSelectiveBlueTick(sock),
    installAntiDelete(sock, options),
    installFrozenLastSeen(sock),
    installAntiCall(sock),
  ].filter(Boolean).length

  log(`${active}/5 stealth modules active`)
  return state()
}

export function state() {
  return {
    ghostStatusView: ghostStatusState(),
    blueTick: blueTickState(),
    antiDelete: { installed: true, ...cacheStats() },
    frozenLastSeen: frozenLastSeenState(),
    antiCall: { ...antiCallState(), blocked: callsBlocked() },
  }
}

export default { installAll, state }