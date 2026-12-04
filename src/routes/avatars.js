import { Router } from 'express'
import { HttpError } from '../lib/httpError.js'
import { Image } from '../models/Staff.js'

const router = Router()
const NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/

// Photos people chose to upload (profile pictures, team photos). Names are random, so they can't be guessed.
// `immutable` + a long max-age means browsers and any CDN fetch each photo from the database exactly once.
router.get('/:file', async (req, res) => {
  const { file } = req.params
  if (!NAME.test(file)) throw new HttpError(404, 'Not found.')
  const img = await Image.findOne({ name: file }).select('mime data')
  if (!img) throw new HttpError(404, 'Not found.')
  res.set({
    'Content-Type': img.mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=31536000, immutable',
  })
  res.send(img.data)
})

export default router
