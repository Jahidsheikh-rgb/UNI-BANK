import { env } from '../config/env.js'
import { commit, discard, filePath, remove as removeLocal } from './local.js'

/**
 * One interface for "where do PDFs live". Callers never touch paths or buckets directly.
 *   put(tmpPath, name) → { storage, localPath, cleanup }   (localPath is readable for background work)
 *   remove(name, storage)
 *   locate(file, name)  → { kind: 'local', path } | { kind: 's3', url }
 */
let s3
const s3Module = async () => (s3 ??= await import('./s3.js'))

export async function put(tmpPath, name) {
  if (env.STORAGE_DRIVER === 's3') {
    await (await s3Module()).put(tmpPath, name)
    return { storage: 's3', localPath: tmpPath, cleanup: () => discard(tmpPath) } // keep the temp copy until text extraction is done
  }
  await commit(tmpPath, name)
  return { storage: 'local', localPath: filePath(name), cleanup: async () => {} }
}

export async function remove(name, storage = 'local') {
  if (storage === 's3') return (await s3Module()).remove(name)
  return removeLocal(name)
}

export async function locate(file, name, opts) {
  if (file?.storage === 's3') return { kind: 's3', url: await (await s3Module()).presign(name, opts) }
  return { kind: 'local', path: filePath(name) }
}
