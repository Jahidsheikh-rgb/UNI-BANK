// Finds the individual questions inside extracted paper text. Pure functions → unit-tested.

const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
const toEn = (s) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))

// "1." "1)" "Q1." "Question 2:" "প্রশ্ন ৩।" "৪।"  — at the start of a line
const START = /^\s*(?:(?:Q(?:uestion)?|Ques)\.?\s*)?(\d{1,2})\s*[.)\]:।–-]\s*(?=\S)|^\s*(?:প্রশ্ন|প্র)\s*[:\-.]?\s*([০-৯\d]{1,2})\s*[.)\]:।–-]?\s*|^\s*([০-৯]{1,2})\s*[।.)]\s*(?=\S)/i

const MAX_ITEM = 900
const MAX_ITEMS = 150

const clean = (s) => s.replace(/\s+/g, ' ').trim()

/**
 * @param pages [{ n, text }]
 * @returns [{ page, number, text }]  (idx is assigned by the caller in array order)
 */
export function splitQuestions(pages) {
  const items = []
  let cur = null
  const push = () => {
    if (cur) {
      const text = clean(cur.text).slice(0, MAX_ITEM)
      if (text.length >= 12) items.push({ page: cur.page, number: cur.number, text })
    }
    cur = null
  }

  for (const { n, text } of pages) {
    for (const line of String(text).split(/\r?\n/)) {
      const m = START.exec(line)
      if (m) {
        push()
        const num = toEn(m[1] ?? m[2] ?? m[3] ?? '')
        cur = { page: n, number: num, text: line.slice(m[0].length) }
      } else if (cur && cur.text.length < MAX_ITEM) {
        cur.text += ` ${line}`
      }
    }
  }
  push()

  // No numbering found (scanned layout, essay paper…): keep the text searchable as paragraph chunks.
  if (items.length === 0) {
    for (const { n, text } of pages) {
      for (const para of String(text).split(/\n\s*\n|(?<=[.?।])\s{2,}/)) {
        const t = clean(para)
        if (t.length >= 40) items.push({ page: n, number: '', text: t.slice(0, MAX_ITEM) })
      }
    }
  }
  return items.slice(0, MAX_ITEMS)
}

/** Join pdf.js text items into lines (pure; pdf.js gives positioned fragments, not lines). */
export function joinTextItems(items) {
  let out = ''
  let lastY = null
  for (const it of items) {
    if (typeof it.str !== 'string') continue
    const y = it.transform?.[5]
    if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2 && !out.endsWith('\n')) out += '\n'
    else if (out && !out.endsWith('\n') && !out.endsWith(' ') && it.str && !it.str.startsWith(' ')) out += ' '
    out += it.str
    if (it.hasEOL) out += '\n'
    if (y !== undefined) lastY = y
  }
  return out
}

export const isBangla = (s) => /[\u0980-\u09FF]/.test(s)
