/**
 * Import van het DEGIRO-"Rekeningoverzicht" (CSV). Puur: tekst erin, activiteiten en meldingen eruit.
 * Alle tekst uit het bestand is onvertrouwd en wordt ongewijzigd (nooit als HTML) teruggegeven.
 */
import { parseCsv, parseNumber } from './csv.js'

export const MAX_BYTES = 10 * 1024 * 1024
const HEADER = ['Datum', 'Tijd', 'Valutadatum', 'Product', 'ISIN', 'Omschrijving', 'FX', 'Mutatie', '', 'Saldo', '', 'Order Id']
const EXPORT_HINT = 'Exporteer in DEGIRO onder Inbox > Rekeningoverzicht (CSV), in het Nederlands, vanaf je eerste storting.'

export class ImportError extends Error {
  constructor(code, message) { super(message); this.name = 'ImportError'; this.code = code }
}

const TRADE = /^(Koop|Verkoop) ([\d.,]+) (.*)@\s*([\d.,]+) ([A-Z]{3})$/
const CASH = [
  ['cash sweep', /^Degiro Cash Sweep Transfer$/i],
  ['overboeking geldrekening', /^Overboeking (naar|van) uw geldrekening/i],
  ['iDEAL-reservering', /^Reservation iDEAL/i],
  ['storting', /^(iDEAL Deposit|iDEAL storting|flatex Storting)\b/i],
  ['geldmarktfonds', /^Conversie geldmarktfonds: (Koop|Verkoop)\b/i],
]
const CORPORATE = /split|fusie|fusion|merger|overname|isin|product ?wijziging|wijziging|spin.?off|afsplitsing|claim|delisting|herstructurering|omwisseling|corporate|stock ?dividend|keuzedividend|warrant|emissie|liquidatie|conversie/i

const isoDate = s => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s)
  if (!m) return null
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(iso + 'T00:00:00Z')
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso
}
const cents = x => Math.round(x * 100)
/** Verdeel een bedrag in centen naar rato; de delen tellen exact op tot het totaal. */
export function distribute(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0)
  let acc = 0, done = 0
  return weights.map((w, i) => {
    acc += w
    const upto = i === weights.length - 1 ? total : sum ? Math.round(total * acc / sum) : 0
    const part = upto - done
    done = upto
    return part
  })
}

function checkHeader(header = []) {
  const h = header.map(x => x.trim())
  if (h.length === HEADER.length && HEADER.every((x, i) => h[i] === x)) return
  if (h[0] === 'Date') throw new ImportError('engels', `Dit is een Engelstalige export. Zet DEGIRO op Nederlands en exporteer het Rekeningoverzicht opnieuw. ${EXPORT_HINT}`)
  if (h.includes('Aantal') && h.includes('Koers')) throw new ImportError('transactions', `Dit is Transactions.csv. Nodig is het Rekeningoverzicht (Account.csv), want daarin staan ook dividend en kosten. ${EXPORT_HINT}`)
  throw new ImportError('onbekend', `Dit bestand is geen DEGIRO-Rekeningoverzicht. ${EXPORT_HINT}`)
}

export function importAccount(text) {
  if (typeof text !== 'string') throw new ImportError('onbekend', 'Geen tekstbestand.')
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES)
    throw new ImportError('te_groot', 'Het bestand is groter dan 10 MB.')
  const [header, ...data] = parseCsv(text)
  checkHeader(header)

  const issues = [], ignored = {}
  // status per rij: elke rij eindigt in precies een van processed, ignored of issue
  const rows = data.map((f, i) => ({ line: i + 2, f, status: null }))
  const issue = (severity, code, message, row, extra = {}) => {
    issues.push({ severity, code, message, isin: row?.isin || extra.isin || '', date: row?.date || extra.date || '', row: row?.line ?? null })
    if (row) row.status = 'issue'
  }
  const skip = (row, category) => { row.status = 'ignored'; ignored[category] = (ignored[category] || 0) + 1 }

  const trades = [], fees = [], fx = [], dividends = [], taxes = [], simple = []
  for (const row of rows) {
    const f = row.f
    if (f.length !== HEADER.length) { issue('blokkerend', 'kolommen', 'Regel met een onverwacht aantal kolommen.', row); continue }
    Object.assign(row, {
      date: isoDate(f[0]), time: f[1], name: f[3], isin: f[4].trim(), desc: f[5].trim(),
      fx: f[6] === '' ? null : parseNumber(f[6]), currency: f[7], amount: f[8] === '' ? null : parseNumber(f[8]), orderId: f[11].trim(),
    })
    const d = row.desc
    const cash = CASH.find(([, re]) => re.test(d))
    if (cash) { skip(row, cash[0]); continue }
    if (!row.date) { issue('blokkerend', 'datum', 'Regel met een ongeldige datum.', row); continue }
    const trade = TRADE.exec(d)
    const known = trade ? 'trade'
      : /^DEGIRO Transactiekosten en\/of kosten van derden$/i.test(d) ? 'fee'
      : /^DEGIRO Aansluitingskosten\b/i.test(d) ? 'connect'
      : /^Flatex Interest( Income)?$/i.test(d) ? 'interest'
      : /^Valuta (Debitering|Creditering)$/i.test(d) ? 'fx'
      : /^Dividend$/i.test(d) ? 'dividend'
      : /^Dividendbelasting$/i.test(d) ? 'tax' : null
    if (!known) {
      if (CORPORATE.test(d)) issue('blokkerend', 'corporate_action', `Bedrijfsgebeurtenis wordt niet ondersteund: ${d}`, row)
      else issue(row.isin ? 'blokkerend' : 'waarschuwing', 'onbekend', `Onbekende regel: ${d}`, row)
      continue
    }
    if (row.amount === null || Number.isNaN(row.amount) || !/^[A-Z]{3}$/.test(row.currency) || Number.isNaN(row.fx)) {
      issue('blokkerend', 'bedrag', `Regel zonder geldig bedrag: ${d}`, row); continue
    }
    if (known === 'trade') {
      const quantity = parseNumber(trade[2]), price = parseNumber(trade[4])
      const type = trade[1] === 'Koop' ? 'BUY' : 'SELL'
      // zonder order-id is het vrijwel zeker geen gewone order maar een bedrijfsgebeurtenis
      if (!row.orderId) { issue('blokkerend', 'corporate_action', 'Koop/verkoop zonder order-id (mogelijk een bedrijfsgebeurtenis).', row); continue }
      if (!(quantity > 0) || !(price > 0) || !row.isin || row.currency !== trade[5] || (type === 'BUY') !== (row.amount < 0)) {
        issue('blokkerend', 'transactie', 'Transactieregel kan niet betrouwbaar worden gelezen.', row); continue
      }
      trades.push(Object.assign(row, { type, quantity, price, product: trade[3].trim() }))
    } else if (known === 'fee') fees.push(row)
    else if (known === 'fx') fx.push(row)
    else if (known === 'dividend' || known === 'tax') {
      if (!row.isin) issue('waarschuwing', 'dividend', `${d} zonder ISIN.`, row)
      else (known === 'tax' ? taxes : dividends).push(row)
    } else {
      if (row.currency !== 'EUR') { issue('waarschuwing', 'valuta', `${d} in vreemde valuta wordt niet meegeteld.`, row); continue }
      simple.push(Object.assign(row, { type: known === 'interest' ? 'INTEREST' : 'FEE' }))
    }
  }

  const activities = []
  const activity = (row, type, extra) => {
    const a = {
      type, date: row.date, time: row.time, isin: row.isin, name: row.name, quantity: 0, price: 0,
      currency: row.currency, valueInBaseCurrency: 0, feeInBaseCurrency: 0, orderId: row.orderId, ...extra,
    }
    activities.push(a)
    return a
  }

  // ---- orders: deeluitvoeringen, kosten en valutaregels per order-id ----
  const orders = new Map()
  const order = id => orders.get(id) || orders.set(id, { trades: [], fees: [], fx: [] }).get(id)
  for (const t of trades.reverse()) order(t.orderId).trades.push(t) // bestand is nieuwste eerst
  for (const r of fees) r.orderId ? order(r.orderId).fees.push(r) : issue('waarschuwing', 'kosten', 'Transactiekosten zonder order-id.', r)
  for (const r of fx) if (r.orderId) order(r.orderId).fx.push(r)

  for (const o of orders.values()) {
    const all = [...o.fees, ...o.fx]
    if (!o.trades.length) { for (const r of all) issue('waarschuwing', 'order', 'Regel bij een order zonder koop of verkoop.', r); continue }
    const first = o.trades[0]
    const fail = message => { for (const r of [...o.trades, ...all]) issue('blokkerend', 'order', message, r, { isin: first.isin }) }
    if (o.trades.some(t => t.isin !== first.isin || t.type !== first.type || t.currency !== first.currency)) { fail('Order met gemengde regels.'); continue }
    if (o.fees.some(r => r.currency !== 'EUR')) { fail('Transactiekosten in vreemde valuta worden niet ondersteund.'); continue }
    const local = o.trades.map(t => Math.abs(cents(t.amount)))
    let eur = local
    if (first.currency !== 'EUR') {
      const eurLegs = o.fx.filter(r => r.currency === 'EUR'), foreign = o.fx.filter(r => r.currency === first.currency)
      const total = Math.abs(eurLegs.reduce((s, r) => s + cents(r.amount), 0))
      const covered = Math.abs(foreign.reduce((s, r) => s + cents(r.amount), 0))
      if (!total || eurLegs.length + foreign.length !== o.fx.length || covered !== local.reduce((a, b) => a + b, 0)) {
        fail('Voor deze order in vreemde valuta ontbreken passende valutaregels.'); continue
      }
      eur = distribute(total, local)
    } else if (o.fx.length) { fail('Onverwachte valutaregels bij een order in euro.'); continue }
    // kosten van de order precies een keer, naar rato over de deeluitvoeringen
    const fee = distribute(-o.fees.reduce((s, r) => s + cents(r.amount), 0), local)
    o.trades.forEach((t, i) => activity(t, t.type, {
      name: t.product || t.name, quantity: t.quantity, price: t.price,
      valueInBaseCurrency: eur[i] / 100, feeInBaseCurrency: fee[i] / 100,
    }))
    for (const r of [...o.trades, ...all]) r.status = 'processed'
  }

  for (const r of simple) {
    const value = r.type === 'INTEREST' ? r.amount : -r.amount
    activity(r, r.type, { name: r.type === 'FEE' ? r.desc : r.name, valueInBaseCurrency: value })
    r.status = 'processed'
  }

  // ---- dividend en dividendbelasting ----
  const age = (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || b.line - a.line
  dividends.sort(age); taxes.sort(age)
  for (const d of dividends) d.taxRows = []
  for (const t of taxes) {
    const same = dividends.filter(d => d.isin === t.isin && d.currency === t.currency && d.date <= t.date)
    // zelfde datum, anders de laatste eerdere; binnen die datum bij voorkeur tegengesteld teken
    const latest = same.length ? same[same.length - 1].date : null
    const pool = same.filter(d => d.date === latest)
    const match = pool.find(d => d.amount * t.amount < 0 && !d.taxRows.length) || pool.find(d => d.amount * t.amount < 0) || pool[0]
    if (match) match.taxRows.push(t)
    else issue('waarschuwing', 'belasting', 'Dividendbelasting zonder bijbehorend dividend; niet meegeteld.', t)
  }

  // ---- omrekening vreemde valuta: paren (vreemd bedrag met koers, eurobedrag) zonder order-id ----
  const loose = fx.filter(r => !r.orderId)
  const conversions = []
  const used = new Set()
  for (const r of loose) {
    if (r.currency === 'EUR' || !(r.fx > 0)) continue
    const eurValue = -r.amount / r.fx
    const partner = loose
      .filter(e => e.currency === 'EUR' && !used.has(e) && e.date === r.date && e.time === r.time && Math.abs(e.amount - eurValue) <= Math.max(0.02, Math.abs(eurValue) * 1e-4))
      .sort((a, b) => Math.abs(a.line - r.line) - Math.abs(b.line - r.line))[0]
    if (!partner) continue
    used.add(partner); used.add(r)
    conversions.push({ date: r.date, time: r.time, line: r.line, currency: r.currency, foreign: -cents(r.amount), eur: cents(partner.amount), rows: [r, partner] })
  }
  conversions.sort(age)

  // openstaande bedragen per valuta, gegroepeerd per ISIN en datum (dividend plus belasting)
  const open = new Map()
  for (const d of dividends.filter(x => x.currency !== 'EUR')) {
    for (const r of [d, ...d.taxRows]) {
      const key = `${r.currency}|${r.isin}|${r.date}`
      const unit = open.get(key) || open.set(key, { currency: r.currency, date: r.date, rows: [], sum: 0 }).get(key)
      unit.rows.push(r); unit.sum += cents(r.amount)
    }
  }
  const units = [...open.values()].sort((a, b) => a.date.localeCompare(b.date))
  for (const c of conversions) {
    const pool = units.filter(u => !u.done && u.currency === c.currency && u.date <= c.date)
    const pick = subset(pool, c.foreign)
    if (!pick) continue
    const items = pick.flatMap(u => u.rows)
    const eur = distribute(c.eur, items.map(r => cents(r.amount)))
    items.forEach((r, i) => { r.eur = eur[i] })
    for (const u of pick) u.done = true
    for (const r of c.rows) r.status = 'processed'
  }
  for (const r of loose) if (!r.status) issue('waarschuwing', 'valutaregel', 'Valutaregel die niet aan een dividend kan worden gekoppeld.', r)

  for (const d of dividends) {
    const eurOf = r => r.currency === 'EUR' ? cents(r.amount) : r.eur
    const linked = [d, ...d.taxRows]
    if (linked.some(r => eurOf(r) === undefined)) {
      for (const r of linked) issue('waarschuwing', 'niet_omgerekend', `Dividend in ${d.currency} zonder passende omrekening; niet meegeteld.`, r)
      continue
    }
    const tax = -d.taxRows.reduce((s, r) => s + eurOf(r), 0)
    activity(d, 'DIVIDEND', { valueInBaseCurrency: eurOf(d) / 100, feeInBaseCurrency: tax / 100 })
    for (const r of linked) r.status = 'processed'
  }
  // valutaregels bij orders zijn hierboven afgehandeld; wat nu nog openstaat is een fout in de import zelf
  for (const r of rows) if (!r.status) issue('blokkerend', 'intern', 'Regel is niet verwerkt.', r)

  activities.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || (a.type === 'SELL') - (b.type === 'SELL'))
  checkOversell(activities, issue)

  const count = s => rows.filter(r => r.status === s).length
  return {
    activities, issues,
    report: { total: rows.length, processed: count('processed'), ignored, ignoredTotal: count('ignored'), issueRows: count('issue') },
  }
}

/** Deelverzameling met exact deze som; zo weinig mogelijk overslaan, en dan de nieuwste. */
export function subset(units, target, maxSteps = 200000) {
  const total = units.reduce((s, u) => s + u.sum, 0)
  let steps = 0
  // zoek de over te slaan eenheden: eerst 0, dan 1, 2, ...
  const find = (start, left, rest) => {
    if (left === 0) return rest === 0 ? [] : null
    for (let i = start; i >= 0 && steps++ < maxSteps; i--) {
      const found = find(i - 1, left - 1, rest - units[i].sum)
      if (found) return [i, ...found]
    }
    return null
  }
  for (let k = 0; k < units.length && steps < maxSteps; k++) {
    const out = find(units.length - 1, k, total - target)
    if (out) return units.filter((_, i) => !out.includes(i))
  }
  return null
}

export function checkOversell(activities, issue) {
  const held = new Map(), reported = new Set()
  for (const a of activities) {
    if (a.type !== 'BUY' && a.type !== 'SELL') continue
    const q = (held.get(a.isin) || 0) + (a.type === 'BUY' ? 1 : -1) * Math.round(a.quantity * 1e6)
    held.set(a.isin, q)
    if (q < 0 && !reported.has(a.isin)) {
      reported.add(a.isin)
      issue('blokkerend', 'te_weinig_stukken', 'Er is meer verkocht dan gekocht: de export is onvolledig. Exporteer vanaf je eerste storting.', null, { isin: a.isin, date: a.date })
    }
  }
}
