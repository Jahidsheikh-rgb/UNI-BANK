import { Router } from 'express'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { cached, clearCache } from '../lib/cache.js'
import { escapeRegex } from '../lib/escapeRegex.js'
import { HttpError } from '../lib/httpError.js'
import { inspectPdf } from '../lib/pdf.js'
import { AiAnswer, QuestionItem } from '../models/Ai.js'
import { DownloadEvent, PointTx, Unlock } from '../models/Ledger.js'
import { Paper, toPublic } from '../models/Paper.js'
import { Task } from '../models/Staff.js'
import { User } from '../models/User.js'
import { optionalAuth, requireAuth, requireVerifiedEmail } from '../middleware/auth.js'
import { fileLimiter, rangeLimiter, uploadLimiter } from '../middleware/rateLimit.js'
import { uploadPdf } from '../middleware/upload.js'
import { accessFor } from '../services/access.js'
import { enqueueExtraction } from '../services/extraction.js'
import { revokeUploadPoints } from '../services/points.js'
import { isFirstRange, serveStored } from '../services/serveFile.js'
import * as storage from '../storage/index.js'
import { discard, newStoredName } from '../storage/local.js'
import { listQuerySchema, normalizePaperBody, paperSchema, parseOrThrow } from '../validators/paper.js'

const router = Router()
const pub = (d, opts) => toPublic(d, { rejectTtlDays: env.REJECT_TTL_DAYS, ...opts })

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  popular: { downloads: -1, _id: -1 },
  year: { year: -1, createdAt: -1 },
}

const ensureId = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Paper not found.')
  return id
}

// ── Public: browse approved papers ────────────────────────────────────────────
router.get('/', async (req, res) => {
  const q = parseOrThrow(listQuerySchema, req.query)

  // Identical visitors share one answer for a few seconds: a cache hit is a Map lookup (sub-millisecond),
  // so a rush of thousands of people opening the same page costs the database one query.
  const payload = await cached(`list:${JSON.stringify(q)}`, 5000, async () => {
    // Only whitelisted, validated primitives reach the query — no operator injection possible.
    const filter = { status: 'approved' }
    for (const k of ['level', 'faculty', 'department', 'semester', 'term', 'examType', 'year']) if (q[k] !== undefined) filter[k] = q[k]
    if (q.q) {
      const re = new RegExp(escapeRegex(q.q), 'i')
      filter.$or = [{ courseCode: re }, { courseName: re }, { tags: re }]
    }
    const [items, total] = await Promise.all([
      Paper.find(filter).sort(SORTS[q.sort]).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Paper.countDocuments(filter),
    ])
    return { success: true, data: items.map((d) => pub(d)), meta: { page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)) } }
  })

  // s-maxage lets a CDN (Cloudflare etc.) answer repeat requests without touching the server at all.
  res.set('Cache-Control', 'public, max-age=5, s-maxage=30, stale-while-revalidate=60')
  res.json(payload)
})

// ── Signed-in: my uploads (must be registered before /:id) ───────────────────
router.get('/mine', requireAuth, async (req, res) => {
  const items = await Paper.find({ 'uploader.uid': req.user.uid }).sort({ createdAt: -1 }).limit(200).lean()
  res.set('Cache-Control', 'private, no-store')
  res.json({ success: true, data: items.map((d) => pub(d)) })
})

// ── Upload (up to MAX_FILE_MB, default 100) ──────────────────────────────────
router.post('/', requireAuth, requireVerifiedEmail, uploadLimiter, uploadPdf, async (req, res) => {
  const tmp = req.file?.path
  let keepTmp = false // S3 mode keeps the temp copy until text extraction has read it
  try {
    if (!req.file) throw new HttpError(400, 'Please attach a PDF file.', { file: 'Please attach a PDF file.' })
    const input = parseOrThrow(paperSchema, normalizePaperBody(req.body))

    if (!req.user.isAdmin) {
      const pending = await Paper.countDocuments({ 'uploader.uid': req.user.uid, status: 'pending' })
      if (pending >= env.MAX_PENDING_PER_USER) {
        throw new HttpError(429, 'You already have several papers waiting for review. Please wait until some are reviewed.')
      }
    }

    const info = await inspectPdf(tmp) // streaming: safe for 100 MB files
    if (!info.ok) throw new HttpError(400, info.reason, { file: info.reason })

    const storedName = newStoredName()
    const stored = await storage.put(tmp, storedName)
    keepTmp = stored.storage === 's3'
    try {
      const doc = await Paper.create({
        ...input,
        status: req.user.isAdmin ? 'approved' : 'pending', // everyone else is moderated
        ...(req.user.isAdmin ? { approvedAt: new Date(), approvedBy: req.user.uid, pointsAwarded: true, reviewedBy: { uid: req.user.uid, name: req.user.name } } : {}),
        uploader: { uid: req.user.uid, name: req.user.name },
        uploaderEmail: req.user.email,
        file: { storedName, size: info.size, sha256: info.sha256, storage: stored.storage },
        textStatus: 'pending',
      })
      enqueueExtraction({ paperId: doc._id, localPath: stored.localPath, cleanup: stored.cleanup }) // searchable text, in the background
      clearCache()
      res.status(201).json({ success: true, data: pub(doc.toObject()) })
    } catch (err) {
      await storage.remove(storedName, stored.storage).catch(() => {})
      keepTmp = false
      if (err?.code === 11000) {
        throw new HttpError(409, 'This exact file has already been uploaded.', { file: 'This exact file has already been uploaded.' })
      }
      throw err
    }
  } finally {
    if (tmp && !keepTmp) await discard(tmp)
  }
})

// ── One paper (metadata + what the caller may do with it) ────────────────────
router.get('/:id', optionalAuth, async (req, res) => {
  const doc = await Paper.findById(ensureId(req.params.id)).select('+uploaderEmail').lean()
  const access = doc ? await accessFor(doc, req.user) : { see: false }
  if (!doc || !access.see) throw new HttpError(404, 'Paper not found.') // 404, not 403: don't reveal that it exists

  let mine = null
  if (req.user) {
    mine = {
      free: access.free,
      unlocked: access.free || !!(await Unlock.exists({ uid: req.user.uid, paper: doc._id })),
      cost: env.POINTS_UNLOCK_COST,
      balance: req.user.profile.points,
    }
  }
  res.set('Cache-Control', 'private, no-cache')
  res.json({ success: true, data: { ...pub(doc, { admin: !!req.user?.isStaff }), access: mine } })
})

// ── Unlock: pay once (default 5 points) to read and download a paper ─────────
router.post('/:id/unlock', requireAuth, async (req, res) => {
  const doc = await Paper.findById(ensureId(req.params.id)).select('courseCode status uploader').lean()
  const access = doc ? await accessFor(doc, req.user) : { see: false }
  if (!doc || !access.see) throw new HttpError(404, 'Paper not found.')

  const balance = async () => (await User.findOne({ uid: req.user.uid }).select('points').lean()).points
  if (access.free) return res.json({ success: true, data: { unlocked: true, charged: 0, balance: await balance() } })

  const cost = env.POINTS_UNLOCK_COST
  try {
    await Unlock.create({ uid: req.user.uid, paper: doc._id, cost }) // unique (user, paper) → a double-click can't be charged twice
  } catch (err) {
    if (err?.code === 11000) return res.json({ success: true, data: { unlocked: true, charged: 0, balance: await balance() } })
    throw err
  }

  // Atomic "spend if enough": the filter and the decrement are one operation, so the balance can never go negative.
  const after = cost === 0 ? await User.findOne({ uid: req.user.uid }) : await User.findOneAndUpdate({ uid: req.user.uid, points: { $gte: cost } }, { $inc: { points: -cost } }, { new: true })
  if (!after) {
    await Unlock.deleteOne({ uid: req.user.uid, paper: doc._id })
    throw new HttpError(402, `You need ${cost} points to open this paper. Upload a paper to earn more.`, undefined, 'INSUFFICIENT_POINTS')
  }
  if (cost > 0) await PointTx.create({ uid: req.user.uid, delta: -cost, reason: 'unlock', paper: doc._id, note: doc.courseCode, balance: after.points })
  res.json({ success: true, data: { unlocked: true, charged: cost, balance: after.points } })
})

// ── The PDF itself: only to signed-in users who unlocked it (Range-capable) ──
router.get('/:id/file', requireAuth, fileLimiter, rangeLimiter, async (req, res, next) => {
  const doc = await Paper.findById(ensureId(req.params.id)).select('+file.storedName file.storage file.size courseCode examType year status uploader department').lean()
  const access = doc ? await accessFor(doc, req.user) : { see: false }
  if (!doc || !access.see) throw new HttpError(404, 'Paper not found.')
  if (!access.free && !(await Unlock.exists({ uid: req.user.uid, paper: doc._id }))) {
    throw new HttpError(402, `Unlock this paper first (${env.POINTS_UNLOCK_COST} points).`, undefined, 'NOT_UNLOCKED')
  }

  const download = req.query.download === '1'
  const filename = `${doc.courseCode.replace(/[^A-Za-z0-9-]/g, '')}_${doc.examType}_${doc.year}.pdf`
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff', // never let a browser re-interpret the bytes
    'Content-Security-Policy': "default-src 'none'; sandbox", // if ever opened directly, it runs with no privileges
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  })

  // Count real use only: not the author's own opens, not moderators reviewing, and only once per read
  // (the reader fetches big files in many Range requests).
  if (doc.status === 'approved' && !access.free && isFirstRange(req)) {
    Paper.updateOne({ _id: doc._id }, { $inc: download ? { downloads: 1 } : { views: 1 } }).exec().catch((err) => req.log?.warn({ err }, 'counter update failed'))
    if (download) DownloadEvent.create({ kind: 'paper', item: doc._id, department: doc.department, uid: req.user.uid }).catch((err) => req.log?.warn({ err }, 'event log failed'))
  }
  return serveStored(res, next, doc, { download, filename })
})

// ── Edit metadata (owner or admin). Changes to a live paper go back to review. ─
router.patch('/:id', requireAuth, async (req, res) => {
  const input = parseOrThrow(paperSchema, normalizePaperBody(req.body))
  const doc = await Paper.findById(ensureId(req.params.id))
  if (!doc || !(req.user.isAdmin || req.user.uid === doc.uploader.uid)) throw new HttpError(404, 'Paper not found.')

  Object.assign(doc, input)
  if (!req.user.isAdmin) {
    doc.status = 'pending'
    doc.rejectionReason = undefined
    doc.rejectedAt = undefined // fixing it stops the auto-delete countdown
    doc.approvedAt = undefined
    doc.approvedBy = undefined
  }
  await doc.save()
  await QuestionItem.updateMany({ paper: doc._id }, { $set: { approved: doc.status === 'approved', department: doc.department, level: doc.level } })
  clearCache()
  res.json({ success: true, data: pub(doc.toObject()) })
})

// ── Delete (owner or admin) ───────────────────────────────────────────────────
router.delete('/:id', requireAuth, async (req, res) => {
  const doc = await Paper.findById(ensureId(req.params.id)).select('+file.storedName file.storage uploader courseCode')
  if (!doc || !(req.user.isAdmin || req.user.uid === doc.uploader.uid)) throw new HttpError(404, 'Paper not found.')
  await revokeUploadPoints(doc) // delete-and-reupload must not pay twice
  await Promise.all([
    Paper.deleteOne({ _id: doc._id }),
    Unlock.deleteMany({ paper: doc._id }),
    QuestionItem.deleteMany({ paper: doc._id }),
    AiAnswer.deleteMany({ paper: doc._id }),
    Task.updateMany({ paper: doc._id, status: 'open' }, { $set: { status: 'cancelled', note: 'Paper was removed' } }),
  ])
  await storage.remove(doc.file.storedName, doc.file.storage).catch((err) => req.log?.warn({ err }, 'file removal failed'))
  clearCache()
  res.status(204).end()
})

export default router
