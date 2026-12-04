import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { escapeRegex } from '../src/lib/escapeRegex.js'
import { HttpError } from '../src/lib/httpError.js'
import { sniffImage } from '../src/lib/image.js'
import { inspectPdf } from '../src/lib/pdf.js'
import { tinyPdf } from '../src/lib/tinyPdf.js'
import { PROGRAMS, PROGRAM_BY_ID, SEMESTERS } from '../src/config/taxonomy.js'
import { generateCode, hashCode, isOtpVerified, maskEmail, safeEqualHex } from '../src/services/otp.js'
import { dayKey, fillSeries, lastDays, shiftMonths, summarize } from '../src/services/stats.js'
import {
  adminListSchema, adminUsersSchema, giftSchema, listQuerySchema, normalizePaperBody, otpCodeSchema, paperSchema, parseOrThrow,
  profileSchema, resourceSchema,
} from '../src/validators/paper.js'

const good = {
  courseName: 'Database Management Systems',
  courseCode: 'cse 312',
  faculty: 'fet',
  department: 'cse',
  semester: '5-sem',
  term: 'autumn',
  year: '2025',
  examType: 'final',
  tags: ['SQL', 'sql', 'Normalization'],
}

test('taxonomy: 12 semesters, unique program ids, every program has a faculty and level', () => {
  assert.equal(SEMESTERS.length, 12)
  assert.equal(new Set(PROGRAMS.map((p) => p.id)).size, PROGRAMS.length)
  assert.equal(PROGRAMS.filter((p) => p.level === 'ug').length, 17)
  assert.equal(PROGRAMS.filter((p) => p.level === 'pg').length, 14)
  assert.ok(PROGRAMS.every((p) => ['fdt', 'fet', 'fob', 'fhss', 'ffpa'].includes(p.faculty)))
})

test('valid paper is normalised; level is derived from the program, never trusted', () => {
  const out = parseOrThrow(paperSchema, { ...good, level: 'pg' })
  assert.equal(out.courseCode, 'CSE-312')
  assert.deepEqual(out.tags, ['sql', 'normalization'])
  assert.equal(out.year, 2025)
  assert.equal(out.level, 'ug')
  assert.equal(out.term, 'autumn')
  assert.equal(parseOrThrow(paperSchema, { ...good, faculty: 'fob', department: 'mba' }).level, 'pg')
})

test('all three terms and semesters 1–12 are accepted; others are not', () => {
  for (const term of ['spring', 'summer', 'autumn']) parseOrThrow(paperSchema, { ...good, term })
  parseOrThrow(paperSchema, { ...good, semester: '12-sem' })
  assert.throws(() => parseOrThrow(paperSchema, { ...good, semester: '13-sem' }), HttpError)
  assert.throws(() => parseOrThrow(paperSchema, { ...good, term: 'winter' }), HttpError)
  assert.throws(() => parseOrThrow(paperSchema, { ...good, term: undefined }), HttpError)
})

test('multipart tags string is parsed; garbage becomes an empty list (then rejected)', () => {
  assert.deepEqual(normalizePaperBody({ tags: '["a","b"]' }).tags, ['a', 'b'])
  assert.throws(() => parseOrThrow(paperSchema, normalizePaperBody({ ...good, tags: '{not json' })), HttpError)
})

test('program must belong to the faculty', () => {
  assert.throws(() => parseOrThrow(paperSchema, { ...good, department: 'bba' }), (e) => e instanceof HttpError && e.status === 400 && 'department' in e.errors)
  assert.equal(PROGRAM_BY_ID.llb.faculty, 'fhss')
})

test('NoSQL operator objects and unknown enum values are rejected', () => {
  for (const bad of [{ ...good, faculty: { $ne: 'x' } }, { ...good, examType: 'exam' }, { ...good, courseName: { $gt: '' } }, { ...good, department: { $in: ['cse'] } }]) {
    assert.throws(() => parseOrThrow(paperSchema, bad), HttpError)
  }
})

test('year, tag and length limits', () => {
  assert.throws(() => parseOrThrow(paperSchema, { ...good, year: '1999' }))
  assert.throws(() => parseOrThrow(paperSchema, { ...good, year: '3000' }))
  assert.throws(() => parseOrThrow(paperSchema, { ...good, tags: [] }))
  assert.throws(() => parseOrThrow(paperSchema, { ...good, tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }))
  assert.throws(() => parseOrThrow(paperSchema, { ...good, tags: ['<script>'] }))
  assert.throws(() => parseOrThrow(paperSchema, { ...good, courseName: 'ab' }))
})

test('list query: defaults, empty strings, bounds, array injection, new filters', () => {
  const d = parseOrThrow(listQuerySchema, { faculty: '', q: '' })
  assert.equal(d.page, 1)
  assert.equal(d.limit, 12)
  assert.equal(d.sort, 'newest')
  assert.equal(d.faculty, undefined)
  const f = parseOrThrow(listQuerySchema, { level: 'pg', term: 'summer', semester: '11-sem', department: 'llm' })
  assert.deepEqual([f.level, f.term, f.semester, f.department], ['pg', 'summer', '11-sem', 'llm'])
  assert.throws(() => parseOrThrow(listQuerySchema, { limit: '500' }))
  assert.throws(() => parseOrThrow(listQuerySchema, { faculty: ['fet', 'fob'] }))
  assert.throws(() => parseOrThrow(listQuerySchema, { q: 'x'.repeat(61) }))
  assert.throws(() => parseOrThrow(listQuerySchema, { sort: 'password' }))
  assert.throws(() => parseOrThrow(listQuerySchema, { term: 'winter' }))
})

test('admin list/users schemas', () => {
  assert.equal(parseOrThrow(adminListSchema, {}).status, 'pending')
  assert.throws(() => parseOrThrow(adminListSchema, { status: 'deleted' }))
  const u = parseOrThrow(adminUsersSchema, { role: 'admin', department: 'cse', sort: 'department' })
  assert.deepEqual([u.role, u.department, u.sort, u.limit], ['admin', 'cse', 'department', 15])
  assert.throws(() => parseOrThrow(adminUsersSchema, { role: 'root' }))
  assert.throws(() => parseOrThrow(adminUsersSchema, { sort: 'email' }))
})

test('gifting points: whole numbers 1–1000 only', () => {
  assert.equal(parseOrThrow(giftSchema, { amount: '25', note: ' welcome ' }).amount, 25)
  for (const amount of [0, -5, 1001, 2.5, 'abc', null]) assert.throws(() => parseOrThrow(giftSchema, { amount }), HttpError)
})

test('profile: name length, program, empty program clears it', () => {
  assert.equal(parseOrThrow(profileSchema, { name: '  Rafi  Ahmed ' }).name, 'Rafi  Ahmed')
  assert.equal(parseOrThrow(profileSchema, { department: '' }).department, null)
  assert.throws(() => parseOrThrow(profileSchema, { name: 'A' }))
  assert.throws(() => parseOrThrow(profileSchema, { department: 'astrology' }))
})

test('resource schema accepts program or general; rejects junk', () => {
  const r = parseOrThrow(resourceSchema, { title: 'Intro to Algorithms', type: 'book', department: 'general' })
  assert.equal(r.courseCode, '')
  assert.equal(parseOrThrow(resourceSchema, { title: 'Notes week 1', type: 'note', department: 'cse', courseCode: 'cse 101' }).courseCode, 'CSE-101')
  assert.throws(() => parseOrThrow(resourceSchema, { title: 'x', type: 'book', department: 'general' }))
  assert.throws(() => parseOrThrow(resourceSchema, { title: 'Valid title', type: 'video', department: 'general' }))
})

test('escapeRegex makes input literal', () => {
  const re = new RegExp(escapeRegex('(a+)+$.*'), 'i')
  assert.ok(re.test('xx(a+)+$.*yy'))
  assert.ok(!re.test('aaaa'))
})

test('inspectPdf accepts a real PDF and rejects fakes, scripts and tiny files', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vb-'))
  const write = async (name, buf) => {
    const p = path.join(dir, name)
    await writeFile(p, buf)
    return p
  }
  const ok = await inspectPdf(await write('ok.pdf', tinyPdf('Hello', 'World')))
  assert.equal(ok.ok, true)
  assert.match(ok.sha256, /^[a-f0-9]{64}$/)
  assert.equal((await inspectPdf(await write('evil.pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(500, 1)])))).ok, false)
  assert.equal((await inspectPdf(await write('js.pdf', Buffer.concat([tinyPdf('x'), Buffer.from('\n1 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj')])))).ok, false)
  assert.equal((await inspectPdf(await write('tiny.pdf', Buffer.from('%PDF-1.4')))).ok, false)
})

test('sniffImage identifies by bytes, ignores everything else (incl. SVG/HTML/PDF)', () => {
  const pad = Buffer.alloc(32)
  assert.equal(sniffImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), pad])).ext, 'jpg')
  assert.equal(sniffImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pad])).ext, 'png')
  assert.equal(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), pad])).ext, 'webp')
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null)
  assert.equal(sniffImage(Buffer.from('<html><script>alert(1)</script></html>' + ' '.repeat(20))), null)
  assert.equal(sniffImage(tinyPdf('x')), null)
})

test('OTP: 6-digit codes, user-bound keyed hash, constant-time compare, masking', () => {
  for (let i = 0; i < 200; i++) assert.match(generateCode(), /^\d{6}$/)
  assert.equal(new Set(Array.from({ length: 50 }, generateCode)).size > 40, true)
  const h = hashCode('user-a', '123456')
  assert.match(h, /^[a-f0-9]{64}$/)
  assert.equal(h, hashCode('user-a', '123456'))
  assert.notEqual(h, hashCode('user-b', '123456')) // same code, other user → different hash
  assert.equal(safeEqualHex(h, hashCode('user-a', '123456')), true)
  assert.equal(safeEqualHex(h, hashCode('user-a', '123457')), false)
  assert.equal(safeEqualHex(h, 'zz'), false)
  assert.equal(maskEmail('rafi.ahmed@gmail.com'), 'ra******'.padEnd(10, '*').slice(0, 2) + '*'.repeat('rafi.ahmed'.length - 2) + '@gmail.com')
  assert.match(parseOrThrow(otpCodeSchema, { code: ' 004217 ' }).code, /^004217$/)
  for (const code of ['12345', '1234567', 'abcdef', '12 345', 123456, null]) assert.throws(() => parseOrThrow(otpCodeSchema, { code }), HttpError)
})

test('OTP session: valid only for the same sign-in (auth_time) and within 30 days', () => {
  const verifiedAt = new Date()
  const profile = { otpAuthTime: 1000, otpVerifiedAt: verifiedAt }
  assert.equal(isOtpVerified(profile, 1000), true)
  assert.equal(isOtpVerified(profile, 2000), false) // a NEW sign-in needs a new code
  assert.equal(isOtpVerified({}, 1000), false)
  assert.equal(isOtpVerified({ otpAuthTime: null, otpVerifiedAt: verifiedAt }, 1000), false)
  assert.equal(isOtpVerified(profile, 1000, verifiedAt.getTime() + 31 * 86_400_000), false)
})

test('stats: gap-free daily series, zero fill, time-zone aware day keys', () => {
  // 2026-11-27 23:30 UTC is already 28 Nov in Dhaka (UTC+6)
  const now = new Date('2026-11-27T23:30:00Z')
  assert.equal(dayKey(now, 'UTC'), '2026-11-27')
  assert.equal(dayKey(now, 'Asia/Dhaka'), '2026-11-28')
  const days = lastDays(now, 7, 'Asia/Dhaka')
  assert.equal(days.length, 7)
  assert.equal(days.at(-1), '2026-11-28')
  assert.equal(days[0], '2026-11-22')
  const s = fillSeries(days, [{ _id: '2026-11-28', n: 4 }, { _id: '2026-11-25', n: 2 }], [{ _id: '2026-11-28', n: 1 }])
  assert.equal(s.length, 7)
  assert.deepEqual(s.at(-1), { date: '2026-11-28', downloads: 4, uploads: 1 })
  assert.equal(s.find((r) => r.date === '2026-11-26').downloads, 0)
})

test('stats: today / this month / last 6 months / last 12 months', () => {
  assert.equal(shiftMonths('2026-11-28', -6), '2026-05-28')
  assert.equal(shiftMonths('2026-02-15', -3), '2025-11-15')
  const series = [
    { date: '2025-10-01', downloads: 100, uploads: 0 }, // older than 12 months
    { date: '2026-01-10', downloads: 7, uploads: 1 }, // inside 12 months, outside 6
    { date: '2026-06-15', downloads: 5, uploads: 2 }, // inside 6 months
    { date: '2026-11-02', downloads: 3, uploads: 0 }, // this month
    { date: '2026-11-28', downloads: 4, uploads: 1 }, // today
  ]
  const { downloads, uploads } = summarize(series, '2026-11-28')
  assert.deepEqual(downloads, { today: 4, month: 7, last6m: 12, last12m: 19 })
  assert.deepEqual(uploads, { today: 1, month: 1, last6m: 3, last12m: 4 })
})
