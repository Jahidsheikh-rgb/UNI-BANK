/** A short excerpt of `text` around the first place a query word appears (pure; unit-tested). */
export function snippet(text, query, len = 220) {
  const t = String(text).replace(/\s+/g, ' ').trim()
  if (t.length <= len) return t
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 1)
  const lower = t.toLowerCase()
  let at = -1
  for (const w of words) {
    const i = lower.indexOf(w)
    if (i !== -1 && (at === -1 || i < at)) at = i
  }
  const start = Math.max(0, (at === -1 ? 0 : at) - Math.floor(len / 4))
  const piece = t.slice(start, start + len).trim()
  return `${start > 0 ? '…' : ''}${piece}${start + len < t.length ? '…' : ''}`
}
