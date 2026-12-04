import mongoose from 'mongoose'

const { Schema } = mongoose

/** Append-only history of every points change (audit trail + "points history" in the profile). */
const pointTxSchema = new Schema(
  {
    uid: { type: String, required: true },
    delta: { type: Number, required: true },
    reason: { type: String, required: true, enum: ['signup', 'upload', 'unlock', 'gift', 'revoke'] },
    paper: { type: Schema.Types.ObjectId },
    by: String, // admin uid for gifts
    note: { type: String, maxlength: 100 },
    balance: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)
pointTxSchema.index({ uid: 1, createdAt: -1 })

/** A paper a user has paid for. Unique per (user, paper): re-opening or re-downloading is free. */
const unlockSchema = new Schema(
  { uid: { type: String, required: true }, paper: { type: Schema.Types.ObjectId, required: true }, cost: { type: Number, required: true } },
  { timestamps: { createdAt: true, updatedAt: false } },
)
unlockSchema.index({ uid: 1, paper: 1 }, { unique: true })

/** One row per real download — powers the per-day statistics graph. Expires after ~2 years. */
const downloadEventSchema = new Schema(
  {
    kind: { type: String, enum: ['paper', 'resource'], default: 'paper' },
    item: { type: Schema.Types.ObjectId, required: true },
    department: String,
    uid: { type: String, required: true },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 800 },
  },
  { versionKey: false },
)
downloadEventSchema.index({ createdAt: -1 })
downloadEventSchema.index({ department: 1, createdAt: -1 })

export const PointTx = mongoose.models.PointTx || mongoose.model('PointTx', pointTxSchema)
export const Unlock = mongoose.models.Unlock || mongoose.model('Unlock', unlockSchema)
export const DownloadEvent = mongoose.models.DownloadEvent || mongoose.model('DownloadEvent', downloadEventSchema)
