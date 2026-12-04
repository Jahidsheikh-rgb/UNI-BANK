import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { env } from '../config/env.js'

// Files live OUTSIDE any static route and are streamed through an authorised endpoint.
// To use S3/GCS instead, replace this module — nothing else changes.
export const uploadRoot = path.resolve(env.UPLOAD_DIR)
export const tmpDir = path.join(uploadRoot, '.tmp')
export const avatarDir = path.join(uploadRoot, 'avatars')

const PDF_NAME = /^[a-f0-9]{32}\.pdf$/
export const AVATAR_NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/

export const initStorage = async () => {
  await mkdir(tmpDir, { recursive: true })
  await mkdir(avatarDir, { recursive: true })
}
export const newStoredName = () => `${randomBytes(16).toString('hex')}.pdf`

export function filePath(storedName) {
  if (!PDF_NAME.test(storedName)) throw new Error('Invalid stored file name') // blocks path traversal even if the DB were tampered with
  return path.join(uploadRoot, storedName)
}
export const commit = (tmpPath, storedName) => rename(tmpPath, filePath(storedName))
export const remove = (storedName) => rm(filePath(storedName), { force: true })
export const discard = (tmpPath) => rm(tmpPath, { force: true }).catch(() => {})

export function avatarPath(name) {
  if (!AVATAR_NAME.test(name)) throw new Error('Invalid avatar name')
  return path.join(avatarDir, name)
}
export async function saveAvatar(buffer, ext) {
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  await writeFile(avatarPath(name), buffer, { flag: 'wx' })
  return name
}
export const removeAvatar = (name) => (name ? rm(avatarPath(name), { force: true }).catch(() => {}) : undefined)
