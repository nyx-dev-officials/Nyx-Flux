/**
 * Method patching that composes.
 *
 * Two stealth modules may want the same socket method (both receipt modules
 * touch sendReceipt). Each patch wraps the *current* implementation instead of
 * the original one, so the second module extends the first instead of silently
 * replacing it. The pristine function is stashed on a symbol so reinstalling
 * after a reconnect can't stack wrappers forever.
 */

export function patchMethod(target, name, wrapper) {
  const slot = Symbol.for(`flux.baileys.${name}`)
  const original = target[slot] ?? target[name]
  if (!original) return false
  target[slot] = original
  target[name] = function patched(...args) {
    return wrapper(original, this, args)
  }
  return true
}

export const isPatched = (target, name) =>
  Boolean(target[Symbol.for(`flux.baileys.${name}`)])