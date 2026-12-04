import { Router } from 'express'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { PROGRAMS } from '../config/taxonomy.js'
import { clearCache } from '../lib/cache.js'
import { escapeRegex } from '../lib/escapeRegex.js'
import { HttpError } from '../lib/httpError.js'
import { sniffImage } from '../lib/image.js'
import { DownloadEvent } from '../models/Ledger.js'
import { Paper, toPublic } from '../models/Paper.js'
import { Resource } from '../models/Resource.js'
import { Task, TeamMember, taskToPublic, teamToPublic } from '../models/Staff.js'
import { User } from '../models/User.js'
import { requireAdmin, requireAuth } from '../middleware/auth.js'
import { uploadAvatar, uploadPdf } from '../middleware/upload.js'
import { createModerator, setBlocked, setModerator } from '../services/accounts.js'
import { removeImage, saveImage } from '../services/images.js'
import { approvePaper, rejectPaper } from '../services/moderation.js'
import { credit } from '../services/points.js'
import { saveResource } from '../services/resources.js'
import { dayKey, fillSeries, lastDays, summarize } from '../services/stats.js'
import * as storage from '../storage/index.js'
import {
  adminListSchema, adminUsersSchema, blockSchema, giftSchema, moderatorSchema, parseOrThrow, rejectSchema, roleSchema,
  taskCreateSchema, taskListSchema, teamSchema,
} from '../validators/paper.js'

const router = Router()
router.use(requireAuth, requireAdmin) // every route below is admin-only, enforced from the signed token claim
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

const pub = (d, opts) => toPublic(d, { admin: true, rejectTtlDays: env.REJECT_TTL_DAYS, ...opts })
const by = (req) => ({ uid: req.user.uid, name: req.user.name })
const idOr404 = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Not found.')
  return id
}
const uidOr404 = (uid) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(uid))) throw new HttpError(404, 'User not found.')
  return String(uid)
}
const paging = (total, page, limit) => ({ page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) })

// ── Overview numbers ──────────────────────────────────────────────────────────
router.get('/overview', async (_req, res) => {
  const [rows, users, admins, moderators, blocked, resources, openTasks] = await Promise.all([
    Paper.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, downloads: { $sum: '$downloads' } } }]),
    User.countDocuments(),
    User.countDocuments({ role: 'admin' }),
    User.countDocuments({ role: 'moderator' }),
    User.countDocuments({ blocked: true }),
    Resource.countDocuments(),
    Task.countDocuments({ status: 'open' }),
  ])
  const out = { pending: 0, approved: 0, rejected: 0, downloads: 0, users, admins, moderators, blocked, resources, openTasks }
  for (const r of rows) {
    out[r._id] = r.n
    out.downloads += r.downloads
  }
  res.json({ success: true, data: out })
})

// ── Statistics: headline totals, day-by-day series, per-program counts ───────
router.get('/stats', async (_req, res) => {
  const tz = env.STATS_TZ
  const now = new Date()
  const days = lastDays(now, 366, tz)
  const since = new Date(now.getTime() - 368 * 86_400_000)
  const day = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: tz } }

  const [dl, up, byDept, usersByDept] = await Promise.all([
    DownloadEvent.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: day, n: { $sum: 1 } } }]),
    Paper.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: day, n: { $sum: 1 } } }]),
    Paper.aggregate([
      {
        $group: {
          _id: '$department',
          approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          downloads: { $sum: '$downloads' },
        },
      },
    ]),
    User.aggregate([{ $group: { _id: '$department', n: { $sum: 1 } } }]),
  ])

  const series = fillSeries(days, dl, up)
  const merged = new Map(byDept.map((r) => [r._id, r]))
  const usersMap = new Map(usersByDept.map((r) => [r._id, r.n]))
  const departments = PROGRAMS.map((p) => ({
    department: p.id, faculty: p.faculty, level: p.level,
    approved: merged.get(p.id)?.approved ?? 0, pending: merged.get(p.id)?.pending ?? 0, downloads: merged.get(p.id)?.downloads ?? 0, users: usersMap.get(p.id) ?? 0,
  }))
  res.json({ success: true, data: { timezone: tz, today: dayKey(now, tz), summary: summarize(series, dayKey(now, tz)), series, departments } })
})

// ── Paper review queue (pending / approved / rejected) ───────────────────────
router.get('/questions', async (req, res) => {
  const q = parseOrThrow(adminListSchema, req.query)
  const filter = { status: q.status }
  const [items, total] = await Promise.all([
    Paper.find(filter)
      .select('+uploaderEmail')
      .sort(q.status === 'pending' ? { createdAt: 1 } : q.status === 'rejected' ? { rejectedAt: 1, updatedAt: 1 } : { createdAt: -1 }) // oldest-first queue; soonest-to-be-deleted first
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Paper.countDocuments(filter),
  ])
  const open = await Task.find({ type: 'review', status: 'open', paper: { $in: items.map((i) => i._id) } }).select('paper assignee').lean()
  const assigned = new Map(open.map((t) => [String(t.paper), t.assignee.name]))
  res.json({ success: true, data: items.map((d) => ({ ...pub(d), assignedTo: assigned.get(String(d._id)) ?? null })), meta: paging(total, q.page, q.limit) })
})

router.post('/questions/:id/approve', async (req, res) => {
  const out = await approvePaper(idOr404(req.params.id), by(req)) // also used to accept a rejected paper again
  if (!out) throw new HttpError(404, 'Paper not found.')
  await Task.updateMany({ paper: out.doc._id, type: 'review', status: 'open' }, { $set: { status: 'completed', result: 'approved', completedAt: new Date(), note: `Approved by ${req.user.name}` } })
  req.log.info({ admin: req.user.uid, paper: String(out.doc._id), rewarded: out.rewarded }, 'paper approved')
  res.json({ success: true, data: pub(out.doc), rewarded: out.rewarded })
})

router.post('/questions/:id/reject', async (req, res) => {
  const { reason } = parseOrThrow(rejectSchema, req.body)
  const out = await rejectPaper(idOr404(req.params.id), reason, by(req))
  if (!out) throw new HttpError(404, 'Paper not found.')
  await Task.updateMany({ paper: out.doc._id, type: 'review', status: 'open' }, { $set: { status: 'completed', result: 'rejected', completedAt: new Date(), note: `Rejected by ${req.user.name}` } })
  req.log.info({ admin: req.user.uid, paper: String(out.doc._id) }, 'paper rejected')
  res.json({ success: true, data: pub(out.doc) })
})

// ── Users & staff ─────────────────────────────────────────────────────────────
const USER_SORTS = {
  joined: { createdAt: -1 },
  name: { name: 1 },
  points: { points: -1, name: 1 },
  department: { faculty: 1, department: 1, name: 1 }, // grouped by faculty, then program
}

router.get('/users', async (req, res) => {
  const q = parseOrThrow(adminUsersSchema, req.query)
  const filter = {}
  if (q.role === 'admin') filter.role = 'admin'
  if (q.role === 'moderator') filter.role = 'moderator'
  if (q.role === 'user') filter.role = { $nin: ['admin', 'moderator'] }
  if (q.blocked !== undefined) filter.blocked = q.blocked ? true : { $ne: true }
  if (q.faculty) filter.faculty = q.faculty
  const levelIds = q.level ? PROGRAMS.filter((p) => p.level === q.level).map((p) => p.id) : null
  if (q.department) filter.department = levelIds && !levelIds.includes(q.department) ? '__none__' : q.department
  else if (levelIds) filter.department = { $in: levelIds }
  if (q.q) {
    const re = new RegExp(escapeRegex(q.q), 'i')
    filter.$or = [{ name: re }, { email: re }]
  }

  const [users, total] = await Promise.all([
    User.find(filter).sort(USER_SORTS[q.sort]).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    User.countDocuments(filter),
  ])
  const counts = await Paper.aggregate([
    { $match: { 'uploader.uid': { $in: users.map((u) => u.uid) } } },
    { $group: { _id: '$uploader.uid', submitted: { $sum: 1 }, approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } } } },
  ])
  const byUid = new Map(counts.map((c) => [c._id, c]))

  res.json({
    success: true,
    data: users.map((u) => ({
      uid: u.uid, name: u.name, email: u.email, faculty: u.faculty, department: u.department, avatar: u.avatar, points: u.points,
      role: u.role ?? 'user', isAdmin: u.role === 'admin' || !!u.isAdmin, blocked: !!u.blocked, blockedReason: u.blockedReason, createdAt: u.createdAt,
      uploads: byUid.get(u.uid)?.approved ?? 0, submitted: byUid.get(u.uid)?.submitted ?? 0,
    })),
    meta: paging(total, q.page, q.limit),
  })
})

// Gift points to a user. Positive only; every gift is written to the ledger with the admin's id.
router.post('/users/:uid/points', async (req, res) => {
  const uid = uidOr404(req.params.uid)
  const { amount, note } = parseOrThrow(giftSchema, req.body)
  const balance = await credit(uid, amount, { reason: 'gift', by: req.user.uid, note: note || 'Gift from admin' })
  if (balance === null) throw new HttpError(404, 'User not found.')
  clearCache()
  req.log.info({ admin: req.user.uid, user: uid, amount }, 'points gifted')
  res.json({ success: true, data: { uid, balance } })
})

// Block / unblock a user or moderator (never an admin, never yourself).
router.post('/users/:uid/block', async (req, res) => {
  const uid = uidOr404(req.params.uid)
  const { blocked, reason } = parseOrThrow(blockSchema, req.body)
  await setBlocked(uid, blocked, { reason, actor: by(req) })
  if (blocked) await Task.updateMany({ 'assignee.uid': uid, status: 'open' }, { $set: { status: 'cancelled', note: 'Moderator was blocked' } })
  req.log.info({ admin: req.user.uid, user: uid, blocked }, 'user block changed')
  res.json({ success: true, data: { uid, blocked } })
})

// Make an existing account a moderator (or take it away). Admin rights are granted from the command line only.
router.post('/users/:uid/role', async (req, res) => {
  const uid = uidOr404(req.params.uid)
  const { role } = parseOrThrow(roleSchema, req.body)
  await setModerator(uid, role === 'moderator')
  if (role === 'user') await Task.updateMany({ 'assignee.uid': uid, status: 'open' }, { $set: { status: 'cancelled', note: 'Moderator role removed' } })
  req.log.info({ admin: req.user.uid, user: uid, role }, 'role changed')
  res.json({ success: true, data: { uid, role } })
})

// Create a brand-new moderator account with a password the admin chooses; they must change it at first sign-in.
router.post('/moderators', async (req, res) => {
  const input = parseOrThrow(moderatorSchema, req.body)
  const out = await createModerator({ ...input, createdBy: req.user.uid })
  req.log.info({ admin: req.user.uid, moderator: out.uid }, 'moderator created')
  res.status(201).json({ success: true, data: out })
})

router.get('/staff', async (_req, res) => {
  const mods = await User.find({ role: 'moderator' }).sort({ name: 1 }).limit(200).lean()
  const counts = await Task.aggregate([{ $match: { 'assignee.uid': { $in: mods.map((m) => m.uid) } } }, { $group: { _id: { uid: '$assignee.uid', status: '$status' }, n: { $sum: 1 } } }])
  const stat = (uid, status) => counts.find((c) => c._id.uid === uid && c._id.status === status)?.n ?? 0
  res.json({
    success: true,
    data: mods.map((m) => ({ uid: m.uid, name: m.name, email: m.email, blocked: !!m.blocked, mustChangePassword: !!m.mustChangePassword, createdAt: m.createdAt, open: stat(m.uid, 'open'), completed: stat(m.uid, 'completed') })),
  })
})

// ── Work lists for moderators ─────────────────────────────────────────────────
router.get('/tasks', async (req, res) => {
  const q = parseOrThrow(taskListSchema, req.query)
  const filter = { status: q.status, ...(q.assignee ? { 'assignee.uid': q.assignee } : {}) }
  const [items, total] = await Promise.all([
    Task.find(filter).sort(q.status === 'completed' ? { completedAt: -1 } : { createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Task.countDocuments(filter),
  ])
  const papers = await Paper.find({ _id: { $in: items.filter((t) => t.paper).map((t) => t.paper) } }).select('courseCode courseName status').lean()
  const byId = new Map(papers.map((p) => [String(p._id), p]))
  res.json({
    success: true,
    data: items.map((t) => ({ ...taskToPublic(t), paperInfo: t.paper && byId.get(String(t.paper)) ? { courseCode: byId.get(String(t.paper)).courseCode, courseName: byId.get(String(t.paper)).courseName, status: byId.get(String(t.paper)).status } : null })),
    meta: paging(total, q.page, q.limit),
  })
})

router.post('/tasks', async (req, res) => {
  const input = parseOrThrow(taskCreateSchema, req.body)
  const mod = await User.findOne({ uid: input.assignee, role: 'moderator', blocked: { $ne: true } }).lean()
  if (!mod) throw new HttpError(400, 'Choose an active moderator.', { assignee: 'Choose an active moderator.' })
  let paper
  if (input.type === 'review') {
    paper = await Paper.findById(input.paper).select('courseCode').lean()
    if (!paper) throw new HttpError(404, 'Paper not found.', { paper: 'Paper not found.' })
    const dup = await Task.findOne({ paper: paper._id, type: 'review', status: 'open' }).lean()
    if (dup) throw new HttpError(409, `Already assigned to ${dup.assignee.name}.`, { paper: `Already assigned to ${dup.assignee.name}.` })
  }
  const task = await Task.create({ type: input.type, title: input.title, instructions: input.instructions, ...(paper ? { paper: paper._id } : {}), assignee: { uid: mod.uid, name: mod.name }, createdBy: by(req) })
  res.status(201).json({ success: true, data: taskToPublic(task.toObject()) })
})

router.post('/tasks/:id/cancel', async (req, res) => {
  const t = await Task.findOneAndUpdate({ _id: idOr404(req.params.id), status: 'open' }, { $set: { status: 'cancelled', note: `Cancelled by ${req.user.name}` } }, { new: true }).lean()
  if (!t) throw new HttpError(404, 'Open task not found.')
  res.json({ success: true, data: taskToPublic(t) })
})

// ── Resources (books & notes) ─────────────────────────────────────────────────
router.post('/resources', uploadPdf, async (req, res) => {
  const data = await saveResource(req)
  clearCache('res:')
  res.status(201).json({ success: true, data })
})

router.delete('/resources/:id', async (req, res) => {
  const doc = await Resource.findByIdAndDelete(idOr404(req.params.id)).select('+file.storedName file.storage')
  if (!doc) throw new HttpError(404, 'Resource not found.')
  await storage.remove(doc.file.storedName, doc.file.storage).catch((err) => req.log?.warn({ err }, 'file removal failed'))
  clearCache('res:')
  res.status(204).end()
})

// ── Team (About page): name, role and photo ───────────────────────────────────
async function readPhoto(req) {
  if (!req.file) return null
  const kind = sniffImage(req.file.buffer) // trust the bytes, not the declared type
  if (!kind) throw new HttpError(400, 'That file is not a valid JPG, PNG or WebP image.', { file: 'That file is not a valid image.' })
  return saveImage(req.file.buffer, 'team', kind.ext, kind.mime, req.user.uid)
}

router.post('/team', uploadAvatar, async (req, res) => {
  const input = parseOrThrow(teamSchema, req.body)
  const photo = await readPhoto(req)
  const m = await TeamMember.create({ ...input, photo, createdBy: req.user.uid })
  clearCache('team')
  res.status(201).json({ success: true, data: teamToPublic(m.toObject()) })
})

router.patch('/team/:id', uploadAvatar, async (req, res) => {
  const input = parseOrThrow(teamSchema, req.body)
  const m = await TeamMember.findById(idOr404(req.params.id))
  if (!m) throw new HttpError(404, 'Team member not found.')
  const photo = await readPhoto(req)
  const old = m.photo
  Object.assign(m, input)
  if (photo) m.photo = photo
  else if (req.body.removePhoto === '1') m.photo = null
  await m.save()
  if (m.photo !== old) await removeImage(old)
  clearCache('team')
  res.json({ success: true, data: teamToPublic(m.toObject()) })
})

router.delete('/team/:id', async (req, res) => {
  const m = await TeamMember.findByIdAndDelete(idOr404(req.params.id))
  if (!m) throw new HttpError(404, 'Team member not found.')
  await removeImage(m.photo)
  clearCache('team')
  res.status(204).end()
})

export default router
