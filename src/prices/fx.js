/** ECB-wisselkoersen via frankfurter.dev: vreemde valuta per euro, zoals `rate` in positions.js. */
import { isDate } from '../app/format.js'
import { dayNumber } from '../engine/positions.js'
import { getJson, fail, plain } from './alphavantage.js'

const URL_BASE = 'https://api.frankfurter.dev/v1/'
export const MAX_LAG_DAYS = 10

/**
 * -> rateOn(valuta, datum): koers van die dag of de dichtstbijzijnde eerdere (hooguit 10 dagen), anders null.
 * De aanvraag begint altijd half december van het jaar ervoor, zodat de eerste transactiedatum niet uitlekt.
 */
export async function eurRates(currencies, from, to, options) {
  if (!currencies.length || !currencies.every(c => /^[A-Z]{3}$/.test(c)) || !isDate(from) || !isDate(to)) fail()
  const start = `${Number(from.slice(0, 4)) - 1}-12-15`
  const body = await getJson(`${URL_BASE}${start}..${to}?${new URLSearchParams({ base: 'EUR', symbols: currencies.join(',') })}`, options)
  if (!plain(body) || body.base !== 'EUR' || !plain(body.rates)) fail()
  const dates = Object.keys(body.rates).sort()
  if (dates.length > 12000) fail()
  const series = new Map(currencies.map(c => [c, []]))
  for (const date of dates) {
    const row = body.rates[date]
    if (!isDate(date) || !plain(row)) fail()
    for (const c of currencies) {
      if (!Object.hasOwn(row, c)) continue
      if (!(Number.isFinite(row[c]) && row[c] > 0)) fail()
      series.get(c).push([date, row[c]])
    }
  }
  return (currency, date) => {
    const list = series.get(currency) || []
    let lo = 0, hi = list.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= date) lo = mid + 1; else hi = mid }
    return lo && dayNumber(date) - dayNumber(list[lo - 1][0]) <= MAX_LAG_DAYS ? list[lo - 1][1] : null
  }
}
