import { ipKeyGenerator, rateLimit } from 'express-rate-limit'

const base = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ success: false, message: 'Too many requests. Please wait a moment and try again.' }),
}

// Keyed by account when signed in, otherwise by IP (IPv6-safe).
const byUserOrIp = (req) => (req.user?.uid ? `u:${req.user.uid}` : `ip:${ipKeyGenerator(req.ip)}`)

// Generous per-IP ceiling: a whole campus can share one NAT address, so this only stops floods.
export const apiLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 600 })

// Writes are tight and tied to the account, not the shared IP.
export const uploadLimiter = rateLimit({ ...base, windowMs: 60 * 60_000, limit: 10, keyGenerator: byUserOrIp })
export const avatarLimiter = rateLimit({ ...base, windowMs: 60 * 60_000, limit: 10, keyGenerator: byUserOrIp })

// Stops scripted bulk-downloading without bothering real students. The reader fetches big PDFs in many small
// Range chunks, so those are counted separately (and generously) from whole-file requests.
const isChunk = (req) => !!req.headers.range && req.query.download !== '1'
export const fileLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 60, keyGenerator: byUserOrIp, skip: isChunk })
export const rangeLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 1500, keyGenerator: byUserOrIp, skip: (req) => !isChunk(req) })

// AI helpers
export const searchLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 60, keyGenerator: byUserOrIp })
export const aiLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 20, keyGenerator: byUserOrIp })

// One-time codes: slow guessing down on top of the per-code attempt cap.
export const otpVerifyLimiter = rateLimit({ ...base, windowMs: 15 * 60_000, limit: 20, keyGenerator: byUserOrIp })
export const otpSendLimiter = rateLimit({ ...base, windowMs: 60 * 60_000, limit: 10, keyGenerator: byUserOrIp })
