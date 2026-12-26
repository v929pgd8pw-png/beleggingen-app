/**
 * Rendement op de inleg (MWR) per bron en per positie: per kalenderjaar en over de looptijd. Pure functies.
 * Een cijfer is {value, kind: 'jaar'|'periode', approx}; onbekend is null, nooit 0. Kalenderjaren zijn altijd over de periode zelf,
 * de looptijd is per jaar zodra er minstens een jaar is.
 */
import { brokersOf, overview, usablePrices, fundNames, degiroSources, aureusSources } from './model.js'
import { bankAccounts } from './bank.js'
import { aureusAccount, combine, degiroAccount, isBlocked } from '../engine/portfolio.js'
import { computePositions, dayNumber, lastPrice, priceBook } from '../engine/positions.js'
import { DAYS_PER_YEAR, xirr } from '../engine/returns.js'
import { normalise } from '../engine/companies.js'

const yearOf = d => Number(d.slice(0, 4))
const iso = n => new Date(n * 864e5).toISOString().slice(0, 10)
const cell = (value, kind = 'periode', approx = false) => value == null || !Number.isFinite(value) ? null : { value, kind, approx }
const byTime = (a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time))
const yearMap = list => new Map(list.map(y => [y.year, cell(y.own ?? y.value)]))

/** Alle geldstromen [datum, bedrag] (min = ingelegd), over de periode of per jaar. */
function rate(flows, from, to) {
  const days = dayNumber(to) - dayNumber(from)
  return days <= 0 ? null : days >= 365 ? cell(xirr(flows), 'jaar') : cell(xirr(flows, days))
}

/**
 * Spaarrekening. Rente per jaar is ingevuld (account.interest), of volgt voor het lopende jaar uit het rentepercentage.
 * Wat het saldo verder veranderde is inleg of opname, halverwege twee bekende saldo's; daarom altijd een benadering.
 */
export function savingsYield(account, today) {
  const b = account.balances.filter(x => x.date <= today), years = new Map(), none = { life: null, years }
  if (!b.length || b[0].date >= today) return none
  const given = new Map((account.interest ?? []).map(i => [i.year, i.amount])), now = yearOf(today), first = b[0].date
  const at = d => {
    const next = b.findIndex(x => x.date >= d)
    if (next < 0) {
      const from = [b.at(-1).date, `${now - 1}-12-31`].sort().at(-1)
      const grow = d > from && !given.has(now) && account.rate != null ? (1 + account.rate / 100) ** ((dayNumber(d) - dayNumber(from)) / DAYS_PER_YEAR) : 1
      return b.at(-1).value * grow
    }
    if (b[next].date === d) return b[next].value
    const p = b[next - 1], q = b[next]
    return p.value + (q.value - p.value) * (dayNumber(d) - dayNumber(p.date)) / (dayNumber(q.date) - dayNumber(p.date))
  }
  const cuts = new Set([...b.map(x => x.date), today])
  for (let y = yearOf(first); y < now; y++) cuts.add(`${y}-12-31`)
  const days = [...cuts].sort(), all = [[first, -at(first)]]
  let complete = true
  for (let y = yearOf(first); y <= now; y++) {
    const parts = days.slice(1).map((to, i) => ({ from: days[i], to })).filter(p => yearOf(p.to) === y)
      .map(p => ({ ...p, a: at(p.from), z: at(p.to), n: dayNumber(p.to) - dayNumber(p.from) }))
    if (!parts.length) continue
    const weight = p => (p.a + p.z) / 2 * p.n, sum = parts.reduce((t, p) => t + weight(p), 0)
    const annual = y === now && !given.has(y) && account.rate != null ? account.rate / 100 : null
    if (!given.has(y) && annual === null || sum <= 0) { complete = false; years.set(y, null); continue }
    const flows = parts.map(p => {
      const interest = annual === null ? given.get(y) * weight(p) / sum : (p.from >= b.at(-1).date ? p.a : (p.a + p.z) / 2) * ((1 + annual) ** (p.n / DAYS_PER_YEAR) - 1)
      return [iso(Math.floor((dayNumber(p.from) + dayNumber(p.to)) / 2)), -(p.z - p.a - interest)]
    })
    all.push(...flows)
    const from = parts[0].from, to = parts.at(-1).to
    years.set(y, cell(xirr([[from, -parts[0].a], ...flows, [to, parts.at(-1).z]], dayNumber(to) - dayNumber(from)), 'periode', true))
  }
  const life = complete ? rate([...all, [today, at(today)]], first, today) : null
  return { life: life && { ...life, approx: true }, years }
}

/** Een DEGIRO-fonds over alle DEGIRO-rekeningen: eigen aankopen, verkopen en dividend tegen de waarde op jaareinden. */
function heldYield(isin, acts, prices, today) {
  const book = priceBook(acts, prices), held = computePositions(acts, today).positions.length > 0
  const last = acts.at(-1).date, end = held ? lastPrice(book, isin, today)?.date ?? last : last
  const account = degiroAccount({ id: isin, kind: 'degiro', import: { activities: acts, issues: [] } }, prices)
  account.dates = [...new Set([...acts.map(a => a.date), end])]
  for (let y = yearOf(acts[0].date); y < yearOf(end); y++) account.dates.push(`${y}-12-31`)
  const c = combine([account], held ? today : last)
  // staat er na de laatste bekende waarde nog een aankoop, dan is de stand van nu onbekend
  const known = c.end && !acts.some(a => a.date > c.end)
  return { life: known ? cell(c.returns.value, c.returns.kind) : null, years: yearMap(c.years.filter(y => known || y.year < yearOf(c.end ?? today))), end: c.end, held }
}

/**
 * Auréus-fonds uit het resultaat per fonds in de rapporten (src.results). De datum van bijkopen staat er niet in: halverwege.
 * Gerekend vanaf het begin van de laatste aaneengesloten reeks jaren.
 */
function reportYield(rows) {
  const years = new Map(), life = []
  const middle = r => iso(Math.floor((dayNumber(r.from) + dayNumber(r.asOf)) / 2))
  const flows = r => [[middle(r), -(r.end - r.begin - r.result)], [r.asOf, r.income]]
  for (const r of [...rows].sort((a, b) => b.year - a.year)) {
    const days = dayNumber(r.asOf) - dayNumber(r.from), v = r.begin > 0 && days > 0 ? xirr([[r.from, -r.begin], ...flows(r), [r.asOf, r.end]], days) : null
    years.set(r.year, cell(v, 'periode', true))
    if (v !== null && (!life.length || life[0].year === r.year + 1)) life.unshift(r)
  }
  if (!life.length) return { life: null, years, from: null }
  const from = life[0].from, to = life.at(-1).asOf, all = rate([[from, -life[0].begin], ...life.flatMap(flows), [to, life.at(-1).end]], from, to)
  return { life: all && { ...all, approx: true }, years, from }
}

const cache = new WeakMap()
export function yields(data, today) {
  const have = cache.get(data)
  if (have?.today === today) return have.result
  const result = compute(data, today)
  cache.set(data, { today, result })
  return result
}

function compute(data, today) {
  const sources = [], positions = [], prices = usablePrices(data)
  for (const src of data.sources) {
    const base = { id: src.id, name: src.name, kind: src.kind, note: '' }
    if (src.kind === 'degiro') {
      const o = overview({ ...data, sources: [src], totals: data.totals.filter(t => t.source === src.id) }, today)
      sources.push({ ...base, life: cell(o.returns.value, o.returns.kind), years: yearMap(o.blocked ? [] : o.years), end: o.asOf, note: o.blocked ? 'blocked' : o.stale ? 'stale' : '' })
    } else {
      const c = combine([aureusAccount(src)], today)
      sources.push({ ...base, life: cell(c.returns.value, c.returns.kind, c.assumed), years: yearMap(c.years), end: c.end, from: c.from, note: c.limited ? 'dates' : '' })
    }
  }
  for (const a of bankAccounts(data).filter(a => a.type === 'spaar'))
    sources.push({ id: a.id, name: a.name, kind: 'bank', rate: a.rate ?? null, ...savingsYield(a, today), note: 'bank' })

  const own = degiroSources(data).filter(s => !isBlocked(s)), names = fundNames(data)
  const acts = new Map(), brokers = brokersOf(data)
  for (const a of own.flatMap(s => s.import.activities).filter(a => a.isin && a.date <= today).sort(byTime)) acts.has(a.isin) ? acts.get(a.isin).push(a) : acts.set(a.isin, [a])
  for (const [isin, list] of acts) {
    if (!list.some(a => a.type === 'BUY')) continue
    const y = heldYield(isin, list, prices.filter(p => p.isin === isin), today)
    positions.push({ id: isin, name: names.get(isin) ?? isin, account: brokers.get(isin), ...y })
  }
  for (const src of aureusSources(data).filter(s => !isBlocked(s))) for (const p of src.positions.filter(p => !p.cash && p.value > 0)) {
    const rows = (src.results ?? []).filter(r => r.name === p.name), y = reportYield(rows)
    positions.push({ id: `a:${src.id}:${normalise(p.name)}`, name: p.name, account: src.name, managed: true, held: true, end: src.asOf, ...y, missing: !src.results?.length })
  }
  const o = data.sources.length ? overview(data, today) : null
  const total = o && data.sources.length > 1 ? { id: 'totaal', name: 'Alle beleggingen samen', kind: 'totaal', life: cell(o.returns.value, o.returns.kind), years: yearMap(o.years), from: o.combined?.from, note: '' } : null
  const years = [...new Set([...sources, ...positions].flatMap(r => [...r.years.keys()]))].sort((a, b) => b - a)
  const worth = new Map((o?.positions ?? []).map(p => [p.key ?? p.isin, p.value ?? 0]))
  positions.sort((a, b) => (worth.get(b.id) ?? 0) - (worth.get(a.id) ?? 0) || a.name.localeCompare(b.name))
  return { years, sources, total, held: positions.filter(p => p.held), sold: positions.filter(p => !p.held) }
}
