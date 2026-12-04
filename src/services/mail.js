import nodemailer from 'nodemailer'
import { env } from '../config/env.js'
import { logger } from '../lib/logger.js'

let transport

async function sendMail({ to, subject, text, html }) {
  if (!env.SMTP_URL) {
    // Development convenience only (production refuses to start without SMTP when OTP is on).
    logger.warn({ to, subject, text }, 'SMTP_URL not set — email NOT sent; contents shown here for development')
    return
  }
  transport ??= nodemailer.createTransport(env.SMTP_URL)
  await transport.sendMail({ from: env.MAIL_FROM, to, subject, text, html })
}

export async function sendOtpEmail({ to, name, code }) {
  const minutes = 10
  const subject = `${code} is your UniBank code`
  const text =
    `Hi ${name},\n\nYour UniBank verification code is ${code}.\nIt expires in ${minutes} minutes. If you didn't try to sign in, ignore this email — nobody can sign in without this code.\n\n` +
    `আপনার UniBank ভেরিফিকেশন কোড: ${code} (${minutes} মিনিট পর্যন্ত বৈধ)। আপনি না চাইলে ইমেইলটি উপেক্ষা করুন।`
  const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#0f1f1d">
  <h2 style="margin:0 0 8px">Verify it’s you</h2>
  <p style="margin:0 0 16px;color:#4f605d">Hi ${escapeHtml(name)}, enter this code to finish signing in to UniBank.</p>
  <div style="font-size:34px;letter-spacing:10px;font-weight:700;background:#e0f2ee;color:#115e59;border-radius:12px;padding:16px;text-align:center">${code}</div>
  <p style="margin:16px 0 0;color:#4f605d;font-size:14px">It expires in ${minutes} minutes. If this wasn’t you, you can ignore this email — nobody can sign in without the code.</p>
  <p style="margin:16px 0 0;color:#4f605d;font-size:14px">আপনার কোড: <b>${code}</b> — ${minutes} মিনিট পর্যন্ত বৈধ।</p>
</div>`
  await sendMail({ to, subject, text, html })
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
