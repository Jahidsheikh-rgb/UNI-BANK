// In-process TTL cache for hot, public, read-mostly endpoints (lists, stats, leaderboard, team).
// A cache hit is a Map lookup — sub-millisecond. With several workers each keeps its own copy,
// which is fine for short TTLs; put a CDN in front for the rest (see README → Scaling).
const store = new Map()
const MAX_ENTRIES = 2000

export function cached(key, ttlMs, loader) {
  const hit = store.get(key)
  if (hit && hit.expires > Date.now()) return hit.value
  const value = Promise.resolve(loader()).catch((err) => {
    store.delete(key) // never cache failures
    throw err
  })
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value) // evict the oldest
  store.set(key, { value, expires: Date.now() + ttlMs })
  return value
}

/** Drop everything (or only keys starting with `prefix`). */
export function clearCache(prefix) {
  if (!prefix) return store.clear()
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k)
  return undefined
}
