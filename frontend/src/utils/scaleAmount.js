/**
 * Rescale an amount written as text ("1½ cups", "2–3", "500 g",
 * "2 × 400 ml cans") for a different number of servings. Amounts without a
 * leading number ("handful", "to taste") come back unchanged.
 */

const FRACTION_CHARS = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 }
const FRIENDLY = [[0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '']]

/** One number as written: "1½", "1 1/2", "1/2", "½", "0.5", "2,5". */
const NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?(?:\s*[½⅓⅔¼¾⅛⅜⅝⅞])?|[½⅓⅔¼¾⅛⅜⅝⅞]`
const LEADING = new RegExp(String.raw`^(${NUMBER})(?:\s*([–-]|to)\s*(${NUMBER}))?`)

/**
 * @param {string} text
 * @returns {number|null}
 */
export function readNumber(text) {
  const t = String(text).trim().replace(',', '.')
  let m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3])
  m = t.match(/^(\d+)\/(\d+)$/)
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : null
  m = t.match(/^(\d+(?:\.\d+)?)?\s*([½⅓⅔¼¾⅛⅜⅝⅞])?$/)
  if (m && (m[1] || m[2])) return Number(m[1] ?? 0) + (m[2] ? FRACTION_CHARS[m[2]] : 0)
  return null
}

/**
 * Write a number the way a recipe would: friendly fractions for small
 * amounts, whole numbers for bigger ones, and grams or millilitres to the
 * nearest 5.
 * @param {number} value
 * @param {string} [unit]
 */
export function formatNumber(value, unit = '') {
  if (/^(g|ml)$/i.test(unit) && value >= 20) return String(Math.round(value / 5) * 5)
  if (value >= 10) return String(Math.round(value))
  const whole = Math.floor(value)
  const rest = value - whole
  let best = FRIENDLY[0]
  for (const option of FRIENDLY) {
    if (Math.abs(rest - option[0]) < Math.abs(rest - best[0])) best = option
  }
  if (Math.abs(rest - best[0]) <= 0.05) {
    const wholePart = whole + (best[0] === 1 ? 1 : 0)
    if (best[1] === '') return String(Math.max(wholePart, value > 0 && wholePart === 0 ? 1 : wholePart))
    return wholePart > 0 ? `${wholePart}${best[1]}` : best[1]
  }
  return String(Math.round(value * 10) / 10)
}

/**
 * @param {string|null|undefined} amount
 * @param {number} factor - new servings ÷ servings the amount was written for
 * @returns {string}
 */
export function scaleAmount(amount, factor) {
  const text = String(amount ?? '')
  if (!text.trim() || !Number.isFinite(factor) || factor <= 0 || factor === 1) return text

  // "2 × 400 ml cans": only the count changes.
  const multi = text.match(/^(\d+)\s*×\s*(.*)$/)
  if (multi) return `${formatNumber(Number(multi[1]) * factor)} × ${multi[2]}`

  const match = text.match(LEADING)
  if (!match) return text
  const first = readNumber(match[1])
  if (first === null) return text
  let rest = text.slice(match[0].length)
  const unit = rest.trim().split(/\s+/)[0] ?? ''
  const second = match[3] ? readNumber(match[3]) : null

  const scaledFirst = first * factor
  let out = formatNumber(scaledFirst, unit)
  if (second !== null) out = `${out}–${formatNumber(second * factor, unit)}`

  // Keep "cup"/"cups" agreeing with the new amount.
  const plural = second !== null || scaledFirst > 1
  rest = rest.replace(/^(\s*)cups?\b/, (m, space) => `${space}${plural ? 'cups' : 'cup'}`)
  return `${out}${rest}`
}
