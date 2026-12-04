import mongoose from 'mongoose'
import { FACULTIES, PROGRAM_IDS } from '../config/taxonomy.js'

const { Schema } = mongoose

// One-time-code state. Only a keyed hash of the code is stored — never the code itself.
const otpSchema = new Schema(
  { hash: String, expiresAt: Number, attempts: { type: Number, default: 0 }, lastSentAt: Number, windowStart: Number, sent: { type: Number, default: 0 } },
  { _id: false },
)

const userSchema = new Schema(
  {
    uid: { type: String, required: true, unique: true }, // Firebase uid
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, maxlength: 200 },
    faculty: { type: String, default: null, validate: (v) => v == null || FACULTIES.includes(v) },
    department: { type: String, default: null, validate: (v) => v == null || PROGRAM_IDS.includes(v) }, // program id
    avatar: { type: String, default: null, match: /^[a-f0-9]{32}\.(jpg|png|webp)$/ },
    points: { type: Number, default: 0, min: 0 },
    bonusGiven: { type: Boolean, default: false },
    isAdmin: { type: Boolean, default: false }, // mirror of the signed claim, for listing only — never used for authorisation
    role: { type: String, enum: ['user', 'moderator', 'admin'], default: 'user' }, // same: a mirror of the signed claims, for listing
    blocked: { type: Boolean, default: false },
    blockedReason: { type: String, maxlength: 200 },
    blockedAt: Date,
    createdBy: String, // admin uid, for accounts an admin created
    mustChangePassword: { type: Boolean, default: false }, // set for accounts created by an admin until the owner picks their own password
    otp: { type: otpSchema, select: false },
    otpAuthTime: Number, // Firebase `auth_time` of the sign-in session that passed the email code
    otpVerifiedAt: Date,
  },
  { timestamps: true },
)

userSchema.index({ faculty: 1, department: 1, name: 1 })
userSchema.index({ isAdmin: 1 })
userSchema.index({ role: 1, name: 1 })
userSchema.index({ createdAt: -1 })

export const User = mongoose.models.User || mongoose.model('User', userSchema)
