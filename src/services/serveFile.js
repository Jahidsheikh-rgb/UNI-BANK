import { HttpError } from '../lib/httpError.js'
import { locate } from '../storage/index.js'

/**
 * Send a stored PDF: from disk with Range support (so big files can be read page by page), or by redirecting to a
 * short-lived signed URL when the files live in S3/R2 (the API process never carries the bytes).
 * Response headers (type, disposition, nosniff, CSP) must already be set by the caller.
 */
export async function serveStored(res, next, doc, { download, filename }) {
  const loc = await locate(doc.file, doc.file.storedName, { download, filename })
  if (loc.kind === 's3') return res.redirect(302, loc.url)
  return res.sendFile(loc.path, { dotfiles: 'deny', cacheControl: false, acceptRanges: true }, (err) => {
    if (err && !res.headersSent) next(err.code === 'ENOENT' ? new HttpError(404, 'The file is no longer available.') : err)
  })
}

/** Count a "view" only for the first request of a read (pdf.js asks for many ranges), and downloads only when whole-file. */
export const isFirstRange = (req) => !req.headers.range || /^bytes=0-/.test(req.headers.range)
