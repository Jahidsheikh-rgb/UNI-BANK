import { randomBytes } from 'node:crypto'
import multer from 'multer'
import { env } from '../config/env.js'
import { HttpError } from '../lib/httpError.js'
import { tmpDir } from '../storage/local.js'

const pdfOnly = (_req, file, cb) =>
  file.mimetype === 'application/pdf'
    ? cb(null, true)
    : cb(new HttpError(415, 'Only PDF files are accepted.', { file: 'Only PDF files are accepted.' }))

// Streams to a temp file (not RAM) with hard limits. The real PDF check happens afterwards on the bytes.
export const uploadPdf = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tmpDir),
    filename: (_req, _file, cb) => cb(null, `${randomBytes(16).toString('hex')}.part`),
  }),
  limits: { fileSize: env.MAX_FILE_MB * 1024 * 1024, files: 1, fields: 14, fieldSize: 4096, parts: 16 },
  fileFilter: pdfOnly,
}).single('file')

// Profile photos: tiny (the web app resizes to 256 px first), kept in memory, verified by magic bytes afterwards.
export const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 300 * 1024, files: 1, fields: 2, parts: 4 },
  fileFilter: (_req, file, cb) =>
    ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
      ? cb(null, true)
      : cb(new HttpError(415, 'Use a JPG, PNG or WebP image.', { file: 'Use a JPG, PNG or WebP image.' })),
}).single('file')
