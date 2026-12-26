/**
 * Koersen bijwerken, een verzoek tegelijk. Het apparaat verlaten alleen: ISIN (Twelve Data), symbool en sleutel
 * (Alpha Vantage), valutacode en jaar (frankfurter). Geen namen, aantallen of bedragen.
 */
import { validIsin, isDate } from '../app/format.js'
import { weekly, PriceError, SYMBOL } from './alphavantage.js'
import { findSymbols } from './symbols.js'
import { eurRates } from './fx.js'

export const SOURCE = 'koersdienst'
export const PACE_MS = 12500 // 5 per minuut
const LOOKUP_PACE_MS = 8000
export const RETRY_MS = 61000
/** Na deze fouten heeft doorgaan geen zin. */
export const STOP = ['sleutel', 'daglimiet', 'minuutlimiet', 'offline', 'afgebroken']

/** Fout die alleen dit fonds raakt; de melding is vaste tekst. */
class Failed extends Error {}

export const wait = (ms, signal) => new Promise(resolve => {
  if (signal?.aborted) return resolve()
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
  const timer = setTimeout(done, ms)
  signal?.addEventListener('abort', done)
})

/**
 * Voegt opgehaalde koersen toe. Een koers zonder source (of niet van de koersdienst) is van de gebruiker en
 * wordt op dezelfde datum nooit overschreven. Wijzigt de invoer niet.
 */
export function mergePrices(existing, incoming) {
  const out = new Map(existing.map(p => [`${p.isin}|${p.date}`, p]))
  for (const p of incoming) {
    const key = `${p.isin}|${p.date}`, old = out.get(key)
    if (!old || old.source === SOURCE) out.set(key, { ...p, source: SOURCE })
  }
  return [...out.values()].sort((a, b) => a.isin.localeCompare(b.isin) || a.date.localeCompare(b.date))
}

/**
 * symbols: {isin: {symbol, currency, name}} (eerder gekozen). lastRun: {symbool: datum} van het vorige resultaat.
 * from: eerste datum waarvan koersen nodig zijn. Resultaatstatus per fonds:
 * ok, al-bijgewerkt, kiezen, niet-gevonden, fout of wacht (niet aan toegekomen).
 */
export async function updatePrices({
  positions, symbols = {}, key, benchmark = 'VWCE.DEX', benchmarkCurrency = 'EUR', lastRun = {}, from = '2005-01-01',
  now = new Date(), fetch = globalThis.fetch, sleep = wait, onProgress = () => {}, signal, timeout,
}) {
  const today = now.toISOString().slice(0, 10)
  const start = isDate(from) ? from : '2005-01-01'
  const net = { fetch, signal, timeout }
  const out = { prices: [], benchmark: [], symbols: { ...symbols }, results: [], requestsUsed: 0, lastRun: { ...lastRun }, remaining: [], stopped: null, benchmarkStatus: null }
  const series = new Map() // symbool -> antwoord of fout, zodat hetzelfde symbool maar een keer gevraagd wordt
  let looked = 0, rateOn = null, lookupDown = null
  const rated = new Set()

  const pause = async ms => {
    await sleep(ms, signal)
    if (signal?.aborted) throw new PriceError('afgebroken')
  }
  const request = async symbol => {
    if (out.requestsUsed) await pause(PACE_MS)
    out.requestsUsed++
    return weekly(symbol, key, { ...net, now })
  }
  const load = async symbol => {
    if (!series.has(symbol)) {
      try {
        let data
        try { data = await request(symbol) } catch (e) {
          if (e.type !== 'minuutlimiet') throw e
          await pause(RETRY_MS)
          data = await request(symbol)
        }
        series.set(symbol, data)
      } catch (e) {
        if (!(e instanceof PriceError) || STOP.includes(e.type)) throw e
        out.lastRun[symbol] = today // de dienst heeft geantwoord: vandaag niet nog eens
        series.set(symbol, e)
      }
    }
    const data = series.get(symbol)
    if (data instanceof PriceError) throw data
    return data
  }
  /** Wisselkoersen vóór de koersaanvraag, zodat een storing daar geen verzoek van de daglimiet kost. */
  const rates = async currency => {
    if (currency === 'EUR' || rated.has(currency)) return
    rateOn = await eurRates([...rated, currency], start, today, net).catch(e => {
      // een storing hier raakt alleen fondsen in vreemde valuta
      throw e.type === 'afgebroken' ? e : new Failed('De wisselkoersen zijn nu niet op te halen.')
    })
    rated.add(currency)
  }
  const lookup = async isin => {
    if (!lookupDown) {
      if (looked++) await pause(LOOKUP_PACE_MS)
      try { return await findSymbols(isin, net) } catch (e) {
        if (e.type === 'afgebroken') throw e
        if (e.type === 'offline' || e.type === 'minuutlimiet') lookupDown = e.type
      }
    }
    // fondsen met een al gekozen symbool gaan gewoon door
    throw new Failed('Het symbool is nu niet op te zoeken. Probeer het later opnieuw.')
  }

  const update = async isin => {
    let known = Object.hasOwn(out.symbols, isin) ? out.symbols[isin] : null
    let note = ''
    if (!known) {
      const { candidates, choice } = await lookup(isin)
      if (!candidates.length) return { status: 'niet-gevonden', message: 'Geen beurs met dit fonds gevonden. Vul de koers zelf in.' }
      if (!choice) return { status: 'kiezen', message: 'De namen verschillen. Kies zelf het juiste fonds.', candidates }
      known = out.symbols[isin] = { symbol: choice.symbol, currency: choice.currency, name: choice.name, type: choice.type }
      note = ` Gekozen: ${choice.symbol} (${choice.name}, ${choice.currency}); controleer of dit klopt.`
    }
    const { symbol } = known
    const pence = known.currency === 'GBX' || known.currency === 'GBp'
    const currency = pence ? 'GBP' : known.currency
    if (typeof symbol !== 'string' || !SYMBOL.test(symbol) || !/^[A-Z]{3}$/.test(currency ?? ''))
      return { status: 'fout', message: 'Symbool of valuta ontbreekt. Kies het fonds opnieuw.' }
    if (out.lastRun[symbol] === today && !series.has(symbol)) return { status: 'al-bijgewerkt', message: 'Vandaag al opgehaald.' + note }
    await rates(currency)
    const data = await load(symbol)
    let skipped = 0
    const rows = []
    for (const r of data.rows) {
      if (r.date < start) continue
      const rate = currency === 'EUR' ? 1 : rateOn(currency, r.date)
      if (rate === null) { skipped++; continue }
      rows.push({ isin, date: r.date, price: pence ? r.close / 100 : r.close, currency, rate })
    }
    if (!rows.length) return { status: 'fout', message: 'Geen bruikbare koersen in deze periode.' }
    out.prices.push(...rows)
    out.lastRun[symbol] = today
    const splits = data.splits.filter(s => s.date >= start)
    return {
      status: 'ok', splits,
      message: `${rows.length} koersen.` + (skipped ? ` ${skipped} zonder wisselkoers overgeslagen.` : '')
        + (splits.length ? ` Let op: waarschijnlijk een splitsing rond ${splits.map(s => s.date).join(', ')}; controleer je aantallen.` : '') + note,
    }
  }

  const isins = [...new Set(positions.map(p => p.isin))]
  const total = isins.length + (benchmark ? 1 : 0)
  let done = 0
  const report = (isin, result) => {
    onProgress({ done: ++done, total, isin, status: result.status })
  }
  const attempt = async job => {
    if (signal?.aborted) out.stopped ??= 'afgebroken'
    if (out.stopped) return { status: 'wacht', message: new PriceError(out.stopped).message }
    try { return await job() } catch (e) {
      if (e instanceof Failed) return { status: 'fout', message: e.message }
      // onverwachte fouten niet doorgeven: de tekst zou een URL kunnen bevatten
      const error = e instanceof PriceError ? e : new PriceError('antwoord')
      if (STOP.includes(error.type)) { out.stopped = error.type; return { status: 'wacht', message: error.message } }
      return { status: 'fout', message: error.message }
    }
  }

  for (const isin of isins) {
    const result = await attempt(() => validIsin(isin) ? update(isin) : { status: 'fout', message: 'Ongeldige ISIN.' })
    out.results.push({ isin, ...result })
    if (result.status === 'wacht') out.remaining.push(isin)
    report(isin, result)
  }

  if (benchmark) {
    const result = await attempt(async () => {
      if (out.lastRun[benchmark] === today && !series.has(benchmark)) return { status: 'al-bijgewerkt', message: 'Vandaag al opgehaald.' }
      await rates(benchmarkCurrency)
      const data = await load(benchmark)
      for (const r of data.rows) {
        if (r.date < start) continue
        const rate = benchmarkCurrency === 'EUR' ? 1 : rateOn(benchmarkCurrency, r.date)
        if (rate !== null) out.benchmark.push({ date: r.date, value: r.adjusted / rate })
      }
      out.lastRun[benchmark] = today
      return { status: 'ok', message: `${out.benchmark.length} koersen.` }
    })
    out.benchmarkStatus = result
    report(null, result)
  }
  return out
}
