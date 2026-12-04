import { z } from 'zod'
import {
  EXAM_TYPES, FACULTIES, LEVELS, PROGRAM_BY_ID, PROGRAM_IDS, RESOURCE_TYPES, SEMESTERS, STATUSES, TERMS,
} from '../config/taxonomy.js'
import { HttpError } from '../lib/httpError.js'

const maxYear = () => new Date().getFullYear() + 1

/** Paper metadata. Used for both create (multipart) and update (JSON). `level` is derived, never trusted. */
export const paperSchema = z
  .object({
    courseName: z.string().trim().min(3, 'Enter the course title (3–80 characters).').max(80, 'Enter the course title (3–80 characters).'),
    courseCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2,6}[- ]?\d{2,4}[A-Za-z]?$/, 'Use a course code like CSE-312.')
      .transform((v) => v.toUpperCase().replace(/\s+/g, '-')),
    faculty: z.enum(FACULTIES, 'Choose a valid faculty.'),
    department: z.enum(PROGRAM_IDS, 'Choose a valid program.'),
    semester: z.enum(SEMESTERS, 'Choose a valid semester.'),
    term: z.enum(TERMS, 'Choose Spring, Summer or Autumn.'),
    year: z.coerce
      .number('Enter a valid year.')
      .int('Enter a valid year.')
      .min(2000, 'Enter a valid year.')
      .refine((y) => y <= maxYear(), 'Enter a valid year.'),
    examType: z.enum(EXAM_TYPES, 'Choose a valid exam type.'),
    tags: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .min(1)
          .max(30)
          .regex(/^[\p{L}\p{N}\p{M}-]+$/u, 'Topics may only contain letters, numbers and hyphens.'),
      )
      .min(1, 'Add at least one topic.')
      .max(8, 'Use at most 8 topics.')
      .transform((a) => [...new Set(a)]),
  })
  .refine((v) => PROGRAM_BY_ID[v.department]?.faculty === v.faculty, {
    path: ['department'],
    message: 'That program does not belong to the chosen faculty.',
  })
  .transform((v) => ({ ...v, level: PROGRAM_BY_ID[v.department].level }))

// Query strings send '' for "no filter"; treat that as absent.
const blank = (v) => (v === '' ? undefined : v)
const opt = (schema) => z.preprocess(blank, schema.optional())
const page = z.preprocess(blank, z.coerce.number().int().min(1).max(1000).default(1))

export const listQuerySchema = z.object({
  q: opt(z.string().trim().max(60)),
  level: opt(z.enum(LEVELS)),
  faculty: opt(z.enum(FACULTIES)),
  department: opt(z.enum(PROGRAM_IDS)),
  semester: opt(z.enum(SEMESTERS)),
  term: opt(z.enum(TERMS)),
  examType: opt(z.enum(EXAM_TYPES)),
  year: opt(z.coerce.number().int().min(2000).max(2100)),
  sort: z.preprocess(blank, z.enum(['newest', 'popular', 'year']).default('newest')),
  page,
  limit: z.preprocess(blank, z.coerce.number().int().min(1).max(24).default(12)),
})

export const adminListSchema = z.object({
  status: z.enum(STATUSES).default('pending'),
  page,
  limit: z.preprocess(blank, z.coerce.number().int().min(1).max(50).default(10)),
})

export const rejectSchema = z.object({
  reason: z.string().trim().min(3, 'Give a short reason.').max(200, 'Keep the reason under 200 characters.'),
})

export const leaderboardQuerySchema = z.object({ department: opt(z.enum(PROGRAM_IDS)) })

export const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name (2–60 characters).').max(60, 'Enter your name (2–60 characters).').optional(),
  department: z.preprocess((v) => (v === '' ? null : v), z.enum(PROGRAM_IDS, 'Choose a valid program.').nullable().optional()),
})

export const otpCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') })

export const giftSchema = z.object({
  amount: z.coerce.number('Enter a whole number.').int('Enter a whole number.').min(1, 'Gift at least 1 point.').max(1000, 'Gift at most 1000 points at once.'),
  note: z.string().trim().max(100, 'Keep the note under 100 characters.').optional(),
})

export const adminUsersSchema = z.object({
  q: opt(z.string().trim().max(60)),
  role: z.preprocess(blank, z.enum(['all', 'user', 'moderator', 'admin']).default('all')),
  blocked: opt(z.enum(['true', 'false']).transform((v) => v === 'true')),
  level: opt(z.enum(LEVELS)),
  faculty: opt(z.enum(FACULTIES)),
  department: opt(z.enum(PROGRAM_IDS)),
  sort: z.preprocess(blank, z.enum(['joined', 'name', 'points', 'department']).default('joined')),
  page,
  limit: z.preprocess(blank, z.coerce.number().int().min(1).max(50).default(15)),
})

export const resourceSchema = z.object({
  title: z.string().trim().min(3, 'Enter a title (3–120 characters).').max(120, 'Enter a title (3–120 characters).'),
  author: z.string().trim().max(80, 'Keep the author under 80 characters.').optional().default(''),
  type: z.enum(RESOURCE_TYPES, 'Choose Book or Notes.'),
  department: z.enum([...PROGRAM_IDS, 'general'], 'Choose a program or “General”.'),
  courseCode: z
    .string()
    .trim()
    .optional()
    .default('')
    .refine((v) => v === '' || /^[A-Za-z]{2,6}[- ]?\d{2,4}[A-Za-z]?$/.test(v), 'Use a course code like CSE-312, or leave it empty.')
    .transform((v) => v.toUpperCase().replace(/\s+/g, '-')),
  description: z.string().trim().max(300, 'Keep the description under 300 characters.').optional().default(''),
})

export const resourceListSchema = z.object({
  q: opt(z.string().trim().max(60)),
  type: opt(z.enum(RESOURCE_TYPES)),
  department: opt(z.enum([...PROGRAM_IDS, 'general'])),
  page,
  limit: z.preprocess(blank, z.coerce.number().int().min(1).max(24).default(12)),
})

const emailField = z.string().trim().toLowerCase().email('Enter a valid email address.').max(200)
const passwordField = z
  .string('Enter a password.')
  .min(10, 'Use at least 10 characters.')
  .max(128, 'Use at most 128 characters.')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Include at least one letter and one number.')

export const moderatorSchema = z.object({
  email: emailField,
  name: z.string().trim().min(2, 'Enter a name (2–60 characters).').max(60, 'Enter a name (2–60 characters).'),
  password: passwordField,
})
export const roleSchema = z.object({ role: z.enum(['moderator', 'user'], 'Choose moderator or user.') })
export const blockSchema = z.object({ blocked: z.boolean('blocked must be true or false.'), reason: z.string().trim().max(200, 'Keep the reason under 200 characters.').optional() })

export const taskCreateSchema = z
  .object({
    assignee: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/, 'Choose a moderator.'),
    type: z.enum(['review', 'resource', 'other'], 'Choose a task type.'),
    title: z.string().trim().min(3, 'Enter a title (3–120 characters).').max(120, 'Enter a title (3–120 characters).'),
    instructions: z.string().trim().max(600, 'Keep instructions under 600 characters.').optional().default(''),
    paper: z.string().trim().regex(/^[a-f0-9]{24}$/i, 'Choose a paper.').optional(),
  })
  .refine((v) => v.type !== 'review' || !!v.paper, { path: ['paper'], message: 'Choose the paper to review.' })
export const taskCompleteSchema = z.object({ note: z.string().trim().max(400, 'Keep the note under 400 characters.').optional().default('') })
export const taskListSchema = z.object({
  status: z.preprocess(blank, z.enum(['open', 'completed', 'cancelled']).default('open')),
  assignee: opt(z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/)),
  page,
  limit: z.preprocess(blank, z.coerce.number().int().min(1).max(50).default(15)),
})

export const teamSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name (2–60 characters).').max(60, 'Enter a name (2–60 characters).'),
  role: z.string().trim().min(2, 'Enter a role, e.g. Moderator.').max(60, 'Keep the role under 60 characters.'),
  group: z.enum(['admin', 'moderator', 'help', 'other'], 'Choose a group.'),
  bio: z.string().trim().max(240, 'Keep the bio under 240 characters.').optional().default(''),
  contact: z.string().trim().max(120, 'Keep the contact under 120 characters.').optional().default(''),
  order: z.coerce.number().int().min(0).max(999).optional().default(0),
})

export const aiSearchSchema = z.object({
  q: z.string('Type a question to search for.').trim().min(2, 'Type at least 2 characters.').max(100, 'Keep the search under 100 characters.'),
  department: opt(z.enum(PROGRAM_IDS)),
})

/** { field: message } from a zod error (first message per field). */
export function fieldErrors(error) {
  const out = {}
  for (const issue of error.issues) {
    const key = issue.path[0] !== undefined ? String(issue.path[0]) : '_'
    out[key] ??= issue.message
  }
  return out
}

/** Parse or throw a 400 HttpError carrying per-field messages. */
export function parseOrThrow(schema, data) {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  const errors = fieldErrors(r.error)
  throw new HttpError(400, Object.values(errors)[0] || 'Invalid request.', errors)
}

/** Multipart bodies carry tags as a JSON string; JSON bodies carry an array. */
export function normalizePaperBody(body) {
  const b = { ...(body ?? {}) }
  if (typeof b.tags === 'string') {
    try {
      b.tags = JSON.parse(b.tags)
    } catch {
      b.tags = []
    }
  }
  return b
}
