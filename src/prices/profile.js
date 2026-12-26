/** Inhoud van Amerikaanse ETF's via Alpha Vantage. Het apparaat verlaten alleen een symbool uit een vaste lijst en de sleutel. */
import { isDate } from '../app/format.js'
import { ask, fail, plain, PriceError } from './alphavantage.js'
import { PACE_MS, RETRY_MS, STOP, wait } from './update.js'

const MAX_LINES = 6000
/** Namen van sectoren bij de dienst -> die van de app (spread.js). */
const SECTOR_IDS = {
  'INFORMATION TECHNOLOGY': 'it', TECHNOLOGY: 'it', FINANCIALS: 'fin', FINANCIAL: 'fin', HEALTHCARE: 'zorg', 'HEALTH CARE': 'zorg', 'CONSUMER DISCRETIONARY': 'luxe', 'CONSUMER STAPLES': 'dagelijks',
  INDUSTRIALS: 'industrie', 'COMMUNICATION SERVICES': 'com', ENERGY: 'energie', MATERIALS: 'grond', UTILITIES: 'nuts', 'REAL ESTATE': 'vastgoed',
}
const text = v => typeof v === 'string' && !/^\s*(n\/a|none|-)?\s*$/i.test(v) ? v.replace(/\s+/g, ' ').trim() : ''
const weight = v => { const n = typeof v === 'string' && /^\d*\.?\d+$/.test(v.trim()) ? Number(v) : NaN; return n > 0 && n <= 1 ? n : 0 }
/** Regels zonder beurssymbool die geen bedrijf zijn: geld, valuta, termijncontracten. */
const NO_COMPANY = /\b(CASH|CSH FND|FUTURES?|FUT|SWAP|FORWARD|TREASURY|REPO|COLLATERAL|MARGIN|MONEY MARKET|LIQUIDITY)\b|^(EURO|[A-Z .]*\b(DOLLAR|YEN|STERLING|POUND|FRANC|KRON[AE]|KRONER|RUPEE|WON|REAL|RAND|YUAN|RENMINBI|PESO|ZLOTY|LIRA|RINGGIT|BAHT|SHEKEL|RI[YA]+L|DIRHAM|DINAR|RUPIAH|FORINT|KORUNA))$/i
/** Aandelensoort hoort niet bij de bedrijfsnaam: Alphabet A en C zijn één bedrijf. */
export const companyName = s => s.replace(/(\s+(ordinary shares|common stock|ord|shs))?\s+(class|cl)[\s-]*[a-z0-9]-?$/i, '').replace(/\s+(ordinary shares|common stock)$/i, '')

/** Antwoord van ETF_PROFILE -> {asOf, lines: [[naam, weging, ticker]], sectors}. */
export function parseProfile(body, today) {
  if (!Array.isArray(body.holdings) || !body.holdings.length) fail('onbekend')
  if (body.holdings.length > MAX_LINES || (body.sectors !== undefined && (!Array.isArray(body.sectors) || body.sectors.length > 50))) fail()
  const lines = []
  for (const r of body.holdings) {
    if (!plain(r)) continue
    const w = weight(r.weight), ticker = /^[A-Z][A-Z0-9.-]{0,9}$/.test(text(r.symbol)) ? text(r.symbol) : '', name = companyName(text(r.description)).slice(0, 120) || ticker
    if (w && name && (ticker || !NO_COMPANY.test(name))) lines.push([name, w, ticker])
  }
  const sectors = {}
  for (const r of body.sectors ?? []) {
    const id = plain(r) ? SECTOR_IDS[text(r.sector).toUpperCase()] : null, w = id ? weight(r.weight) : 0
    if (w) sectors[id] = (sectors[id] ?? 0) + w
  }
  if (!lines.length) fail('onbekend')
  const asOf = String(body.last_updated ?? '').slice(0, 10)
  return { asOf: isDate(asOf) && asOf <= today ? asOf : today, lines, sectors }
}

/**
 * wanted: lijsten van symbolen, per index op volgorde van voorkeur. Het volgende symbool alleen als het vorige onbekend of onvolledig is.
 * -> {profiles: {symbool: profiel}, failed: [eerste symbool], stopped: soort of null, requests}. Wat al binnen is blijft bruikbaar.
 */
export async function fetchProfiles({ wanted, key, today, enough = 0.8, fetch = globalThis.fetch, sleep = wait, signal, timeout, onProgress = () => {} }) {
  const out = { profiles: {}, failed: [], stopped: null, requests: 0 }
  const pause = async ms => { await sleep(ms, signal); if (signal?.aborted) throw new PriceError('afgebroken') }
  const request = async symbol => {
    if (out.requests++) await pause(PACE_MS)
    return parseProfile(await ask('ETF_PROFILE', symbol, key, { fetch, signal, timeout }), today)
  }
  const load = async symbol => {
    try { return await request(symbol) } catch (e) {
      if (e?.type !== 'minuutlimiet') throw e
      await pause(RETRY_MS)
      return request(symbol)
    }
  }
  let done = 0
  for (const symbols of wanted) {
    let got = false
    for (const symbol of symbols) {
      try {
        const profile = await load(symbol)
        out.profiles[symbol] = { at: today, ...profile }
        got = true
        if (profile.lines.reduce((s, l) => s + l[1], 0) >= enough) break
      } catch (e) {
        const type = e instanceof PriceError ? e.type : 'antwoord'
        if (STOP.includes(type)) { out.stopped = type; return out }
      }
    }
    if (!got) out.failed.push(symbols[0])
    onProgress({ done: ++done, total: wanted.length })
  }
  return out
}
