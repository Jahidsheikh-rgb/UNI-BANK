import { Router } from 'express'
import { env } from '../config/env.js'
import { PROGRAM_BY_ID } from '../config/taxonomy.js'
import { HttpError } from '../lib/httpError.js'
import { sniffImage } from '../lib/image.js'
import { Paper } from '../models/Paper.js'
import { Notification } from '../models/Staff.js'
import { PointTx } from '../models/Ledger.js'
import { User } from '../models/User.js'
import { requireAuth, requireAuthNoOtp, requireAuthPwd } from '../middleware/auth.js'
import { avatarLimiter } from '../middleware/rateLimit.js'
import { uploadAvatar } from '../middleware/upload.js'
import { awardSignupBonus } from '../services/points.js'
import { removeImage, saveImage } from '../services/images.js'
import { parseOrThrow, profileSchema } from '../validators/paper.js'

const router = Router()

/** What the web app needs to know about the signed-in user. */
export async function meView(req) {
  const p = await User.findOne({ uid: req.user.uid }).lean()
  return {
    uid: p.uid,
    name: p.name,
    email: p.email,
    faculty: p.faculty,
    department: p.department,
    avatar: p.avatar,
    points: p.points,
    isAdmin: req.user.isAdmin,
    role: req.user.role,
    mustChangePassword: !!p.mustChangePassword,
    emailVerified: req.user.emailVerified,
    otp: { required: env.REQUIRE_EMAIL_OTP, verified: req.user.otpOk },
    costs: { unlock: env.POINTS_UNLOCK_COST, upload: env.POINTS_UPLOAD_REWARD, signup: env.POINTS_SIGNUP_BONUS },
  }
}

router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

// Reachable before the email code is entered (that's how the app learns it must ask for one).
router.get('/', requireAuthNoOtp, async (req, res) => {
  if (req.user.otpOk) await awardSignupBonus(req.user.uid) // first successful sign-in → welcome points (once)
  res.json({ success: true, data: await meView(req) })
})

router.patch('/', requireAuth, async (req, res) => {
  const input = parseOrThrow(profileSchema, req.body)
  const set = {}
  if (input.name !== undefined) set.name = input.name
  if (input.department !== undefined) {
    set.department = input.department
    set.faculty = input.department ? PROGRAM_BY_ID[input.department].faculty : null
  }
  if (Object.keys(set).length) await User.updateOne({ uid: req.user.uid }, { $set: set })
  // Names are denormalised onto papers (public listings); keep them in step.
  if (set.name) await Paper.updateMany({ 'uploader.uid': req.user.uid }, { $set: { 'uploader.name': set.name } })
  res.json({ success: true, data: await meView(req) })
})

router.post('/avatar', requireAuth, avatarLimiter, uploadAvatar, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Please choose an image.', { file: 'Please choose an image.' })
  const kind = sniffImage(req.file.buffer) // trust the bytes, not the declared type
  if (!kind) throw new HttpError(400, 'That file is not a valid JPG, PNG or WebP image.', { file: 'That file is not a valid image.' })
  const name = await saveImage(req.file.buffer, 'avatar', kind.ext, kind.mime, req.user.uid)
  const old = await User.findOneAndUpdate({ uid: req.user.uid }, { $set: { avatar: name } }, { new: false })
  await removeImage(old?.avatar)
  res.json({ success: true, data: await meView(req) })
})

router.delete('/avatar', requireAuth, async (req, res) => {
  const old = await User.findOneAndUpdate({ uid: req.user.uid }, { $set: { avatar: null } }, { new: false })
  await removeImage(old?.avatar)
  res.json({ success: true, data: await meView(req) })
})

router.get('/points', requireAuth, async (req, res) => {
  const rows = await PointTx.find({ uid: req.user.uid }).sort({ createdAt: -1 }).limit(30).lean()
  res.json({
    success: true,
    data: rows.map((r) => ({ id: String(r._id), delta: r.delta, reason: r.reason, note: r.note || '', balance: r.balance, createdAt: r.createdAt })),
  })
})

// Pop-up messages for the home page (e.g. "your paper was rejected, and why").
router.get('/notifications', requireAuth, async (req, res) => {
  const rows = await Notification.find({ uid: req.user.uid, readAt: { $exists: false } }).sort({ createdAt: -1 }).limit(10).lean()
  res.json({
    success: true,
    data: rows.map((n) => ({ id: String(n._id), type: n.type, title: n.title, message: n.message, paper: n.paper ? String(n.paper) : null, deleteAt: n.deleteAt, by: n.by, createdAt: n.createdAt })),
  })
})
router.post('/notifications/read', requireAuth, async (req, res) => {
  await Notification.updateMany({ uid: req.user.uid, readAt: { $exists: false } }, { $set: { readAt: new Date() } })
  res.json({ success: true })
})

// Called by the web app right after the person has set their own password (admin-created accounts start with a temporary one).
router.post('/password-changed', requireAuthPwd, async (req, res) => {
  await User.updateOne({ uid: req.user.uid }, { $set: { mustChangePassword: false } })
  res.json({ success: true, data: await meView(req) })
})

export default router
