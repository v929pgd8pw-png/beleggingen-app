/**
 * Koerspakket: één openbaar bestand met de laatste koersen, voor iedereen hetzelfde (gemaakt door scripts/price-pack.mjs).
 * De app haalt altijd het hele bestand op en zoekt pas op dit apparaat de eigen fondsen erin op.
 */
import { isDate, validIsin } from '../app/format.js'
import { dayNumber } from '../engine/positions.js'
import { getJson, fail, plain } from './alphavantage.js'

const PACK_URL = 'https://raw.githubusercontent.com/v929pgd8pw-png/beleggingen-app/koersen/prices.json'
/** Verplichte bronvermelding, overal waar deze koersen staan. */
export const CREDIT = 'Market data by Sparcero'
const MAX_BYTES = 5e6, MAX_ROWS = 150000
/** Ouder dan dit: er gaat waarschijnlijk iets mis bij het maken van het pakket. */
export const STALE_DAYS = 6
const positive = v => Number.isFinite(v) && v > 0 && v < 1e9

/** {isin: {price, currency, venue, date}} -> klein bestand: per valuta, beurs en dag een lijst van ISIN en koers om en om. */
export function pack(prices, rates, at) {
  const groups = {}
  for (const [isin, q] of Object.entries(prices).sort(([a], [b]) => a < b ? -1 : 1)) (groups[`${q.currency}|${q.venue}|${q.date}`] ??= []).push(isin, q.price)
  return { version: 1, source: CREDIT, at, rates, groups }
}

/** Streng lezen -> {at, rates, prices}. rates = vreemde valuta per euro. */
export function unpack(file, latest = '9999-12-31') {
  if (!plain(file) || file.version !== 1 || !isDate(file.at) || file.at > latest || !plain(file.groups) || !plain(file.rates)) fail()
  const rates = { EUR: 1 }, prices = {}
  for (const [code, rate] of Object.entries(file.rates)) { if (!/^[A-Z]{3}$/.test(code) || !positive(rate)) fail(); if (code !== 'EUR') rates[code] = rate }
  let rows = 0
  for (const [key, list] of Object.entries(file.groups)) {
    const [currency, venue, date, ...rest] = key.split('|')
    if (rest.length || !Object.hasOwn(rates, currency) || !/^[A-Z0-9]{4}$/.test(venue) || !isDate(date) || date > latest || !Array.isArray(list) || list.length % 2 || (rows += list.length / 2) > MAX_ROWS) fail()
    for (let i = 0; i < list.length; i += 2) {
      if (typeof list[i] !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(list[i]) || !positive(list[i + 1])) fail()
      prices[list[i]] = { price: list[i + 1], currency, venue, date }
    }
  }
  return { at: file.at, rates, prices }
}

/** Alle koersen, zonder iets over de gebruiker mee te sturen. */
export async function fetchPack({ now = new Date(), ...options } = {}) {
  return unpack(await getJson(PACK_URL, { timeout: 30000, maxBytes: MAX_BYTES, ...options }), new Date(now.getTime() + 864e5).toISOString().slice(0, 10))
}

/** De koersen van deze fondsen, klaar om te bewaren. */
export const select = (file, isins) => [...new Set(isins)].flatMap(isin => {
  const q = validIsin(isin) && Object.hasOwn(file.prices, isin) ? file.prices[isin] : null
  return q ? [{ isin, date: q.date, price: q.price, currency: q.currency, rate: file.rates[q.currency] }] : []
})

/** Bewaart per fonds hooguit één koers per week, zodat de gegevens klein blijven; de nieuwste blijft altijd. */
export function addMarket(old, fresh) {
  const out = new Map()
  for (const p of [...old, ...fresh].sort((a, b) => a.date.localeCompare(b.date))) out.set(`${p.isin}|${Math.floor((dayNumber(p.date) + 3) / 7)}`, p)
  return [...out.values()].sort((a, b) => a.isin.localeCompare(b.isin) || a.date.localeCompare(b.date))
}
