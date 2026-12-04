import compression from 'compression'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { pinoHttp } from 'pino-http'
import { env } from './config/env.js'
import { logger } from './lib/logger.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'
import { apiLimiter } from './middleware/rateLimit.js'
import routes from './routes/index.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', env.TRUST_PROXY) // required for correct per-IP rate limiting behind a proxy

  // Server-Timing: shows how long the API itself spent on each request (open DevTools → Network → Timing).
  app.use((_req, res, next) => {
    const t0 = process.hrtime.bigint()
    const writeHead = res.writeHead
    res.writeHead = function patched(...args) {
      if (!res.headersSent) res.setHeader('Server-Timing', `app;dur=${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2)}`)
      return writeHead.apply(this, args)
    }
    next()
  })

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }))

  // This is a JSON API: lock the browser policy down completely.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  )

  app.get('/health', (_req, res) => res.json({ ok: true }))

  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.CORS_ORIGINS.includes(origin)), // exact-match allowlist
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Range'],
      exposedHeaders: ['Content-Disposition', 'Content-Range', 'Accept-Ranges', 'Content-Length', 'Server-Timing'],
      maxAge: 86400,
    }),
  )
  app.use(compression())
  app.use('/api/v1', apiLimiter)
  app.use(express.json({ limit: '20kb' }))
  app.use('/api/v1', routes)

  app.use(notFound)
  app.use(errorHandler)
  return app
}
