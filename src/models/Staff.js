import mongoose from 'mongoose'
import { PROGRAM_IDS } from '../config/taxonomy.js'

const { Schema } = mongoose

/** Work an admin hands to a moderator. Moderators only ever see their own list. */
const taskSchema = new Schema(
  {
    type: { type: String, enum: ['review', 'resource', 'other'], required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    instructions: { type: String, trim: true, maxlength: 600, default: '' },
    paper: { type: Schema.Types.ObjectId }, // for review tasks
    assignee: { uid: { type: String, required: true }, name: { type: String, required: true } },
    createdBy: { uid: { type: String, required: true }, name: { type: String, required: true } },
    status: { type: String, enum: ['open', 'completed', 'cancelled'], default: 'open' },
    result: { type: String, maxlength: 40 }, // approved | rejected | uploaded | done
    note: { type: String, trim: true, maxlength: 400, default: '' },
    completedAt: Date,
  },
  { timestamps: true },
)
taskSchema.index({ 'assignee.uid': 1, status: 1, createdAt: -1 })
taskSchema.index({ status: 1, completedAt: -1 })
taskSchema.index({ paper: 1, status: 1 })

/** Pop-up messages shown to a user on the home page (e.g. why a paper was rejected). Auto-expire after 90 days. */
const notificationSchema = new Schema(
  {
    uid: { type: String, required: true },
    type: { type: String, enum: ['rejected', 'info'], default: 'info' },
    title: { type: String, maxlength: 120 },
    message: { type: String, maxlength: 600 },
    paper: { type: Schema.Types.ObjectId },
    deleteAt: Date, // for "rejected": when the paper will be removed if nothing changes
    by: String, // reviewer name
    readAt: Date,
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
  },
  { versionKey: false },
)
notificationSchema.index({ uid: 1, readAt: 1, createdAt: -1 })

/** People shown on the About page (admins, moderators, help team) — managed by admins, with a photo. */
const teamSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    role: { type: String, required: true, trim: true, maxlength: 60 },
    group: { type: String, enum: ['admin', 'moderator', 'help', 'other'], default: 'other' },
    bio: { type: String, trim: true, maxlength: 240, default: '' },
    contact: { type: String, trim: true, maxlength: 120, default: '' }, // optional PUBLIC email/link
    photo: { type: String, default: null, match: /^[a-f0-9]{32}\.(jpg|png|webp)$/ },
    order: { type: Number, default: 0 },
    createdBy: String,
  },
  { timestamps: true },
)
teamSchema.index({ group: 1, order: 1, name: 1 })

/** Profile and team photos live in the database (≤300 KB each), so API servers stay stateless and can scale out. */
const imageSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, match: /^[a-f0-9]{32}\.(jpg|png|webp)$/ },
    mime: { type: String, required: true },
    data: { type: Buffer, required: true },
    kind: { type: String, enum: ['avatar', 'team'], required: true },
    owner: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

/** Tiny distributed lock so exactly one process runs a periodic job (see services/jobs.js). */
const lockSchema = new Schema({ name: { type: String, unique: true }, until: Date }, { versionKey: false })

export const Task = mongoose.models.Task || mongoose.model('Task', taskSchema)
export const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema)
export const TeamMember = mongoose.models.TeamMember || mongoose.model('TeamMember', teamSchema)
export const Image = mongoose.models.Image || mongoose.model('Image', imageSchema)
export const Lock = mongoose.models.Lock || mongoose.model('Lock', lockSchema)

export const teamToPublic = (m) => ({ id: String(m._id), name: m.name, role: m.role, group: m.group, bio: m.bio, contact: m.contact, photo: m.photo, order: m.order })
export const taskToPublic = (t) => ({
  id: String(t._id), type: t.type, title: t.title, instructions: t.instructions, paper: t.paper ? String(t.paper) : null,
  assignee: t.assignee, createdBy: t.createdBy, status: t.status, result: t.result, note: t.note, completedAt: t.completedAt, createdAt: t.createdAt,
})
export { PROGRAM_IDS }
