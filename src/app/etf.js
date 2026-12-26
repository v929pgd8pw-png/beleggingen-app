/**
 * Inhoud van gewone ETF's, bij benadering. De koersdienst kent alleen Amerikaanse ETF's; daarom kiest de gebruiker per fonds welke index
 * het volgt en leest de app de inhoud van een Amerikaanse ETF op dezelfde soort index. Pure functies.
 * data.etf = {picks: {isin: index-id of '' (bewust geen)}, profiles: {symbool: {at, asOf, lines: [[naam, weging, ticker]], sectors: {id: fractie}}}}
 */
import { dayNumber } from '../engine/positions.js'
import { heldPositions, instrumentType, fundNames } from './model.js'

/** symbols: eerste keuze eerst; de volgende alleen als de dienst de eerste niet (volledig) kent. region alleen als de index uit één regio bestaat. */
export const INDEXES = [
  { id: 'wereld', name: 'Hele wereld (FTSE All-World, MSCI ACWI)', symbols: ['ACWI', 'VT'] },
  { id: 'ontwikkeld', name: 'Ontwikkelde landen (MSCI World)', symbols: ['URTH'] },
  { id: 'opkomend', name: 'Opkomende landen (MSCI Emerging Markets)', symbols: ['IEMG', 'EEM'] },
  { id: 'sp500', name: 'Verenigde Staten (S&P 500)', symbols: ['IVV', 'SPY'], region: 'na' },
  { id: 'nasdaq', name: 'Nasdaq-100', symbols: ['QQQ'] },
  { id: 'europa', name: 'Europa (MSCI, FTSE of STOXX Europe)', symbols: ['IEUR', 'VGK'], region: 'eu' },
]
const BY_ID = new Map(INDEXES.map(i => [i.id, i]))
/** De inhoud verandert langzaam: na zoveel dagen opnieuw ophalen. */
export const REFRESH_DAYS = 30
/** Minder bekend dan dit: probeer het volgende symbool. */
export const ENOUGH = 0.8

const EMPTY = { picks: {}, profiles: {} }
export const etfData = data => data.etf ?? EMPTY

// een fonds met een eigen selectie lijkt niet op de gewone index
const SPECIAL = /\b(esg|sri|screened|small|mid|value|momentum|quality|min(imum)? vol\w*|low vol\w*|div(idend)?|income|equal|islamic|paris|climate|ex|tech\w*|information|health\w*|energy|financials?|sector|bonds?|debt|frontier|treasury|govt|leveraged|short|2x|3x|catholic|factor|multifactor)\b/i
/** Voorstel op basis van de naam; bij twijfel null. */
export function suggestIndex(name) {
  const n = String(name ?? '').replace(/[-_/]+/g, ' ')
  if (SPECIAL.test(n)) return null
  if (/all ?world|\bacwi\b|all ?c(ou)?ntry/i.test(n)) return 'wereld'
  // alleen met een indexnaam erbij: een actief fonds of obligatiefonds heet ook vaak 'emerging'
  if (/\b(msci|ftse)\b/i.test(n) && /emerging|\bEM\b/i.test(n)) return 'opkomend'
  if (/s ?& ?p ?500/i.test(n)) return 'sp500'
  if (/nasdaq ?100/i.test(n)) return 'nasdaq'
  if (/\bmsci world\b|developed world/i.test(n)) return 'ontwikkeld'
  if (/(msci|ftse|stoxx)( developed)? europe|europe 600/i.test(n)) return 'europa'
  return null
}

/** Fondsen in bezit die geen los aandeel zijn, met keuze en voorstel. */
export function etfFunds(data, today) {
  const { picks, profiles } = etfData(data), names = fundNames(data)
  return heldPositions(data, today).filter(p => instrumentType(data, p.isin) !== 'aandeel').map(p => {
    const name = names.get(p.isin) || p.isin, pick = picks[p.isin]
    return { isin: p.isin, name, pick: pick ?? null, suggestion: suggestIndex(name) ?? suggestIndex(data.symbols[p.isin]?.name), profile: profileOf(BY_ID.get(pick), profiles) }
  })
}

const coverage = p => p ? p.lines.reduce((s, l) => s + l[1], 0) : 0
/** Het bruikbaarste opgehaalde symbool van een index: het eerste dat vrijwel volledig is, anders het meest volledige. */
function profileOf(index, profiles) {
  if (!index) return null
  const have = index.symbols.filter(s => Object.hasOwn(profiles, s)).map(symbol => ({ symbol, ...profiles[symbol] }))
  return have.find(p => coverage(p) >= ENOUGH) ?? have.sort((a, b) => coverage(b) - coverage(a))[0] ?? null
}

/** choices: {isin: id of ''}. */
export function setPicks(data, choices) {
  const clean = Object.fromEntries(Object.entries(choices).filter(([, id]) => id === '' || BY_ID.has(id)))
  return { ...data, etf: { ...etfData(data), picks: { ...etfData(data).picks, ...clean } } }
}
/** Bewaart opgehaalde inhoud; wat niet meer gekozen is verdwijnt. */
export function addProfiles(data, found) {
  const { picks, profiles } = etfData(data), used = new Set(Object.values(picks).flatMap(id => BY_ID.get(id)?.symbols ?? []))
  return { ...data, etf: { picks, profiles: Object.fromEntries(Object.entries({ ...profiles, ...found }).filter(([s]) => used.has(s))) } }
}
/** Lijsten van symbolen die opgehaald moeten worden, één per gekozen index zonder verse inhoud. */
export function wantedProfiles(data, today) {
  const { picks, profiles } = etfData(data), held = new Set(etfFunds(data, today).map(f => f.isin))
  const ids = new Set(Object.entries(picks).filter(([isin]) => held.has(isin)).map(([, id]) => id))
  const fresh = p => p && dayNumber(today) - dayNumber(p.at) <= REFRESH_DAYS
  return INDEXES.filter(i => ids.has(i.id) && !fresh(profileOf(i, profiles))).map(i => i.symbols)
}

/** Fondsinhoud voor companyView en spreadView: {isin: {lines, sectors, region, source, asOf, proxyOf}}; null als er niets is. */
export function etfContents(data) {
  const { picks, profiles } = etfData(data), out = {}, byTicker = new Map()
  for (const [isin, id] of Object.entries(picks)) {
    const index = BY_ID.get(id), p = profileOf(index, profiles)
    if (!p || data.types[isin] === 'aandeel') continue
    out[isin] = {
      // hetzelfde beurssymbool is hetzelfde bedrijf, ook als de naam per fonds iets anders is geschreven
      lines: p.lines.map(([name, weight, ticker]) => {
        if (ticker && !byTicker.has(ticker)) byTicker.set(ticker, name)
        return { name: ticker ? byTicker.get(ticker) : name, weight, ticker }
      }),
      sectors: p.sectors, region: index.region ?? null, source: 'Alpha Vantage', asOf: p.asOf, proxyOf: `${p.symbol}: ${index.name}`,
    }
  }
  return Object.keys(out).length ? out : null
}
