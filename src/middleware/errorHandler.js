import multer from 'multer'
import { env } from '../config/env.js'
import { HttpError } from '../lib/httpError.js'

export const notFound = (_req, _res, next) => next(new HttpError(404, 'Not found.'))

const MULTER = {
  LIMIT_FILE_SIZE: [413, (req) => (req.originalUrl.includes('/me/avatar') ? 'The photo is too large (max 300 KB).' : `The file is too large (max ${env.MAX_FILE_MB} MB).`)],
  LIMIT_UNEXPECTED_FILE: [400, () => 'Unexpected file field.'],
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err)

  if (err instanceof HttpError) {
    return res.status(err.status).json({
      success: false,
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.errors ? { errors: err.errors } : {}),
    })
  }
  if (err instanceof multer.MulterError) {
    const [status, msg] = MULTER[err.code] ?? [400, () => 'The upload could not be processed.']
    const message = msg(req)
    return res.status(status).json({ success: false, message, errors: { file: message } })
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'Request body too large.' })
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ success: false, message: 'Malformed JSON body.' })

  // Unknown failure: log details server-side, reveal nothing to the client.
  req.log?.error({ err }, 'Unhandled error')
  return res.status(500).json({ success: false, message: 'Something went wrong on our side. Please try again.' })
}
