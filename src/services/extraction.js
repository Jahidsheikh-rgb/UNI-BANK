import { readFile, stat } from 'node:fs/promises'
import { env } from '../config/env.js'
import { clearCache } from '../lib/cache.js'
import { logger } from '../lib/logger.js'
import { joinTextItems, splitQuestions } from '../lib/questionSplit.js'
import { QuestionItem } from '../models/Ai.js'
import { Paper } from '../models/Paper.js'
import { filePath } from '../storage/local.js'

const MAX_BYTES = 60 * 1024 * 1024 // bigger files are still readable, just not searchable inside
const MAX_PAGES = 80

/** Reads selectable text from a PDF with pdf.js (works without a browser). Scanned images have no text → status "none". */
export async function extractPages(file) {
  const { size } = await stat(file)
  if (size > MAX_BYTES) return { status: 'none', pages: [] }
  let lib
  try {
    lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch {
    return { status: 'none', pages: [] }
  }
  const doc = await lib.getDocument({ data: new Uint8Array(await readFile(file)), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise
  try {
    const pages = []
    const n = Math.min(doc.numPages, MAX_PAGES)
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i)
      pages.push({ n: i, text: joinTextItems((await page.getTextContent()).items) })
      page.cleanup()
    }
    const total = pages.reduce((a, p) => a + p.text.trim().length, 0)
    return { status: total > 40 ? 'done' : 'none', pages, pageCount: doc.numPages }
  } finally {
    await doc.destroy()
  }
}

// One extraction at a time per process: a burst of uploads queues instead of exhausting memory.
const queue = []
let running = false

async function runOne({ paperId, localPath, cleanup }) {
  try {
    const paper = await Paper.findById(paperId).select('status department level').lean()
    if (!paper) return
    if (!env.EXTRACT_TEXT) {
      await Paper.updateOne({ _id: paperId }, { $set: { textStatus: 'none' } })
      return
    }
    const { status, pages, pageCount } = await extractPages(localPath)
    if (status === 'done') {
      const items = splitQuestions(pages).map((q, idx) => ({ paper: paper._id, idx, ...q, approved: paper.status === 'approved', department: paper.department, level: paper.level }))
      await QuestionItem.deleteMany({ paper: paper._id })
      if (items.length) await QuestionItem.insertMany(items, { ordered: false })
    }
    await Paper.updateOne({ _id: paperId }, { $set: { textStatus: status, ...(pageCount ? { pageCount } : {}) } })
    clearCache('ai:')
  } catch (err) {
    logger.warn({ err, paper: String(paperId) }, 'text extraction failed')
    await Paper.updateOne({ _id: paperId }, { $set: { textStatus: 'failed' } }).catch(() => {})
  } finally {
    await cleanup?.()
  }
}

async function drain() {
  if (running) return
  running = true
  try {
    while (queue.length) await runOne(queue.shift())
  } finally {
    running = false
  }
}

/** Fire-and-forget: the upload response never waits for this. */
export function enqueueExtraction(job) {
  queue.push(job)
  setImmediate(drain)
}

/** After a restart, pick up local papers that were still waiting for extraction. */
export async function recoverExtraction() {
  if (env.STORAGE_DRIVER !== 'local') return 0
  const pending = await Paper.find({ textStatus: 'pending', 'file.storage': { $ne: 's3' } }).select('+file.storedName').limit(200).lean()
  for (const p of pending) enqueueExtraction({ paperId: p._id, localPath: filePath(p.file.storedName), cleanup: async () => {} })
  return pending.length
}
