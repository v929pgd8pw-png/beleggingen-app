/** ISIN -> mogelijke symbolen bij Alpha Vantage, via de zoekfunctie van Twelve Data (zonder sleutel). */
import { validIsin } from '../app/format.js'
import { getJson, fail, plain, SYMBOL } from './alphavantage.js'

const URL_BASE = 'https://api.twelvedata.com/symbol_search'
const SUFFIX = { XETR: '.DEX', XAMS: '.AMS', XLON: '.LON' }
const US = ['XNYS', 'XNAS', 'XNGS', 'XNMS', 'XNCM', 'ARCX', 'XASE', 'BATS']
const GENERIC = new Set(['ucits', 'etf', 'fund', 'funds', 'plc', 'acc', 'dist', 'accumulating', 'distributing', 'usd', 'eur', 'gbp', 'inc', 'corp', 'ag', 'nv', 'sa', 'se', 'ltd', 'the', 'class', 'shares'])

/** GBp/GBX = Britse pence. */
const currencyCode = c => c === 'GBp' || c === 'GBX' ? 'GBX' : /^[A-Z]{3}$/.test(c) ? c : null

const rank = c => c.currency !== 'EUR' ? 3 : c.symbol.endsWith('.DEX') ? 0 : c.symbol.endsWith('.AMS') ? 1 : 2

const words = name => new Set(name.normalize('NFKD').toLowerCase().split(/[^a-z0-9]+/).filter(w => w && !GENERIC.has(w)))

/** Streng: bij twijfel kiest de gebruiker. */
export function sameName(a, b) {
  const x = words(a), y = words(b), least = Math.min(x.size, y.size)
  return least > 0 && [...x].filter(w => y.has(w)).length / least >= 0.8
}

/** Antwoord van Twelve Data -> kandidaten [{symbol, name, currency, type, exchange}], beste eerst. */
export function parseCandidates(body) {
  if (plain(body) && body.code === 429) fail('minuutlimiet')
  if (!plain(body) || !Array.isArray(body.data) || body.data.length > 200) fail()
  const found = new Map()
  for (const row of body.data) {
    if (!plain(row)) continue
    const mic = row.mic_code, suffix = US.includes(mic) ? '' : Object.hasOwn(SUFFIX, mic) ? SUFFIX[mic] : null
    const currency = currencyCode(row.currency), name = typeof row.instrument_name === 'string' ? row.instrument_name.slice(0, 120) : ''
    const symbol = typeof row.symbol === 'string' ? row.symbol + suffix : ''
    if (suffix === null || !currency || !name || !SYMBOL.test(symbol) || found.has(symbol)) continue
    found.set(symbol, { symbol, name, currency, type: typeof row.instrument_type === 'string' ? row.instrument_type.slice(0, 60) : '', exchange: mic })
  }
  return [...found.values()].sort((a, b) => rank(a) - rank(b))
}

/** choice is null als er niets is of als de namen duidelijk verschillen: dan kiest de gebruiker. */
export async function findSymbols(isin, options) {
  if (!validIsin(isin)) fail('onbekend')
  const candidates = parseCandidates(await getJson(`${URL_BASE}?${new URLSearchParams({ symbol: isin })}`, options))
  const ambiguous = candidates.some((a, i) => candidates.slice(i + 1).some(b => !sameName(a.name, b.name)))
  return { candidates, ambiguous, choice: ambiguous ? null : candidates[0] ?? null }
}
