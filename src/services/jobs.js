import { readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { env } from '../config/env.js'
import { clearCache } from '../lib/cache.js'
import { logger } from '../lib/logger.js'
import { AiAnswer, QuestionItem } from '../models/Ai.js'
import { Unlock } from '../models/Ledger.js'
import { Paper } from '../models/Paper.js'
import { Lock, Notification, Task } from '../models/Staff.js'
import { remove } from '../storage/index.js'
import { tmpDir } from '../storage/local.js'

/** Run `fn` only if no other process holds the lock — so with many workers/servers a job runs once. */
export async function withLock(name, ttlMs, fn) {
  const now = new Date()
  try {
    const got = await Lock.findOneAndUpdate({ name, $or: [{ until: { $lt: now } }, { until: { $exists: false } }] }, { $set: { until: new Date(now.getTime() + ttlMs) } }, { upsert: true, new: true })
    if (!got) return false
  } catch (err) {
    if (err?.code === 11000) return false // someone else holds it
    throw err
  }
  try {
    await fn()
    return true
  } finally {
    await Lock.updateOne({ name }, { $set: { until: new Date(0) } }).catch(() => {})
  }
}

/** Delete rejected papers whose author did not fix them within REJECT_TTL_DAYS (default 3). */
export async function sweepRejected(now = new Date()) {
  const cutoff = new Date(now.getTime() - env.REJECT_TTL_DAYS * 86_400_000)
  const due = await Paper.find({
    status: 'rejected',
    $or: [{ rejectedAt: { $lt: cutoff } }, { rejectedAt: { $exists: false }, updatedAt: { $lt: cutoff } }],
  })
    .select('+file.storedName file.storage courseCode courseName uploader')
    .limit(200)
    .lean()

  for (const p of due) {
    await remove(p.file.storedName, p.file.storage).catch((err) => logger.warn({ err, paper: String(p._id) }, 'sweep: file removal failed'))
    await Promise.all([
      Paper.deleteOne({ _id: p._id, status: 'rejected' }), // re-checked: a concurrent re-accept wins
      QuestionItem.deleteMany({ paper: p._id }),
      AiAnswer.deleteMany({ paper: p._id }),
      Unlock.deleteMany({ paper: p._id }),
      Task.updateMany({ paper: p._id, status: 'open' }, { $set: { status: 'cancelled', note: 'Paper was removed' } }),
    ])
    await Notification.create({ uid: p.uploader.uid, type: 'info', title: `${p.courseCode} — ${p.courseName}`, message: `This rejected paper was removed automatically after ${env.REJECT_TTL_DAYS} days. You can upload a corrected version any time.` })
  }
  if (due.length) clearCache()
  return due.length
}

/** Leftover temp uploads (crashed requests) older than a day. */
export async function sweepTemp(maxAgeMs = 86_400_000) {
  let n = 0
  for (const f of await readdir(tmpDir).catch(() => [])) {
    const p = path.join(tmpDir, f)
    const st = await stat(p).catch(() => null)
    if (st && Date.now() - st.mtimeMs > maxAgeMs) {
      await rm(p, { force: true })
      n++
    }
  }
  return n
}

export function startJobs() {
  const tick = async () => {
    try {
      await withLock('sweep', 10 * 60_000, async () => {
        const removed = await sweepRejected()
        const temp = await sweepTemp()
        if (removed || temp) logger.info({ removed, temp }, 'sweep finished')
      })
    } catch (err) {
      logger.error({ err }, 'sweep failed')
    }
  }
  setTimeout(tick, 30_000).unref()
  setInterval(tick, 30 * 60_000).unref()
}
