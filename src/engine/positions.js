/**
 * Posities (gemiddelde kostprijs, aankoopkosten inbegrepen), koersen en waarderingspunten.
 * Aantallen worden intern in miljoensten gerekend, zodat een volledig verkochte positie exact weg is.
 */
/** Zo oud mag een koers zijn voor een exacte waardering: ook rond feestdagen is er dan een koers. */
export const MAX_AGE_DAYS = 10
export const dayNumber = iso => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 864e5
const UNIT = 1e6

/** activities op volgorde van datum en tijd; until = laatste datum die meetelt. */
export function computePositions(activities, until = '9999-12-31') {
  const held = new Map()
  let realised = 0
  for (const a of activities) {
    if ((a.type !== 'BUY' && a.type !== 'SELL') || a.date > until) continue
    const p = held.get(a.isin) || { isin: a.isin, name: a.name, micro: 0, cost: 0, realised: 0 }
    const q = Math.round(a.quantity * UNIT)
    p.name = a.name || p.name
    if (a.type === 'BUY') {
      p.micro += q
      p.cost += a.valueInBaseCurrency + a.feeInBaseCurrency
    } else {
      const sold = Math.min(q, p.micro)
      const part = p.micro ? p.cost * sold / p.micro : 0
      const gain = a.valueInBaseCurrency - a.feeInBaseCurrency - part
      p.realised += gain; realised += gain
      p.micro -= sold
      p.cost = p.micro ? p.cost - part : 0
    }
    held.set(a.isin, p)
  }
  const positions = [...held.values()].filter(p => p.micro > 0)
    .map(p => ({ isin: p.isin, name: p.name, quantity: p.micro / UNIT, cost: p.cost, realised: p.realised }))
  return { positions, realised, cost: positions.reduce((s, p) => s + p.cost, 0) }
}

/** Koers in euro; rate = vreemde valuta per euro. null als de koers niet bruikbaar is. */
export function priceInEur(p) {
  if (!(p.price > 0)) return null
  if (!p.currency || p.currency === 'EUR') return p.price
  return p.rate > 0 ? p.price / p.rate : null
}

/** Koerspunten per ISIN, oplopend op datum; een koers van de gebruiker gaat voor die uit een transactie. */
export function priceBook(activities, prices = []) {
  const byIsin = new Map()
  const put = (isin, date, eur, source) => {
    if (!byIsin.has(isin)) byIsin.set(isin, new Map())
    const days = byIsin.get(isin)
    if (source === 'gebruiker' || days.get(date)?.source !== 'gebruiker') days.set(date, { date, price: eur, source })
  }
  for (const a of activities) {
    if ((a.type !== 'BUY' && a.type !== 'SELL') || !(a.quantity > 0)) continue
    put(a.isin, a.date, a.valueInBaseCurrency / a.quantity, 'transactie')
  }
  for (const p of prices) {
    const eur = priceInEur(p)
    if (eur !== null) put(p.isin, p.date.slice(0, 10), eur, p.source || 'gebruiker')
  }
  const out = new Map()
  for (const [isin, days] of byIsin) out.set(isin, [...days.values()].sort((a, b) => a.date.localeCompare(b.date)))
  return out
}

export function lastPrice(book, isin, date) {
  let found = null
  for (const p of book.get(isin) || []) {
    if (p.date > date) break
    found = p
  }
  return found && { ...found, fresh: dayNumber(date) - dayNumber(found.date) <= MAX_AGE_DAYS }
}

/**
 * Waardering op elke datum: {date, value, invested, exact}. totals = door de gebruiker ingevoerde totale waarden.
 * exact=false is een schatting (laatst bekende koersen) en mag alleen in de grafiek worden gebruikt.
 */
export function valuations(activities, prices = [], totals = [], until = '9999-12-31') {
  const book = priceBook(activities, prices)
  const user = new Map(totals.filter(t => Number.isFinite(t.value) && t.value >= 0).map(t => [t.date.slice(0, 10), t.value]))
  const dates = new Set([...activities.map(a => a.date), ...prices.map(p => p.date.slice(0, 10)), ...user.keys()])
  const first = activities.reduce((m, a) => (a.date < m ? a.date : m), '9999-12-31')
  return [...dates].filter(d => d >= first && d <= until).sort().map(date => {
    const { positions, cost } = computePositions(activities, date)
    let value = 0, exact = true
    for (const p of positions) {
      const price = lastPrice(book, p.isin, date)
      if (!price) { value = null; exact = false; break }
      value += p.quantity * price.price
      if (!price.fresh) exact = false
    }
    if (user.has(date)) { value = user.get(date); exact = true }
    return { date, value, invested: cost, exact }
  })
}
