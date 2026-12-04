import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'

export const OTP_TTL_MS = 10 * 60_000
export const OTP_MAX_ATTEMPTS = 5
export const OTP_RESEND_MS = 60_000
export const OTP_MAX_SENDS_PER_HOUR = 5
export const OTP_SESSION_MS = 30 * 24 * 3600_000 // a verified sign-in session stays trusted this long

/** Cryptographically secure 6-digit code (leading zeros kept). */
export const generateCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

/** Keyed hash bound to the user: a leaked database row cannot be replayed for another account. */
export const hashCode = (uid, code) => createHmac('sha256', env.OTP_SECRET).update(`${uid}:${code}`).digest('hex')

export function safeEqualHex(a, b) {
  const A = Buffer.from(String(a), 'hex')
  const B = Buffer.from(String(b), 'hex')
  return A.length > 0 && A.length === B.length && timingSafeEqual(A, B)
}

/** "jo***@gmail.com" — shown in the UI so users know where to look. */
export function maskEmail(email = '') {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 2)}${'*'.repeat(Math.max(local.length - 2, 1))}@${domain}`
}

/**
 * Has this Firebase sign-in session passed the email-code step?
 * `authTime` is the token's auth_time: it stays constant while a session is refreshed but changes on every
 * new sign-in — so each new sign-in needs a new code, with no extra token for the client to manage.
 */
export function isOtpVerified(profile, authTime, now = Date.now()) {
  if (!env.REQUIRE_EMAIL_OTP) return true
  if (!profile?.otpVerifiedAt || profile.otpAuthTime == null) return false
  return profile.otpAuthTime === authTime && now - new Date(profile.otpVerifiedAt).getTime() < OTP_SESSION_MS
}
