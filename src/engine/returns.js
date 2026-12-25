/**
 * Rendementen: een-op-een vertaling van twr.py (tests/reference/twr.py), plus een laag die bij
 * onvolledige koersen "geen waarde" teruggeeft in plaats van een verzonnen getal.
 * Datums zijn 'jjjj-mm-dd'-tekst (UTC-rekenen), geldstromen een Map datum -> {B,S,D,I,F}.
 */
import { dayNumber, MAX_AGE_DAYS } from './positions.js'

export const DAYS_PER_YEAR = 365.2425
const MAX_PERIOD_MOVE = 0.25
const METHOD = 'IRR op werkelijke geldstromen (kosten inbegrepen); max/1j/3j/5j per jaar, ytd over de periode'

const newFlow = () => ({ B: 0, S: 0, D: 0, I: 0, F: 0 })
export const net = f => f.B - f.S - f.D - f.I + f.F
const sortedFlows = flows => [...flows].sort((a, b) => a[0].localeCompare(b[0]))
const byDate = (a, b) => a.date.localeCompare(b.date)
const year = d => Number(d.slice(0, 4))
const daysBetween = (a, b) => dayNumber(b) - dayNumber(a)
const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)

export function flowsFromActivities(activities) {
  const out = new Map()
  for (const a of activities) {
    const kind = (a.type || '').toUpperCase(), day = (a.date || '').slice(0, 10)
    const value = a.valueInBaseCurrency, fee = a.feeInBaseCurrency
    if (value == null || fee == null) throw new Error(`activiteit zonder bedrag in basisvaluta op ${day}`)
    if (!out.has(day)) out.set(day, newFlow())
    const f = out.get(day)
    if (kind === 'BUY') f.B += value + fee
    else if (kind === 'SELL') f.S += value - fee
    else if (kind === 'DIVIDEND') f.D += value - fee
    else if (kind === 'INTEREST') f.I += value - fee
    else if (kind === 'FEE') f.F += value + fee
  }
  return out
}

export function buildIndex(input, flows) {
  const points = [...input].sort(byDate)
  if (points.length < 2) throw new Error('te weinig waarderingspunten')
  const byPeriod = new Map(), warnings = [], dates = points.map(p => p.date)
  for (const [day, flow] of flows) {
    const target = dates.find(d => d >= day)
    if (target === undefined) { warnings.push(`geldstroom op ${day} na laatste waardering`); continue }
    if (!byPeriod.has(target)) byPeriod.set(target, newFlow())
    const agg = byPeriod.get(target)
    for (const k of 'BSDIF') agg[k] += flow[k]
  }
  let level = 1
  const levels = [level], suspicious = []
  let gains = (points[0].value || 0) - net(byPeriod.get(points[0].date) || newFlow())
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], cur = points[i]
    if (prev.value == null || cur.value == null) {
      warnings.push(`waarde ontbreekt rond ${cur.date}; periode niet meegeteld`)
      levels.push(null); level = null
      continue
    }
    if (level === null) { levels.push(null); continue }
    const flow = byPeriod.get(cur.date) || newFlow()
    const gain = cur.value - prev.value - net(flow)
    gains += gain
    const base = prev.value + flow.B
    if (base <= 0) {
      if (Math.abs(gain) > 0.01) warnings.push(`rendement op ${cur.date} niet te berekenen (beginwaarde 0)`)
      levels.push(level)
      continue
    }
    const r = gain / base
    if (r <= -1) {
      warnings.push(`rendement ≤ -100% op ${cur.date}; keten gestopt`)
      level = null; levels.push(null)
      continue
    }
    if (Math.abs(r) > MAX_PERIOD_MOVE) suspicious.push([cur.date, r])
    level *= 1 + r
    levels.push(level)
  }
  return { dates, levels, gains, warnings, suspicious }
}

export function levelOnOrBefore(index, day) {
  let found = null, at = null
  for (let i = 0; i < index.dates.length && index.dates[i] <= day; i++) { found = index.levels[i]; at = index.dates[i] }
  return [found, at]
}

export function retBetween(index, start, end) {
  const endL = levelOnOrBefore(index, end)[0]
  const startL = start === null ? 1 : levelOnOrBefore(index, start)[0]
  return endL === null || startL === null || startL === 0 ? null : endL / startL - 1
}

export function shiftYears(day, years) {
  const rest = day.slice(4, 10)
  const y = year(day) - years
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  return String(y).padStart(4, '0') + (rest === '-02-29' && !leap ? '-02-28' : rest)
}

export const annualise = (total, days) => days < 365 || total <= -1 ? null : (1 + total) ** (DAYS_PER_YEAR / days) - 1

export function periods(index) {
  const first = index.dates[0], last = index.dates.at(-1)
  const total = retBetween(index, null, last)
  const since = start => start < first ? { value: null, status: 'te kort' } : { value: retBetween(index, start, last), status: 'ok' }
  return {
    ytd: year(last) > year(first) ? since(`${year(last) - 1}-12-31`) : { value: total, status: 'deel' },
    '1y': since(shiftYears(last, 1)),
    '3y': since(shiftYears(last, 3)),
    '5y': since(shiftYears(last, 5)),
    max: { value: total, status: 'ok' },
    annualised: { value: total === null ? null : annualise(total, daysBetween(first, last)), status: 'ok' },
    first, last,
  }
}

export function calendarYears(index) {
  const first = index.dates[0], last = index.dates.at(-1), out = []
  for (let y = year(first); y <= year(last); y++) {
    const start = y === year(first) ? null : `${y - 1}-12-31`
    const dec = `${y}-12-31`, end = dec < last ? dec : last
    const partial = (y === year(first) && first > `${y}-01-01`) || end < dec
    out.push({ year: y, value: retBetween(index, start, end), partial, from: start === null ? first : start, to: end })
  }
  return out
}

export function monthlyReturns(index) {
  const first = index.dates[0], last = index.dates.at(-1), out = []
  let prevEnd = null, y = year(first), m = Number(first.slice(5, 7))
  const lastY = year(last), lastM = Number(last.slice(5, 7))
  while (y < lastY || (y === lastY && m <= lastM)) {
    const monthEnd = lastDayOfMonth(y, m), end = monthEnd < last ? monthEnd : last
    const at = levelOnOrBefore(index, end)[1]
    const full = monthEnd <= last && !(y === year(first) && m === Number(first.slice(5, 7)) && Number(first.slice(8, 10)) > 1)
    out.push({ month: `${y}-${String(m).padStart(2, '0')}`, value: retBetween(index, prevEnd, end), full, lag_days: at === null ? null : daysBetween(at, end) })
    prevEnd = end
    if (m === 12) { y++; m = 1 } else m++
  }
  return out
}

export function volatility(months, window = 60, warnBelow = 36, minMonths = 12) {
  const full = months.filter(m => m.full), run = []
  for (let i = full.length - 1; i >= 0; i--) {
    if (full[i].value === null) break
    run.push(full[i])
    if (run.length === window) break
  }
  run.reverse()
  const n = run.length
  const result = {
    months: n, from: n ? run[0].month : null, to: n ? run[n - 1].month : null, sigma: null, status: 'ok',
    max_lag_days: n ? Math.max(...run.map(m => m.lag_days || 0)) : null,
  }
  if (n < minMonths) { result.status = 'te weinig maanden'; return result }
  const logs = run.map(m => Math.log1p(m.value))
  const mean = logs.reduce((a, b) => a + b, 0) / n
  result.sigma = Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) * Math.sqrt(12)
  if (n < warnBelow) result.status = 'waarschuwing: minder dan 36 maanden'
  return result
}

export function netDeposits(dates, flows) {
  const pending = sortedFlows(flows), out = []
  let total = 0, i = 0
  for (const day of dates) {
    while (i < pending.length && pending[i][0] <= day) total += net(pending[i++][1])
    out.push(total)
  }
  return out
}

export function xirr(cashflows, unitDays = DAYS_PER_YEAR) {
  if (!cashflows.some(c => c[1] < 0) || !cashflows.some(c => c[1] > 0)) return null
  const d0 = cashflows.reduce((m, c) => (c[0] < m ? c[0] : m), cashflows[0][0])
  const npv = r => cashflows.reduce((s, [d, c]) => s + c / (1 + r) ** (daysBetween(d0, d) / unitDays), 0)
  let lo = -0.99, hi = 10
  let fLo = npv(lo)
  if (fLo * npv(hi) > 0) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2, fMid = npv(mid)
    if (fLo * fMid <= 0) hi = mid
    else { lo = mid; fLo = fMid }
    if (hi - lo < 1e-10) break
  }
  return (lo + hi) / 2
}

export function moneyWeighted(points, flows, endValue = null) {
  const pts = points.filter(p => p.value != null).sort(byDate)
  const out = { periods: {}, method: METHOD }
  if (pts.length < 2) return out
  const first = pts[0].date, last = pts.at(-1).date
  const base = day => {
    let found = null
    for (const p of pts) { if (p.date <= day) found = p; else break }
    return found
  }
  const between = (b, e, perYear) => {
    const days = daysBetween(b.date, e.date)
    if (days <= 0 || (perYear && days < 365)) return { value: null, status: 'te kort' }
    const value = endValue === null ? e.value : endValue(b, e)
    if (value == null) return { value: null, status: 'niet te vergelijken' }
    const cfs = [[b.date, -b.value]]
    for (const [d, f] of sortedFlows(flows)) if (b.date < d && d <= e.date) cfs.push([d, -net(f)])
    cfs.push([e.date, value])
    const rate = perYear ? xirr(cfs) : xirr(cfs, days)
    return rate === null ? { value: null, status: 'niet te berekenen' } : { value: rate, status: perYear ? 'per jaar' : 'periode' }
  }
  const entry = (start, perYear) => start < first ? { value: null, status: 'te kort' } : between(base(start), pts.at(-1), perYear)
  const yearEntry = y => {
    const start = y === year(first) ? first : `${y - 1}-12-31`
    const dec = `${y}-12-31`, end = dec < last ? dec : last
    const partial = (y === year(first) && first > `${y}-01-01`) || end < dec
    const e = between(base(start), base(end), false)
    return { year: y, value: e.value, status: e.status, partial, from: start, to: end }
  }
  out.periods = {
    max: entry(first, true),
    ytd: year(last) > year(first) ? entry(`${year(last) - 1}-12-31`, false) : entry(first, false),
    '1y': entry(shiftYears(last, 1), true),
    '3y': entry(shiftYears(last, 3), true),
    '5y': entry(shiftYears(last, 5), true),
  }
  out.years = []
  for (let y = year(first); y <= year(last); y++) out.years.push(yearEntry(y))
  out.first = first; out.last = last
  return out
}

// ---------- laag voor schaarse koersen ----------

const MISSING = 'waarde ontbreekt'
const NO_PRICES = 'onvoldoende koersen'
const PERIOD_KEYS = ['ytd', '1y', '3y', '5y', 'max']
const none = status => ({ value: null, status })

/**
 * valuations: [{date, value, exact}], flows uit flowsFromActivities. Alleen exacte punten tellen.
 * blocked = tekst als de import onvolledig is: dan komt er geen enkel rendement.
 */
export function sparseReturns(valuations, flows, blocked = null) {
  const exact = valuations.filter(p => p.exact && p.value != null).sort(byDate)
  const flowDays = sortedFlows(flows).map(f => f[0])
  const first = flowDays[0] ?? null, end = exact.at(-1) ?? null
  const exactDays = new Set(exact.map(p => p.date))
  const near = day => exact.some(p => p.date <= day && daysBetween(p.date, day) <= MAX_AGE_DAYS)
  const empty = status => ({
    twr: {
      periods: { ...Object.fromEntries(PERIOD_KEYS.map(k => [k, none(status)])), annualised: none(status), first, last: end?.date ?? null },
      years: [], months: [], vol: { months: 0, from: null, to: null, sigma: null, status, max_lag_days: null }, warnings: [], suspicious: [],
    },
    mwr: { periods: Object.fromEntries(PERIOD_KEYS.map(k => [k, none(status)])), years: [], first, last: end?.date ?? null, method: METHOD },
  })
  if (blocked) return empty(blocked)
  if (!end || !first) return empty(MISSING)

  // ---- money weighted ----
  const mwr = moneyWeighted(exact, flows)
  const ported = mwr.years ?? []
  const base = empty(MISSING).mwr
  if (exact.length < 2) Object.assign(mwr, { periods: base.periods, years: [], first: exact[0].date, last: end.date })
  const startOf = { ytd: `${year(end.date) - 1}-12-31`, '1y': shiftYears(end.date, 1), '3y': shiftYears(end.date, 3), '5y': shiftYears(end.date, 5) }
  for (const [key, start] of Object.entries(startOf)) {
    if (key === 'ytd' && year(end.date) === year(first)) continue
    if (start >= first && !near(start)) mwr.periods[key] = none(MISSING)
    else if (start < first) mwr.periods[key] = none('te kort')
  }
  // sinds start: alle werkelijke geldstromen (ook die van de eerste dag) tegen de exacte eindwaarde
  const days = daysBetween(first, end.date)
  const cfs = sortedFlows(flows).filter(([d]) => d <= end.date).map(([d, f]) => [d, -net(f)])
  cfs.push([end.date, end.value])
  const rate = days >= 365 ? xirr(cfs) : null
  mwr.periods.max = days < 365 ? none('te kort') : rate === null ? none('niet te berekenen') : { value: rate, status: 'per jaar' }
  if (year(end.date) === year(first)) {
    // eerste jaar: ytd is het rendement over de periode sinds de eerste geldstroom
    const own = days > 0 ? xirr(cfs, days) : null
    mwr.periods.ytd = own === null ? none('niet te berekenen') : { value: own, status: 'periode' }
  }
  mwr.years = []
  for (let y = year(first); y <= year(end.date); y++) {
    const start = y === year(first) ? first : `${y - 1}-12-31`
    const dec = `${y}-12-31`, to = dec < end.date ? dec : end.date
    const partial = (y === year(first) && first > `${y}-01-01`) || to < dec
    let entry = none(MISSING)
    if (near(to) && y === year(first)) {
      // eerste jaar: ook hier de werkelijke geldstromen vanaf de eerste dag
      const last = exact.filter(p => p.date <= to).at(-1)
      const own = daysBetween(first, last.date)
      const flowsToDate = sortedFlows(flows).filter(([d]) => d <= last.date).map(([d, f]) => [d, -net(f)])
      const r = own > 0 ? xirr([...flowsToDate, [last.date, last.value]], own) : null
      entry = r === null ? none('niet te berekenen') : { value: r, status: 'periode' }
    } else if (near(to) && near(start)) {
      const calc = ported.find(e => e.year === y)
      entry = { value: calc.value, status: calc.status }
    }
    mwr.years.push({ year: y, ...entry, partial, from: start, to })
  }
  mwr.first = first; mwr.last = end.date
  // geldstromen na de laatste exacte waardering: de stand van nu is onbekend
  const outdated = flowDays.at(-1) > end.date
  if (outdated) {
    for (const k of PERIOD_KEYS) mwr.periods[k] = none(MISSING)
    mwr.years = mwr.years.map(y => y.year === year(end.date) && end.date.slice(5) !== '12-31' ? { ...y, value: null, status: MISSING } : y)
  }

  // ---- time weighted: alleen als elke geldstroomdatum exact gewaardeerd is ----
  const complete = flowDays.every(d => exactDays.has(d))
  const points = exact.filter(p => p.date >= first)
  if (!complete || points.length < 2) return { twr: empty(NO_PRICES).twr, mwr }
  const index = buildIndex(points, flows)
  const per = periods(index)
  for (const [key, start] of Object.entries(startOf)) {
    if (per[key].status === 'ok' && !near(start)) per[key] = none(MISSING)
  }
  const bounded = (from, to) => near(to) && (from === null || near(from))
  const years = calendarYears(index).map(y => bounded(y.year === year(first) ? null : y.from, y.to) ? y : { ...y, value: null, status: MISSING })
  let prevEnd = null
  const months = monthlyReturns(index).map(m => {
    const [y, mm] = m.month.split('-').map(Number)
    const monthEnd = lastDayOfMonth(y, mm), to = monthEnd < end.date ? monthEnd : end.date
    const ok = bounded(prevEnd, to)
    prevEnd = to
    return ok ? m : { ...m, value: null }
  })
  return { twr: { periods: per, years, months, vol: volatility(months), warnings: index.warnings, suspicious: index.suspicious }, mwr, index }
}
