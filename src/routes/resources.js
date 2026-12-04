import { Router } from 'express'
import mongoose from 'mongoose'
import { cached } from '../lib/cache.js'
import { escapeRegex } from '../lib/escapeRegex.js'
import { HttpError } from '../lib/httpError.js'
import { DownloadEvent } from '../models/Ledger.js'
import { Resource, resourceToPublic } from '../models/Resource.js'
import { requireAuth } from '../middleware/auth.js'
import { fileLimiter, rangeLimiter } from '../middleware/rateLimit.js'
import { isFirstRange, serveStored } from '../services/serveFile.js'
import { parseOrThrow, resourceListSchema } from '../validators/paper.js'

const router = Router()
const ensureId = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Resource not found.')
  return id
}

// Public catalogue (metadata only)
router.get('/', async (req, res) => {
  const q = parseOrThrow(resourceListSchema, req.query)
  const payload = await cached(`res:${JSON.stringify(q)}`, 10_000, async () => {
    const filter = {}
    if (q.type) filter.type = q.type
    if (q.department) filter.department = q.department
    if (q.q) {
      const re = new RegExp(escapeRegex(q.q), 'i')
      filter.$or = [{ title: re }, { author: re }, { courseCode: re }]
    }
    const [items, total] = await Promise.all([
      Resource.find(filter).sort({ createdAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Resource.countDocuments(filter),
    ])
    return { success: true, data: items.map(resourceToPublic), meta: { page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)) } }
  })
  res.set('Cache-Control', 'public, max-age=10, s-maxage=60, stale-while-revalidate=120')
  res.json(payload)
})

router.get('/:id', async (req, res) => {
  const doc = await Resource.findById(ensureId(req.params.id)).lean()
  if (!doc) throw new HttpError(404, 'Resource not found.')
  res.json({ success: true, data: resourceToPublic(doc) })
})

// Free for any signed-in, verified user (these are published by moderators).
router.get('/:id/file', requireAuth, fileLimiter, rangeLimiter, async (req, res, next) => {
  const doc = await Resource.findById(ensureId(req.params.id)).select('+file.storedName file.storage title department').lean()
  if (!doc) throw new HttpError(404, 'Resource not found.')

  const download = req.query.download === '1'
  const filename = `${doc.title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'resource'}.pdf`
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  })
  if (download && isFirstRange(req)) {
    Resource.updateOne({ _id: doc._id }, { $inc: { downloads: 1 } }).exec().catch(() => {})
    DownloadEvent.create({ kind: 'resource', item: doc._id, department: doc.department, uid: req.user.uid }).catch(() => {})
  }
  return serveStored(res, next, doc, { download, filename })
})

export default router
