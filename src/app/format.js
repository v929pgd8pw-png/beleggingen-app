/** Getallen, datums en ISIN. Pure functies. */

/**
 * Invoer van een mens. "1.234,56", "1234,5" en "12.5" zijn eenduidig; "1.234" niet (duizend of komma?)
 * en wordt geweigerd in plaats van geraden. Negatief mag niet.
 */
export function parseAmount(input) {
  const t = String(input ?? '').replace(/[€%\s\u00a0]/g, '')
  if (!t) return { error: 'Vul een getal in.' }
  let clean = null
  if (/^(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(t)) clean = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d+$/.test(t) || /^\d+\.(\d{1,2}|\d{4,})$/.test(t)) clean = t
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(t)) clean = t.replace(/\./g, '')
  else if (/^\d+\.\d{3}$/.test(t)) return { error: `"${t}" is onduidelijk. Typ ${t.replace('.', '')} (duizendtal) of ${t.replace('.', ',')} (komma).` }
  const value = clean === null ? NaN : Number(clean)
  return Number.isFinite(value) && value <= 1e12 ? { value } : { error: 'Dit is geen geldig getal. Voorbeeld: 1234,56' }
}

export function isinCheckDigit(body) {
  const digits = [...body].map(c => parseInt(c, 36)).join('')
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i]) * (i % 2 ? 1 : 2)
    sum += d > 9 ? d - 9 : d
  }
  return String((10 - sum % 10) % 10)
}
export const validIsin = s => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(s) && isinCheckDigit(s.slice(0, 11)) === s[11]

/** Datum van vandaag volgens de klok van het apparaat (jjjj-mm-dd). */
export const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)
export const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s)

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' })
const plain = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 6 })
export const money = (x, hidden = false) => hidden ? '€ •••' : euro.format(x)
export const num = x => plain.format(x)
export const pct = (fraction, digits = 1) => new Intl.NumberFormat('nl-NL', { style: 'percent', maximumFractionDigits: digits }).format(fraction)
export const date = iso => new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z'))
/** Getal terug in een invoerveld. */
export const toInput = x => x == null ? '' : String(x).replace('.', ',')
