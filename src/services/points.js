import { env } from '../config/env.js'
import { Paper } from '../models/Paper.js'
import { PointTx } from '../models/Ledger.js'
import { User } from '../models/User.js'

/**
 * Every balance change is a single atomic update (no read-modify-write) followed by a ledger row,
 * so concurrent requests can never double-spend or double-award.
 */

export async function credit(uid, amount, { reason, paper, by, note } = {}) {
  const u = await User.findOneAndUpdate({ uid }, { $inc: { points: amount } }, { new: true })
  if (!u) return null
  await PointTx.create({ uid, delta: amount, reason, paper, by, note, balance: u.points })
  return u.points
}

/** Clamped at zero; returns how many points were actually removed. */
export async function debitClamped(uid, amount, { reason, paper, note } = {}) {
  const before = await User.findOneAndUpdate({ uid }, [{ $set: { points: { $max: [0, { $subtract: ['$points', amount] }] } } }], { new: false })
  if (!before) return 0
  const removed = Math.min(before.points, amount)
  if (removed > 0) await PointTx.create({ uid, delta: -removed, reason, paper, note, balance: before.points - removed })
  return removed
}

/** Paid once, the first time the email code (or, with OTP off, the first sign-in) succeeds. */
export async function awardSignupBonus(uid) {
  const bonus = env.POINTS_SIGNUP_BONUS
  const u = await User.findOneAndUpdate({ uid, bonusGiven: false }, { $set: { bonusGiven: true }, $inc: { points: bonus } }, { new: true })
  if (u && bonus > 0) await PointTx.create({ uid, delta: bonus, reason: 'signup', balance: u.points })
  return !!u
}

/** Upload reward is paid on APPROVAL (not on upload) so spam can't farm points; guarded to pay exactly once. */
export async function awardUploadPoints(paper) {
  const claimed = await Paper.findOneAndUpdate({ _id: paper._id, pointsAwarded: { $ne: true } }, { $set: { pointsAwarded: true } })
  if (!claimed) return false
  await credit(paper.uploader.uid, env.POINTS_UPLOAD_REWARD, { reason: 'upload', paper: paper._id, note: paper.courseCode })
  return true
}

/** Taken back if an approved paper is later rejected or deleted, so delete-and-reupload can't farm points. */
export async function revokeUploadPoints(paper) {
  const claimed = await Paper.findOneAndUpdate({ _id: paper._id, pointsAwarded: true }, { $set: { pointsAwarded: false } })
  if (!claimed) return 0
  return debitClamped(paper.uploader.uid, env.POINTS_UPLOAD_REWARD, { reason: 'revoke', paper: paper._id, note: paper.courseCode })
}
