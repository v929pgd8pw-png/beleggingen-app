/**
 * Meerdere rekeningen samen. Puur.
 * DEGIRO: waarde op elke datum met bruikbare koersen. Auréus: waarde alleen op maand- en jaareinden uit het rapport.
 * Een gezamenlijk cijfer is er alleen op datums waarop elke dan bestaande rekening een betrouwbare waarde heeft.
 */
import { computePositions, priceBook, lastPrice, dayNumber } from './positions.js'
import { flowsFromActivities, net, xirr } from './returns.js'
import { priceSeries } from './benchmark.js'

export const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
/** Zo lang na de rapportagedatum geldt een Auréus-stand als actueel. */
export const REPORT_FRESH_DAYS = 45

export const monthEnd = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
const min = (a, b) => a < b ? a : b
const cents = x => Math.round(x * 100)
const sum = (list, pick) => list.reduce((s, x) => s + pick(x), 0)
const dayBefore = iso => new Date((dayNumber(iso) - 1) * 864e5).toISOString().slice(0, 10)

/** Eerste dag van de Auréus-rekening. */
export function aureusStart(src) {
  const m = /^([a-z]{3})-(\d{4})$/.exec(src.startMonth ?? '')
  if (m && SHORT.includes(m[1])) return `${m[2]}-${String(SHORT.indexOf(m[1]) + 1).padStart(2, '0')}-01`
  const year = src.years[0] ? `${src.years[0].year}-01-01` : null, month = src.months[0] ? `${src.months[0].month}-01` : null
  return [year, month].filter(Boolean).sort()[0] ?? src.periodStart
}

/** Waarden per datum uit maanden en jaren (plus een beginwaarde als de historie niet bij nul begint). */
export function aureusPoints(src) {
  const points = new Map()
  const first = [src.years[0] && { begin: src.years[0].begin, date: `${src.years[0].year - 1}-12-31` }, src.months[0] && { begin: src.months[0].begin, date: dayBefore(`${src.months[0].month}-01`) }]
    .filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))[0]
  if (first && first.begin > 0) points.set(first.date, first.begin)
  for (const y of src.years) points.set(min(`${y.year}-12-31`, y.asOf), y.end)
  for (const m of src.months) points.set(min(monthEnd(m.month), m.asOf), m.end)
  if (src.total != null && !points.has(src.asOf)) points.set(src.asOf, src.total)
  return new Map([...points].sort((a, b) => a[0].localeCompare(b[0])))
}

/**
 * Stortingen en onttrekkingen. Maanden als die het hele jaar dekken, anders het jaartotaal.
 * Status: 'bekend' (ingevulde datums die optellen), 'aanname' (midden van de maand) of 'onbekend'.
 * entries = [[datum, bedrag]] (bij onbekend: het einde van de periode, alleen voor de grafiek).
 */
export function aureusFlows(src) {
  const periods = []
  const years = new Set([...src.years.map(y => y.year), ...src.months.map(m => Number(m.month.slice(0, 4)))])
  for (const year of [...years].sort()) {
    const row = src.years.find(y => y.year === year), months = src.months.filter(m => m.month.startsWith(`${year}-`))
    const covered = months.length && (!row || min(monthEnd(months.at(-1).month), months.at(-1).asOf) >= min(`${year}-12-31`, row.asOf))
    if (covered) for (const m of months) periods.push({ period: m.month, from: `${m.month}-01`, to: min(monthEnd(m.month), m.asOf), row: m })
    else periods.push({ period: String(year), from: `${year}-01-01`, to: min(`${year}-12-31`, row.asOf), row })
  }
  const out = []
  for (const { period, from, to, row } of periods) {
    for (const [kind, value, sign] of [['in', Math.abs(row.deposits), 1], ['uit', Math.abs(row.withdrawals), -1]]) {
      if (!cents(value)) continue
      const given = src.flows.filter(f => f.period === period && f.kind === kind)
      const fits = given.length && cents(sum(given, f => f.amount)) === cents(value) && given.every(f => f.date >= from && f.date <= to)
      const monthly = period.length === 7
      out.push({
        period, kind, amount: value, from, to,
        status: fits ? 'bekend' : monthly ? 'aanname' : 'onbekend',
        entries: fits ? given.map(f => [f.date, sign * f.amount]) : [[monthly ? min(`${period}-15`, to) : to, sign * value]],
      })
    }
  }
  return out
}

/** Controle van ingevulde datums; geeft een melding of ''. */
export function checkDates(flow, rows) {
  if (!rows.length) return 'Vul minstens één datum in.'
  if (rows.some(r => !r.date || r.date < flow.from || r.date > flow.to)) return 'Elke datum moet binnen de periode vallen.'
  if (rows.some(r => !(r.amount > 0))) return 'Elk bedrag moet hoger dan 0 zijn.'
  return cents(sum(rows, r => r.amount)) === cents(flow.amount) ? '' : 'De bedragen tellen niet op tot het bedrag in het rapport.'
}

export const isBlocked = src => (src.kind === 'degiro' ? src.import.issues : src.issues).some(i => i.severity === 'blokkerend')

/** Cijfers van één Auréus-rekening. */
export function aureusSummary(src, today) {
  const points = [...aureusPoints(src)].filter(([d]) => d <= today)
  const [asOf, value] = points.at(-1) ?? [src.asOf, src.total]
  const rows = src.years.length ? src.years : src.months
  const blocked = isBlocked(src)
  const begin = rows[0]?.begin ?? 0
  const deposits = begin + sum(aureusFlows(src), f => sum(f.entries, e => e[1]))
  return {
    value: blocked ? null : value, asOf, blocked,
    result: blocked || !rows.length ? null : sum(rows, r => r.result),
    deposits,
    current: !blocked && value != null && dayNumber(today) - dayNumber(asOf) <= REPORT_FRESH_DAYS,
    costs: sum(src.costs, c => (c.bank ?? 0) + (c.management ?? 0)),
  }
}

/** Auréus als onderdeel van het geheel. */
export function aureusAccount(src) {
  const points = aureusPoints(src), flows = aureusFlows(src)
  const rows = src.years.length ? src.years : src.months
  // tot deze datum zijn niet alle stortingsdatums bekend
  let unknownUntil = flows.filter(f => f.status === 'onbekend').map(f => f.to).sort().at(-1) ?? null
  const first = points.keys().next().value
  if (rows[0]?.begin > 0 && first && (!unknownUntil || first > unknownUntil)) unknownUntil = first
  return {
    id: src.id, start: aureusStart(src), unknownUntil, blocked: isBlocked(src), dates: [...points.keys()],
    flows: flows.flatMap(f => f.entries), assumed: flows.some(f => f.status === 'aanname'),
    valueAt: d => points.get(d) ?? null,
  }
}

/** DEGIRO als onderdeel van het geheel. totals = door de gebruiker ingevulde waarden van deze rekening. */
export function degiroAccount(src, prices, totals = []) {
  const acts = src.import.activities
  const book = priceBook(acts, prices), user = new Map(totals.map(t => [t.date, t.value])), known = new Map()
  const valueAt = d => {
    if (user.has(d)) return user.get(d)
    if (known.has(d)) return known.get(d)
    let value = 0
    for (const p of computePositions(acts, d).positions) {
      const price = lastPrice(book, p.isin, d)
      if (!price?.fresh) { value = null; break }
      value += p.quantity * price.price
    }
    known.set(d, value)
    return value
  }
  return {
    id: src.id, start: acts[0]?.date ?? '9999-12-31', unknownUntil: null, blocked: isBlocked(src), assumed: false,
    dates: [...new Set([...acts.map(a => a.date), ...prices.map(p => p.date), ...user.keys()])],
    flows: [...flowsFromActivities(acts)].map(([d, f]) => [d, net(f)]), valueAt,
  }
}

/**
 * Maandrendementen over alle rekeningen (gewogen naar inleg, stortingen op hun dag): [{month, value, full, lag_days, partial}].
 * Een rekening telt in een maand alleen mee als begin en eind bekend zijn; partial = er ontbrak er een.
 */
export function monthlyPortfolio(accounts, today) {
  const list = accounts.filter(a => !a.blocked && a.start <= today), out = []
  const start = list.map(a => a.start).sort()[0]
  if (!start) return out
  for (let from = monthEnd(start.slice(0, 7)); ;) {
    const next = new Date((dayNumber(from) + 1) * 864e5).toISOString().slice(0, 7), to = monthEnd(next)
    if (to > today) return out
    const days = dayNumber(to) - dayNumber(from)
    let gain = 0, base = 0, partial = false
    for (const a of list) {
      if (a.start > to) continue
      const begin = a.start > from ? 0 : a.valueAt(from), end = a.valueAt(to)
      if (begin == null || end == null) { partial = true; continue }
      const flows = a.flows.filter(([d]) => d > from && d <= to)
      gain += end - begin - sum(flows, f => f[1])
      base += begin + sum(flows, ([d, f]) => f * (dayNumber(to) - dayNumber(d)) / days)
    }
    const value = base > 0 ? gain / base : null
    if (value !== null && value > -1) out.push({ month: next, value, full: true, lag_days: 0, partial })
    from = to
  }
}

const RANGES = { '1y': 1, '3y': 3, '5y': 5 }

/**
 * accounts -> gezamenlijke reeks en rendement op de inleg.
 * series: [{date, value}] op datums met een betrouwbaar totaal; start = null als alles vanaf de eerste storting bekend is,
 * anders de datum vanaf wanneer gerekend wordt. benchmark = koersen [{date, value}] of null.
 */
export function combine(accounts, today, benchmark = null) {
  const out = { series: [], flows: [], end: null, first: null, from: null, limited: false, assumed: false, returns: { kind: 'onbekend', value: null }, years: [], periods: {}, shadow: null, reason: '' }
  if (!accounts.length) return out
  out.flows = accounts.flatMap(a => a.flows).filter(([d]) => d <= today).sort((a, b) => a[0].localeCompare(b[0]))
  out.first = accounts.map(a => a.start).sort()[0]
  out.assumed = accounts.some(a => a.assumed)
  if (accounts.some(a => a.blocked)) return { ...out, reason: 'Een bestand heeft regels die de app niet betrouwbaar kan verwerken.' }
  const dates = [...new Set(accounts.flatMap(a => a.dates))].filter(d => d <= today).sort()
  for (const d of dates) {
    let total = 0
    for (const a of accounts) {
      if (d < a.start) continue
      const v = a.valueAt(d)
      if (v == null) { total = null; break }
      total += v
    }
    if (total != null && d >= out.first) out.series.push({ date: d, value: total })
  }
  const end = out.series.at(-1)
  if (!end) return { ...out, reason: 'Er is nog geen datum waarop van alle rekeningen de waarde bekend is.' }
  out.end = end.date

  const unknown = accounts.map(a => a.unknownUntil).filter(Boolean).sort().at(-1) ?? null
  const firstFlow = out.flows[0]?.[0] ?? out.first
  const base = unknown === null ? null : out.series.find(p => p.date >= unknown)
  if (unknown !== null) {
    out.limited = true
    if (!base || base.date >= end.date) return { ...out, reason: 'Van stortingen ontbreekt de datum. Vul die in, dan rekent de app je gezamenlijke rendement uit.' }
    out.from = base.date
  }
  const values = new Map(out.series.map(p => [p.date, p.value]))
  const price = benchmark?.length ? priceSeries(benchmark) : null

  /** from = null: vanaf de eerste storting. */
  const window = (from, to) => {
    const start = from ?? firstFlow, days = dayNumber(to) - dayNumber(start)
    if (days <= 0) return { own: null, bench: null, days }
    const flows = out.flows.filter(([d]) => (from === null || d > from) && d <= to)
    const head = from === null ? [] : [[from, -values.get(from)]]
    const rate = value => value == null ? null : xirr([...head, ...flows.map(([d, f]) => [d, -f]), [to, value]], days >= 365 ? undefined : days)
    let shadow = null
    if (price) {
      let units = from === null ? 0 : price(from) === null ? NaN : values.get(from) / price(from)
      for (const [d, f] of flows) units += price(d) === null ? NaN : f / price(d)
      if (units >= 0 && price(to) !== null) shadow = units * price(to)
    }
    return { own: rate(values.get(to)), bench: rate(shadow), shadow, days }
  }

  const all = window(out.from, end.date)
  if (all.own !== null) out.returns = { kind: all.days >= 365 ? 'jaar' : 'periode', value: all.own }
  else out.reason = 'Het rendement is niet betrouwbaar te berekenen.'
  out.shadow = all.shadow ?? null

  // vanaf hier is elke geldstroom bekend: per periode en per kalenderjaar
  const since = out.from ?? firstFlow
  const boundary = day => day < since ? null : values.has(day) ? day : null
  const year = d => Number(d.slice(0, 4))
  const pick = (from, to) => { const w = window(from, to); return { own: w.own, bench: w.own === null ? null : w.bench } }
  // 'per jaar sinds start' alleen bij minstens een jaar; anders staat het cijfer bij 'dit jaar' en per kalenderjaar
  out.periods.max = all.own !== null && all.days >= 365 ? { own: all.own, bench: all.bench } : { own: null, bench: null }
  const starts = { ytd: `${year(end.date) - 1}-12-31`, ...Object.fromEntries(Object.entries(RANGES).map(([k, n]) => [k, `${year(end.date) - n}${end.date.slice(4).replace('-02-29', '-02-28')}`])) }
  for (const [key, day] of Object.entries(starts)) out.periods[key] = boundary(day) ? pick(day, end.date) : { own: null, bench: null }
  // eerste jaar: dit jaar is de hele periode
  if (year(since) === year(end.date) && all.days < 365) out.periods.ytd = { own: all.own, bench: all.own === null ? null : all.bench }
  for (let y = year(since); y <= year(end.date); y++) {
    const to = y === year(end.date) ? end.date : boundary(`${y}-12-31`)
    const opening = y === year(since)
    const from = opening ? out.from : boundary(`${y - 1}-12-31`)
    if (!to || (!opening && !from)) { out.years.push({ year: y, own: null, bench: null, partial: false }); continue }
    if (to <= (from ?? since)) continue
    // over een kalenderjaar altijd het rendement van die periode, niet omgerekend naar een jaar
    const w = window(from, to)
    const days = w.days
    const period = v => v === null ? null : days >= 365 ? (1 + v) ** (days / 365.2425) - 1 : v
    out.years.push({ year: y, own: period(w.own), bench: w.own === null ? null : period(w.bench), partial: (opening && since > `${y}-01-01`) || to < `${y}-12-31` })
  }
  return out
}
