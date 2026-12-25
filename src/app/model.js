/** Toepassingslogica bovenop de rekenkern. Geen DOM, geen opslag: testbaar in Node. */
import { build } from '../engine/snapshot.js'
import { computePositions, priceBook, lastPrice, dayNumber } from '../engine/positions.js'
import { flowsFromActivities, net, xirr } from '../engine/returns.js'
import { nextPurchase } from '../engine/allocation.js'

export const emptyData = () => ({ import: null, prices: [], totals: [], groups: [], exclude: [], funds: [], invest: { inleg: '', minOrder: '' } })
export const emptyState = () => ({ schema: 1, revision: '', data: emptyData(), meta: { changedAt: '', backupAt: '', dismissedAt: '', hide: false, hintDismissed: false } })

const cut = s => String(s ?? '').slice(0, 500)

/** Resultaat van importAccount naar wat we bewaren (nooit de ruwe CSV). */
export function makeImport({ activities, issues, report }, at) {
  return {
    activities: activities.map(a => ({ ...a, name: cut(a.name), time: cut(a.time), isin: cut(a.isin), orderId: cut(a.orderId) })),
    issues: issues.map(i => ({ ...i, message: cut(i.message), isin: cut(i.isin), date: i.date || '' })),
    report,
    first: activities[0]?.date ?? '',
    last: activities.at(-1)?.date ?? '',
    at,
  }
}

/** Waarom het nieuwe bestand duidelijk minder dekt dan het vorige (leeg = prima). */
export function lessCoverage(old, next) {
  if (!old) return []
  const out = []
  if (next.first > old.first) out.push('Het nieuwe bestand begint later.')
  if (next.last < old.last) out.push('Het nieuwe bestand eindigt eerder.')
  if (next.report.total < old.report.total) out.push('Het nieuwe bestand heeft minder regels.')
  return out
}

/** Nieuwe import; koersen, waarden, groepen en instellingen blijven. */
export const applyImport = (data, imported) => ({ ...data, import: imported })

/** Vervang of voeg toe op datum (en ISIN). */
export const putTotal = (data, date, value) => ({ ...data, totals: [...data.totals.filter(t => t.date !== date), { date, value }].sort((a, b) => a.date.localeCompare(b.date)) })
export const removeTotal = (data, date) => ({ ...data, totals: data.totals.filter(t => t.date !== date) })
export const putPrice = (data, isin, date, price) => ({ ...data, prices: [...data.prices.filter(p => p.isin !== isin || p.date !== date), { isin, date, price }] })

const activities = data => data.import?.activities ?? []
const userPrices = data => data.prices.map(p => ({ ...p, currency: 'EUR', source: 'gebruiker' }))

export function fundNames(data) {
  const names = new Map(data.funds.map(f => [f.isin, f.name]))
  for (const a of activities(data)) if (a.type === 'BUY' || a.type === 'SELL') names.set(a.isin, a.name || a.isin)
  return names
}
export const heldPositions = (data, today) => computePositions(activities(data), today).positions

export function latestPrice(data, isin, today) {
  return lastPrice(priceBook(activities(data), userPrices(data)), isin, today)
}

const snapshot = (data, day) => build({
  activities: activities(data), prices: userPrices(data), settings: { waarden: data.totals },
  issues: data.import?.issues ?? [], now: day + 'T12:00:00Z',
})

/**
 * Alles voor Overzicht en Historie. Cijfers gelden op de laatst bekende waarde (asOf). Zijn er daarna nog
 * geldstromen, dan is de stand onbekend (stale) en vragen we om een nieuwe waarde.
 */
export function overview(data, today) {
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
  const dividends = new Map()
  for (const a of acts) {
    if (a.type !== 'DIVIDEND') continue
    const y = a.date.slice(0, 4)
    dividends.set(y, (dividends.get(y) || 0) + a.valueInBaseCurrency - a.feeInBaseCurrency)
  }
  return {
    blocked, asOf, value, stale, result, returns,
    current: !stale && dayNumber(today) - dayNumber(asOf) <= 7,
    deposits,
    dividend: [...dividends.values()].reduce((a, b) => a + b, 0),
    costs: now.summary.transaction_fees + now.summary.extra_fees,
    positions: now.positions,
    chart: now.chart,
    years: stale ? (now.mwr.years ?? []).filter(y => y.value != null) : then.mwr.years ?? [],
    dividendYears: [...dividends].sort(),
    first: now.first,
  }
}

/** Koersen ouder dan een maand zijn te oud om een verdeling op te baseren. */
export const MAX_PRICE_DAYS = 31
/** Ingedeelde fondsen in bezit zonder bruikbare koers: dan zegt de verdeling van nu te weinig. */
export function outdatedPrices(data, today) {
  const book = priceBook(activities(data), userPrices(data))
  return heldPositions(data, today).map(p => p.isin).filter(isin => {
    if (!data.groups.some(g => g.isins.includes(isin))) return false
    const p = lastPrice(book, isin, today)
    return !p || dayNumber(today) - dayNumber(p.date) > MAX_PRICE_DAYS
  })
}

/** Invoer voor nextPurchase: alle aangehouden posities plus fondsen uit groepen die je nog niet hebt. */
export function purchase(data, today, inleg, minOrder) {
  const book = priceBook(activities(data), userPrices(data))
  const held = new Map(heldPositions(data, today).map(p => [p.isin, p.quantity]))
  const isins = new Set([...held.keys(), ...data.groups.flatMap(g => g.isins)])
  const positions = [...isins].map(isin => {
    const p = lastPrice(book, isin, today)
    return { isin, quantity: held.get(isin) || 0, price: p?.price ?? 0, priceDate: p?.date ?? null }
  })
  return nextPurchase(positions, data.groups, { inleg, minOrder, today, exclude: data.exclude })
}

/** n percentages die samen precies 100 zijn (in honderdsten gerekend). */
export function splitEvenly(n) {
  const base = Math.floor(10000 / n), rest = 10000 - base * n
  return Array.from({ length: n }, (_, i) => (base + (i < rest ? 1 : 0)) / 100)
}

export function needsBackupReminder({ data, meta }, now = Date.now()) {
  if (!data.import) return false
  const month = 30 * 864e5
  if (meta.dismissedAt && now - Date.parse(meta.dismissedAt) < month) return false
  if (!meta.backupAt) return true
  return meta.changedAt > meta.backupAt && now - Date.parse(meta.backupAt) > month
}

const ISSUE_TEXT = {
  corporate_action: 'Er is iets met een aandeel of fonds gebeurd (bijvoorbeeld splitsing of fusie) dat deze app niet kan verwerken.',
  onbekend: 'Een regel wordt niet herkend.',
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
