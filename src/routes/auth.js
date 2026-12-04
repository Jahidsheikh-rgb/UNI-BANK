import { Router } from 'express'
import { HttpError } from '../lib/httpError.js'
import { User } from '../models/User.js'
import { requireAuthNoOtp } from '../middleware/auth.js'
import { otpSendLimiter, otpVerifyLimiter } from '../middleware/rateLimit.js'
import { sendOtpEmail } from '../services/mail.js'
import {
  OTP_MAX_ATTEMPTS, OTP_MAX_SENDS_PER_HOUR, OTP_RESEND_MS, OTP_TTL_MS, generateCode, hashCode, maskEmail, safeEqualHex,
} from '../services/otp.js'
import { awardSignupBonus } from '../services/points.js'
import { otpCodeSchema, parseOrThrow } from '../validators/paper.js'
import { meView } from './me.js'

const router = Router()
router.use(requireAuthNoOtp)
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

// Email a fresh 6-digit code. Cooldown + hourly cap stop it being used to spam someone's inbox.
router.post('/otp/send', otpSendLimiter, async (req, res) => {
  const { uid, email, name } = req.user
  if (!email) throw new HttpError(400, 'Your account has no email address, so we cannot send a code. Sign in with a different method.')

  const p = await User.findOne({ uid }).select('+otp').lean()
  const o = p?.otp ?? {}
  const now = Date.now()

  if (o.lastSentAt && now - o.lastSentAt < OTP_RESEND_MS) {
    const retryAfter = Math.ceil((OTP_RESEND_MS - (now - o.lastSentAt)) / 1000)
    return res.status(429).json({ success: false, message: `Please wait ${retryAfter}s before requesting another code.`, code: 'OTP_COOLDOWN', retryAfter })
  }
  const freshWindow = !o.windowStart || now - o.windowStart > 3600_000
  const sent = freshWindow ? 0 : o.sent ?? 0
  if (sent >= OTP_MAX_SENDS_PER_HOUR) throw new HttpError(429, 'Too many codes requested. Please try again in an hour.')

  const code = generateCode()
  await User.updateOne(
    { uid },
    { $set: { otp: { hash: hashCode(uid, code), expiresAt: now + OTP_TTL_MS, attempts: 0, lastSentAt: now, windowStart: freshWindow ? now : o.windowStart, sent: sent + 1 } } },
  )
  try {
    await sendOtpEmail({ to: email, name, code })
  } catch (err) {
    req.log.error({ err }, 'OTP email failed')
    throw new HttpError(502, 'We could not send the email right now. Please try again in a minute.')
  }
  res.json({ success: true, data: { email: maskEmail(email), retryAfter: OTP_RESEND_MS / 1000, expiresInMin: OTP_TTL_MS / 60_000 } })
})

router.post('/otp/verify', otpVerifyLimiter, async (req, res) => {
  const { code } = parseOrThrow(otpCodeSchema, req.body)
  const { uid } = req.user

  // Count the attempt FIRST and atomically, so parallel guesses cannot exceed the cap.
  const p = await User.findOneAndUpdate({ uid, 'otp.attempts': { $lt: OTP_MAX_ATTEMPTS }, 'otp.hash': { $exists: true } }, { $inc: { 'otp.attempts': 1 } }, { new: true })
    .select('+otp')
    .lean()
  if (!p) throw new HttpError(429, 'Too many wrong attempts, or no code was requested. Please request a new code.', undefined, 'OTP_LOCKED')
  if (!p.otp?.expiresAt || p.otp.expiresAt < Date.now()) throw new HttpError(400, 'That code has expired. Please request a new one.', { code: 'That code has expired.' }, 'OTP_EXPIRED')

  if (!safeEqualHex(hashCode(uid, code), p.otp.hash)) {
    const left = Math.max(OTP_MAX_ATTEMPTS - p.otp.attempts, 0)
    const msg = left > 0 ? `Incorrect code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Incorrect code. Please request a new one.'
    throw new HttpError(400, msg, { code: msg }, 'OTP_WRONG')
  }

  await User.updateOne({ uid }, { $set: { otpAuthTime: req.user.authTime, otpVerifiedAt: new Date() }, $unset: { otp: 1 } }) // single use
  await awardSignupBonus(uid)
  req.user.otpOk = true
  res.json({ success: true, data: await meView(req) })
})

export default router
