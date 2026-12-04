import { randomBytes } from 'node:crypto'
import { z } from 'zod'

// Load .env if present (Node ≥ 20.12). Real environment variables always win.
try {
  process.loadEnvFile()
} catch {
  /* no .env file — rely on the real environment */
}

const bool = (def) => z.enum(['true', 'false']).default(def).transform((v) => v === 'true')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  FIREBASE_PROJECT_ID: z.string().min(1, 'FIREBASE_PROJECT_ID is required'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((s) => s.split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean)),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_FILE_MB: z.coerce.number().positive().max(500).default(100),
  // Email one-time code after every sign-in (2-step verification).
  REQUIRE_EMAIL_OTP: bool('true'),
  SMTP_URL: z.string().optional(), // e.g. smtps://user:app-password@smtp.gmail.com:465
  MAIL_FROM: z.string().default('UniBank <no-reply@localhost>'),
  OTP_SECRET: z.string().min(16).optional(),
  // Points economy
  POINTS_SIGNUP_BONUS: z.coerce.number().int().min(0).default(10),
  POINTS_UPLOAD_REWARD: z.coerce.number().int().min(0).default(10),
  POINTS_UNLOCK_COST: z.coerce.number().int().min(0).default(5),
  STATS_TZ: z.string().default('Asia/Dhaka'),

  // Needed ONLY for admin features that manage accounts (create moderators, block users, set roles).
  // Base64 of the service-account JSON:  node -e "console.log(require('fs').readFileSync('sa.json').toString('base64'))"
  FIREBASE_SERVICE_ACCOUNT_B64: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),

  // Rejected papers are deleted automatically after this many days unless the author fixes and resubmits them.
  REJECT_TTL_DAYS: z.coerce.number().min(0.01).default(3),

  // Where PDFs live: "local" (disk/volume) or "s3" (AWS S3, Cloudflare R2, MinIO…). S3 lets downloads bypass the API.
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool('false'),
  S3_PRESIGN_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

  // Free AI helpers. Text extraction + question search need no AI model at all.
  // "Solve" uses any OpenAI-compatible endpoint: local Ollama (free), Groq/OpenRouter/Gemini free tiers, etc.
  EXTRACT_TEXT: bool('true'),
  AI_BASE_URL: z.string().optional(), // e.g. http://localhost:11434/v1
  AI_MODEL: z.string().optional(), // e.g. qwen2.5:3b
  AI_API_KEY: z.string().optional(),
  AI_MAX_CONCURRENT: z.coerce.number().int().min(1).max(32).default(2),
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).default(20),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60000),

  // Worker processes (cluster). 1 = single process; 0 = one per CPU core.
  WEB_CONCURRENCY: z.coerce.number().int().min(0).max(64).default(1),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  MAX_PENDING_PER_USER: z.coerce.number().int().positive().default(10),
})

const checked = schema.superRefine((v, ctx) => {
  if (v.NODE_ENV === 'production') {
    if (!v.OTP_SECRET) ctx.addIssue({ code: 'custom', path: ['OTP_SECRET'], message: 'OTP_SECRET (16+ random characters) is required in production' })
    if (v.STORAGE_DRIVER === 's3' && !(v.S3_BUCKET && v.S3_ACCESS_KEY_ID && v.S3_SECRET_ACCESS_KEY)) ctx.addIssue({ code: 'custom', path: ['S3_BUCKET'], message: 'S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER=s3' })
    if (v.REQUIRE_EMAIL_OTP && !v.SMTP_URL) ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'SMTP_URL is required when REQUIRE_EMAIL_OTP=true' })
  }
})

// A line like `OTP_SECRET=` (left empty in .env) means "not set", not "set to an empty string".
const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''))
const parsed = checked.safeParse(raw)
if (!parsed.success) {
  console.error('Invalid environment configuration:')
  for (const i of parsed.error.issues) console.error(`  - ${i.path.join('.')}: ${i.message}`)
  process.exit(1)
}

// Dev convenience: a random per-process secret (codes simply stop working after a restart).
export const env = { ...parsed.data, OTP_SECRET: parsed.data.OTP_SECRET ?? randomBytes(32).toString('hex') }
