import { Unlock } from '../models/Ledger.js'
import { Task } from '../models/Staff.js'

/**
 * What may this caller do with this paper?
 *   see  — can the paper (and its metadata) be seen at all?
 *   free — can they read/download it without spending points? (author, admins, and a moderator
 *          who has an OPEN review task for exactly this paper)
 */
export async function accessFor(doc, user) {
  const approved = doc.status === 'approved'
  if (!user) return { see: approved, free: false }
  if (user.isAdmin || user.uid === doc.uploader.uid) return { see: true, free: true }
  if (user.isModerator && (await Task.exists({ 'assignee.uid': user.uid, paper: doc._id, status: 'open' }))) return { see: true, free: true }
  return { see: approved, free: false }
}

export async function isUnlocked(doc, user, access) {
  const a = access ?? (await accessFor(doc, user))
  return a.free || !!(await Unlock.exists({ uid: user.uid, paper: doc._id }))
}
