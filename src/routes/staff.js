import { Router } from 'express'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { clearCache } from '../lib/cache.js'
import { HttpError } from '../lib/httpError.js'
import { Paper, toPublic } from '../models/Paper.js'
import { Task, taskToPublic } from '../models/Staff.js'
import { requireAuth, requireStaff } from '../middleware/auth.js'
import { uploadPdf } from '../middleware/upload.js'
import { approvePaper, rejectPaper } from '../services/moderation.js'
import { saveResource } from '../services/resources.js'
import { parseOrThrow, rejectSchema, taskCompleteSchema, taskListSchema } from '../validators/paper.js'

/**
 * The moderator's whole world: the work an admin assigned to them. A moderator can act on a paper or upload a
 * resource ONLY while they hold an open task for it — checked here on every request, not just hidden in the UI.
 */
const router = Router()
router.use(requireAuth, requireStaff)
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

const who = (req) => ({ uid: req.user.uid, name: req.user.name })
const idOr404 = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Not found.')
  return id
}
const mine = (req, id, extra = {}) => Task.findOne({ _id: idOr404(id), 'assignee.uid': req.user.uid, ...extra })

router.get('/tasks', async (req, res) => {
  const q = parseOrThrow(taskListSchema, req.query)
  const filter = { 'assignee.uid': req.user.uid, status: q.status === 'cancelled' ? 'cancelled' : q.status }
  const [items, total] = await Promise.all([
    Task.find(filter).sort(q.status === 'completed' ? { completedAt: -1 } : { createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Task.countDocuments(filter),
  ])
  const papers = await Paper.find({ _id: { $in: items.filter((t) => t.paper).map((t) => t.paper) } }).select('courseCode courseName status').lean()
  const byId = new Map(papers.map((p) => [String(p._id), p]))
  res.json({
    success: true,
    data: items.map((t) => {
      const p = t.paper ? byId.get(String(t.paper)) : null
      return { ...taskToPublic(t), paperInfo: p ? { courseCode: p.courseCode, courseName: p.courseName, status: p.status } : null }
    }),
    meta: { page: q.page, limit: q.limit, total, pages: Math.max(1, Math.ceil(total / q.limit)) },
  })
})

router.get('/tasks/:id', async (req, res) => {
  const t = await mine(req, req.params.id).lean()
  if (!t) throw new HttpError(404, 'Task not found.')
  const paper = t.paper ? await Paper.findById(t.paper).select('+uploaderEmail').lean() : null
  res.json({ success: true, data: { ...taskToPublic(t), paperInfo: paper ? toPublic(paper, { admin: false, rejectTtlDays: env.REJECT_TTL_DAYS }) : null } })
})

// Manual "I'm done" — for resource and general tasks (review tasks complete themselves when the paper is decided).
router.post('/tasks/:id/complete', async (req, res) => {
  const { note } = parseOrThrow(taskCompleteSchema, req.body)
  const t = await mine(req, req.params.id, { status: 'open' })
  if (!t) throw new HttpError(404, 'Open task not found.')
  if (t.type === 'review') throw new HttpError(409, 'Approve or reject the paper to finish this task.')
  t.status = 'completed'
  t.result = t.type === 'resource' ? 'uploaded' : 'done'
  t.note = note
  t.completedAt = new Date()
  await t.save()
  res.json({ success: true, data: taskToPublic(t.toObject()) })
})

async function decide(req, res, kind) {
  const task = await mine(req, req.body.taskId ?? '', { status: 'open', type: 'review' })
  if (!task || String(task.paper) !== idOr404(req.params.id)) throw new HttpError(403, 'This paper is not on your work list.')
  const out = kind === 'approve' ? await approvePaper(task.paper, who(req)) : await rejectPaper(task.paper, parseOrThrow(rejectSchema, req.body).reason, who(req))
  if (!out) throw new HttpError(404, 'Paper not found.')
  task.status = 'completed'
  task.result = kind === 'approve' ? 'approved' : 'rejected'
  task.completedAt = new Date()
  task.note = kind === 'reject' ? req.body.reason : ''
  await task.save()
  req.log.info({ moderator: req.user.uid, paper: String(task.paper), kind }, 'moderator decision')
  res.json({ success: true, data: toPublic(out.doc, { rejectTtlDays: env.REJECT_TTL_DAYS }), task: taskToPublic(task.toObject()) })
}
router.post('/papers/:id/approve', (req, res) => decide(req, res, 'approve'))
router.post('/papers/:id/reject', (req, res) => decide(req, res, 'reject'))

// Upload a book or notes — only while holding an open "resource" task (its id is sent as `taskId`).
router.post('/resources', uploadPdf, async (req, res) => {
  const task = await mine(req, req.body.taskId ?? '', { status: 'open', type: 'resource' })
  if (!task) throw new HttpError(403, 'Upload books and notes from a resource task on your work list.')
  const data = await saveResource(req, { task: task._id })
  clearCache('res:')
  res.status(201).json({ success: true, data })
})

export default router
