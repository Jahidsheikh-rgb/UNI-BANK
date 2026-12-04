// MUST stay in sync with src/lib/constants.js in the web app.
export const LEVELS = ['ug', 'pg']
export const FACULTIES = ['fdt', 'fet', 'fob', 'fhss', 'ffpa']

// `id` is what is stored in the database (as `department`). Keep ids stable.
export const PROGRAMS = [
  // ── Undergraduate ──
  { id: 'fashion', faculty: 'fdt', level: 'ug' }, // BA (Hons) Fashion Design and Technology
  { id: 'apparel', faculty: 'fdt', level: 'ug' }, // BA (Hons) Apparel Manufacturing Management and Technology
  { id: 'interior', faculty: 'fdt', level: 'ug' }, // BA (Hons) Interior Architecture
  { id: 'graphic', faculty: 'fdt', level: 'ug' }, // BA (Hons) Graphic Design and Multimedia
  { id: 'barch', faculty: 'fdt', level: 'ug' }, // Bachelor of Architecture
  { id: 'cse', faculty: 'fet', level: 'ug' },
  { id: 'csit', faculty: 'fet', level: 'ug' },
  { id: 'bba', faculty: 'fob', level: 'ug' },
  { id: 'english', faculty: 'fhss', level: 'ug' },
  { id: 'llb', faculty: 'fhss', level: 'ug' },
  { id: 'sociology', faculty: 'fhss', level: 'ug' },
  { id: 'bangla', faculty: 'fhss', level: 'ug' },
  { id: 'govt', faculty: 'fhss', level: 'ug' },
  { id: 'islamic', faculty: 'fhss', level: 'ug' },
  { id: 'painting', faculty: 'ffpa', level: 'ug' },
  { id: 'music', faculty: 'ffpa', level: 'ug' },
  { id: 'dance', faculty: 'ffpa', level: 'ug' },
  // ── Postgraduate ──
  { id: 'ma-fashion', faculty: 'fdt', level: 'pg' },
  { id: 'ma-interior', faculty: 'fdt', level: 'pg' },
  { id: 'ma-graphic', faculty: 'fdt', level: 'pg' },
  { id: 'mba-merch', faculty: 'fdt', level: 'pg' },
  { id: 'mba', faculty: 'fob', level: 'pg' },
  { id: 'ma-english', faculty: 'fhss', level: 'pg' },
  { id: 'llm', faculty: 'fhss', level: 'pg' },
  { id: 'ma-bangla', faculty: 'fhss', level: 'pg' },
  { id: 'mss-sociology', faculty: 'fhss', level: 'pg' },
  { id: 'mss-govt', faculty: 'fhss', level: 'pg' },
  { id: 'ma-islamic', faculty: 'fhss', level: 'pg' },
  { id: 'mfa', faculty: 'ffpa', level: 'pg' },
  { id: 'mmusic', faculty: 'ffpa', level: 'pg' },
  { id: 'mmusic-dance', faculty: 'ffpa', level: 'pg' },
]
export const PROGRAM_BY_ID = Object.fromEntries(PROGRAMS.map((p) => [p.id, p]))
export const PROGRAM_IDS = PROGRAMS.map((p) => p.id)

export const SEMESTERS = Array.from({ length: 12 }, (_, i) => `${i + 1}-sem`)
export const TERMS = ['spring', 'summer', 'autumn']
export const EXAM_TYPES = ['mid', 'final', 'quiz']
export const STATUSES = ['pending', 'approved', 'rejected']
export const RESOURCE_TYPES = ['book', 'note']
