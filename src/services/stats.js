/** Pure helpers for the admin statistics (kept free of DB code so they are unit-testable). */

/** 'YYYY-MM-DD' for a moment in a given IANA time zone. */
export const dayKey = (date, tz) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)

/** The last `n` calendar days (oldest → newest) in `tz`. */
export function lastDays(now, n, tz) {
  const out = []
  for (let i = n - 1; i >= 0; i--) out.push(dayKey(new Date(now.getTime() - i * 86_400_000), tz))
  return [...new Set(out)]
}

/** Merge sparse DB rows ({_id:'YYYY-MM-DD', n}) into a gap-free series with zeros. */
export function fillSeries(days, downloadRows, uploadRows) {
  const d = new Map(downloadRows.map((r) => [r._id, r.n]))
  const u = new Map(uploadRows.map((r) => [r._id, r.n]))
  return days.map((date) => ({ date, downloads: d.get(date) ?? 0, uploads: u.get(date) ?? 0 }))
}

/** 'YYYY-MM-DD' shifted back by whole calendar months. */
export function shiftMonths(key, months) {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + months, d))
  return dt.toISOString().slice(0, 10)
}

/** Headline numbers: today / this month / last 6 months / last 12 months. */
export function summarize(series, todayKey) {
  const monthPrefix = todayKey.slice(0, 7)
  const from6 = shiftMonths(todayKey, -6)
  const from12 = shiftMonths(todayKey, -12)
  const sum = (pred, field) => series.filter((r) => pred(r.date)).reduce((a, r) => a + r[field], 0)
  const pack = (field) => ({
    today: sum((dt) => dt === todayKey, field),
    month: sum((dt) => dt.startsWith(monthPrefix), field),
    last6m: sum((dt) => dt > from6, field),
    last12m: sum((dt) => dt > from12, field),
  })
  return { downloads: pack('downloads'), uploads: pack('uploads') }
}
