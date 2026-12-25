/**
 * Momentopname in de vorm (SCHEMA 3) die de dashboardkaart leest.
 *
 * Verschillen met de serverversie:
 * - chart: [datum, waarde, kostbasis, netto-inleg, exact]; bij exact=false is de waarde een schatting.
 * - companies en breakdown zijn null; benchmark heeft alleen cijfers als er een koersreeks is meegegeven; zie `unavailable`.
 * - issues: meldingen uit de import. Bij een blokkerende melding zijn waarde en rendementen leeg.
 */
import { compare } from './benchmark.js'
import { computePositions, valuations, priceBook, lastPrice, dayNumber, MAX_AGE_DAYS } from './positions.js'
import { flowsFromActivities, netDeposits, sparseReturns } from './returns.js'

export const SCHEMA = 3
const round = (x, n = 2) => x == null ? null : Math.round(x * 10 ** n) / 10 ** n
const sum = (list, pick) => list.reduce((s, x) => s + pick(x), 0)

export function build({ activities, prices = [], settings = {}, now = new Date(), issues = [], benchmark = compare }) {
  const stamp = now instanceof Date ? now.toISOString() : String(now)
  const today = stamp.slice(0, 10)
  const acts = activities.filter(a => a.date <= today)
  const known = prices.filter(p => p.date.slice(0, 10) <= today)
  const blocking = issues.filter(i => i.severity === 'blokkerend')
  const blockedIsins = new Set(blocking.map(i => i.isin).filter(Boolean))
  const blocked = blocking.length ? 'import onvolledig' : null

  const points = valuations(acts, known, settings.waarden || [], today)
  const flows = flowsFromActivities(acts)
  const deposits = netDeposits(points.map(p => p.date), flows)
  const chart = points.map((p, i) => [p.date, blocked ? null : round(p.value), round(p.invested), round(deposits[i]), !blocked && p.exact])
  const { twr, mwr, index = null } = sparseReturns(points, flows, blocked)
  const exact = blocked ? [] : points.filter(p => p.exact && p.value != null)
  const end = exact.at(-1) ?? null
  const current = end && dayNumber(today) - dayNumber(end.date) <= MAX_AGE_DAYS ? end.value : null

  const held = computePositions(acts, today)
  const book = priceBook(acts, known)
  const rows = held.positions.map(p => {
    const price = lastPrice(book, p.isin, today)
    const isBlocked = blockedIsins.has(p.isin)
    const value = !isBlocked && price?.fresh ? p.quantity * price.price : null
    return {
      key: p.isin, name: p.name, value: round(value), share: null, fund: null,
      quantity: isBlocked ? null : p.quantity, price: value == null ? null : round(price.price, 4),
      last_price: price ? round(price.price, 4) : null, price_date: price?.date ?? null, blocked: isBlocked,
    }
  }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
  if (rows.length && rows.every(r => r.value != null)) {
    const total = sum(rows, r => r.value)
    for (const r of rows) r.share = total ? r.value / total : null
  }

  const of = type => acts.filter(a => a.type === type)
  const extra = sum(of('FEE'), a => a.valueInBaseCurrency + a.feeInBaseCurrency)
  const dividend = sum(of('DIVIDEND'), a => a.valueInBaseCurrency)
  const netDividend = sum(of('DIVIDEND'), a => a.valueInBaseCurrency - a.feeInBaseCurrency)
  const result = current == null ? null : current - held.cost + held.realised + netDividend
  const months = new Map()
  for (const a of of('DIVIDEND')) months.set(a.date.slice(0, 7), (months.get(a.date.slice(0, 7)) || 0) + a.valueInBaseCurrency)

  const bench = benchmark({ activities: acts, symbol: settings.benchmark || null, prices: known, index, points: exact })

  return {
    schema: SCHEMA,
    as_of: end?.date ?? null,
    first: points[0]?.date ?? null,
    fetched_at: stamp.slice(0, 19),
    summary: {
      value: round(current),
      cost: blocked ? null : round(held.cost),
      net_result: round(result),
      net_result_after_fees: result == null ? null : round(result - extra),
      extra_fees: round(extra),
      dividend: round(dividend),
      cash_in_ghostfolio: null,
      transaction_fees: round(sum([...of('BUY'), ...of('SELL')], a => a.feeInBaseCurrency)),
      roai: null,
    },
    twr: { ...twr, method: 'waarde + werkelijke geldstromen (kosten inbegrepen); alleen exacte waarderingen' },
    mwr,
    chart,
    benchmark: bench,
    dividends: { months: [...months].sort().map(([m, v]) => [m, round(v)]), basis: 'bedrag vóór eventueel ingehouden fee' },
    positions: rows,
    breakdown: null,
    companies: null,
    unavailable: {
      breakdown: 'Verdelingen vragen fondsgegevens die de app niet heeft.',
      companies: 'Onderliggende bedrijven vragen fondsgegevens die de app niet heeft.',
      ...(bench.status === 'ok' ? {} : { benchmark: bench.reden }),
    },
    issues,
  }
}
