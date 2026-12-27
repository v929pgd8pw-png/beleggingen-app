/** Toepassingslogica bovenop de rekenkern. Geen DOM, geen opslag: testbaar in Node. */
import { build } from '../engine/snapshot.js'
import { compare, priceSeries, shadowValue, BENCHMARK_LABEL } from '../engine/benchmark.js'
import { defaultForecast } from './projection.js'
import { computePositions, priceBook, lastPrice, priceInEur, dayNumber, MAX_AGE_DAYS } from '../engine/positions.js'
import { flowsFromActivities, net, xirr, volatility, DAYS_PER_YEAR } from '../engine/returns.js'
import { nextPurchase } from '../engine/allocation.js'
import { combine, monthlyPortfolio, degiroAccount, aureusAccount, aureusSummary, aureusFlows, isBlocked, REPORT_FRESH_DAYS } from '../engine/portfolio.js'
import { exposures, normalise } from '../engine/companies.js'
import { addFile, CASH_NAME } from './accounts.js'
import { mergePrices, SOURCE } from '../prices/update.js'
import { addMarket, select } from '../prices/pack.js'
import { sameName } from '../prices/symbols.js'
import { emptyMarket, emptyQuotes } from '../storage/upgrade.js'

export { makeImport } from './accounts.js'

export const emptyData = () => ({
  sources: [], prices: [], totals: [], groups: [], exclude: [], funds: [], invest: { inleg: '', minOrder: '' }, forecast: defaultForecast(),
  symbols: {}, benchmark: [], quotes: emptyQuotes(), types: {}, bank: [], splits: {}, etf: { picks: {}, profiles: {} }, household: null, estate: null, gift: null, goals: [], kinds: {}, mix: null, market: emptyMarket(),
})
export const emptyState = () => ({ schema: 3, revision: '', data: emptyData(), meta: { changedAt: '', backupAt: '', dismissedAt: '', hide: false, hintDismissed: false } })

export const degiroSources = data => data.sources.filter(s => s.kind === 'degiro')
export const aureusSources = data => data.sources.filter(s => s.kind === 'aureus')
/** Eén DEGIRO-rekening (of nog niets): dan gelden de cijfers zoals ze altijd waren. */
export const isSingle = data => !data.sources.length || data.sources.length === 1 && data.sources[0].kind === 'degiro'

/** Waarom het nieuwe bestand duidelijk minder dekt dan het vorige (leeg = prima). */
export function lessCoverage(old, next) {
  if (!old) return []
  const out = []
  if (next.first > old.first) out.push('Het nieuwe bestand begint later.')
  if (next.last < old.last) out.push('Het nieuwe bestand eindigt eerder.')
  if (next.report.total < old.report.total) out.push('Het nieuwe bestand heeft minder regels.')
  return out
}

/** Nieuwe import van een DEGIRO-rekening; koersen, waarden, groepen en instellingen blijven. */
export function applyImport(data, imported, target, name) {
  const own = degiroSources(data)
  const id = target ?? (own.length === 1 ? own[0].id : '')
  return addFile(data, { kind: 'degiro', data: imported }, id, name).data ?? data
}

/** Vervang of voeg toe op datum (en ISIN of rekening). */
export function putTotal(data, date, value, source = degiroSources(data)[0]?.id) {
  const totals = [...data.totals.filter(t => t.date !== date || t.source !== source), { source, date, value }]
  return { ...data, totals: totals.sort((a, b) => a.date.localeCompare(b.date)) }
}
export const removeTotal = (data, date, source = degiroSources(data)[0]?.id) => ({ ...data, totals: data.totals.filter(t => t.date !== date || t.source !== source) })
export const putPrice = (data, isin, date, price) => ({ ...data, prices: [...data.prices.filter(p => p.isin !== isin || p.date !== date), { isin, date, price }] })

export const activities = data => degiroSources(data).flatMap(s => s.import.activities).sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)))
const issues = data => degiroSources(data).flatMap(s => s.import.issues)

/** Een koers van de koersdienst die zoveel afwijkt van je eigen transactieprijs hoort waarschijnlijk bij een ander fonds. */
export const MAX_DEVIATION = 0.4
const NEAR_DAYS = 10

const quantityAt = (acts, isin, date) => computePositions(acts.filter(a => a.isin === isin), date).positions[0]?.quantity ?? 0
const shiftDay = (date, days) => new Date((dayNumber(date) + days) * 864e5).toISOString().slice(0, 10)

/** Welke opgehaalde koersen niet te vertrouwen zijn: {wrong: Set(isin), splits: [{isin, date, factor, held}]}. */
const problemCache = new WeakMap()
export function priceProblems(data) {
  if (!problemCache.has(data)) problemCache.set(data, findProblems(data))
  return problemCache.get(data)
}
function findProblems(data) {
  const trades = new Map()
  for (const a of activities(data)) {
    // een splitsing is geen handelsprijs; een overgeboekt stuk wel (oorspronkelijke aankoop)
    if ((a.type !== 'BUY' && a.type !== 'SELL') || !(a.quantity > 0) || String(a.orderId).startsWith('split:')) continue
    if (!trades.has(a.isin)) trades.set(a.isin, [])
    trades.get(a.isin).push([dayNumber(a.date), a.valueInBaseCurrency / a.quantity])
  }
  const between = (isin, x, y) => data.quotes.splits.some(s => s.isin === isin && dayNumber(s.date) > Math.min(x, y) && dayNumber(s.date) <= Math.max(x, y))
  const deviating = list => {
    const wrong = new Set()
    for (const p of list) {
      if (wrong.has(p.isin)) continue
      const eur = priceInEur(p), day = dayNumber(p.date)
      if (trades.get(p.isin)?.some(([d, unit]) => Math.abs(d - day) <= NEAR_DAYS && unit > 0 && !between(p.isin, d, day) && Math.abs(eur / unit - 1) > MAX_DEVIATION)) wrong.add(p.isin)
    }
    return wrong
  }
  const wrong = deviating(data.prices.filter(p => p.source === SOURCE)), wrongMarket = deviating(data.market?.prices ?? [])
  const splits = []
  for (const s of data.quotes.splits) {
    // per rekening: zit de splitsing in de transacties, of hield je het fonds op dat moment?
    let held = false, unexplained = false
    for (const src of degiroSources(data)) {
      const acts = src.import.activities
      const before = quantityAt(acts, s.isin, shiftDay(s.date, -NEAR_DAYS)), after = quantityAt(acts, s.isin, shiftDay(s.date, NEAR_DAYS))
      if (before > 0 && Math.abs(after / before / s.factor - 1) <= 0.05) continue
      unexplained = true
      if (quantityAt(acts, s.isin, s.date) > 0) held = true
    }
    if (unexplained) splits.push({ ...s, held })
  }
  return { wrong, wrongMarket, splits }
}

/** Eigen koersen, koersen van bevestigde symbolen en koersen uit het pakket (op ISIN, dus zonder bevestiging) die de controles doorstaan. */
export function usablePrices(data) {
  const { wrong, wrongMarket, splits } = priceProblems(data), broken = p => splits.some(s => s.isin === p.isin && (s.held || p.date < s.date))
  const own = data.prices.flatMap(p => {
    if (p.source !== SOURCE) return [{ ...p, currency: 'EUR', source: 'gebruiker' }]
    if (!data.symbols[p.isin]?.confirmed || wrong.has(p.isin)) return []
    return broken(p) ? [] : [p]
  })
  const known = new Set(own.map(p => `${p.isin}|${p.date}`))
  return [...own, ...(data.market?.prices ?? []).filter(p => !known.has(`${p.isin}|${p.date}`) && !wrongMarket.has(p.isin) && !broken(p)).map(p => ({ ...p, source: SOURCE }))]
}

export function fundNames(data) {
  const names = new Map(data.funds.map(f => [f.isin, f.name]))
  for (const a of activities(data)) if (a.type === 'BUY' || a.type === 'SELL') names.set(a.isin, a.name || a.isin)
  const several = aureusSources(data).length > 1
  for (const p of managedPositions(data)) names.set(p.isin, several ? `${p.name} (${p.account})` : p.name)
  return names
}
/** Bij welke aanbieder(s) een fonds staat: Map(isin -> 'DEGIRO' of 'DEGIRO en Saxo'). */
export function brokersOf(data) {
  const out = new Map()
  for (const s of degiroSources(data)) for (const a of s.import.activities) if (a.isin) out.set(a.isin, (out.get(a.isin) ?? new Set()).add(brokerName(s)))
  return new Map([...out].map(([isin, set]) => [isin, [...set].join(' en ')]))
}
export const brokerName = s => s.broker === 'saxo' ? 'Saxo' : 'DEGIRO'
/** Namen van de aanbieders met transacties, bijvoorbeeld 'DEGIRO en Saxo'. */
export const brokerNames = data => [...new Set(degiroSources(data).map(brokerName))].join(' en ')

/** DEGIRO-posities van alle rekeningen; dezelfde ISIN telt op. Elke rekening rekent apart met zijn eigen kostprijs. */
export function heldPositions(data, today) {
  const out = new Map()
  for (const src of degiroSources(data)) {
    for (const p of computePositions(src.import.activities, today).positions) {
      const have = out.get(p.isin)
      if (have) Object.assign(have, { quantity: Math.round((have.quantity + p.quantity) * 1e6) / 1e6, cost: have.cost + p.cost, realised: have.realised + p.realised })
      else out.set(p.isin, { ...p })
    }
  }
  return [...out.values()]
}

/** Posities die de vermogensbeheerder beheert (zonder geld op de rekening). isin = vaste sleutel per rekening en fondsnaam. */
export function managedPositions(data) {
  return aureusSources(data).flatMap(s => {
    const out = new Map()
    for (const p of s.positions) {
      if (p.cash || !(p.value > 0)) continue
      const key = `a:${s.id}:${normalise(p.name)}`
      const have = out.get(key)
      if (have) have.value += p.value
      else out.set(key, { isin: key, name: p.name, value: p.value, asOf: s.asOf, source: s.id, account: s.name, managed: true })
    }
    return [...out.values()]
  })
}

export function latestPrice(data, isin, today) {
  return lastPrice(priceBook(activities(data), usablePrices(data)), isin, today)
}

/** Momentopname van precies één DEGIRO-rekening (data.sources heeft er hooguit een). */
const snapshot = (data, day, history = null) => build({
  activities: activities(data), prices: usablePrices(data), settings: { waarden: data.totals, benchmark: history ? 'VWCE.DE' : null },
  issues: issues(data), now: day + 'T12:00:00Z', benchmark: args => compare({ ...args, history }),
})

/**
 * Vergelijking op de laatste waarderingsdag. De benchmark volgt dezelfde rekenwijze als de eigen cijfers:
 * sinds start en het eerste jaar tellen alle geldstromen vanaf de eerste dag.
 */
function comparison(data, asOf, history) {
  const none = reden => ({ label: BENCHMARK_LABEL, status: 'niet beschikbaar', reden })
  if (!history?.length) return none('De benchmarkkoersen zijn nog niet geladen.')
  if (!asOf) return none('Vul eerst een waarde van je beleggingen in.')
  const s = snapshot(data, asOf, history), b = s.benchmark
  if (b.status !== 'ok') return none(b.reden)
  const flows = flowsFromActivities(activities(data).filter(a => a.date <= asOf))
  const price = priceSeries(history)
  const own = (to, days) => {
    const value = shadowValue(price, flows, to)
    if (value === null) return null
    const cfs = [...flows].filter(([d]) => d <= to).sort((x, y) => x[0].localeCompare(y[0])).map(([d, f]) => [d, -net(f)])
    return xirr([...cfs, [to, value]], days)
  }
  const first = [...flows.keys()].sort()[0]
  const mwr = {}
  for (const [key, e] of Object.entries(s.mwr.periods)) mwr[key] = e.value == null ? null : b.mwr?.periods[key]?.value ?? null
  if (s.mwr.periods.max.value != null) mwr.max = own(asOf)
  const lastPoint = to => s.chart.filter(r => r[4] && r[0] <= to).at(-1)?.[0]
  const years = (s.mwr.years ?? []).map(y => {
    let value = b.mwr?.years.find(e => e.year === y.year)?.value ?? null
    if (y.year === Number(first.slice(0, 4))) {
      const to = lastPoint(y.to)
      value = to ? own(to, dayNumber(to) - dayNumber(first)) : null
    }
    return { year: y.year, partial: y.partial, own: y.value, bench: y.value == null ? null : value }
  })
  if (year(asOf) === year(first) && s.mwr.periods.ytd.value != null) mwr.ytd = own(asOf, dayNumber(asOf) - dayNumber(first))
  const twr = s.twr.periods
  return {
    label: BENCHMARK_LABEL, status: 'ok', asOf, value: s.chart.find(r => r[0] === asOf)?.[1] ?? null, shadow: b.shadow, series: b.series,
    mwr: { periods: Object.fromEntries(Object.entries(s.mwr.periods).map(([k, e]) => [k, { own: e.value, bench: mwr[k] }])), years },
    twr: twr.max?.value == null ? null : {
      periods: Object.fromEntries(['ytd', '1y', '3y', '5y', 'max', 'annualised'].map(k => [k, { own: twr[k].value, bench: b.periods[k].value }])),
      years: s.twr.years.map(y => ({ year: y.year, partial: y.partial, own: y.value, bench: b.years.find(e => e.year === y.year)?.value ?? null })),
    },
  }
}
const year = d => Number(d.slice(0, 4))

/** Zoveel volledige maanden zijn minstens nodig om een schommeling te schatten. */
const MIN_MONTHS = 6
/** Schommeling uit de maandrendementen van alle rekeningen samen, als er geen strengere schatting is. */
function estimatedVol(data, today) {
  const months = monthlyPortfolio(combined(data, today).accounts, today).slice(-60)
  const vol = volatility(months, 60, 36, MIN_MONTHS)
  return vol.sigma === null ? null : { ...vol, partial: months.filter(m => m.partial).length }
}

/** Rendement op de inleg per jaar. Tussen een half en een heel jaar omgerekend (short), korter is te weinig. */
function yearlyRate(returns, from, to) {
  if (returns.kind === 'jaar') return { mwr: returns.value * 100, short: false }
  const days = returns.kind === 'periode' && from && to ? dayNumber(to) - dayNumber(from) : 0
  return days >= 180 ? { mwr: ((1 + returns.value) ** (DAYS_PER_YEAR / days) - 1) * 100, short: true } : { mwr: null, short: false }
}
/** Alleen Auréus: het rendement uit het rapport zelf, per jaar, over de jaren waarin de rekening al liep. */
function reportedRate(data) {
  const src = data.sources.length === 1 ? aureusSources(data)[0] : null
  if (!src || isBlocked(src)) return null
  const rows = []
  for (const y of [...src.years].reverse()) {
    if (!(y.begin > 0) || y.twr == null || (rows.length && rows.at(-1).year !== y.year + 1)) break
    rows.push(y)
  }
  if (!rows.length) return null
  const last = `${rows[0].year}-12-31`, end = rows[0].asOf < last ? rows[0].asOf : last
  const days = dayNumber(end) - dayNumber(`${rows.at(-1).year - 1}-12-31`)
  return days < 365 ? null : (rows.reduce((t, y) => t * (1 + y.twr), 1) ** (DAYS_PER_YEAR / days) - 1) * 100
}

/** Basis voor de projectie: historisch rendement, schommeling en dividendrendement op de laatste waarderingsdag. */
export function history(data, today) {
  const none = { asOf: null, value: null, mwr: null, mwr5: null, twr: null, vol: null, short: false, dividendYield: 0 }
  if (!isSingle(data)) {
    const o = overview(data, today), c = o.combined
    if (!c.end) return none
    const from = new Date(Date.UTC(year(today) - 1, Number(today.slice(5, 7)) - 1, 1)).toISOString().slice(0, 10)
    const paid = activities(data).filter(a => a.type === 'DIVIDEND' && a.date > from && a.date <= today).reduce((t, a) => t + a.valueInBaseCurrency, 0)
    const rate = yearlyRate(c.returns, c.from ?? c.flows[0]?.[0], c.end), twr = reportedRate(data)
    return {
      ...none, asOf: c.end, value: o.value, twr,
      ...(rate.short && twr !== null ? {} : rate),
      mwr5: c.periods['5y']?.own == null ? null : c.periods['5y'].own * 100,
      vol: estimatedVol(data, today),
      dividendYield: o.value ? Math.round(paid / o.value * 1000) / 10 : 0,
    }
  }
  const asOf = snapshot(data, today).as_of
  if (!asOf) return none
  const s = snapshot(data, asOf)
  if (s.issues.some(i => i.severity === 'blokkerend')) return none
  const percent = v => v == null ? null : v * 100
  const value = s.chart.find(r => r[0] === asOf)?.[1] ?? null
  const from = new Date(Date.UTC(year(asOf), Number(asOf.slice(5, 7)) - 12, 1)).toISOString().slice(0, 7)
  const paid = s.dividends.months.filter(m => m[0] >= from).reduce((a, m) => a + m[1], 0)
  const o = singleOverview(data, today, () => null), rate = yearlyRate(o.returns, o.first, asOf)
  return {
    asOf, value, short: rate.short,
    mwr: percent(s.mwr.periods.max?.value) ?? rate.mwr, mwr5: percent(s.mwr.periods['5y']?.value), twr: percent(s.twr.periods.annualised?.value),
    vol: s.twr.vol.sigma == null ? estimatedVol(data, today) : s.twr.vol, dividendYield: value ? Math.round(paid / value * 1000) / 10 : 0,
  }
}

/**
 * Alles voor Overzicht en Historie. Cijfers gelden op de laatst bekende waarde (asOf). Zijn er daarna nog
 * geldstromen, dan is de stand onbekend (stale) en vragen we om een nieuwe waarde.
 * Met meer dan een rekening, of een Auréus-rekening, staat de uitsplitsing in `combined`.
 */
export function overview(data, today, benchmarkSeries = () => null) {
  return isSingle(data) ? singleOverview(data, today, benchmarkSeries) : combinedOverview(data, today, benchmarkSeries)
}

function singleOverview(data, today, benchmarkSeries) {
  const now = snapshot(data, today)
  const acts = activities(data).filter(a => a.date <= today)
  const blocked = now.issues.some(i => i.severity === 'blokkerend')
  const flows = flowsFromActivities(acts)
  const asOf = now.as_of
  const stale = !asOf || [...flows.keys()].some(d => d > asOf)
  const then = !stale && asOf !== today ? snapshot(data, asOf) : now
  const value = asOf ? now.chart.find(r => r[0] === asOf)?.[1] ?? null : null

  let result = null, returns = { kind: 'onbekend', value: null }
  if (!stale && !blocked) {
    result = then.summary.net_result_after_fees
    const mwr = then.mwr.periods.max
    const first = acts[0].date, days = dayNumber(asOf) - dayNumber(first)
    if (mwr.value != null) returns = { kind: 'jaar', value: mwr.value }
    else if (days > 0 && days < 365) {
      const cfs = [...flows].sort((a, b) => a[0].localeCompare(b[0])).map(([d, f]) => [d, -net(f)])
      const period = xirr([...cfs, [asOf, value]], days)
      if (period !== null) returns = { kind: 'periode', value: period }
    }
  }
  const deposits = [...flows.values()].reduce((s, f) => s + net(f), 0)
  return {
    blocked, asOf, value, stale, result, returns,
    benchmark: comparison(data, blocked ? null : asOf, benchmarkSeries()),
    current: !stale && dayNumber(today) - dayNumber(asOf) <= MAX_AGE_DAYS,
    deposits,
    dividend: dividendYears(acts).reduce((a, [, v]) => a + v, 0),
    costs: now.summary.transaction_fees + now.summary.extra_fees,
    positions: now.positions,
    chart: now.chart,
    years: stale ? (now.mwr.years ?? []).filter(y => y.value != null) : then.mwr.years ?? [],
    dividendYears: dividendYears(acts),
    first: now.first,
    combined: null,
  }
}

function dividendYears(acts) {
  const out = new Map()
  for (const a of acts) {
    if (a.type !== 'DIVIDEND') continue
    const y = a.date.slice(0, 4)
    out.set(y, (out.get(y) || 0) + a.valueInBaseCurrency - a.feeInBaseCurrency)
  }
  return [...out].sort()
}

/** Cijfers per rekening, met dezelfde rekenwijze als bij een enkele rekening. */
function accountParts(data, today) {
  return data.sources.map(src => {
    if (src.kind === 'aureus') {
      const a = aureusSummary(src, today)
      return { id: src.id, name: src.name, kind: src.kind, ...a, old: !a.blocked && !a.current }
    }
    const o = singleOverview({ ...data, sources: [src], totals: data.totals.filter(t => t.source === src.id) }, today, () => null)
    const value = o.stale || o.blocked ? null : o.value
    return {
      id: src.id, name: src.name, kind: src.kind, value, asOf: value == null ? null : o.asOf, result: o.result,
      deposits: o.deposits, current: value != null && o.current, old: value != null && !o.current, blocked: o.blocked, costs: o.costs,
    }
  })
}

const combinedCache = new WeakMap()
export function combined(data, today) {
  const cached = combinedCache.get(data)
  if (cached?.today === today) return cached.result
  const prices = usablePrices(data)
  const accounts = data.sources.map(src => src.kind === 'aureus' ? aureusAccount(src) : degiroAccount(src, prices, data.totals.filter(t => t.source === src.id)))
  const result = { ...combine(accounts, today), accounts }
  combinedCache.set(data, { today, result })
  return result
}

function combinedOverview(data, today, benchmarkSeries) {
  const parts = accountParts(data, today)
  const history = benchmarkSeries()
  const c = combined(data, today)
  const counted = parts.filter(p => p.current), missing = parts.filter(p => !p.current).map(p => p.name)
  const sum = (list, pick) => list.reduce((t, x) => t + pick(x), 0)
  const value = counted.length ? sum(counted, p => p.value) : null
  const result = counted.length && counted.every(p => p.result != null) ? sum(counted, p => p.result) : null
  const dates = counted.map(p => p.asOf).sort()
  const total = { value, result, missing, oldest: dates[0] ?? null, differ: new Set(dates).size > 1 }
  const acts = activities(data).filter(a => a.date <= today)

  // beginwaarden van Auréus-rekeningen waarvan de historie niet bij nul begint tellen als inleg
  const openings = aureusSources(data).map(s => {
    const rows = s.years.length ? s.years : s.months
    return rows[0]?.begin > 0 ? [c.accounts.find(a => a.id === s.id).dates[0], rows[0].begin] : null
  }).filter(Boolean)
  const moved = [...c.flows, ...openings]
  const chart = c.series.map(p => {
    const deposits = sum(moved.filter(([d]) => d <= p.date), f => f[1])
    return [p.date, p.value, deposits, deposits, true]
  })

  // posities van alle rekeningen
  const book = priceBook(activities(data), usablePrices(data))
  const brokers = brokersOf(data)
  const own = heldPositions(data, today).map(p => {
    const price = lastPrice(book, p.isin, today)
    return {
      key: p.isin, name: p.name, quantity: p.quantity, value: price?.fresh ? p.quantity * price.price : null,
      last_price: price?.price ?? null, price_date: price?.date ?? null, account: brokers.get(p.isin) ?? 'DEGIRO', blocked: false,
    }
  })
  const managed = aureusSources(data).flatMap(s => {
    const cash = sum(s.positions.filter(p => p.cash), p => p.value)
    return [...managedPositions({ ...data, sources: [s] }), ...(cash ? [{ isin: `a:${s.id}:cash`, name: CASH_NAME, value: cash, asOf: s.asOf, account: s.name }] : [])]
      .map(p => ({ key: p.isin, name: p.name, quantity: null, value: p.value, price_date: p.asOf, account: s.name, blocked: false }))
  })
  const positions = [...own, ...managed].sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
  const all = positions.every(p => p.value != null) ? sum(positions, p => p.value) : 0
  for (const p of positions) p.share = all ? p.value / all : null

  return {
    blocked: parts.some(p => p.blocked), asOf: total.oldest, value: missing.length ? null : value, stale: false,
    result: missing.length ? null : result,
    returns: c.returns, benchmark: combinedComparison(history?.length ? combine(c.accounts, today, history) : c, history),
    current: !missing.length,
    deposits: sum(parts, p => p.deposits),
    dividend: dividendYears(acts).reduce((a, [, v]) => a + v, 0),
    costs: sum(parts, p => p.costs),
    positions, chart,
    years: c.years.map(y => ({ year: y.year, value: y.own, partial: y.partial })),
    dividendYears: dividendYears(acts),
    first: c.first,
    combined: { ...c, parts, total },
  }
}

function combinedComparison(c, history) {
  const none = reden => ({ label: BENCHMARK_LABEL, status: 'niet beschikbaar', reden })
  if (!history?.length) return none('De benchmarkkoersen zijn nog niet geladen.')
  if (!c.end || c.returns.value == null) return none(c.reason || 'Er is nog geen gezamenlijk rendement.')
  const price = priceSeries(history)
  const since = c.from ?? c.series[0].date
  const base = price(since)
  if (base === null || price(c.end) === null) return none(`De koersreeks dekt de periode niet (${price.first} t/m ${price.last}).`)
  const series = c.series.filter(p => p.date >= since).map(p => [p.date, null, price(p.date) === null ? null : price(p.date) / base - 1])
  return { label: BENCHMARK_LABEL, status: 'ok', asOf: c.end, value: c.series.at(-1).value, shadow: c.shadow, series, twr: null, mwr: { periods: c.periods, years: c.years } }
}

/** Koersen ouder dan een maand zijn te oud om een verdeling op te baseren. */
export const MAX_PRICE_DAYS = 31
/** Ingedeelde fondsen in bezit zonder bruikbare koers: dan zegt de verdeling van nu te weinig. */
export function outdatedPrices(data, today) {
  const book = priceBook(activities(data), usablePrices(data))
  return heldPositions(data, today).map(p => p.isin).filter(isin => {
    if (!data.groups.some(g => g.isins.includes(isin))) return false
    const p = lastPrice(book, isin, today)
    return !p || dayNumber(today) - dayNumber(p.date) > MAX_PRICE_DAYS
  })
}

/** Invoer voor nextPurchase: alle aangehouden posities plus fondsen uit groepen die je nog niet hebt. */
export function purchase(data, today, inleg, minOrder) {
  const book = priceBook(activities(data), usablePrices(data))
  const held = new Map(heldPositions(data, today).map(p => [p.isin, p.quantity]))
  const managed = new Map(managedPositions(data).map(p => [p.isin, p]))
  const isins = new Set([...held.keys(), ...managed.keys(), ...data.groups.flatMap(g => g.isins)])
  const positions = [...isins].map(isin => {
    const m = managed.get(isin)
    if (m) return { isin, quantity: 1, price: m.value, priceDate: m.asOf, managed: true, current: dayNumber(today) - dayNumber(m.asOf) <= REPORT_FRESH_DAYS }
    const p = lastPrice(book, isin, today)
    return { isin, quantity: held.get(isin) || 0, price: p?.price ?? 0, priceDate: p?.date ?? null }
  })
  return nextPurchase(positions, data.groups, { inleg, minOrder, today, exclude: data.exclude })
}

// ---- bedrijven ----
/** Soort volgens eigen keuze, anders volgens de koersdienst, anders onbekend (null). */
export function instrumentType(data, isin) {
  if (data.types[isin]) return data.types[isin]
  const found = data.symbols[isin]?.type ?? ''
  if (/fund|etf|etn|trust|index/i.test(found)) return 'fonds'
  return /stock|share|depositary|reit/i.test(found) ? 'aandeel' : null
}

/** Een regel in een Auréus-fonds die een bedrijf is: een aandeel, geen fonds, index of geld. */
const isCompany = l => !l.cash && (!l.category || /^aandelen$/i.test(l.category))
  && (!l.group || /^individuele aandelen$/i.test(l.group)) && !/\b(etf|ucits|fonds|fund|index)\b/i.test(l.name)

function contentsOf(source, position) {
  const low = position.toLowerCase()
  return source.contents.find(f => f.name.toLowerCase() === low)
    ?? source.contents.find(f => low.startsWith(f.name.toLowerCase()) || f.name.toLowerCase().startsWith(low))
}

/**
 * Belangen per bedrijf over alle rekeningen. dataset = {isin: {lines, source, asOf, proxyOf}} met fondsinhoud (etf.js), of niets.
 */
export function companyView(data, today, dataset = null) {
  const names = fundNames(data), contents = new Map(), positions = []
  const book = priceBook(activities(data), usablePrices(data))
  for (const p of heldPositions(data, today)) {
    const price = lastPrice(book, p.isin, today)
    const fund = dataset && Object.hasOwn(dataset, p.isin) ? dataset[p.isin] : null
    const type = fund ? 'fonds' : instrumentType(data, p.isin)
    if (fund && Array.isArray(fund.lines)) contents.set(p.isin, fund)
    positions.push({ isin: p.isin, name: names.get(p.isin) ?? p.isin, value: price?.fresh ? p.quantity * price.price : NaN, isFund: type !== 'aandeel', type, direct: true })
  }
  for (const src of aureusSources(data)) {
    for (const p of managedPositions({ ...data, sources: [src] })) {
      const fund = contentsOf(src, p.name)
      if (fund) contents.set(p.isin, {
        lines: fund.lines.filter(isCompany).map(l => ({ name: l.name, weight: l.weight, sector: l.sub })),
        source: `rapport van ${src.name}`, asOf: fund.asOf, proxyOf: null,
      })
      positions.push({ isin: p.isin, name: names.get(p.isin), value: p.value, isFund: true })
    }
    const cash = src.positions.filter(p => p.cash).reduce((t, p) => t + p.value, 0)
    if (cash) positions.push({ isin: `a:${src.id}:cash`, name: `${CASH_NAME} (${src.name})`, value: cash, isFund: true })
  }
  // een los aandeel dat ook in een ETF zit: zelfde beurssymbool én dezelfde naam
  const tickers = new Map(), aliases = {}
  for (const fund of Object.values(dataset ?? {})) for (const l of fund.lines) if (l.ticker && !tickers.has(l.ticker)) tickers.set(l.ticker, l.name)
  for (const p of positions.filter(p => !p.isFund)) {
    const s = data.symbols[p.isin], name = s?.confirmed ? tickers.get(s.symbol) : null
    if (name && (sameName(s.name, name) || sameName(p.name, name))) aliases[p.isin] = name
  }
  const result = exposures(positions, contents, aliases)
  return { ...result, positions, contents, names: new Map(positions.map(p => [p.isin, p.name])) }
}

// ---- koersen ----
export const marketOf = data => data.market ?? emptyMarket()
/** Fondsen waarvoor het pakket een koers mag geven: wat je hebt en wat je als volgende wilt kopen. */
export const marketFunds = (data, today) => [...new Set([...heldPositions(data, today).map(p => p.isin), ...data.funds.map(f => f.isin)])]
/** Verwerkt een opgehaald pakket. Alleen de eigen fondsen worden bewaard. */
export const applyPack = (data, file, today) => ({ ...data, market: { ...marketOf(data), day: today, at: file.at, prices: addMarket(marketOf(data).prices, select(file, marketFunds(data, today))) } })

/** Wat er opgehaald moet worden: alle aangehouden DEGIRO-fondsen, en verkochte fondsen zolang hun historie ontbreekt. */
export function quoteRequest(data, today) {
  const acts = activities(data).filter(a => a.date <= today)
  const fetched = new Set(data.prices.filter(p => p.source === SOURCE).map(p => p.isin))
  const held = heldPositions(data, today).map(p => p.isin)
  const sold = [...new Set(acts.filter(a => a.type === 'BUY').map(a => a.isin))].filter(i => !held.includes(i) && !fetched.has(i))
  const starts = [acts[0]?.date, ...aureusSources(data).map(s => aureusAccount(s).start)].filter(Boolean).sort()
  return { positions: [...held, ...sold].map(isin => ({ isin })), from: starts[0] ?? today }
}

/** Verwerkt een (ook afgebroken) resultaat van updatePrices. before = de symbolen bij het begin. */
export function applyQuotes(data, out, before) {
  const symbols = { ...data.symbols }, changed = new Set()
  for (const [isin, found] of Object.entries(out.symbols)) {
    if (JSON.stringify(data.symbols[isin]) !== JSON.stringify(before[isin])) changed.add(isin) // intussen gewijzigd
    else if (!symbols[isin]) symbols[isin] = { symbol: found.symbol, currency: String(found.currency).slice(0, 3), name: String(found.name).slice(0, 120), type: String(found.type ?? '').slice(0, 60), confirmed: false }
  }
  const splits = new Map(data.quotes.splits.map(s => [`${s.isin}|${s.date}`, s]))
  for (const r of out.results) for (const s of r.splits ?? []) if (s.factor > 0) splits.set(`${r.isin}|${s.date}`, { isin: r.isin, date: s.date, factor: s.factor })
  const bench = new Map([...data.benchmark, ...out.benchmark].map(p => [p.date, p.value]))
  return {
    ...data, symbols,
    prices: mergePrices(data.prices, out.prices.filter(p => !changed.has(p.isin))),
    benchmark: [...bench].sort((a, b) => a[0].localeCompare(b[0])).slice(-5000).map(([date, value]) => ({ date, value })),
    quotes: { ...data.quotes, lastRun: { ...data.quotes.lastRun, ...out.lastRun }, splits: [...splits.values()].slice(-500) },
  }
}

/** Kies (of wis) het symbool van een fonds; eerder opgehaalde koersen van het oude symbool gaan weg. */
export function setSymbol(data, isin, next) {
  const old = data.symbols[isin], symbols = { ...data.symbols }, lastRun = { ...data.quotes.lastRun }
  if (next) symbols[isin] = { symbol: next.symbol, currency: next.currency, name: next.name ?? '', type: next.type ?? old?.type ?? '', confirmed: true }
  else delete symbols[isin]
  if (next && old?.symbol === next.symbol && old.currency === next.currency) return { ...data, symbols }
  for (const s of [old?.symbol, next?.symbol]) delete lastRun[s]
  return {
    ...data, symbols,
    prices: data.prices.filter(p => p.isin !== isin || p.source !== SOURCE),
    quotes: { ...data.quotes, lastRun, splits: data.quotes.splits.filter(s => s.isin !== isin) },
  }
}

/** Jaar- en maandcijfers zoals Auréus ze zelf meldt, en de stortingen zonder datum. */
export const reportedFlows = source => aureusFlows(source)
export const blockedSources = data => data.sources.filter(isBlocked)

/** n percentages die samen precies 100 zijn (in honderdsten gerekend). */
export function splitEvenly(n) {
  const base = Math.floor(10000 / n), rest = 10000 - base * n
  return Array.from({ length: n }, (_, i) => (base + (i < rest ? 1 : 0)) / 100)
}

export function needsBackupReminder({ data, meta }, now = Date.now()) {
  if (!data.sources.length && !data.bank?.length) return false
  const month = 30 * 864e5
  if (meta.dismissedAt && now - Date.parse(meta.dismissedAt) < month) return false
  if (!meta.backupAt) return true
  return meta.changedAt > meta.backupAt && now - Date.parse(meta.backupAt) > month
}

const ISSUE_TEXT = {
  corporate_action: 'Er is iets met een aandeel of fonds gebeurd (bijvoorbeeld splitsing of fusie) dat deze app niet kan verwerken.',
  onbekend: 'Een regel wordt niet herkend.',
  overgeboekt: 'Stukken zijn zonder betaling bijgeschreven, dus overgeboekt vanaf een andere rekening. De app rekent met de oorspronkelijke aankoopdatum en -prijs. Dividend van vóór de overboeking ontbreekt. Lees niet ook de oude rekening in, anders tellen ze dubbel.',
  uitgeboekt: 'Stukken zijn zonder verkoop afgeschreven. De app rekent met de waarde die in het bestand staat.',
  koers_benaderd: 'Van overgeboekte stukken in vreemde valuta is de wisselkoers benaderd.',
  geen_koers: 'Van overgeboekte stukken in vreemde valuta is de waarde in euro niet bekend.',
  te_weinig_stukken: 'Er is meer verkocht dan gekocht. Het bestand begint waarschijnlijk niet bij je eerste storting.',
  niet_omgerekend: 'Een dividend in vreemde valuta kon niet naar euro worden omgerekend en telt niet mee.',
  valutaregel: 'Een valutawissel hoort nergens bij en is overgeslagen.',
  belasting: 'Dividendbelasting zonder dividend is overgeslagen.',
  order: 'Een order kon niet betrouwbaar worden gelezen.',
}
/** Meldingen gegroepeerd in gewone taal. */
export function issueSummary(issues) {
  const out = new Map()
  for (const i of issues) {
    const serious = i.severity === 'blokkerend'
    const key = `${serious}|${i.code}`
    const item = out.get(key) || out.set(key, { serious, text: ISSUE_TEXT[i.code] || 'Een regel kon niet goed worden gelezen.', count: 0, details: [] }).get(key)
    item.count++
    if (item.details.length < 5) item.details.push([i.date, i.message].filter(Boolean).join(': '))
  }
  return [...out.values()].sort((a, b) => b.serious - a.serious)
}
