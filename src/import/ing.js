/** Af- en bijschrijvingen van een ING-betaalrekening (CSV). Extra kolommen achteraan mogen. */
import { parseCsv, parseNumber } from './csv.js'
import { ImportError } from './degiro.js'
import { isDate } from '../app/format.js'

const COLUMNS = {
  date: ['Datum', 'Date'], name: ['Naam / Omschrijving', 'Name / Description'], account: ['Rekening', 'Account'], other: ['Tegenrekening', 'Counterparty'],
  code: ['Code'], sign: ['Af Bij', 'Debit/credit'], amount: ['Bedrag (EUR)', 'Amount (EUR)'], note: ['Mededelingen', 'Notifications'],
}
const OPTIONAL = ['note'], MAX_ROWS = 50000
const head = text => text.replace(/^\ufeff/, '').split(/\r?\n/, 1)[0]
export const isIng = text => /^"?(Datum|Date)"?[;,]"?(Naam \/ Omschrijving|Name \/ Description)"?[;,]/.test(head(text))

/** -> [{date, name, account, other, code, out, amount, balance}] in de volgorde van het bestand. */
export function readIng(text) {
  const rows = parseCsv(text, head(text).includes(';') ? ';' : ','), titles = rows.shift().map(t => t.trim()), at = {}
  for (const [key, names] of Object.entries(COLUMNS)) {
    at[key] = titles.findIndex(t => names.includes(t))
    if (at[key] < 0 && !OPTIONAL.includes(key)) throw new ImportError('bank', `In deze bankexport ontbreekt de kolom "${names[0]}". Download het bestand opnieuw bij ING als CSV.`)
  }
  at.balance = titles.findIndex(t => ['Saldo na mutatie', 'Resulting balance'].includes(t))
  if (!rows.length) throw new ImportError('bank', 'Deze bankexport is leeg.')
  if (rows.length > MAX_ROWS) throw new ImportError('bank', 'Deze bankexport heeft te veel regels. Kies een kortere periode.')
  return rows.map((r, i) => {
    const bad = () => new ImportError('bank', `Regel ${i + 2} van de bankexport is niet te lezen. Download het bestand opnieuw bij ING als CSV.`)
    const get = key => (at[key] < 0 ? '' : r[at[key]] ?? '').trim(), raw = get('date')
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw), n = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw)
    const date = m ? `${m[1]}-${m[2]}-${m[3]}` : n ? `${n[3]}-${n[2]}-${n[1]}` : ''
    const amount = parseNumber(get('amount')), sign = get('sign').toLowerCase(), balance = parseNumber(get('balance'))
    if (!isDate(date) || !(amount >= 0) || !['af', 'bij', 'debit', 'credit'].includes(sign)) throw bad()
    return {
      date, name: get('name').replace(/\s+/g, ' ').slice(0, 120), account: get('account').replaceAll(' ', ''), other: get('other').replaceAll(' ', ''), code: get('code'),
      note: get('note').slice(0, 300), out: sign === 'af' || sign === 'debit', amount, balance: Number.isFinite(balance) ? balance : null,
    }
  })
}
