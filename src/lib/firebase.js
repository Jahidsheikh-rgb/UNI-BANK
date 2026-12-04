import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { env } from '../config/env.js'

// Verifying ID tokens only needs the project id, so the API runs fine with NO secret. A service account is
// needed solely for admin features that manage accounts (create moderators, block users, set roles).
export const canManageAccounts = () => !!(env.FIREBASE_SERVICE_ACCOUNT_B64 || env.GOOGLE_APPLICATION_CREDENTIALS)

function credential() {
  if (env.FIREBASE_SERVICE_ACCOUNT_B64) return cert(JSON.parse(Buffer.from(env.FIREBASE_SERVICE_ACCOUNT_B64, 'base64').toString('utf8')))
  if (env.GOOGLE_APPLICATION_CREDENTIALS) return applicationDefault()
  return undefined
}

export function firebaseAuth() {
  const app = getApps()[0] ?? initializeApp({ projectId: env.FIREBASE_PROJECT_ID, ...(credential() ? { credential: credential() } : {}) })
  return getAuth(app)
}
