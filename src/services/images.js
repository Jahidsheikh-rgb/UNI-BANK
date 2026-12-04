import { randomBytes } from 'node:crypto'
import { Image } from '../models/Staff.js'

/** Photos (≤300 KB) are stored in MongoDB: no shared disk needed, so any number of API servers can run. */
export async function saveImage(buffer, kind, ext, mime, owner) {
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  await Image.create({ name, mime, data: buffer, kind, owner })
  return name
}
export const removeImage = (name) => (name ? Image.deleteOne({ name }).catch(() => {}) : undefined)
