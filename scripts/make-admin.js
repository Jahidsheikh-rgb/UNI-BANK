// Grant or revoke moderator rights:  npm run make-admin -- user@example.com [--revoke]
// Needs a service-account key ONLY for this one-off command:
//   export GOOGLE_APPLICATION_CREDENTIALS=/secure/path/serviceAccount.json
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

const [email, flag] = process.argv.slice(2)
if (!email || email.startsWith('--')) {
  console.error('Usage: npm run make-admin -- user@example.com [--revoke]')
  process.exit(1)
}
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS to the path of a Firebase service-account JSON file.')
  process.exit(1)
}

initializeApp({ credential: applicationDefault() })
const auth = getAuth()
const user = await auth.getUserByEmail(email)
if (!user.emailVerified) console.warn('Warning: this account has not verified its email.')

const claims = { ...(user.customClaims ?? {}) }
if (flag === '--revoke') delete claims.admin
else claims.admin = true

await auth.setCustomUserClaims(user.uid, claims)
await auth.revokeRefreshTokens(user.uid) // forces a fresh token so the change applies promptly
console.log(`${flag === '--revoke' ? 'Revoked admin from' : 'Granted admin to'} ${email} (${user.uid}).`)
console.log('They must sign out and back in for the change to take effect.')
