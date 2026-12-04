import cluster from 'node:cluster'
import os from 'node:os'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { env } from './config/env.js'
import { logger } from './lib/logger.js'
import { Paper } from './models/Paper.js'
import { recoverExtraction } from './services/extraction.js'
import { startJobs, withLock } from './services/jobs.js'
import { initStorage } from './storage/local.js'

const workers = env.WEB_CONCURRENCY === 0 ? os.availableParallelism() : env.WEB_CONCURRENCY

async function startWorker() {
  await initStorage()
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000, maxPoolSize: 50, minPoolSize: 2 })
  await Paper.init() // make sure indexes (incl. the unique file hash) exist before serving traffic
  logger.info({ pid: process.pid }, 'MongoDB connected')

  const server = createApp().listen(env.PORT, () => logger.info(`API listening on :${env.PORT} (${env.NODE_ENV}, pid ${process.pid})`))
  server.requestTimeout = 15 * 60_000 // a 100 MB upload on a slow mobile connection needs minutes…
  server.headersTimeout = 30_000 // …but slow-header attacks (slowloris) are still cut off quickly
  server.keepAliveTimeout = 65_000

  startJobs() // 3-day cleanup of rejected papers, temp files — one worker runs it at a time (DB lock)
  withLock('recover-extraction', 60_000, async () => {
    const n = await recoverExtraction()
    if (n) logger.info({ n }, 'resumed text extraction')
  }).catch((err) => logger.warn({ err }, 'recovery failed'))

  let closing = false
  async function shutdown(signal) {
    if (closing) return
    closing = true
    logger.info(`${signal} received — shutting down`)
    setTimeout(() => process.exit(1), 10_000).unref()
    server.close(async () => {
      await mongoose.disconnect()
      process.exit(0)
    })
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandledRejection'))
}

if (workers > 1 && cluster.isPrimary) {
  // Several identical API processes behind one port use every CPU core. Crashed workers are replaced.
  logger.info(`starting ${workers} workers`)
  for (let i = 0; i < workers; i++) cluster.fork()
  let stopping = false
  cluster.on('exit', (w, code) => {
    if (stopping) return
    logger.warn({ pid: w.process.pid, code }, 'worker exited — starting a new one')
    cluster.fork()
  })
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      stopping = true
      for (const w of Object.values(cluster.workers)) w?.process.kill('SIGTERM')
    })
  }
} else {
  await startWorker()
}
