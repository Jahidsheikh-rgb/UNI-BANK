import { env } from '../config/env.js'
import { canManageAccounts, firebaseAuth } from '../lib/firebase.js'
import { HttpError } from '../lib/httpError.js'
import { User } from '../models/User.js'

const needConfig = () => {
  if (!canManageAccounts()) {
    throw new HttpError(501, 'Account management is not set up on the server yet. Add FIREBASE_SERVICE_ACCOUNT_B64 to server/.env.', undefined, 'NOT_CONFIGURED')
  }
}

function mapFirebaseError(err) {
  const code = err?.code || err?.errorInfo?.code
  if (code === 'auth/email-already-exists') return new HttpError(409, 'An account with this email already exists. Use “Make moderator” on that account instead.', { email: 'That email already has an account.' })
  if (code === 'auth/invalid-password') return new HttpError(400, 'The password is not acceptable (use at least 10 characters).', { password: 'Choose a stronger password.' })
  if (code === 'auth/invalid-email') return new HttpError(400, 'That email address is not valid.', { email: 'Enter a valid email.' })
  if (code === 'auth/user-not-found') return new HttpError(404, 'User not found.')
  return err
}

/**
 * Admin creates a moderator account with a password they choose (or generated). The password is never stored by us —
 * it goes straight to Firebase — and the person must pick their own at first sign-in (mustChangePassword).
 */
export async function createModerator({ email, name, password, createdBy }) {
  needConfig()
  const auth = firebaseAuth()
  try {
    const u = await auth.createUser({ email, password, displayName: name, emailVerified: false })
    await auth.setCustomUserClaims(u.uid, { moderator: true })
    await User.updateOne(
      { uid: u.uid },
      { $set: { name, email, role: 'moderator', mustChangePassword: true, createdBy }, $setOnInsert: { uid: u.uid } },
      { upsert: true },
    )
    return { uid: u.uid, email, name }
  } catch (err) {
    throw mapFirebaseError(err)
  }
}

/** Promote an existing user to moderator, or take it away. Admins are never changed here (admin is granted from the command line only). */
export async function setModerator(uid, on) {
  needConfig()
  const auth = firebaseAuth()
  try {
    const u = await auth.getUser(uid)
    if (u.customClaims?.admin === true) throw new HttpError(400, 'Admins cannot be changed here.')
    const claims = { ...(u.customClaims ?? {}) }
    if (on) claims.moderator = true
    else delete claims.moderator
    await auth.setCustomUserClaims(uid, claims)
    await auth.revokeRefreshTokens(uid) // they must sign in again to pick up the new role
    await User.updateOne({ uid }, { $set: { role: on ? 'moderator' : 'user' } })
  } catch (err) {
    throw mapFirebaseError(err)
  }
}

/** Block / unblock. Disabling in Firebase stops new sign-ins; the `blocked` flag stops tokens that are still valid. */
export async function setBlocked(uid, blocked, { reason, actor }) {
  if (uid === actor.uid) throw new HttpError(400, 'You cannot block yourself.')
  const target = await User.findOne({ uid }).lean()
  if (!target) throw new HttpError(404, 'User not found.')
  if (target.role === 'admin' || target.isAdmin) throw new HttpError(400, 'Admins cannot be blocked.')

  if (canManageAccounts()) {
    try {
      const auth = firebaseAuth()
      await auth.updateUser(uid, { disabled: blocked })
      if (blocked) await auth.revokeRefreshTokens(uid)
    } catch (err) {
      throw mapFirebaseError(err)
    }
  } else if (env.NODE_ENV === 'production') {
    // Without the service account we can still block via the flag, but say so in the log.
    console.warn('Blocking without Firebase credentials: sign-in is stopped by the API check only.')
  }
  await User.updateOne(
    { uid },
    blocked ? { $set: { blocked: true, blockedReason: (reason || '').slice(0, 200), blockedAt: new Date() } } : { $set: { blocked: false }, $unset: { blockedReason: 1, blockedAt: 1 } },
  )
}
