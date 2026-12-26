// Shares one running database read between identical Discovery requests, only for data every signed-in user sees alike
// (never list membership). Keys must hold every filter that changes the answer. Nothing is kept once the read ends.
// shortcut: per server instance; use a shared store if many instances run the same searches at once.
const running = new Map()
// A read older than this may be stuck, so the next request starts its own.
const JOIN_MS = 10000

/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} load
 * @returns {Promise<T>}
 */
export function shared(key, load) {
  const hit = running.get(key)
  if (hit && Date.now() - hit.started < JOIN_MS) return hit.value
  const entry = { started: Date.now(), value: Promise.resolve().then(load) }
  running.set(key, entry)
  const drop = () => { if (running.get(key) === entry) running.delete(key) }
  entry.value.then(drop, drop)
  return entry.value
}

export const sharedSize = () => running.size
