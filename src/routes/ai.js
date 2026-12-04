import { Router } from 'express'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { cached } from '../lib/cache.js'
import { escapeRegex } from '../lib/escapeRegex.js'
import { HttpError } from '../lib/httpError.js'
import { snippet } from '../lib/snippet.js'
import { AiAnswer, AiUsage, QuestionItem } from '../models/Ai.js'
import { Paper } from '../models/Paper.js'
import { requireAuth } from '../middleware/auth.js'
import { aiLimiter, searchLimiter } from '../middleware/rateLimit.js'
import { accessFor, isUnlocked } from '../services/access.js'
import { aiEnabled, solveQuestion } from '../services/ai.js'
import { aiSearchSchema, parseOrThrow } from '../validators/paper.js'

const router = Router()

router.get('/status', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60')
  res.json({ success: true, data: { search: true, extraction: env.EXTRACT_TEXT, solve: aiEnabled(), dailyLimit: env.AI_DAILY_LIMIT } })
})

// "Search a question": full-text search across the text of every approved paper. Signed-in users only
// (short excerpts only — opening the paper itself still costs points).
router.get('/search', requireAuth, searchLimiter, async (req, res) => {
  const q = parseOrThrow(aiSearchSchema, req.query)
  const base = { approved: true, ...(q.department ? { department: q.department } : {}) }

  const hits = await cached(`ai:search:${q.q.toLowerCase()}|${q.department ?? ''}`, 15_000, async () => {
    let rows = await QuestionItem.find({ ...base, $text: { $search: q.q } }, { score: { $meta: 'textScore' } })
      .sort({ score: { $meta: 'textScore' } })
      .limit(20)
      .maxTimeMS(500)
      .lean()
    if (!rows.length) rows = await QuestionItem.find({ ...base, text: new RegExp(escapeRegex(q.q), 'i') }).limit(20).maxTimeMS(500).lean() // Bangla / partial words
    const papers = await Paper.find({ _id: { $in: rows.map((r) => r.paper) } }).select('courseName courseCode department term year semester examType').lean()
    const byId = new Map(papers.map((p) => [String(p._id), p]))
    return rows
      .filter((r) => byId.has(String(r.paper)))
      .map((r) => {
        const p = byId.get(String(r.paper))
        return { paper: String(r.paper), idx: r.idx, page: r.page, number: r.number, snippet: snippet(r.text, q.q), courseName: p.courseName, courseCode: p.courseCode, department: p.department, term: p.term, year: p.year, semester: p.semester, examType: p.examType }
      })
  })
  res.set('Cache-Control', 'private, no-store')
  res.json({ success: true, data: hits })
})

async function paperAccess(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, 'Paper not found.')
  const doc = await Paper.findById(req.params.id).select('courseCode courseName status uploader textStatus pageCount').lean()
  const access = doc ? await accessFor(doc, req.user) : { see: false }
  if (!doc || !access.see) throw new HttpError(404, 'Paper not found.')
  if (!(await isUnlocked(doc, req.user, access))) throw new HttpError(402, 'Open this paper first to use the study helper on it.', undefined, 'NOT_UNLOCKED')
  return doc
}

// The questions found inside one paper (with the page each is on, so the reader can jump to it).
router.get('/papers/:id/questions', requireAuth, aiLimiter, async (req, res) => {
  const doc = await paperAccess(req)
  const rows = await QuestionItem.find({ paper: doc._id }).sort({ idx: 1 }).lean()
  const solved = new Set((await AiAnswer.find({ paper: doc._id }).select('idx').lean()).map((a) => a.idx))
  res.set('Cache-Control', 'private, no-store')
  res.json({
    success: true,
    data: { textStatus: doc.textStatus, pageCount: doc.pageCount ?? null, solve: aiEnabled(), items: rows.map((r) => ({ idx: r.idx, page: r.page, number: r.number, text: r.text, solved: solved.has(r.idx) })) },
  })
})

// A worked solution. The first request asks the model; everyone after that gets the saved answer instantly.
router.post('/papers/:id/questions/:idx/solve', requireAuth, aiLimiter, async (req, res) => {
  const doc = await paperAccess(req)
  const idx = Number.parseInt(req.params.idx, 10)
  if (!Number.isInteger(idx) || idx < 0 || idx > 500) throw new HttpError(404, 'Question not found.')
  const item = await QuestionItem.findOne({ paper: doc._id, idx }).lean()
  if (!item) throw new HttpError(404, 'Question not found.')

  const saved = await AiAnswer.findOne({ paper: doc._id, idx }).lean()
  if (saved) return res.json({ success: true, data: { text: saved.text, model: saved.model, cached: true } })

  if (!aiEnabled()) throw new HttpError(501, 'The AI helper is not switched on for this site.', undefined, 'AI_OFF')
  const day = new Date().toISOString().slice(0, 10)
  const usage = await AiUsage.findOneAndUpdate({ uid: req.user.uid, day }, { $inc: { count: 1 } }, { upsert: true, new: true })
  if (usage.count > env.AI_DAILY_LIMIT) throw new HttpError(429, `You have used your ${env.AI_DAILY_LIMIT} AI answers for today. Saved answers are still free — try again tomorrow.`, undefined, 'AI_LIMIT')

  const { text, model } = await solveQuestion({ question: item.text, course: `${doc.courseCode} ${doc.courseName}` })
  await AiAnswer.updateOne({ paper: doc._id, idx }, { $setOnInsert: { text, model } }, { upsert: true })
  res.json({ success: true, data: { text, model, cached: false } })
})

export default router
