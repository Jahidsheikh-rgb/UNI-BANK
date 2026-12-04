import mongoose from 'mongoose'
import { EXAM_TYPES, FACULTIES, LEVELS, PROGRAM_IDS, SEMESTERS, STATUSES, TERMS } from '../config/taxonomy.js'

const { Schema } = mongoose

const paperSchema = new Schema(
  {
    courseName: { type: String, required: true, trim: true, maxlength: 80 },
    courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 14 },
    level: { type: String, required: true, enum: LEVELS }, // derived from the program on the server
    faculty: { type: String, required: true, enum: FACULTIES },
    department: { type: String, required: true, enum: PROGRAM_IDS }, // = program id
    semester: { type: String, required: true, enum: SEMESTERS },
    term: { type: String, required: true, enum: TERMS }, // spring | summer | autumn
    year: { type: Number, required: true, min: 2000 },
    examType: { type: String, required: true, enum: EXAM_TYPES },
    tags: { type: [String], default: [] },

    status: { type: String, enum: STATUSES, default: 'pending' },
    rejectionReason: { type: String, maxlength: 200 },
    approvedAt: Date,
    approvedBy: String,
    rejectedAt: Date, // starts the auto-delete countdown (REJECT_TTL_DAYS)
    reviewedBy: { uid: String, name: String }, // who accepted/rejected it (admin or moderator)
    reviewedAt: Date,
    textStatus: { type: String, enum: ['pending', 'done', 'none', 'failed'], default: 'pending' }, // AI/search text extraction
    pageCount: Number,
    pointsAwarded: { type: Boolean, default: false }, // upload reward is paid once, on approval

    // Identity comes from the verified Firebase token — never from the request body.
    uploader: {
      uid: { type: String, required: true },
      name: { type: String, required: true, maxlength: 80 },
    },
    uploaderEmail: { type: String, select: false }, // moderators only

    file: {
      // Random server-generated name; the only thing that ever touches the filesystem path.
      storedName: { type: String, required: true, match: /^[a-f0-9]{32}\.pdf$/, select: false },
      size: { type: Number, required: true },
      sha256: { type: String, required: true, select: false },
      storage: { type: String, enum: ['local', 's3'], default: 'local' },
    },

    downloads: { type: Number, default: 0 },
    views: { type: Number, default: 0 },
  },
  { timestamps: true },
)

paperSchema.index({ status: 1, createdAt: -1 })
paperSchema.index({ status: 1, downloads: -1 })
paperSchema.index({ status: 1, department: 1, semester: 1, year: -1 })
paperSchema.index({ 'uploader.uid': 1, createdAt: -1 })
paperSchema.index({ status: 1, rejectedAt: 1 }) // the 3-day cleanup sweep
paperSchema.index({ 'file.sha256': 1 }, { unique: true }) // rejects duplicate uploads atomically

export const Paper = mongoose.models.Paper || mongoose.model('Paper', paperSchema)

/** Whitelist serializer — storage paths and hashes can never leak through this. */
export function toPublic(doc, { admin = false, rejectTtlDays = 3 } = {}) {
  return {
    id: String(doc._id),
    courseName: doc.courseName,
    courseCode: doc.courseCode,
    level: doc.level,
    faculty: doc.faculty,
    department: doc.department,
    semester: doc.semester,
    term: doc.term,
    year: doc.year,
    examType: doc.examType,
    tags: doc.tags ?? [],
    status: doc.status,
    ...(doc.rejectionReason ? { rejectionReason: doc.rejectionReason } : {}),
    ...(doc.status === 'rejected'
      ? { rejectedAt: doc.rejectedAt ?? doc.updatedAt, deleteAt: new Date(new Date(doc.rejectedAt ?? doc.updatedAt).getTime() + rejectTtlDays * 86_400_000) }
      : {}),
    ...(admin && doc.reviewedBy?.name ? { reviewedBy: doc.reviewedBy.name } : {}),
    textStatus: doc.textStatus,
    uploaderName: doc.uploader?.name,
    ...(admin && doc.uploaderEmail ? { uploaderEmail: doc.uploaderEmail } : {}),
    fileSize: doc.file?.size ?? 0,
    downloads: doc.downloads ?? 0,
    views: doc.views ?? 0,
    createdAt: doc.createdAt,
  }
}
