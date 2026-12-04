import { firebaseAuth } from '../lib/firebase.js'
import { HttpError } from '../lib/httpError.js'
import { User } from '../models/User.js'
import { isOtpVerified } from '../services/otp.js'
import { env } from '../config/env.js'

const BEARER = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/

async function readToken(req) {
  const header = req.get('authorization')
  if (!header) return null
  const m = BEARER.exec(header)
  if (!m) throw new HttpError(401, 'Invalid authorization header.')
  try {
    return await firebaseAuth().verifyIdToken(m[1]) // signature, issuer, audience, expiry
  } catch {
    throw new HttpError(401, 'Your session has expired. Please sign in again.')
  }
}

const displayName = (t) => (t.name || t.email?.split('@')[0] || 'Student').slice(0, 80)

/** Our own record of the user (points, avatar, department…). Created on first sight. */
const roleOf = (t) => (t.admin === true ? 'admin' : t.moderator === true ? 'moderator' : 'user')

async function loadProfile(t) {
  let p = await User.findOne({ uid: t.uid }).lean()
  const role = roleOf(t)
  const isAdmin = role === 'admin'
  if (!p) {
    try {
      p = (await User.create({ uid: t.uid, name: displayName(t), email: t.email, isAdmin, role })).toObject()
    } catch (err) {
      if (err?.code !== 11000) throw err
      p = await User.findOne({ uid: t.uid }).lean() // lost a creation race — fine
    }
  } else if (p.isAdmin !== isAdmin || p.role !== role) {
    await User.updateOne({ uid: t.uid }, { $set: { isAdmin, role } })
    Object.assign(p, { isAdmin, role })
  }
  return p
}

/**
 * required: reject anonymous callers.   otp: also require the email-code step for this sign-in session.
 * When not `required`, callers that fail either check are simply treated as anonymous.
 */
function build({ required, otp, allowPwdChange = false }) {
  return async (req, res, next) => {
    try {
      const t = await readToken(req)
      if (!t) {
        if (!required) {
          req.user = null
          return next()
        }
        res.set('WWW-Authenticate', 'Bearer')
        throw new HttpError(401, 'Please sign in to continue.')
      }
      const profile = await loadProfile(t)
      if (profile.blocked) {
        if (required) throw new HttpError(403, 'This account has been blocked. Contact the site team if you think this is a mistake.', undefined, 'ACCOUNT_BLOCKED')
        req.user = null
        return next()
      }
      const otpOk = isOtpVerified(profile, t.auth_time)
      if (otp && !otpOk) {
        if (required) throw new HttpError(403, 'Please enter the verification code we emailed you.', undefined, 'OTP_REQUIRED')
        req.user = null
        return next()
      }
      // Accounts an admin created must choose their own password before doing anything else.
      if (profile.mustChangePassword && !allowPwdChange) {
        if (required) throw new HttpError(403, 'Please choose your own password to continue.', undefined, 'PASSWORD_CHANGE_REQUIRED')
        req.user = null
        return next()
      }
      req.user = {
        uid: t.uid,
        email: t.email,
        // A passed email code proves the address, so it counts as verified even for providers that don't say so.
        emailVerified: t.email_verified === true || (env.REQUIRE_EMAIL_OTP && otpOk),
        authTime: t.auth_time,
        name: profile.name,
        isAdmin: t.admin === true, // signed custom claims — cannot be forged by the client
        isModerator: t.moderator === true,
        isStaff: t.admin === true || t.moderator === true,
        role: roleOf(t),
        otpOk,
        profile,
      }
      next()
    } catch (err) {
      next(err)
    }
  }
}

export const requireAuth = build({ required: true, otp: true })
export const requireAuthNoOtp = build({ required: true, otp: false, allowPwdChange: true }) // /me and the OTP endpoints themselves
export const requireAuthPwd = build({ required: true, otp: true, allowPwdChange: true }) // the forced password change
export const optionalAuth = build({ required: false, otp: true })

export function requireAdmin(req, _res, next) {
  if (!req.user?.isAdmin) return next(new HttpError(403, 'You do not have permission to do that.'))
  next()
}

export function requireStaff(req, _res, next) {
  if (!req.user?.isStaff) return next(new HttpError(403, 'You do not have permission to do that.'))
  next()
}

export function requireVerifiedEmail(req, _res, next) {
  if (!req.user?.emailVerified) return next(new HttpError(403, 'Please verify your email address before uploading.'))
  next()
}
