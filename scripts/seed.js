// Demo data:  npm run seed           (adds demo papers)
//             npm run seed -- --reset (removes previous demo papers first)
// Refuses to run in production.
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import mongoose from 'mongoose'
import { env } from '../src/config/env.js'
import { PROGRAM_BY_ID } from '../src/config/taxonomy.js'
import { tinyPdf } from '../src/lib/tinyPdf.js'
import { Paper } from '../src/models/Paper.js'
import { User } from '../src/models/User.js'
import { filePath, initStorage, newStoredName, remove } from '../src/storage/local.js'

if (env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.')
  process.exit(1)
}

// [name, code, program, semester, term, year, exam, tags]
const samples = [
  ['Database Management Systems', 'CSE-312', 'cse', '5-sem', 'autumn', 2025, 'final', ['sql', 'normalization', 'transactions']],
  ['Data Structures', 'CSE-201', 'cse', '3-sem', 'spring', 2025, 'mid', ['trees', 'graphs', 'sorting']],
  ['Algorithms', 'CSE-305', 'cse', '5-sem', 'summer', 2024, 'final', ['dp', 'greedy', 'complexity']],
  ['Operating Systems', 'CSIT-325', 'csit', '6-sem', 'spring', 2024, 'mid', ['scheduling', 'deadlock']],
  ['Principles of Marketing', 'BBA-210', 'bba', '4-sem', 'autumn', 2025, 'final', ['4ps', 'segmentation']],
  ['Corporate Finance', 'MBA-501', 'mba', '1-sem', 'spring', 2025, 'final', ['capital-budgeting', 'wacc']],
  ['Textile Science', 'FDT-110', 'fashion', '1-sem', 'summer', 2025, 'quiz', ['fabrics', 'fibres']],
  ['Design Studio II', 'INT-220', 'interior', '4-sem', 'autumn', 2024, 'mid', ['space-planning']],
  ['Contract Law', 'LAW-210', 'llb', '4-sem', 'spring', 2025, 'final', ['offer', 'acceptance', 'breach']],
  ['Modern Bangla Literature', 'BAN-301', 'bangla', '5-sem', 'autumn', 2024, 'final', ['poetry', 'novel']],
  ['Research Methods', 'MSS-502', 'mss-sociology', '2-sem', 'spring', 2025, 'mid', ['sampling', 'surveys']],
  ['Rabindra Sangeet Theory', 'MUS-210', 'music', '3-sem', 'summer', 2025, 'quiz', ['raga', 'tala']],
]

await initStorage()
await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 })
await Paper.init()

if (process.argv.includes('--reset')) {
  const old = await Paper.find({ 'uploader.uid': 'seed-user' }).select('+file.storedName')
  for (const d of old) await remove(d.file.storedName).catch(() => {})
  const r = await Paper.deleteMany({ 'uploader.uid': 'seed-user' })
  console.log(`Removed ${r.deletedCount} previous demo papers.`)
}

await User.updateOne({ uid: 'seed-user' }, { $setOnInsert: { uid: 'seed-user', name: 'Demo Student', email: 'demo@example.com' } }, { upsert: true })

let created = 0
for (const [courseName, courseCode, department, semester, term, year, examType, tags] of samples) {
  const prog = PROGRAM_BY_ID[department]
  const pdf = tinyPdf(`${courseCode} — ${courseName}`, `Demo paper · ${term} ${year} · ${examType}`)
  const sha256 = createHash('sha256').update(pdf).digest('hex')
  if (await Paper.exists({ 'file.sha256': sha256 })) continue
  const storedName = newStoredName()
  await writeFile(filePath(storedName), pdf)
  await Paper.create({
    courseName, courseCode, level: prog.level, faculty: prog.faculty, department, semester, term, year, examType, tags,
    status: 'approved', approvedAt: new Date(), pointsAwarded: true,
    uploader: { uid: 'seed-user', name: 'Demo Student' },
    file: { storedName, size: pdf.length, sha256 },
    downloads: Math.floor(Math.random() * 120),
  })
  created++
}
console.log(`Seeded ${created} demo papers.`)
await mongoose.disconnect()
