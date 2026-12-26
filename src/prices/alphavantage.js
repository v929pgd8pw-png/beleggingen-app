/**
 * Weekkoersen van Alpha Vantage, plus de gedeelde netwerkhulp van deze map.
 * De sleutel en de URL komen nooit in een foutmelding, logregel of resultaat.
 */
import { isDate } from '../app/format.js'

const URL_BASE = 'https://www.alphavantage.co/query'
/** Pagina waar de gebruiker zelf een gratis sleutel aanvraagt. */
export const KEY_PAGE = 'https://www.alphavantage.co/support/#api-key'
const MAX_BYTES = 2e6, MAX_ROWS = 3000
export const SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,19}$/
export const KEY_FORMAT = /^[A-Za-z0-9]{4,64}$/
const KEY = KEY_FORMAT

const MESSAGES = {
  sleutel: 'De sleutel van Alpha Vantage is ongeldig.',
  daglimiet: 'De daglimiet van Alpha Vantage is bereikt. Probeer het morgen opnieuw.',
  minuutlimiet: 'Te veel verzoeken kort na elkaar. Probeer het straks opnieuw.',
  onbekend: 'De koersdienst kent dit symbool niet.',
  premium: 'Deze koersen vragen een betaald abonnement.',
  offline: 'Geen verbinding met de koersdienst (offline of te traag).',
  antwoord: 'De koersdienst gaf een onverwacht antwoord.',
  afgebroken: 'Afgebroken.',
}

/** type: sleutel, daglimiet, minuutlimiet, onbekend, premium, offline, antwoord of afgebroken. Bewust zonder cause. */
export class PriceError extends Error {
  constructor(type) {
    super(MESSAGES[type])
    this.name = 'PriceError'
    this.type = type
  }
}
export const fail = (type = 'antwoord') => { throw new PriceError(type) }
export const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)

async function readText(res, max) {
  if (Number(res.headers?.get('content-length')) > max) fail()
  if (!res.body?.getReader) {
    const text = await res.text()
    return text.length > max ? fail() : text
  }
  const reader = res.body.getReader(), decoder = new TextDecoder()
  let size = 0, text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > max) { reader.cancel().catch(() => {}); fail() }
    text += decoder.decode(value, { stream: true })
  }
}

/** GET zonder cookies, verwijzer, cache of omleiding; geeft de gelezen JSON. */
export async function getJson(url, { fetch = globalThis.fetch, signal, timeout = 15000, maxBytes = MAX_BYTES } = {}) {
  if (signal?.aborted) fail('afgebroken')
  const abort = new AbortController(), stop = () => abort.abort()
  const timer = setTimeout(stop, timeout)
  signal?.addEventListener('abort', stop)
  try {
    const res = await fetch(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', signal: abort.signal })
    if (res.status === 429) fail('minuutlimiet')
    if (!res.ok) fail()
    const text = await readText(res, maxBytes)
    try { return JSON.parse(text) } catch { return fail() }
  } catch (e) {
    if (e instanceof PriceError) throw e
    return fail(signal?.aborted ? 'afgebroken' : 'offline')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

/** Meldingen komen met HTTP 200. De tekst kan de sleutel bevatten en gaat daarom nergens heen. */
function serviceError(body) {
  const error = body['Error Message'], note = body.Information ?? body.Note
  if (error === undefined && note === undefined) return
  const text = String(error ?? note)
  if (/api ?key.{0,40}(invalid|missing)|invalid api ?key|\bdemo\b.{0,20}api key/i.test(text)) fail('sleutel')
  if (error !== undefined) fail('onbekend')
  // eerst per minuut/seconde: die melding noemt ook de daggrens
  if (/per (minute|second)|sparingly|burst/i.test(text)) fail('minuutlimiet')
  if (/per day|daily/i.test(text)) fail('daglimiet')
  if (/premium/i.test(text)) fail('premium')
  fail()
}

function number(v, zero = false) {
  const n = typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN
  return Number.isFinite(n) && n <= 1e9 && (zero ? n >= 0 : n > 0) ? n : fail()
}

/**
 * Waarschijnlijke splitsingen: de verhouding gecorrigeerd/slot verspringt meer dan het dividend verklaart.
 * factor = nieuwe stukken per oud stuk (2 bij 1-op-2, 0,1 bij samenvoegen van 10).
 */
export function detectSplits(rows) {
  const out = []
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]
    const paid = b.dividend < a.close ? 1 - b.dividend / a.close : 1
    const factor = (b.adjusted / b.close) / (a.adjusted / a.close) * paid
    if (Math.abs(factor - 1) > 0.15) out.push({ date: b.date, factor: Math.round(factor * 100) / 100 })
  }
  return out
}

/** Eén vraag aan de dienst; meldingen worden een PriceError. */
export async function ask(name, symbol, key, options) {
  if (typeof symbol !== 'string' || !SYMBOL.test(symbol)) fail('onbekend')
  if (typeof key !== 'string' || !KEY.test(key)) fail('sleutel')
  const body = await getJson(`${URL_BASE}?${new URLSearchParams({ function: name, symbol, apikey: key })}`, options)
  if (!plain(body)) fail()
  serviceError(body)
  return body
}

/** -> {symbol, rows: [{date, close, adjusted, dividend}] oplopend, splits}. close is niet voor splitsingen gecorrigeerd. */
export async function weekly(symbol, key, { now = new Date(), ...options } = {}) {
  const body = await ask('TIME_SERIES_WEEKLY_ADJUSTED', symbol, key, options)
  const meta = body['Meta Data'], series = body['Weekly Adjusted Time Series']
  if (!plain(meta) || !plain(series) || String(meta['2. Symbol']).toUpperCase() !== symbol) fail()
  const dates = Object.keys(series).sort()
  const latest = new Date(now.getTime() + 864e5).toISOString().slice(0, 10) // een dag speling voor tijdzones
  if (!dates.length || dates.length > MAX_ROWS) fail()
  const rows = dates.map(date => {
    const r = series[date]
    if (!isDate(date) || date > latest || !plain(r)) fail()
    return { date, close: number(r['4. close']), adjusted: number(r['5. adjusted close']), dividend: number(r['7. dividend amount'], true) }
  })
  return { symbol, rows, splits: detectSplits(rows) }
}
