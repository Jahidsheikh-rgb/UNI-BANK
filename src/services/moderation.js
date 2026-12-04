import { env } from '../config/env.js'
import { clearCache } from '../lib/cache.js'
import { QuestionItem } from '../models/Ai.js'
import { Paper } from '../models/Paper.js'
import { Notification } from '../models/Staff.js'
import { awardUploadPoints, revokeUploadPoints } from './points.js'

/** Shared by admins and moderators so both follow exactly the same rules. `by` = { uid, name }. */
export async function approvePaper(id, by) {
  const now = new Date()
  const doc = await Paper.findByIdAndUpdate(
    id,
    {
      $set: { status: 'approved', approvedAt: now, approvedBy: by.uid, reviewedBy: { uid: by.uid, name: by.name }, reviewedAt: now },
      $unset: { rejectionReason: 1, rejectedAt: 1 }, // accepting again stops the auto-delete countdown
    },
    { new: true },
  ).lean()
  if (!doc) return null
  const rewarded = await awardUploadPoints(doc) // +10 to the uploader, exactly once
  await QuestionItem.updateMany({ paper: doc._id }, { $set: { approved: true } })
  clearCache()
  return { doc, rewarded }
}

export async function rejectPaper(id, reason, by) {
  const now = new Date()
  const doc = await Paper.findByIdAndUpdate(
    id,
    {
      $set: { status: 'rejected', rejectionReason: reason, rejectedAt: now, reviewedBy: { uid: by.uid, name: by.name }, reviewedAt: now },
      $unset: { approvedAt: 1, approvedBy: 1 },
    },
    { new: true },
  ).lean()
  if (!doc) return null
  await revokeUploadPoints(doc) // if it had been approved before, the reward is taken back
  await QuestionItem.updateMany({ paper: doc._id }, { $set: { approved: false } })
  // The author sees this as a pop-up on the home page.
  await Notification.create({
    uid: doc.uploader.uid,
    type: 'rejected',
    title: `${doc.courseCode} — ${doc.courseName}`,
    message: reason,
    paper: doc._id,
    deleteAt: new Date(now.getTime() + env.REJECT_TTL_DAYS * 86_400_000),
    by: by.name,
  })
  clearCache()
  return { doc }
}
