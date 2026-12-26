/**
 * Import van de Saxo-export "Transacties" (Excel, Nederlands). Puur: bytes erin, activiteiten en meldingen eruit, in dezelfde vorm als
 * degiro.js. Klantnummer, rekeningnummer, IBAN en opmerkingen worden niet overgenomen.
 *
 * Blad "Transacties" is leidend (bedragen in euro); "_Transacties" geeft per transactie het exacte aantal, de waarde en het tijdstip.
 * Een aankoop zonder boeking is een overboeking van stukken: de valutadatum en prijs zijn die van de oorspronkelijke aankoop.
 */
import { readXlsx, XlsxError } from './xlsx.js'
import { ImportError, checkOversell } from './degiro.js'

const HINT = 'Exporteer in Saxo onder Rekening > Transacties naar Excel, in het Nederlands, vanaf je eerste storting.'
const NEED = ['Transactiedatum', 'Valutadatum', 'Transactie-ID', 'Corporate action-Id', 'Transactietype', 'Acties', 'Boekingsbedrag', 'Valuta', 'Omrekeningskoers', 'Totale kosten', 'Gerealiseerd rendement', 'Instrument', 'Instrument ISIN', 'Instrumentvaluta']
const NEED_TRADES = ['Transactie-ID', 'Corporate action-Id', 'Uitvoeringsdatum transactie', 'Traded Quantity', 'Prijs', 'Verhandelde waarde', 'Instrument ISIN']
const TRADE = /^(Koop|Verkoop|Deponering|Levering)\b/
const FEE = /\bfee\b|^(Service|Bewaar|Beheer)|kosten|^Vergoeding$/i
const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30)
/** Verder weg zegt een wisselkoers uit het bestand te weinig over die dag. */
const RATE_DAYS = 60

const clean = s => String(s ?? '').replace(/[\u00a0\s]+/g, ' ').trim()
const number = s => { const t = clean(s); return t === '' || t === '-' ? null : Number(t) }
const cents = x => Math.round(x * 100) / 100
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY
/** Excel-datum (dagnummer, met de tijd als breuk) -> {date, time}. */
function moment(value) {
  const n = number(value)
  if (!(n > 20000 && n < 80000)) return null
  const iso = new Date(EPOCH + Math.round(n * 86400) * 1000).toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) }
}

function table(rows, need) {
  const header = (rows?.[0] ?? []).map(clean)
  if (!need.every(k => header.includes(k))) return null
  return rows.slice(1).filter(r => r.some(v => v !== null && v !== '')).map((r, i) => {
    const out = { line: i + 2 }
    header.forEach((k, c) => { if (k && !(k in out)) out[k] = r[c] ?? null })
    return out
  })
}

export async function importSaxo(bytes) {
  let book
  try { book = await readXlsx(bytes) } catch (e) {
    if (e instanceof XlsxError) throw new ImportError(e.code, e.message)
    throw e
  }
  const main = table(book.get('Transacties'), NEED), detail = table(book.get('_Transacties'), NEED_TRADES)
  if (!main || !detail) throw new ImportError('niet_saxo', `Dit Excel-bestand is geen transactie-export van Saxo. ${HINT}`)

  const issues = [], ignored = {}, activities = [], count = { processed: 0, issue: 0 }
  const issue = (severity, code, message, row, extra = {}) =>
    issues.push({ severity, code, message, isin: row?.isin ?? extra.isin ?? '', date: row?.date ?? extra.date ?? '', row: row?.line ?? null })
  const reject = (row, code, message, severity = 'blokkerend') => { count.issue++; issue(severity, code, message, row) }
  const skip = category => { ignored[category] = (ignored[category] || 0) + 1 }
  const activity = (row, type, extra) => {
    activities.push({
      type, date: row.date, time: row.time ?? '00:00:00', isin: row.isin, name: row.name, quantity: 0, price: 0,
      currency: row.currency, valueInBaseCurrency: 0, feeInBaseCurrency: 0, orderId: row.id, ...extra,
    })
  }

  const details = new Map(), splits = new Map()
  for (const d of detail) {
    const id = clean(d['Transactie-ID']), event = clean(d['Corporate action-Id'])
    if (id) details.set(id, d)
    if (event) splits.set(event, [...splits.get(event) ?? [], d])
  }

  const trades = [], dividends = new Map()
  const moves = new Map()
  for (const r of main) {
    const m = moment(r.Transactiedatum), v = moment(r.Valutadatum)
    const row = {
      line: r.line, date: m?.date ?? '', id: clean(r['Transactie-ID']), event: clean(r['Corporate action-Id']), kind: clean(r.Transactietype), action: clean(r.Acties),
      isin: clean(r['Instrument ISIN']), name: clean(r.Instrument).replace(/^\*Delisted \d+ \((.+)\)$/, '$1'), currency: clean(r.Instrumentvaluta).toUpperCase(),
      amount: number(r.Boekingsbedrag), rate: number(r.Omrekeningskoers), costs: number(r['Totale kosten']) ?? 0, realised: number(r['Gerealiseerd rendement']), settled: v?.date ?? null,
    }
    if (!row.date) { reject(row, 'datum', 'Regel met een ongeldige datum.'); continue }
    if (row.amount === null || !Number.isFinite(row.amount) || !Number.isFinite(row.costs)) { reject(row, 'bedrag', `Regel zonder geldig bedrag: ${row.action}`); continue }
    if (clean(r.Valuta) !== 'EUR') { reject(row, 'valuta', 'Een Saxo-rekening in een andere valuta dan euro wordt niet ondersteund.'); continue }
    if (clean(r['Van derivaat']) === 'Yes') { reject(row, 'transactie', 'Opties en andere derivaten worden niet ondersteund.'); continue }
    moves.set(row.date, (moves.get(row.date) ?? 0) + row.amount)

    if (row.kind === 'Transactie') {
      const d = details.get(row.id), signed = number(d?.['Traded Quantity']), value = Math.abs(number(d?.['Verhandelde waarde']) ?? 0), price = number(d?.Prijs)
      if (!TRADE.test(row.action) || !row.isin || !signed || !(price > 0) || !(value > 0)) { reject(row, 'transactie', `Transactie kan niet betrouwbaar worden gelezen: ${row.action}`); continue }
      Object.assign(row, { type: signed > 0 ? 'BUY' : 'SELL', quantity: Math.abs(signed), price, local: value, time: moment(d['Uitvoeringsdatum transactie'])?.time ?? '00:00:00' })
      if (row.amount && (row.type === 'BUY') !== (row.amount < 0)) { reject(row, 'transactie', 'Bedrag en richting van een transactie passen niet bij elkaar.'); continue }
      if (row.amount) {
        // kosten staan als negatief bedrag en zitten al in het boekingsbedrag
        row.fee = Math.abs(row.costs)
        row.value = cents(Math.abs(row.amount) + (row.type === 'BUY' ? -row.fee : row.fee))
      } else row.moved = true
      trades.push(row)
    } else if (row.kind === 'Corporate action') {
      if (/^Stock split$/i.test(row.action)) {
        const parts = (splits.get(row.event) ?? []).map(d => number(d['Traded Quantity'])), out = parts.find(q => q < 0), back = parts.find(q => q > 0)
        const d = splits.get(row.event)?.[0], value = Math.abs(number(d?.['Verhandelde waarde']) ?? 0)
        if (parts.length !== 2 || !out || !back || !(value > 0) || !row.isin) { reject(row, 'corporate_action', 'Aandelensplitsing zonder aantallen voor en na.'); continue }
        // zelfde waarde eruit en erin: geen geldstroom, wel het nieuwe aantal
        activity(row, 'SELL', { quantity: -out, price: value / -out, valueInBaseCurrency: value, orderId: SPLIT + row.event })
        activity(row, 'BUY', { time: '00:00:01', quantity: back, price: value / back, valueInBaseCurrency: value, orderId: SPLIT + row.event })
        count.processed++
      } else if (/dividend|^Rente\b/i.test(row.action) && row.isin && row.amount) {
        // een terugboeking hoort bij dezelfde uitkering
        const key = `${row.event}|${row.isin}`
        dividends.set(key, [...dividends.get(key) ?? [], row])
      } else reject(row, 'corporate_action', `Bedrijfsgebeurtenis wordt niet ondersteund: ${row.action}`)
    } else if (/^(Storting|Opname|Overboeking)\b/i.test(row.action)) skip('storting of opname')
    else if (/^Rente\b/i.test(row.action)) { activity(row, 'INTEREST', { isin: '', name: 'Rente', currency: 'EUR', valueInBaseCurrency: row.amount }); count.processed++ }
    else if (FEE.test(row.action)) { activity(row, 'FEE', { isin: '', name: row.action.slice(0, 80), currency: 'EUR', valueInBaseCurrency: -row.amount }); count.processed++ }
    else reject(row, 'onbekend', `Onbekende regel: ${row.action}`, 'waarschuwing')
  }

  for (const rows of dividends.values()) {
    const total = cents(rows.reduce((s, r) => s + r.amount, 0)), last = rows.map(r => r.date).sort()[0]
    count.processed += rows.length
    if (total) activity({ ...rows[0], date: last, id: '' }, 'DIVIDEND', { currency: 'EUR', valueInBaseCurrency: total })
  }

  valueMoves(trades, reject, issue)
  for (const t of trades) {
    if (t.value === undefined) continue
    activity(t, t.type, { quantity: t.quantity, price: t.price, valueInBaseCurrency: t.value, feeInBaseCurrency: t.fee ?? 0 })
    count.processed++
  }

  activities.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || (a.type === 'SELL') - (b.type === 'SELL'))
  checkOversell(activities, issue)
  return {
    activities, issues, cash: cashBalances(moves),
    report: { total: main.length, processed: count.processed, ignored, ignoredTotal: Object.values(ignored).reduce((a, b) => a + b, 0), issueRows: count.issue },
  }
}

/** Geld op de rekening aan het einde van elke dag waarop het verandert. Klopt alleen als het bestand bij de eerste storting begint. */
function cashBalances(moves) {
  let sum = 0
  return [...moves].filter(([, v]) => v).sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, value: cents(sum += v) }))
}

/** Order-id van de twee regels waarmee een splitsing is weergegeven. */
export const SPLIT = 'split:'

/** Eurowaarde en datum voor stukken die zonder betaling zijn bij- of afgeschreven. */
function valueMoves(trades, reject, issue) {
  const moved = trades.filter(t => t.moved)
  if (!moved.length) return
  const rates = trades.filter(t => !t.moved && t.currency !== 'EUR' && t.rate > 0).map(t => ({ currency: t.currency, date: t.date, rate: t.rate }))
  for (const t of moved) {
    if (t.type === 'BUY' && t.settled && t.settled <= t.date) Object.assign(t, { arrived: t.date, date: t.settled, time: '00:00:00' })
    if (t.currency === 'EUR') t.value = cents(t.local)
  }
  // volledig verkocht: Saxo's eigen gerealiseerde rendement geeft de kostprijs in euro
  for (const isin of new Set(moved.filter(t => t.value === undefined && t.type === 'BUY').map(t => t.isin))) {
    const all = trades.filter(t => t.isin === isin), sells = all.filter(t => t.type === 'SELL'), buys = all.filter(t => t.type === 'BUY')
    const units = list => Math.round(list.reduce((s, t) => s + t.quantity, 0) * 1e6), open = buys.filter(t => t.value === undefined)
    if (units(sells) !== units(buys) || sells.some(t => t.moved || t.realised === null)) continue
    const cost = sells.reduce((s, t) => s + t.amount - t.realised, 0) - buys.filter(t => t.value !== undefined).reduce((s, t) => s + t.value + (t.fee ?? 0), 0)
    const local = open.reduce((s, t) => s + t.local, 0)
    if (!(cost > 0)) continue
    for (const t of open) { t.value = cents(cost * t.local / local); rates.push({ currency: t.currency, date: t.date, rate: cost / local }) }
  }
  for (const t of moved) {
    if (t.value === undefined) {
      const near = rates.filter(r => r.currency === t.currency && days(r.date, t.date) <= RATE_DAYS).sort((a, b) => days(a.date, t.date) - days(b.date, t.date))[0]
      if (!near) { reject(t, 'geen_koers', `Van overgeboekte stukken (${t.name}) is de waarde in euro niet te bepalen.`); continue }
      t.value = cents(t.local * near.rate)
      issue('waarschuwing', 'koers_benaderd', `${t.name}: omgerekend met de wisselkoers van ${near.date}.`, t)
    }
    issue('waarschuwing', t.type === 'BUY' ? 'overgeboekt' : 'uitgeboekt', t.type === 'BUY' ? `${t.name}: bijgeschreven op ${t.arrived ?? t.date}, gekocht op ${t.date}` : `${t.name}: afgeschreven`, t)
  }
}
