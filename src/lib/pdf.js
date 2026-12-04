import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

// Features that make no sense in a question paper and are commonly abused.
// Best-effort only: objects inside compressed streams can hide these, so this is
// defence in depth — not a substitute for an antivirus scan (see README).
const RISKY = ['/JavaScript', '/Launch', '/EmbeddedFile', '/RichMedia', '/XFA']
const RISKY_JS = /\/JS[\s(</]/
const CARRY = 16 // longest marker is 13 chars; keep the tail of each chunk so a marker split across chunks is still found

const looksRisky = (text) => RISKY.some((k) => text.includes(k)) || RISKY_JS.test(text)

/**
 * Inspect an uploaded file on disk WITHOUT loading it into memory (files can be 100 MB):
 * a single streaming pass checks the header, scans for risky markers and computes the SHA-256.
 * Never trusts the client's Content-Type or file name. Returns { ok, reason?, sha256?, size? }.
 */
export async function inspectPdf(path) {
  const { size } = await stat(path)
  if (size < 100) return { ok: false, reason: 'The file is empty or too small to be a PDF.' }

  const hash = createHash('sha256')
  let first = true
  let carry = ''
  let risky = false
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    if (first) {
      first = false
      if (chunk.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, reason: 'Only valid PDF files are accepted.' }
    }
    hash.update(chunk)
    if (!risky) {
      const text = carry + chunk.toString('latin1')
      if (looksRisky(text)) risky = true
      carry = text.slice(-CARRY)
    }
  }
  if (risky) return { ok: false, reason: 'PDFs with scripts or embedded files are not accepted. Export a plain PDF and try again.' }
  return { ok: true, size, sha256: hash.digest('hex') }
}
