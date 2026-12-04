import mongoose from 'mongoose'

const { Schema } = mongoose

/** One row per question found inside a paper's text — powers "search a question" and the per-question AI helper. */
const questionItemSchema = new Schema(
  {
    paper: { type: Schema.Types.ObjectId, required: true },
    idx: { type: Number, required: true }, // order within the paper
    page: { type: Number, required: true },
    number: { type: String, default: '' },
    text: { type: String, required: true, maxlength: 900 },
    approved: { type: Boolean, default: false }, // mirrors the paper's status so search can filter without a join
    department: String,
    level: String,
  },
  { versionKey: false },
)
questionItemSchema.index({ paper: 1, idx: 1 }, { unique: true })
questionItemSchema.index({ approved: 1, department: 1 })
// language "none": no English stemming/stop-words, so Bangla and mixed text are tokenised on whitespace/punctuation.
questionItemSchema.index({ text: 'text' }, { default_language: 'none', language_override: '_lang_unused' })

/** Cached AI solutions: each question is solved by the model once, then served to everyone from the database. */
const aiAnswerSchema = new Schema(
  {
    paper: { type: Schema.Types.ObjectId, required: true },
    idx: { type: Number, required: true },
    text: { type: String, required: true, maxlength: 6000 },
    model: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)
aiAnswerSchema.index({ paper: 1, idx: 1 }, { unique: true })

/** Per-user daily counter for AI generations (expires on its own). */
const aiUsageSchema = new Schema(
  { uid: { type: String, required: true }, day: { type: String, required: true }, count: { type: Number, default: 0 }, createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 48 } },
  { versionKey: false },
)
aiUsageSchema.index({ uid: 1, day: 1 }, { unique: true })

export const QuestionItem = mongoose.models.QuestionItem || mongoose.model('QuestionItem', questionItemSchema)
export const AiAnswer = mongoose.models.AiAnswer || mongoose.model('AiAnswer', aiAnswerSchema)
export const AiUsage = mongoose.models.AiUsage || mongoose.model('AiUsage', aiUsageSchema)
