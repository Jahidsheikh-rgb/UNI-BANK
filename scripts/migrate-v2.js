// One-off upgrade for databases created by the first version of this project:
//   npm run migrate
// Maps old faculty/program ids to the new taxonomy, adds `level` and `term`, and marks already-approved
// papers as "reward paid" so they never trigger upload points retroactively. Safe to run twice.
import mongoose from 'mongoose'
import { env } from '../src/config/env.js'
import { PROGRAM_BY_ID } from '../src/config/taxonomy.js'

const DEPT = { cse: 'cse', csit: 'csit', bba: 'bba', mba: 'mba', fashion: 'fashion', 'fine-arts': 'painting' } // eee has no equivalent

await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 })
const papers = mongoose.connection.collection('papers')

let moved = 0
let unmapped = 0
const ops = []
for await (const d of papers.find({ level: { $exists: false } })) {
  const id = DEPT[d.department] ?? (PROGRAM_BY_ID[d.department] ? d.department : null)
  const set = { term: d.term || 'spring' }
  if (id) {
    const p = PROGRAM_BY_ID[id]
    Object.assign(set, { department: id, faculty: p.faculty, level: p.level })
    moved++
  } else {
    // No matching program any more: keep the record but take it out of circulation.
    Object.assign(set, { level: 'ug', faculty: 'fet', department: 'cse', status: 'rejected', rejectionReason: `Program “${d.department}” is no longer offered` })
    unmapped++
  }
  if (d.status === 'approved') set.pointsAwarded = true
  ops.push({ updateOne: { filter: { _id: d._id }, update: { $set: set } } })
  if (ops.length >= 500) await papers.bulkWrite(ops.splice(0))
}
if (ops.length) await papers.bulkWrite(ops)
console.log(`Migrated ${moved} papers; ${unmapped} could not be mapped and were set to "rejected".`)
await mongoose.disconnect()
