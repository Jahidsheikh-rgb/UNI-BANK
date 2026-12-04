import mongoose from 'mongoose'
import { PROGRAM_IDS, RESOURCE_TYPES } from '../config/taxonomy.js'

const { Schema } = mongoose

/** Books and notes published by moderators. Free to read for signed-in users. */
const resourceSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    author: { type: String, trim: true, maxlength: 80, default: '' },
    type: { type: String, required: true, enum: RESOURCE_TYPES },
    department: { type: String, required: true, enum: [...PROGRAM_IDS, 'general'] },
    courseCode: { type: String, trim: true, uppercase: true, maxlength: 14, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    uploader: { uid: { type: String, required: true }, name: { type: String, required: true } },
    file: {
      storedName: { type: String, required: true, match: /^[a-f0-9]{32}\.pdf$/, select: false },
      size: { type: Number, required: true },
      sha256: { type: String, required: true, select: false },
      storage: { type: String, enum: ['local', 's3'], default: 'local' },
    },
    task: { type: Schema.Types.ObjectId }, // the work item this upload fulfils, if any
    downloads: { type: Number, default: 0 },
  },
  { timestamps: true },
)
resourceSchema.index({ createdAt: -1 })
resourceSchema.index({ type: 1, department: 1, createdAt: -1 })
resourceSchema.index({ 'file.sha256': 1 }, { unique: true })

export const Resource = mongoose.models.Resource || mongoose.model('Resource', resourceSchema)

export const resourceToPublic = (d) => ({
  id: String(d._id),
  title: d.title,
  author: d.author,
  type: d.type,
  department: d.department,
  courseCode: d.courseCode,
  description: d.description,
  fileSize: d.file?.size ?? 0,
  downloads: d.downloads ?? 0,
  uploaderName: d.uploader?.name,
  createdAt: d.createdAt,
})
