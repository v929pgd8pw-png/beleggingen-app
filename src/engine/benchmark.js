/**
 * Vergelijking met een benchmark-koersreeks in euro: vertaling van benchmark.py (tests/reference).
 * - rendement: koersrendement van de benchmark op dezelfde waarderingsdatums als de eigen TWR;
 * - schaduwportefeuille: elke netto geldstroom koopt of verkoopt op die dag stukken van de benchmark;
 * - MWR: per periode begint de benchmark met jouw beginwaarde en krijgt dezelfde geldstromen.
 */
import { dayNumber } from './positions.js'
import { flowsFromActivities, net, periods, calendarYears, moneyWeighted } from './returns.js'

export const BENCHMARK_LABEL = 'VWCE (Vanguard FTSE All-World)'
export const MAX_LAG_DAYS = 10
const round = (x, n) => x === null ? null : Math.round(x * 10 ** n) / 10 ** n

/** [{date, value}] -> functie dag -> koers, hooguit MAX_LAG_DAYS oud. null als de reeks leeg is. */
export function priceSeries(history) {
  const points = new Map()
  for (const row of history ?? [])
    if (Number.isFinite(row.value) && row.value > 0 && row.date) points.set(String(row.date).slice(0, 10), row.value)
  if (!points.size) return null
  const days = [...points.keys()].sort(), numbers = days.map(dayNumber)
  const at = day => {
    const n = dayNumber(day)
    let lo = 0, hi = numbers.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (numbers[mid] <= n) lo = mid + 1; else hi = mid }
    if (!lo) return numbers[0] - n <= MAX_LAG_DAYS ? points.get(days[0]) : null
    return n - numbers[lo - 1] <= MAX_LAG_DAYS ? points.get(days[lo - 1]) : null
  }
  return Object.assign(at, { first: days[0], last: days.at(-1) })
}

const sortedFlows = flows => [...flows].sort((a, b) => a[0].localeCompare(b[0]))

/** Waarde op `day` als alle geldstromen t/m die dag in de benchmark waren gegaan; null zonder betrouwbare koers. */
export function shadowValue(price, flows, day) {
  let units = 0
  for (const [d, f] of sortedFlows(flows)) {
    if (d > day) continue
    const p = price(d)
    if (p === null) return null
    units += net(f) / p
  }
  const end = price(day)
  return units > 0 && end !== null ? units * end : null
}

function weighted(points, flows, price) {
  const endValue = (base, end) => {
    const startPrice = price(base.date), endPrice = price(end.date)
    if (startPrice === null || endPrice === null) return null
    let units = base.value / startPrice
    for (const [day, flow] of sortedFlows(flows)) {
      if (!(base.date < day && day <= end.date)) continue
      const p = price(day)
      if (p === null) return null
      units += net(flow) / p
      if (units < -1e-9) return null // meer verkocht dan de schaduwportefeuille bevat
    }
    return Math.max(units, 0) * endPrice
  }
  const result = moneyWeighted(points, flows, endValue)
  return { periods: result.periods, years: result.years ?? [] }
}

/**
 * index = eigen TWR-index of null; points = exacte waarderingen [{date, value}]; history = koersen [{date, value}].
 * Zonder index (TWR niet te berekenen) gelden de waarderings- en geldstroomdagen en is de eigen reeks leeg.
 */
export function compare({ index = null, history = null, activities = [], symbol = null, points = null } = {}) {
  const out = { symbol, status: 'ok', periods: null, years: null, series: [], shadow: null, mwr: null }
  const unavailable = reden => ({ ...out, status: 'niet beschikbaar', reden })
  const price = priceSeries(history)
  if (!price) return unavailable('De benchmarkkoersen zijn nog niet geladen.')
  const flows = flowsFromActivities(activities)
  let dates = index?.dates
  if (!dates) {
    const valued = (points ?? []).filter(p => p.value != null).map(p => p.date).sort()
    const end = valued.at(-1)
    dates = end ? [...new Set([...valued, ...flows.keys()])].filter(d => d <= end).sort() : []
  }
  if (dates.length < 2) return unavailable('Er zijn te weinig waarderingen om te vergelijken.')
  const at = dates.map(price)
  if (at[0] === null || at.at(-1) === null) return unavailable(`De koersreeks dekt de periode niet (${price.first} t/m ${price.last}).`)
  const levels = at.map(p => p === null ? null : p / at[0])
  const bench = { dates, levels }
  out.periods = periods(bench)
  out.years = calendarYears(bench)
  out.series = dates.map((d, i) => {
    const own = index?.levels[i] ?? null
    return [d, own === null ? null : round(own - 1, 4), levels[i] === null ? null : round(levels[i] - 1, 4)]
  })
  if (points?.length) out.mwr = weighted(points, flows, price)
  out.shadow = round(shadowValue(price, flows, dates.at(-1)), 2)
  return out
}
