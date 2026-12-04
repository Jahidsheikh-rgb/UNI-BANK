import { HttpError } from '../lib/httpError.js'
import { inspectPdf } from '../lib/pdf.js'
import { Resource, resourceToPublic } from '../models/Resource.js'
import { discard, newStoredName } from '../storage/local.js'
import * as storage from '../storage/index.js'
import { parseOrThrow, resourceSchema } from '../validators/paper.js'

/** Shared by admins and (task-bound) moderators: validate → store → record, cleaning up on any failure. */
export async function saveResource(req, extra = {}) {
  const tmp = req.file?.path
  let stored = null
  const name = newStoredName()
  try {
    if (!req.file) throw new HttpError(400, 'Please attach a PDF file.', { file: 'Please attach a PDF file.' })
    const input = parseOrThrow(resourceSchema, req.body)
    const info = await inspectPdf(tmp)
    if (!info.ok) throw new HttpError(400, info.reason, { file: info.reason })
    stored = await storage.put(tmp, name)
    try {
      // `uploader` is the signed-in admin/moderator: the catalogue shows who added each item.
      const doc = await Resource.create({ ...input, ...extra, uploader: { uid: req.user.uid, name: req.user.name }, file: { storedName: name, size: info.size, sha256: info.sha256, storage: stored.storage } })
      return resourceToPublic(doc.toObject())
    } catch (err) {
      await storage.remove(name, stored.storage).catch(() => {})
      if (err?.code === 11000) throw new HttpError(409, 'This exact file has already been uploaded.', { file: 'This exact file has already been uploaded.' })
      throw err
    }
  } finally {
    await stored?.cleanup?.() // S3 keeps a temp copy until here; local already moved it
    if (tmp) await discard(tmp)
  }
}
