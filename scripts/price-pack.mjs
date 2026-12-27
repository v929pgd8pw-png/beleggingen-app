/**
 * Koerspakket: laatste koersen van Europese beurzen in één bestand, voor iedereen hetzelfde.
 * Haalt altijd alles op en kiest geen fondsen, zodat er niets over iemands bezit in staat.
 * Gebruik: SPARCERO_KEY=... node scripts/price-pack.mjs <uitvoer.json> [vorig pakket.json]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { validIsin } from '../src/app/format.js'
import { pack, unpack } from '../src/prices/pack.js'

const URL_ALL = 'https://mifid.sparcero.com/api/1.0/files/last-prices.json'
const MAX_BYTES = 400e6
const URL_RATES = 'https://api.frankfurter.dev/v1/latest?base=EUR'
/** Zo lang blijft een koers staan van een fonds dat weinig verhandeld wordt. */
export const KEEP_DAYS = 45
/** Voorkeur bij meer beurzen. Termijnbeurzen en handel buiten de beurs doen bewust niet mee. */
export const VENUES = ['XETR', 'XAMS', 'XPAR', 'XMIL', 'XBRU', 'XLIS', 'XDUB', 'BMEX', 'XHEL', 'XWBO', 'XLON', 'XSTO', 'XCSE', 'XOSL', 'XICE',
  'XFRA', 'XSTU', 'XMUN', 'TGAT', 'LSSI', 'XDUS', 'XHAM', 'XHAN', 'XLUX', 'CCXE', 'TQEX', 'BCXE', 'TRQX', 'ASEX', 'XPRA', 'XBUL', 'XBSE', 'XTAL', 'XRIS', 'XLIT', 'XMAL', 'XBRA', 'XLJU', 'XZAG']
const RANK = new Map(VENUES.map((v, i) => [v, i])), DAY = 86400
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const dateOf = t => new Date(t * 1000).toISOString().slice(0, 10)

/** Antwoord van de dienst -> {isin: {price, currency, date, venue, venues}}. Euro gaat voor, daarna de volgorde van VENUES. */
export function choose(all, now = Date.now() / 1000) {
  if (!plain(all)) throw new Error('Onverwacht antwoord van de koersdienst.')
  const out = {}
  for (const [isin, places] of Object.entries(all)) {
    if (!validIsin(isin) || !plain(places)) continue
    let best = null, venues = 0
    for (const [venue, byCurrency] of Object.entries(places)) {
      if (!RANK.has(venue) || !plain(byCurrency)) continue
      let used = false
      for (const [code, q] of Object.entries(byCurrency)) {
        const currency = code === 'GBp' ? 'GBX' : code
        // zonder valuta is het een percentage van de nominale waarde (obligaties)
        if (!/^[A-Z]{3}$/.test(currency) || !plain(q) || q.unit || !(q.p > 0 && q.p < 1e9) || !(q.t > 0 && q.t < now + DAY)) continue
        used = true
        const score = (currency === 'EUR' ? 0 : 1000) + RANK.get(venue)
        if (!best || score < best.score) best = { score, price: Number(q.p.toPrecision(7)), currency, date: dateOf(q.t), venue }
      }
      if (used) venues++
    }
    if (best) { const { score, ...rest } = best; out[isin] = { ...rest, venues } }
  }
  return out
}

/** Hefboomproducten staan bijna altijd op één beurs en zijn er met honderdduizenden; fondsen uit Ierland en Luxemburg blijven altijd. */
export const wanted = ([isin, q]) => q.venues > 1 || /^(IE|LU)/.test(isin)

/** Wat vandaag niet verhandeld is, blijft uit het vorige pakket staan tot het te oud is. */
export function merge(old, fresh, today) {
  const limit = new Date(Date.parse(today) - KEEP_DAYS * 864e5).toISOString().slice(0, 10)
  return { ...Object.fromEntries(Object.entries(old).filter(([, q]) => q.date >= limit)), ...fresh }
}

/** De sleutel gaat in een kop, niet in het adres, en komt nooit in een melding. */
export async function download(key, { fetch = globalThis.fetch, timeout = 180000 } = {}) {
  if (typeof key !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(key)) throw new Error('Er is geen geldige sleutel ingevuld.')
  let res, text
  try {
    res = await fetch(URL_ALL, { headers: { Authorization: `Bearer ${key}`, 'Accept-Encoding': 'gzip' }, redirect: 'error', signal: AbortSignal.timeout(timeout) })
    if (res.ok && !(Number(res.headers.get('content-length')) > MAX_BYTES)) text = await res.text()
  } catch { throw new Error('De koersdienst is niet bereikbaar of te traag.') }
  if (res.status === 401 || res.status === 403) throw new Error('De koersdienst weigert de sleutel.')
  if (res.status === 429) throw new Error('De daglimiet van de koersdienst is bereikt.')
  if (text === undefined) throw new Error(`De koersdienst gaf fout ${res.status}.`)
  try { return JSON.parse(text) } catch { throw new Error('De koersdienst gaf geen leesbaar antwoord.') }
}

/** Wisselkoersen van de ECB: vreemde valuta per euro. */
export async function euroRates({ fetch = globalThis.fetch } = {}) {
  const body = await fetch(URL_RATES, { redirect: 'error', signal: AbortSignal.timeout(30000) }).then(r => r.ok ? r.json() : null).catch(() => null)
  const rates = Object.entries(plain(body) && body.base === 'EUR' && plain(body.rates) ? body.rates : {}).filter(([c, v]) => /^[A-Z]{3}$/.test(c) && v > 0)
  if (!rates.some(([c]) => c === 'USD')) throw new Error('De wisselkoersen zijn niet op te halen.')
  return Object.fromEntries(rates)
}
/** Pence worden ponden; een koers zonder wisselkoers is niet bruikbaar. */
export const convert = (prices, rates) => Object.fromEntries(Object.entries(prices)
  .map(([isin, q]) => [isin, q.currency === 'GBX' ? { ...q, currency: 'GBP', price: Number((q.price / 100).toPrecision(7)) } : q])
  .filter(([, q]) => q.currency === 'EUR' || rates[q.currency]))

/** Een half antwoord mag een goed pakket niet vervangen. */
export function complete(fresh, old, least = 5000) {
  const n = Object.keys(fresh).length, before = Object.keys(old).length
  if (n < least || n < before * 0.4) throw new Error(`Te weinig koersen ontvangen (${n}); het vorige pakket blijft staan.`)
}

export async function main(key, target, previous, options = {}) {
  const at = new Date().toISOString().slice(0, 10), old = previous && existsSync(previous) ? unpack(JSON.parse(readFileSync(previous, 'utf8'))) : { prices: {} }
  const rates = await euroRates(options), all = convert(choose(await download(key, options)), rates), fresh = Object.fromEntries(Object.entries(all).filter(wanted))
  complete(fresh, old.prices, options.least)
  const text = JSON.stringify(pack(merge(convert(old.prices, rates), fresh, at), rates, at))
  writeFileSync(target, text)
  return { all, fresh, bytes: text.length, zipped: gzipSync(text).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [target, previous] = process.argv.slice(2)
  if (!target) { console.error('Geef de naam van het uitvoerbestand.'); process.exit(2) }
  try {
    const r = await main(process.env.SPARCERO_KEY, target, previous)
    console.log(`${Object.keys(r.fresh).length} koersen van ${Object.keys(r.all).length}; ${Math.round(r.bytes / 1e3)} kB, ingepakt ${Math.round(r.zipped / 1e3)} kB.`)
  } catch (e) { console.error(e.message); process.exitCode = 1 }
}
